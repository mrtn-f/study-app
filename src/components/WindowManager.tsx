/*
 * The Library workspace: tab groups in a split layout plus floating windows.
 *   - drag a tab within a tab bar (its own or another window's) to put it in that place
 *   - drag a tab onto a window below its tab bar: centre = add it there, an edge = split that window
 *   - drag a tab onto the thin strips at the workspace edges = dock it along the whole edge
 *   - drag a file from the navigator onto a window = open it there
 *   - window buttons: split right, split down (the new half shows the file explorer), float (window in window), dock back
 *   - tab bar: the home button (Library start page, tabs stay) left of the tabs, "+" (new tab) after them
 *   - floating windows: drag by the tab bar, resize from the corner
 */
import { resolveWiki } from '../lib/links';
import { TAB_SHOWN } from '../lib/onScreen';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { groupsOf, HOME, useWorkspace, WorkspaceStill, type Float, type Group, type Node, type Tab, type Zone } from '../workspace';
import { StoreStill, useStore } from '../store';
import { useNav } from '../nav';
import type { CardSource, Dataset } from '../types';
import { Icon, itemIcon } from './Icon';
import { NoteView } from '../views/NoteView';
import { NotebookView } from '../views/NotebookView';
import { PdfView } from '../views/PdfViewLazy';
import { ImageView } from '../views/ImageView';
import { Review } from './Review';
import { Quiz } from './Quiz';
import { DeckEditor } from './Workshop';
import { fileUrl } from '../lib/api';
import { deleteItem } from '../lib/actions';
import { confirmDialog } from './Confirm';
import { revealInNavigator } from '../lib/explorer';
import { dropIndex } from '../lib/tabOrder';
import { DocBar, DocTab } from './DocButtons';
import { FileExplorer } from './FileExplorer';
import { ReviewChip } from './ReviewStatus';
import { WindowUiCtx } from '../lib/windowUi';
import { NATIVE } from '../native/platform';
import { DocLinkCtx, linksSplit, roomForTwo, type OpenDoc } from '../lib/docLinks';
import { BarSlot } from './ToolBox';
import { Popover } from './FolderPicker';

const TAB_MIME = 'application/x-mystudy-tab';
export const ITEM_MIME = 'application/x-mystudy-item';

let draggingKind: 'tab' | 'item' | null = null;

/** the Library is the open page; while another one is, its documents stay laid out in the back (pages/Library.tsx) */
export const LibraryShown = createContext(true);

/** the Library start page, also shown inside windows (new tab, home button) */
const Home = createContext<ReactNode>(null);

export function tabTitle(t: Tab, d: Dataset): string {
  if (t.kind === 'home') return 'Library';
  if (t.kind === 'files') return 'Choose a file';
  if (t.kind === 'item') return d.items.find((i) => i.id === t.ref)?.title ?? 'Missing file';
  const deck = d.decks.find((k) => k.id === t.ref);
  if (t.kind === 'review') return deck ? `Review · ${deck.title}` : 'Review · all sets';
  if (t.kind === 'quiz') return `Quiz · ${deck?.title ?? 'set'}`;
  return deck?.title ?? 'Card set';
}

function tabIcon(t: Tab, d: Dataset) {
  if (t.kind === 'home') return 'home';
  if (t.kind === 'files') return 'folder';
  if (t.kind === 'item') return itemIcon(d.items.find((i) => i.id === t.ref)?.kind ?? 'file');
  return t.kind === 'quiz' ? 'quiz' : 'cards';
}

export { resolveWiki };

export const sourceAnchor = (s: CardSource) => (s.page ? `p${s.page}` : s.anchor);

