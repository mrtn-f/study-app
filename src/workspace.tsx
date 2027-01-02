/*
 * Window manager state for the Library workspace.
 *   root    a tree of splits (row = side by side, col = above each other) whose leaves are tab groups
 *   floats  tab groups in free-floating windows above the tree ("window in window")
 * A tab shows one thing: a library item (note / pdf / image), a flashcard review, a quiz, a card set, the Library's
 * start page ('home', a new tab) or its file explorer ('files', the new half of a split view). Opening something while
 * one of the last two is in front takes its place. A group can also show the start page with no tab in front
 * (active = HOME, the home button): its tabs stay.
 * Saved per device in localStorage, so a reload brings the same layout back.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { uid } from './lib/ids';
import { useStore } from './store';
import { isUntouchedNew } from './lib/explorer';
import { placeAt, swapTab } from './lib/tabOrder';
import { windowUiAfter } from './lib/windowUi';

export type TabKind = 'item' | 'review' | 'quiz' | 'deck' | 'home' | 'files';
/** `Group.active` while the group shows the Library start page over its tabs */
export const HOME = 'home';
const isChooser = (t: Tab) => t.kind === 'home' || t.kind === 'files';

export interface Tab {
  id: string;
  kind: TabKind;
  /** item id / deck id ('' = all decks for review) */
  ref: string;
  /** note heading to scroll to, pdf page ("p12") */
  anchor?: string;
  /** changes every time the same anchor is asked for again, so the view scrolls again */
  nonce?: number;
}

export interface Group {
  type: 'group';
  id: string;
  tabs: Tab[];
  active: string;
  /** this window's own interface choices (lib/windowUi.ts) */
  ui?: Record<string, string>;
}

export interface Split {
  type: 'split';
  id: string;
  dir: 'row' | 'col';
  ratio: number;
  a: Node;
  b: Node;
}

export type Node = Group | Split;