export function WindowManager({ empty }: { empty: ReactNode }) {
  const w = useWorkspace();
  const { data, loaded } = useStore();
  const [dragging, setDragging] = useState(false);
  const page = useContext(LibraryShown);

  // a file moved to the Bin closes its tabs (Undo brings the file back, not the tab)
  useEffect(() => {
    if (!loaded) return;
    const ids = new Set(data.items.map((i) => i.id));
    const groups = [...groupsOf(w.ws.root), ...w.ws.floats.flatMap((f) => groupsOf(f.group))];
    for (const g of groups) for (const t of g.tabs) if (t.kind === 'item' && !ids.has(t.ref)) w.close(t.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.items, loaded]);

  useEffect(() => {
    const end = () => {
      draggingKind = null;
      setDragging(false);
    };
    const start = (e: globalThis.DragEvent) => {
      const types = e.dataTransfer?.types ?? [];
      if (types.includes(TAB_MIME) || types.includes(ITEM_MIME)) setDragging(true);
    };
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    return () => {
      window.removeEventListener('dragstart', start);
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
    };
  }, []);

  // drop tabs of deleted items
  useEffect(() => {
    const gone: string[] = [];
    const check = (g: Group) =>
      g.tabs.forEach((t) => {
        if ((t.kind === 'item' && !data.items.some((i) => i.id === t.ref)) || (t.kind !== 'item' && t.ref && t.kind !== 'review' && !data.decks.some((k) => k.id === t.ref)))
          gone.push(t.id);
      });
    const walk = (n: Node | null) => {
      if (!n) return;
      if (n.type === 'group') check(n);
      else {
        walk(n.a);
        walk(n.b);
      }
    };
    walk(w.ws.root);
    w.ws.floats.forEach((f) => check(f.group));
    if (data.items.length + data.decks.length > 0) gone.forEach((id) => w.close(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.items, data.decks]);

  const edgeDrop = (zone: Exclude<Zone, 'center'>) => (e: DragEvent) => {
    e.preventDefault();
    const tabId = e.dataTransfer.getData(TAB_MIME);
    const itemId = e.dataTransfer.getData(ITEM_MIME);
    if (tabId) w.moveTabToEdge(tabId, zone);
    else if (itemId) {
      w.open({ kind: 'item', ref: itemId }, 'new');
    }
    setDragging(false);
  };

  return (
    <div className={`wm ${dragging ? 'dragging' : ''}`}>
      <Home.Provider value={empty}>
      <div className="wm-tree">{w.ws.root ? <NodeView node={w.ws.root} /> : page && empty}</div>
      {dragging && w.ws.root && (
        <>
          {(['left', 'right', 'top', 'bottom'] as const).map((z) => (
            <div key={z} className={`wm-edge ${z}`} onDragOver={(e) => e.preventDefault()} onDrop={edgeDrop(z)}>
              <span />
            </div>
          ))}
        </>
      )}
      {w.ws.floats.map((f) => (
        <FloatWindow key={f.id} f={f} />
      ))}
      </Home.Provider>
    </div>
  );
}

function NodeView({ node }: { node: Node }) {
  if (node.type === 'group') return <GroupView group={node} />;
  return <SplitView split={node} />;
}

function SplitView({ split }: { split: Extract<Node, { type: 'split' }> }) {
  const { setRatio } = useWorkspace();
  const box = useRef<HTMLDivElement>(null);
  const drag = (e: RPointerEvent) => {
    e.preventDefault();
    const r = box.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const ratio = split.dir === 'row' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
      setRatio(split.id, ratio);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div ref={box} className={`wm-split ${split.dir}`}>
      <div className="wm-pane" style={{ flexBasis: `${split.ratio * 100}%` }}>
        <NodeView node={split.a} />
      </div>
      <div className="wm-divider" onPointerDown={drag} onDoubleClick={() => setRatio(split.id, 0.5)} />
      <div className="wm-pane" style={{ flexBasis: `${(1 - split.ratio) * 100}%` }}>
        <NodeView node={split.b} />
      </div>
    </div>
  );
}

/** iPhone: the open tab as a button; a tap lists every tab of the window (open one, close some) */
export function TabPicker({ group, active }: { group: Group; active?: Tab }) {
  const w = useWorkspace();
  const { data } = useStore();
  const [at, setAt] = useState<DOMRect | null>(null);
  const n = group.tabs.length;
  useEffect(() => {
    if (!n) setAt(null);
  }, [n]);
  const title = active ? tabTitle(active, data) : 'Library';
  return (
    <>
      <button
        className={`wm-pick ${at ? 'open' : ''}`}
        data-pop-toggle
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`${title}, ${n} open ${n === 1 ? 'tab' : 'tabs'}`}
        disabled={!n}
        onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}
      >
        <Icon name={active ? tabIcon(active, data) : 'home'} size={16} />
        <span className="wm-tab-title">{title}</span>
        {n > 1 && <span className="wm-pick-n">{n}</span>}
        <Icon name="chevronDown" size={14} stroke={2} />
      </button>
      {at && (
        <Popover at={at} width={Math.min(330, window.innerWidth - 24)} onClose={() => setAt(null)}>
          <div className="wm-pickmenu" role="menu" aria-label="Open tabs">
            {group.tabs.map((t) => (
              <div key={t.id} className={`wm-pickrow ${t.id === active?.id ? 'on' : ''}`}>
                <button
                  role="menuitemradio"
                  aria-checked={t.id === active?.id}
                  onClick={() => {
                    setAt(null);
                    w.activate(group.id, t.id);
                    if (t.kind === 'item') revealInNavigator(t.ref);
                  }}
                >
                  <Icon name={tabIcon(t, data)} size={18} />
                  <span>{tabTitle(t, data)}</span>
                </button>
                <button className="wm-pick-x" aria-label={`Close ${tabTitle(t, data)}`} onClick={() => w.close(t.id)}>
                  <Icon name="x" size={14} stroke={2.2} />
                </button>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

function GroupView({ group, float }: { group: Group; float?: Float }) {
  const w = useWorkspace();
  const { data } = useStore();
  const [zone, setZone] = useState<Zone | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const focused = w.ws.focus === group.id;
  // what is switched in this window stays in this window (lib/windowUi.ts)
  const { setWindowUi } = w;
  const own = useMemo(() => ({ ui: group.ui, set: (k: string, v: string) => setWindowUi(group.id, k, v) }), [group.ui, group.id, setWindowUi]);
  const home = useContext(Home);
  const page = useContext(LibraryShown);
  const atHome = group.active === HOME;
  const active = atHome ? undefined : (group.tabs.find((t) => t.id === group.active) ?? group.tabs[0]);
  const doc = active?.kind === 'item' ? data.items.find((i) => i.id === active.ref) : undefined;

  /* iPad, iPhone: the document's own buttons are in this row too (ViewBar); a notebook's pens keep a row of their own */
  const phone = document.documentElement.dataset.device === 'phone';
  const sharesRow = (d?: { kind: string }) => NATIVE && !!d && (phone || d.kind !== 'notebook');
  const oneRow = sharesRow(doc);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const splits = (
    <>
      <button className="wm-act" title="Split right" aria-label="Split right" onClick={() => w.splitGroup(group.id, 'right')}>
        <Icon name="splitRight" size={15} />
      </button>
      <button className="wm-act" title="Split down" aria-label="Split down" onClick={() => w.splitGroup(group.id, 'down')}>
        <Icon name="splitDown" size={15} />
      </button>
    </>
  );
  const floatBtn = active && (
    <button className="wm-act" title="Float (window in window)" aria-label="Float" onClick={() => w.floatTab(active.id)}>
      <Icon name="float" size={15} />
    </button>
  );
  // one window at a time on the iPhone
  const inBox = !phone && (
    <>
      {splits}
      {!float && floatBtn}
    </>
  );

  const docOf = (t: Tab) => {
    const item = t.kind === 'item' ? data.items.find((i) => i.id === t.ref) : undefined;
    return item ? { item, tabId: t.id } : null;
  };

  const zoneAt = (e: DragEvent): Zone => {
    if (float) return 'center';
    const r = body.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const m = 0.24;
    if (x < m) return 'left';
    if (x > 1 - m) return 'right';
    if (y < m) return 'top';
    if (y > 1 - m) return 'bottom';
    return 'center';
  };
  const over = (e: DragEvent) => {
    if (!draggingKind && !e.dataTransfer.types.includes(TAB_MIME) && !e.dataTransfer.types.includes(ITEM_MIME)) return;
    e.preventDefault();
    const z = zoneAt(e);
    if (z !== zone) setZone(z);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    const z = zoneAt(e);
    setZone(null);
    const tabId = e.dataTransfer.getData(TAB_MIME);
    const itemId = e.dataTransfer.getData(ITEM_MIME);
    if (tabId) w.moveTab(tabId, group.id, z);
    else if (itemId) w.openAt({ kind: 'item', ref: itemId }, group.id, z);
  };

  /* the tab bar is for order only: splitting happens when a tab is dropped on the window below it */
  const list = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<number | null>(null);
  // the open one is in sight, however narrow the row is
  useEffect(() => {
    const l = NATIVE && list.current;
    if (!l) return;
    let first = true;
    const show = () => {
      const on = l.querySelector<HTMLElement>('.wm-tab.on');
      if (!on) return;
      const by = on.getBoundingClientRect().left - l.getBoundingClientRect().left;
      if (by < -1 || by + on.offsetWidth > l.clientWidth + 1) l.scrollBy({ left: by, behavior: first ? 'smooth' : 'auto' });
      first = false;
    };
    show();
    // the document's buttons take their part of the row a moment later
    const ro = new ResizeObserver(show);
    ro.observe(l);
    return () => ro.disconnect();
  }, [active?.id, group.tabs.length]);
  const indexAt = (x: number) => dropIndex(Array.from(list.current?.querySelectorAll('.wm-tab') ?? [], (el) => el.getBoundingClientRect()), x);
  const barOver = (e: DragEvent) => {
    const tab = e.dataTransfer.types.includes(TAB_MIME);
    if (!tab && !e.dataTransfer.types.includes(ITEM_MIME)) return;
    e.preventDefault();
    setZone(null);
    setMark(tab ? indexAt(e.clientX) : null);
  };
  const barDrop = (e: DragEvent) => {
    e.preventDefault();
    setMark(null);
    const tabId = e.dataTransfer.getData(TAB_MIME);
    const itemId = e.dataTransfer.getData(ITEM_MIME);
    if (tabId) w.placeTab(tabId, group.id, indexAt(e.clientX));
    else if (itemId) w.openAt({ kind: 'item', ref: itemId }, group.id, 'center');
  };

  return (
    <div className={`wm-group ${focused ? 'focused' : ''} ${float ? 'floating' : ''}`} onPointerDownCapture={() => (float ? w.raiseFloat(float.id) : w.focusGroup(group.id))}>
      <div
        className="wm-tabs"
        onPointerDown={float ? (e) => startMove(e, float, w.updateFloat) : undefined}
        onDragOver={barOver}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as globalThis.Node) && setMark(null)}
        onDrop={barDrop}
        onDragEnd={() => setMark(null)}
      >
        <button
          className="wm-act wm-back"
          title="Close this file and go to the Library start page"
          aria-label="Back to the Library start page"
          disabled={!active || active.kind === 'home' || active.kind === 'files'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => active && w.back(active.id)}
        >
          <Icon name="arrowLeft" size={15} />
        </button>
        <button className={`wm-act wm-home ${atHome ? 'on' : ''}`} title="Library start page (your tabs stay)" aria-label="Library start page" aria-pressed={atHome} onClick={() => w.showHome(group.id)}>
          <Icon name="home" size={15} />
        </button>
        {phone ? (
          <TabPicker group={group} active={active} />
        ) : (
          <div className="wm-tablist" role="tablist" ref={list}>
            {group.tabs.map((t, i) => (
              <div
                key={t.id}
                role="tab"
                aria-selected={t.id === active?.id}
                className={`wm-tab ${t.id === active?.id ? 'on' : ''} ${mark === i ? 'ins-before' : ''} ${mark === group.tabs.length && i === group.tabs.length - 1 ? 'ins-after' : ''}`}
                draggable
                onDragStart={(e) => {
                  draggingKind = 'tab';
                  e.dataTransfer.setData(TAB_MIME, t.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => {
                  w.activate(group.id, t.id);
                  // show the file in the navigator (its folders fold open)
                  if (t.kind === 'item') revealInNavigator(t.ref);
                }}
                onAuxClick={(e) => e.button === 1 && w.close(t.id)}
                title={tabTitle(t, data)}
              >
                <Icon name={tabIcon(t, data)} size={14} />
                <span className="wm-tab-title">{tabTitle(t, data)}</span>
                <button
                  className="wm-tab-x"
                  aria-label="Close tab"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    w.close(t.id);
                  }}
                >
                  <Icon name="x" size={12} stroke={2.2} />
                </button>
              </div>
            ))}
            <button className="wm-act wm-new" title="New tab" aria-label="New tab" onPointerDown={(e) => e.stopPropagation()} onClick={() => w.newTab(group.id)}>
              <Icon name="plus" size={15} />
            </button>
          </div>
        )}
        {oneRow && <div className="wm-tools" ref={setSlot} />}
        <div className="wm-actions" onPointerDown={(e) => e.stopPropagation()}>
              {/* a page has the chip in its own bar */}
              {!oneRow && doc && doc.kind !== 'note' && <ReviewChip item={doc} />}
              {!oneRow && splits}
              {float ? (
                <button className="wm-act" title="Dock into the layout" aria-label="Dock" onClick={() => w.dockFloat(float.id)}>
                  <Icon name="dock" size={15} />
                </button>
              ) : (
                !oneRow && floatBtn
              )}
              {float && (
                <button className="wm-act" title="Close window" aria-label="Close window" onClick={() => group.tabs.forEach((t) => w.close(t.id))}>
                  <Icon name="x" size={15} />
                </button>
              )}
        </div>
      </div>
      <div className="wm-body" ref={body} onDragOver={over} onDragLeave={() => setZone(null)} onDrop={drop}>
        {group.tabs.map((t) => (
          <div key={t.id} className="wm-content" data-ref={t.ref} hidden={t.id !== active?.id}>
            {(page || t.kind === 'item') && <TabStill active={page && t.id === active?.id}>
              <WindowUiCtx.Provider value={own}>
                <DocTab.Provider value={docOf(t)}>
                  <BarSlot.Provider value={sharesRow(docOf(t)?.item) ? { el: t.id === active?.id ? slot : null, window: inBox } : null}>
                    <TabContent tab={t} active={page && t.id === active?.id} narrow={!!float} />
                  </BarSlot.Provider>
                </DocTab.Provider>
              </WindowUiCtx.Provider>
            </TabStill>}
          </div>
        ))}
        {atHome && page && <div className="wm-content">{home}</div>}
        {zone && <div className={`wm-drop ${zone}`} />}
      </div>
    </div>
  );
}

/**
 * A tab behind another one costs nothing: it is built when it is shown for the first time, and while hidden it stays as it
 * was (drawn once more as it goes to the back, so it can save where you left off; up to date again as it comes forward).
 * Before, opening the Library built every open document, and each word typed drew all of them again.
 */
function TabStill({ active, children }: { active: boolean; children: ReactNode }) {
  const kept = useRef<{ active: boolean; el: ReactNode }>({ active, el: active ? children : null });
  const k = kept.current;
  useEffect(() => void window.dispatchEvent(new Event(TAB_SHOWN)), [active]);
  if (active || k.active) kept.current = { active, el: active || k.el ? children : null };
  return (
    <StoreStill still={!active}>
      <WorkspaceStill still={!active}>{kept.current.el}</WorkspaceStill>
    </StoreStill>
  );
}

function startMove(e: RPointerEvent, f: Float, updateFloat: (id: string, p: Partial<Float>) => void) {
  if ((e.target as HTMLElement).closest('.wm-tab-x,.wm-act')) return;
  const sx = e.clientX;
  const sy = e.clientY;
  const { x, y } = f;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
    if (!moved && (e.target as HTMLElement).closest('.wm-tab')) return; // let tabs be dragged with HTML5 dnd
    moved = true;
    updateFloat(f.id, { x: Math.max(0, x + ev.clientX - sx), y: Math.max(0, y + ev.clientY - sy) });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function FloatWindow({ f }: { f: Float }) {
  const { updateFloat } = useWorkspace();
  const resize = (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const { w, h } = f;
    const move = (ev: PointerEvent) => updateFloat(f.id, { w: Math.max(300, w + ev.clientX - sx), h: Math.max(220, h + ev.clientY - sy) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className="wm-float" style={{ left: f.x, top: f.y, width: f.w, height: f.h, zIndex: f.z }}>
      <GroupView group={f.group} float={f} />
      <div className="wm-resize" onPointerDown={resize} />
    </div>
  );
}

function TabContent(p: { tab: Tab; active: boolean; narrow: boolean }) {
  const { data } = useStore();
  const w = useWorkspace();
  const openDoc = useRef<OpenDoc>(() => {});
  openDoc.current = (id, anchor) => {
    // a link to another document opens beside this one (Settings → Notes); a card's always does
    const where = p.tab.kind !== 'item' ? 'right' : id !== p.tab.ref && linksSplit(data.settings.ui) && roomForTwo() ? 'beside' : 'focus';
    w.open({ kind: 'item', ref: id, anchor }, where);
  };
  const [stable] = useState<OpenDoc>(() => (id: string, anchor?: string) => openDoc.current(id, anchor));
  return (
    <DocLinkCtx.Provider value={stable}>
      <TabBody {...p} openDoc={stable} />
    </DocLinkCtx.Provider>
  );
}

function TabBody({ tab, active, narrow, openDoc }: { tab: Tab; active: boolean; narrow: boolean; openDoc: OpenDoc }) {
  const { data, update } = useStore();
  const w = useWorkspace();
  const { openWorkshop } = useNav();

  const onSource = (s: CardSource) => s.itemId && w.open({ kind: 'item', ref: s.itemId, anchor: sourceAnchor(s) }, 'right');
  const onWiki = (target: string, fromItemId?: string) => {
    const r = resolveWiki(data, target, fromItemId);
    if (r) openDoc(r.itemId, r.anchor);
  };

  if (tab.kind === 'home') return <Home.Consumer>{(home) => home}</Home.Consumer>;
  if (tab.kind === 'files')
    return (
      <div className="lib-home lib-picker">
        <FileExplorer />
      </div>
    );
  if (tab.kind === 'review') return <Review keep={tab.id} deckId={tab.ref} embedded onSource={onSource} onWiki={onWiki} onClose={() => w.close(tab.id)} />;
  if (tab.kind === 'quiz') return <Quiz deckId={tab.ref} embedded onSource={onSource} onWiki={onWiki} onClose={() => w.close(tab.id)} />;
  if (tab.kind === 'deck')
    return (
      <div className="tab-scroll">
        <DeckEditor deckId={tab.ref} embedded onOpenWorkshop={() => openWorkshop({ deckId: tab.ref })} onSource={onSource} />
      </div>
    );
  const item = data.items.find((i) => i.id === tab.ref);
  if (!item) return <div className="view-empty">This file was deleted.</div>;
  if (item.kind === 'note')
    return (
      <NoteView
        item={item}
        anchor={tab.anchor}
        nonce={tab.nonce}
        onWiki={onWiki}
        narrow={narrow}
        active={active}
        extra={
          <button className="tb-btn" title="Move to the Bin" aria-label="Delete page" onClick={async () => {
            if (await confirmDialog({ title: `Delete “${item.title}”?`, body: 'It moves to the Bin, where it stays for 14 days.', ok: 'Delete', danger: true })) deleteItem(update, item.id, item.title);
          }}>
            <Icon name="trash" size={15} />
          </button>
        }
      />
    );
  if (item.kind === 'pdf') return <PdfView item={item} anchor={tab.anchor} nonce={tab.nonce} active={active} />;
  if (item.kind === 'notebook') return <NotebookView item={item} active={active} />;
  if (item.kind === 'image') return <ImageView key={item.id} item={item} />;
  return (
    <div className="file-view">
      <DocBar />
      <div className="view-empty">
        <Icon name="file" size={40} />
        <p>{item.title}</p>
        <a className="btn" href={fileUrl(item.fileId ?? '', item.mime)} download={item.title}>
          Download
        </a>
      </div>
    </div>
  );
}