export interface Float {
  id: string;
  group: Group;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface WorkspaceState {
  root: Node | null;
  floats: Float[];
  focus: string | null;
}

export type Zone = 'center' | 'left' | 'right' | 'top' | 'bottom';
/** 'beside' = 'right', also when its tab is in this window already: then the tab moves over (links between documents) */
export type Where = 'focus' | 'right' | 'beside' | 'down' | 'float' | 'new';

const LS = 'mystudy/workspace';
/** demo mode's tabs, kept apart from yours (their items don't exist in your data); cleared when demo mode starts */
const LS_DEMO = 'mystudy/workspace-demo';

/* ------------------------------------------------------------------ pure tree helpers */

/** `like`: the window it comes from; the new one starts with the same interface choices */
const newGroup = (tabs: Tab[], like?: Group): Group => ({ type: 'group', id: uid('g'), tabs, active: tabs[0]?.id ?? '', ...(like?.ui ? { ui: like.ui } : {}) });

function mapNode(n: Node, fn: (g: Group) => Node | null): Node | null {
  if (n.type === 'group') return fn(n);
  const a = mapNode(n.a, fn);
  const b = mapNode(n.b, fn);
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  return a === n.a && b === n.b ? n : { ...n, a, b };
}

export function groupsOf(n: Node | null, out: Group[] = []): Group[] {
  if (!n) return out;
  if (n.type === 'group') out.push(n);
  else {
    groupsOf(n.a, out);
    groupsOf(n.b, out);
  }
  return out;
}

export function allGroups(s: WorkspaceState): Group[] {
  return [...groupsOf(s.root), ...s.floats.map((f) => f.group)];
}

function findTab(s: WorkspaceState, tabId: string): { group: Group; tab: Tab } | null {
  for (const g of allGroups(s)) {
    const tab = g.tabs.find((t) => t.id === tabId);
    if (tab) return { group: g, tab };
  }
  return null;
}

/** apply fn to the group with this id, wherever it is; empty groups disappear */
function withGroup(s: WorkspaceState, groupId: string, fn: (g: Group) => Group | null): WorkspaceState {
  const fix = (g: Group): Group | null => {
    if (g.id !== groupId) return g;
    const r = fn(g);
    if (!r || r.tabs.length === 0) return null;
    return r.active === HOME || r.tabs.some((t) => t.id === r.active) ? r : { ...r, active: r.tabs[r.tabs.length - 1].id };
  };
  const root = s.root ? mapNode(s.root, fix) : null;
  const floats = s.floats.flatMap((f) => {
    const g = fix(f.group);
    return g ? [{ ...f, group: g }] : [];
  });
  return { ...s, root, floats };
}

function removeTab(s: WorkspaceState, tabId: string): WorkspaceState {
  const hit = findTab(s, tabId);
  if (!hit) return s;
  return withGroup(s, hit.group.id, (g) => ({ ...g, tabs: g.tabs.filter((t) => t.id !== tabId) }));
}

/** put `group` next to the group `targetId` (zone left/right/top/bottom) */
function splitAt(s: WorkspaceState, targetId: string, zone: Exclude<Zone, 'center'>, group: Group): WorkspaceState {
  const make = (g: Group): Node => {
    const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
    const first = zone === 'left' || zone === 'top';
    return { type: 'split', id: uid('s'), dir, ratio: 0.5, a: first ? group : g, b: first ? g : group };
  };
  if (s.root && groupsOf(s.root).some((g) => g.id === targetId)) {
    return { ...s, root: mapNode(s.root, (g) => (g.id === targetId ? make(g) : g)) };
  }
  // target is a floating window: split inside it is not possible → dock beside the whole tree
  if (!s.root) return { ...s, root: group };
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
  const first = zone === 'left' || zone === 'top';
  return { ...s, root: { type: 'split', id: uid('s'), dir, ratio: 0.5, a: first ? group : s.root, b: first ? s.root : group } };
}

const sameTarget = (a: Tab, b: Omit<Tab, 'id'>) => a.kind === b.kind && a.ref === b.ref;

/* ------------------------------------------------------------------ the hook */

interface WorkspaceApi {
  ws: WorkspaceState;
  open: (tab: Omit<Tab, 'id'>, where?: Where) => void;
  /** open into a specific group (drag a file from the navigator onto a window) */
  openAt: (tab: Omit<Tab, 'id'>, groupId: string, zone: Zone) => void;
  close: (tabId: string) => void;
  /** the back arrow: close what a tab shows, the Library start page takes its place */
  back: (tabId: string) => void;
  activate: (groupId: string, tabId: string) => void;
  focusGroup: (groupId: string) => void;
  /** drag & drop: move a tab onto a group (center = into it, edges = split) */
  moveTab: (tabId: string, targetGroupId: string, zone: Zone) => void;
  /** drag within a tab bar: put a tab (of this or another window) before the one at `index` */
  placeTab: (tabId: string, groupId: string, index: number) => void;
  /** move a tab to the edge of the whole workspace */
  moveTabToEdge: (tabId: string, zone: Exclude<Zone, 'center'>) => void;
  floatTab: (tabId: string) => void;
  dockFloat: (floatId: string) => void;
  updateFloat: (floatId: string, patch: Partial<Pick<Float, 'x' | 'y' | 'w' | 'h'>>) => void;
  raiseFloat: (floatId: string) => void;
  setRatio: (splitId: string, ratio: number) => void;
  /** split a group: the new half shows the file explorer, to choose what goes there */
  splitGroup: (groupId: string, dir: 'right' | 'down') => void;
  /** a new tab with the Library start page (in this group, else the focused one) */
  newTab: (groupId?: string) => void;
  /** show the Library start page in a group (else the focused one), keeping its tabs */
  showHome: (groupId?: string) => void;
  closeAll: () => void;
  /** update a tab's anchor (e.g. the pdf page) without re-opening */
  setAnchor: (tabId: string, anchor: string) => void;
  /** an interface choice made in one window (lib/windowUi.ts) */
  setWindowUi: (groupId: string, key: string, value: string) => void;
}

const Ctx = createContext<WorkspaceApi | null>(null);

function load(key = LS): WorkspaceState {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? '') as WorkspaceState;
    if (s && 'floats' in s) return s;
  } catch {
    /* first start */
  }
  return { root: null, floats: [], focus: null };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { demo, update, data } = useStore();
  const uiRef = useRef(data.settings.ui);
  uiRef.current = data.settings.ui;
  const key = demo ? LS_DEMO : LS;
  const [ws, setWs] = useState<WorkspaceState>(() => {
    if (demo) localStorage.removeItem(LS_DEMO);
    return load(key);
  });
  // demo mode on / off: swap to the other set of tabs (a fresh, empty one for a new demo)
  const shownKey = useRef(key);
  useEffect(() => {
    if (shownKey.current === key) return;
    shownKey.current = key;
    if (demo) localStorage.removeItem(LS_DEMO);
    setWs(load(key));
  }, [key, demo]);
  useEffect(() => {
    if (shownKey.current === key) localStorage.setItem(key, JSON.stringify(ws));
  }, [ws, key]);
  const wsRef = useRef(ws);
  wsRef.current = ws;

  const open = useCallback((t: Omit<Tab, 'id'>, where: Where = 'focus') => {
    setWs((s) => {
      let tab: Tab = { ...t, id: uid('t'), nonce: Date.now() };
      if (where === 'beside') {
        where = 'right';
        const g = allGroups(s).find((x) => x.id === s.focus);
        const behind = g?.tabs.find((x) => x.id !== g.active && sameTarget(x, t));
        if (g && behind) {
          tab = { ...behind, anchor: t.anchor ?? behind.anchor, nonce: Date.now() };
          s = withGroup(s, g.id, (gg) => ({ ...gg, tabs: gg.tabs.filter((x) => x.id !== behind.id) }));
        }
      }
      // a new tab or a split's file chooser is in front: what is opened takes its place
      if (where === 'focus' && !isChooser(tab)) {
        const g = allGroups(s).find((x) => x.id === s.focus);
        const front = g?.tabs.find((x) => x.id === g.active);
        if (g && front && isChooser(front)) {
          const ex = g.tabs.find((x) => sameTarget(x, t));
          const s2 = withGroup(s, g.id, (gg) => ({
            ...gg,
            active: ex?.id ?? tab.id,
            tabs: ex ? gg.tabs.filter((x) => x.id !== front.id) : gg.tabs.map((x) => (x.id === front.id ? tab : x)),
          }));
          return { ...s2, focus: g.id };
        }
      }
      // already open → show it (and pass the new anchor)
      if (where === 'focus' || where === 'right') {
        for (const g of allGroups(s)) {
          const ex = g.tabs.find((x) => sameTarget(x, t));
          if (ex) {
            const s2 = withGroup(s, g.id, (gg) => ({
              ...gg,
              active: ex.id,
              tabs: gg.tabs.map((x) => (x.id === ex.id ? { ...x, anchor: t.anchor ?? x.anchor, nonce: Date.now() } : x)),
            }));
            return { ...s2, focus: g.id };
          }
        }
      }
      if (where === 'float') {
        const g = newGroup([tab]);
        const z = Math.max(10, ...s.floats.map((f) => f.z)) + 1;
        const n = s.floats.length;
        return { ...s, floats: [...s.floats, { id: uid('w'), group: g, x: 80 + n * 30, y: 60 + n * 30, w: 520, h: 600, z }], focus: g.id };
      }
      if (!s.root) {
        const g = newGroup([tab]);
        return { ...s, root: g, focus: g.id };
      }
      const groups = groupsOf(s.root);
      const focus = allGroups(s).find((g) => g.id === s.focus) ?? groups[groups.length - 1];
      if (where === 'right' || where === 'down') {
        // reuse the neighbouring group if the focus group already has one to that side
        if (where === 'right' && groups.length > 1) {
          const other = groups.find((g) => g.id !== focus.id) ?? groups[groups.length - 1];
          const s2 = withGroup(s, other.id, (g) => ({ ...g, tabs: [...g.tabs, tab], active: tab.id }));
          return { ...s2, focus: other.id };
        }
        const g = newGroup([tab], focus);
        const s2 = splitAt(s, focus.id, where === 'right' ? 'right' : 'bottom', g);
        return { ...s2, focus: g.id };
      }
      const s2 = withGroup(s, focus.id, (g) => ({ ...g, tabs: [...g.tabs, tab], active: tab.id }));
      return { ...s2, focus: focus.id };
    });
  }, []);

  const openAt = useCallback((t: Omit<Tab, 'id'>, groupId: string, zone: Zone) => {
    setWs((s) => {
      const tab: Tab = { ...t, id: uid('t'), nonce: Date.now() };
      if (!allGroups(s).some((g) => g.id === groupId)) return s;
      if (zone === 'center') return { ...withGroup(s, groupId, (g) => ({ ...g, tabs: [...g.tabs, tab], active: tab.id })), focus: groupId };
      const g = newGroup([tab], allGroups(s).find((x) => x.id === groupId));
      return { ...splitAt(s, groupId, zone, g), focus: g.id };
    });
  }, []);

  /** what has to happen to the data when a tab stops showing its file */
  const left = useCallback(
    (tabId: string) => {
      const tabs = allGroups(wsRef.current).flatMap((g) => g.tabs);
      const tab = tabs.find((t) => t.id === tabId);
      // a file made with "+ File" and closed untouched (no name, nothing written) is simply removed
      if (tab?.kind === 'item' && !tabs.some((t) => t.id !== tabId && t.kind === 'item' && t.ref === tab.ref))
        update((d) => {
          const i = d.items.find((x) => x.id === tab.ref);
          return i && isUntouchedNew(i) ? { ...d, items: d.items.filter((x) => x.id !== i.id) } : d;
        });
    },
    [update],
  );
  const close = useCallback(
    (tabId: string) => {
      left(tabId);
      setWs((s) => removeTab(s, tabId));
    },
    [left],
  );
  const back = useCallback(
    (tabId: string) => {
      left(tabId);
      setWs((s) => {
        const hit = findTab(s, tabId);
        if (!hit) return s;
        const home: Tab = { id: uid('t'), kind: 'home', ref: '' };
        return { ...withGroup(s, hit.group.id, (g) => ({ ...g, tabs: swapTab(g.tabs, tabId, home), active: home.id })), focus: hit.group.id };
      });
    },
    [left],
  );
  const activate = useCallback(
    (groupId: string, tabId: string) => setWs((s) => ({ ...withGroup(s, groupId, (g) => ({ ...g, active: tabId })), focus: groupId })),
    [],
  );
  const focusGroup = useCallback((groupId: string) => setWs((s) => (s.focus === groupId ? s : { ...s, focus: groupId })), []);

  const moveTab = useCallback((tabId: string, targetGroupId: string, zone: Zone) => {
    setWs((s) => {
      const hit = findTab(s, tabId);
      if (!hit) return s;
      if (zone === 'center') {
        if (hit.group.id === targetGroupId) return s;
        const s2 = removeTab(s, tabId);
        return { ...withGroup(s2, targetGroupId, (g) => ({ ...g, tabs: [...g.tabs, hit.tab], active: hit.tab.id })), focus: targetGroupId };
      }
      if (hit.group.id === targetGroupId && hit.group.tabs.length === 1) return s;
      const s2 = removeTab(s, tabId);
      if (!allGroups(s2).some((g) => g.id === targetGroupId)) return s;
      const g = newGroup([hit.tab], hit.group);
      return { ...splitAt(s2, targetGroupId, zone, g), focus: g.id };
    });
  }, []);

  const placeTab = useCallback((tabId: string, groupId: string, index: number) => {
    setWs((s) => {
      const hit = findTab(s, tabId);
      if (!hit || !allGroups(s).some((g) => g.id === groupId)) return s;
      const s2 = hit.group.id === groupId ? s : removeTab(s, tabId);
      // reordering keeps the tab in front that was in front; a tab from another window comes to the front
      const active = (g: Group) => (hit.group.id === groupId ? g.active : tabId);
      return { ...withGroup(s2, groupId, (g) => ({ ...g, tabs: placeAt(g.tabs, hit.tab, index), active: active(g) })), focus: groupId };
    });
  }, []);

  const moveTabToEdge = useCallback((tabId: string, zone: Exclude<Zone, 'center'>) => {
    setWs((s) => {
      const hit = findTab(s, tabId);
      if (!hit) return s;
      const s2 = removeTab(s, tabId);
      const g = newGroup([hit.tab], hit.group);
      if (!s2.root) return { ...s2, root: g, focus: g.id };
      const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
      const first = zone === 'left' || zone === 'top';
      return {
        ...s2,
        root: { type: 'split', id: uid('s'), dir, ratio: first ? 0.35 : 0.65, a: first ? g : s2.root, b: first ? s2.root : g },
        focus: g.id,
      };
    });
  }, []);

  const floatTab = useCallback((tabId: string) => {
    setWs((s) => {
      const hit = findTab(s, tabId);
      if (!hit) return s;
      const s2 = removeTab(s, tabId);
      const g = newGroup([hit.tab], hit.group);
      const z = Math.max(10, ...s2.floats.map((f) => f.z)) + 1;
      const n = s2.floats.length;
      return { ...s2, floats: [...s2.floats, { id: uid('w'), group: g, x: 120 + n * 28, y: 70 + n * 28, w: 480, h: 560, z }], focus: g.id };
    });
  }, []);

  const dockFloat = useCallback((floatId: string) => {
    setWs((s) => {
      const f = s.floats.find((x) => x.id === floatId);
      if (!f) return s;
      const floats = s.floats.filter((x) => x.id !== floatId);
      if (!s.root) return { ...s, floats, root: f.group, focus: f.group.id };
      return { ...s, floats, root: { type: 'split', id: uid('s'), dir: 'row', ratio: 0.6, a: s.root, b: f.group }, focus: f.group.id };
    });
  }, []);

  const updateFloat = useCallback(
    (floatId: string, patch: Partial<Pick<Float, 'x' | 'y' | 'w' | 'h'>>) =>
      setWs((s) => ({ ...s, floats: s.floats.map((f) => (f.id === floatId ? { ...f, ...patch } : f)) })),
    [],
  );
  const raiseFloat = useCallback(
    (floatId: string) =>
      setWs((s) => {
        const top = Math.max(10, ...s.floats.map((f) => f.z));
        const f = s.floats.find((x) => x.id === floatId);
        if (!f || f.z === top) return f && s.focus !== f.group.id ? { ...s, focus: f.group.id } : s;
        return { ...s, floats: s.floats.map((x) => (x.id === floatId ? { ...x, z: top + 1 } : x)), focus: f.group.id };
      }),
    [],
  );

  const setRatio = useCallback((splitId: string, ratio: number) => {
    const r = Math.min(0.85, Math.max(0.15, ratio));
    const walk = (n: Node): Node => (n.type === 'group' ? n : n.id === splitId ? { ...n, ratio: r } : { ...n, a: walk(n.a), b: walk(n.b) });
    setWs((s) => (s.root ? { ...s, root: walk(s.root) } : s));
  }, []);

  const splitGroup = useCallback((groupId: string, dir: 'right' | 'down') => {
    setWs((s) => {
      const from = allGroups(s).find((g) => g.id === groupId);
      if (!from) return s;
      // the new half keeps what was switched in the window it was split from (lib/windowUi.ts)
      const g = newGroup([{ id: uid('t'), kind: 'files', ref: '' }], from);
      // splitting a floating window docks the new half beside the tree
      if (!groupsOf(s.root).some((x) => x.id === groupId) && s.root)
        return { ...s, root: { type: 'split', id: uid('s'), dir: dir === 'right' ? 'row' : 'col', ratio: 0.5, a: s.root, b: g }, focus: g.id };
      return { ...splitAt(s, groupId, dir === 'right' ? 'right' : 'bottom', g), focus: g.id };
    });
  }, []);

  const newTab = useCallback((groupId?: string) => {
    setWs((s) => {
      const tab: Tab = { id: uid('t'), kind: 'home', ref: '' };
      const g = allGroups(s).find((x) => x.id === (groupId ?? s.focus)) ?? allGroups(s)[0];
      if (!g) {
        const made = newGroup([tab]);
        return { ...s, root: made, focus: made.id };
      }
      return { ...withGroup(s, g.id, (gg) => ({ ...gg, tabs: [...gg.tabs, tab], active: tab.id })), focus: g.id };
    });
  }, []);

  const showHome = useCallback((groupId?: string) => {
    setWs((s) => {
      const g = allGroups(s).find((x) => x.id === (groupId ?? s.focus)) ?? allGroups(s)[0];
      return g ? { ...withGroup(s, g.id, (gg) => ({ ...gg, active: HOME })), focus: g.id } : s;
    });
  }, []);

  const closeAll = useCallback(() => setWs({ root: null, floats: [], focus: null }), []);
  const setAnchor = useCallback((tabId: string, anchor: string) => {
    setWs((s) => {
      const hit = findTab(s, tabId);
      if (!hit || hit.tab.anchor === anchor) return s;
      return withGroup(s, hit.group.id, (g) => ({ ...g, tabs: g.tabs.map((t) => (t.id === tabId ? { ...t, anchor } : t)) }));
    });
  }, []);

  const setWindowUi = useCallback(
    (groupId: string, key: string, value: string) => {
      const before = uiRef.current[key] ?? '';
      update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [key]: value } } }));
      setWs((s) => {
        const all = allGroups(s);
        return all.reduce((x, g) => withGroup(x, g.id, (y) => ({ ...y, ui: windowUiAfter(y.ui, key, value, before, y.id === groupId, all.length) })), s);
      });
    },
    [update],
  );

  const value = useMemo(
    () => ({ ws, open, openAt, close, back, activate, focusGroup, moveTab, placeTab, moveTabToEdge, floatTab, dockFloat, updateFloat, raiseFloat, setRatio, splitGroup, newTab, showHome, closeAll, setAnchor, setWindowUi }),
    [ws, open, openAt, close, back, activate, focusGroup, moveTab, placeTab, moveTabToEdge, floatTab, dockFloat, updateFloat, raiseFloat, setRatio, splitGroup, newTab, showHome, closeAll, setAnchor, setWindowUi],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** like StoreStill (store.tsx), for the windows and tabs */
export function WorkspaceStill({ still, children }: { still: boolean; children: ReactNode }) {
  const now = useWorkspace();
  const kept = useRef(now);
  if (!still) kept.current = now;
  return <Ctx.Provider value={kept.current}>{children}</Ctx.Provider>;
}

export function useWorkspace() {
  const w = useContext(Ctx);
  if (!w) throw new Error('useWorkspace outside WorkspaceProvider');
  return w;
}
