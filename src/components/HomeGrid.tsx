/*
 * Own start screens on Home: <HomeGrid/> places the widgets (HomeWidgets.tsx) by lib/homeGrid.ts, <HomeTray/> is the bar
 * at the bottom while arranging, with <ProfileTabs/> to switch between the screens. While arranging, everything that is added
 * (frame, ⋯, corner) lies outside or over a box and takes no room, so the content stays exactly as it is otherwise.
 * Changes are kept in `useHomeEdit` until Done; leaving the page saves them too, Cancel drops them.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type MouseEvent, type MutableRefObject, type PointerEvent as Ptr } from 'react';
import type { CalendarToday } from '../lib/api';
import { useStore } from '../store';
import { HOMES, type HomeStyle } from '../lib/home';
import {
  activeProfile, addWidget, colsFor, DESIGNS, dropProfile, dropWidget, fitted, freeName, GAP, GROUPS, layoutOf, LOOKS, MAX_PROFILES, moveWidget, NAME_LENGTH, newProfile, newWidget, pickProfile, place, PROFILE, PRESETS, presetLayout, profilesOf, refit,
  leastOf, MINI_W, resizeWidget, ROW, rowsOf, saveProfile, setLayout, sizeOf, sizesFor, TYPES, WIDGETS, type Cols, type DesignOf, type Profile, type Widget, type WidgetGroup, type WidgetType,
} from '../lib/homeGrid';
import { homeBus } from '../lib/homeBus';
import { uid } from '../lib/ids';
import { folderPath } from '../lib/quizzes';
import { confirmDialog } from './Confirm';
import { ContextMenu, Popover } from './FolderPicker';
import { HomeCtx, useBox, WidgetBody } from './HomeWidgets';
import { Icon } from './Icon';
import { WhenSeen } from './PagePreview';
import { toast } from './Toast';
import '../styles/homeGrid.css';

interface Editing {
  profile: Profile;
  past: Profile[];
  isNew: boolean;
  /** made with +: kept even when nothing was changed. Otherwise a new one is only the fixed page, until something changes */
  asked?: boolean;
  /** there are five already: the fixed page can be looked at, not changed */
  full?: boolean;
  /** changes with the same key in a row (typing) are one step back */
  key?: string;
}
interface GridApi {
  cols: Cols;
  add: (t: WidgetType, design?: string) => void;
  grab: (e: PointerEvent, t: WidgetType, design?: string) => void;
  /** the last press ended as a drag, so its click adds nothing */
  dragged: () => boolean;
}
export interface HomeEdit {
  editing: Editing | null;
  start: (from?: Profile) => void;
  /** keep what was changed and go on with another screen: '' = the fixed page, 'new' = one more */
  go: (to: string) => void;
  change: (p: Profile, key?: string) => void;
  undo: () => void;
  cancel: () => void;
  done: () => void;
  grid: MutableRefObject<GridApi | null>;
}

export function useHomeEdit(style: HomeStyle, preview?: boolean): HomeEdit {
  const { data, update } = useStore();
  const [editing, setEditing] = useState<Editing | null>(null);
  const now = useRef<Editing | null>(null);
  const grid = useRef<GridApi | null>(null);
  const set = useCallback((e: Editing | null) => ((now.current = e), setEditing(e)), []);
  const settings = data.settings;

  const start = (from?: Profile) => {
    const own = from ?? activeProfile(settings.ui);
    if (own && profilesOf(settings.ui).some((p) => p.id === own.id)) return set({ profile: own, past: [], isNew: false });
    const full = profilesOf(settings.ui).length >= MAX_PROFILES;
    if (own) return full ? toast(FULL) : set({ profile: own, past: [], isNew: true, asked: true });
    set({ profile: asOnPage(newProfile(settings, style)), past: [], isNew: true, full });
  };
  const kept = (e: Editing | null) => !!e && (!e.isNew || !!e.asked || e.past.length > 0);
  const change = useCallback((p: Profile, key?: string) => {
    const e = now.current;
    if (e?.full) return void toast(FULL);
    if (e) set({ ...e, profile: p, key, past: key && key === e.key ? e.past : [...e.past.slice(-60), e.profile] });
  }, [set]);
  const undo = useCallback(() => {
    const e = now.current;
    if (e?.past.length) set({ ...e, key: undefined, profile: e.past[e.past.length - 1], past: e.past.slice(0, -1) });
  }, [set]);
  const cancel = () => set(null);
  const save = useRef(() => {});
  save.current = () => {
    const e = now.current;
    now.current = null;
    if (e && kept(e)) update((d) => ({ ...d, settings: saveProfile(d.settings, e.profile) }));
  };
  const done = () => (save.current(), setEditing(null));
  useEffect(() => () => {
    // another page was opened in between: what was arranged stays
    if (now.current?.past.length) save.current();
  }, []);

  // the page that is left is saved and the next one drawn first, then arranging goes on with it, all before the screen shows it
  const next = useRef<string | null>(null);
  const go = (to: string) => {
    save.current();
    if (to !== 'new') update((d) => ({ ...d, settings: pickProfile(d.settings, to) }));
    next.current = to;
    set(null);
  };
  useLayoutEffect(() => {
    const to = next.current;
    if (to === null || editing) return;
    next.current = null;
    if (to === 'new') start(newProfile(settings, 'mix'));
    else start(profilesOf(settings.ui).find((p) => p.id === to));
  });

  const active = !!editing;
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || (e.target as Element).closest?.('input, textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      undo();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active, undo]);

  // ⌘K: "Customize the start screen", "New start screen"
  const ask = useRef(start);
  ask.current = start;
  const isNew = useRef(() => {});
  isNew.current = () => start(newProfile(settings, 'mix'));
  useEffect(() => (preview ? undefined : homeBus.listen((what) => !now.current && (what === 'new' ? isNew.current() : ask.current()))), [preview]);
  return { editing, start, go, change, undo, cancel, done, grid };
}

const FULL = `You have ${MAX_PROFILES} own start screens. Delete one to make a new one.`;
/** heights of the fixed page's parts, marked with data-part */
function asOnPage(p: Profile): Profile {
  const page = document.querySelector('.stage .start .hm-in') ?? document.querySelector('.start .hm-in');
  if (!page) return p;
  const px: Partial<Record<WidgetType, number>> = {};
  for (const el of page.querySelectorAll<HTMLElement>('[data-part]')) px[el.dataset.part as WidgetType] = el.offsetHeight;
  // the previews keep their size: the widget puts its heading and the names around them
  const sheet = page.querySelector<HTMLElement>('.hm-pages .hm-sheet');
  if (sheet) px.pages = sheet.offsetHeight + 102;
  const s = getComputedStyle(page);
  return fitted(p, colsFor(page.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)), px);
}

export const CustomizeButton = ({ edit, own }: { edit: HomeEdit; own?: Profile }) =>
  edit.editing ? (
    <button className="btn primary" onClick={edit.done}>
      <Icon name="check" size={15} /> Done
    </button>
  ) : (
    <button className="btn hg-open" onClick={() => edit.start(own)} title={own ? 'Arrange this start screen' : 'Make your own start screen from this one'}>
      <Icon name="edit" size={15} /> Customize
    </button>
  );

/** the fixed page and the own screens, in the bar: one click goes on with another one, what was changed is kept */
function ProfileTabs({ style, edit }: { style: HomeStyle; edit: HomeEdit }) {
  const { data, update } = useStore();
  const [menu, setMenu] = useState<{ x: number; y: number; p: Profile } | null>(null);
  const saved = profilesOf(data.settings.ui);
  const e = edit.editing!;
  const fixed = isFixed(e);
  const all = fixed ? saved : e.isNew ? [...saved, e.profile] : saved.map((p) => (p.id === e.profile.id ? e.profile : p));
  const on = fixed ? '' : e.profile.id;
  const tab = (id: string, name: string, p?: Profile) => (
    <button
      key={id}
      role="radio"
      aria-checked={on === id}
      className={on === id ? 'on' : ''}
      onClick={() => on !== id && edit.go(id)}
      onContextMenu={p && on !== id ? (ev) => (ev.preventDefault(), setMenu({ x: ev.clientX, y: ev.clientY, p })) : undefined}
    >
      {name}
    </button>
  );
  return (
    <div className="hg-tabs">
      <div className="seg-pick" role="radiogroup" aria-label="Start screen">
        {tab('', HOMES.find((h) => h.id === style)!.name)}
        {all.map((p) => tab(p.id, p.name || 'My screen', p))}
      </div>
      {all.length < MAX_PROFILES && (
        <button className="icon-btn" onClick={() => edit.go('new')} aria-label="New start screen" title="New start screen">
          <Icon name="plus" size={16} />
        </button>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(all.length >= MAX_PROFILES ? [] : [{ label: 'Duplicate', icon: 'copy', run: () => update((d) => ({ ...d, settings: pickProfile(saveProfile(d.settings, { ...menu.p, id: uid('h'), name: freeName(profilesOf(d.settings.ui), menu.p.name.slice(0, NAME_LENGTH - 2)) }), d.settings.ui[PROFILE] ?? '') })) }]),
            { label: 'Delete', icon: 'trash', danger: true, run: () => void askDelete(menu.p).then((yes) => yes && update((d) => ({ ...d, settings: dropProfile(d.settings, menu.p.id) }))) },
          ]}
        />
      )}
    </div>
  );
}
const isFixed = (e: Editing) => e.isNew && !e.asked && !e.past.length;
const askDelete = (p: Profile) => confirmDialog({ title: `Delete the start screen “${p.name}”?`, body: 'Only the arrangement goes. Your files, cards and notes stay.', ok: 'Delete', danger: true });

/* ------------------------------------------------------------------ the grid */

// a box's content is drawn again only when it is about something else, not while it is moved
const Inside = memo(({ w }: { w: Widget }) => <WidgetBody w={w} />, (a, b) => a.w.id === b.w.id && a.w.opt === b.w.opt);

interface Live {
  id: string;
  /** null = not over the grid (dragged out of the tray) */
  list: Widget[] | null;
  rect: { left: number; top: number; width: number; height: number };
  fresh?: Widget;
}

export function HomeGrid({ profile, now, cal, preview, edit }: { profile: Profile; now: number; cal: CalendarToday | null; preview?: boolean; edit: HomeEdit }) {
  const { data, update } = useStore();
  const [ref, { w: width }] = useBox<HTMLDivElement>();
  const cols = colsFor(width);
  const colW = (width - GAP * (cols - 1)) / cols;
  const on = !!edit.editing && !preview;
  const list = useMemo(() => layoutOf(profile, cols), [profile, cols]);
  const [live, setLive] = useState<Live | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const shown = live ? (live.list ?? [...list.filter((w) => w.id !== live.id), ...(live.fresh ? [live.fresh] : [])]) : list;
  const ctx = useMemo(() => ({ now, cal, preview }), [now, cal, preview]);

  const rect = (w: Pick<Widget, 'x' | 'y' | 'w' | 'h'>) => ({ left: w.x * (colW + GAP), top: w.y * (ROW + GAP), width: w.w * colW + (w.w - 1) * GAP, height: w.h * ROW + (w.h - 1) * GAP });
  /** kept until Done while arranging, saved at once from the menu of a right click */
  const put = (next: Widget[], key?: string) => {
    const p = setLayout(profile, cols, next);
    if (on) edit.change(p, key);
    else update((d) => ({ ...d, settings: saveProfile(d.settings, p) }));
  };
  const latest = useRef({ list, rect, put, cols, colW });
  latest.current = { list, rect, put, cols, colW };

  /** a finger has started to drag: the page must not scroll with it */
  const held = useRef(false);
  useEffect(() => {
    if (!on) return;
    const stop = (e: TouchEvent) => held.current && e.cancelable && e.preventDefault();
    const page = ref.current?.closest('.start') as HTMLElement | null;
    page?.addEventListener('touchmove', stop, { passive: false });
    return () => page?.removeEventListener('touchmove', stop);
  }, [on, ref]);
  const dragged = useRef(false);
  const end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);

  const drag = (from: PointerEvent, w: Widget, mode: 'move' | 'size', fresh?: boolean) => {
    const el = ref.current!;
    const page = el.closest('.start') as HTMLElement;
    const { list: base, rect, cols, colW } = latest.current;
    const r0 = rect(w);
    const g0 = el.getBoundingClientRect();
    const scroll0 = page.scrollTop;
    const grip = fresh ? { x: r0.width / 2, y: 26 } : { x: from.clientX - g0.left - r0.left, y: from.clientY - g0.top - r0.top };
    const at = { x: from.clientX, y: from.clientY };
    const all = fresh ? [...base, w] : base;
    let result: Widget[] | null = null;
    let frame = 0;
    held.current = true;
    dragged.current = true;
    const step = () => {
      const g = el.getBoundingClientRect();
      const view = page.getBoundingClientRect();
      const floor = page.querySelector('.hm-tray')?.getBoundingClientRect().top ?? view.bottom;
      let box = r0;
      if (mode === 'size') {
        // the box stops under the mouse where the widget can't get smaller or wider
        const [mw, mh] = leastOf(w.t, cols);
        const least = rect({ ...w, w: mw, h: mh });
        const most = rect({ ...w, w: cols - w.x });
        box = { ...r0, width: Math.min(most.width, Math.max(least.width, r0.width + at.x - from.clientX)), height: Math.max(least.height, r0.height + at.y - from.clientY + page.scrollTop - scroll0) };
        result = resizeWidget(all, w.id, Math.min(cols - w.x, Math.round((box.width + GAP) / (colW + GAP))), Math.round((box.height + GAP) / (ROW + GAP)), cols);
      } else {
        box = { ...r0, left: at.x - g.left - grip.x, top: at.y - g.top - grip.y };
        result = fresh && at.y > floor ? null : moveWidget(all, w.id, Math.round(box.left / (colW + GAP)), Math.round(box.top / (ROW + GAP)), cols);
      }
      setLive({ id: w.id, list: result, rect: box, ...(fresh ? { fresh: w } : {}) });
      if (result) {
        const by = at.y > floor - 46 ? 9 : at.y < view.top + 46 ? -9 : 0;
        if (by) page.scrollTop += by;
      }
      frame = requestAnimationFrame(step);
    };
    const move = (e: PointerEvent) => e.pointerId === from.pointerId && ((at.x = e.clientX), (at.y = e.clientY));
    const finish = (keep: boolean) => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', esc, true);
      end.current = null;
      held.current = false;
      setLive(null);
      if (keep && result) latest.current.put(result);
    };
    const up = (e: PointerEvent) => e.pointerId === from.pointerId && finish(true);
    const stop = () => finish(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), finish(false));
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', esc, true);
    end.current = stop;
    step();
  };
  /** a mouse drags at once, a finger after a short hold, so the page can still be scrolled */
  const grab = (e: PointerEvent, w: Widget, mode: 'move' | 'size', fresh?: boolean, sideways?: boolean) => {
    if (end.current) return;
    const touch = e.pointerType === 'touch';
    if (!fresh && (!touch || mode === 'size')) return drag(e, w, mode);
    let timer = 0;
    const off = () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', off);
      window.removeEventListener('pointercancel', off);
    };
    const begin = (p: PointerEvent) => (off(), drag(p, w, mode, fresh));
    const move = (p: PointerEvent) => {
      const far = Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY);
      if (touch ? far > 9 : far > 6) touch ? off() : begin(p);
    };
    if (touch) timer = window.setTimeout(() => (navigator.vibrate?.(8), begin(e)), sideways ? 220 : 190);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', off);
    window.addEventListener('pointercancel', off);
  };
  edit.grid.current = preview
    ? edit.grid.current
    : {
        cols,
        add: (t, opt) => {
          const w = newWidget(t, cols, opt ? { opt } : {});
          const next = addWidget(list, w, cols);
          put(next);
          requestAnimationFrame(() => ref.current?.querySelector(`[data-w="${w.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
        },
        dragged: () => dragged.current,
        grab: (e, t, opt) => {
          dragged.current = false;
          const w = newWidget(t, cols, opt ? { opt } : {});
          grab(e, place([], { ...w, y: 0 }, cols), 'move', true, true);
        },
      };

  const key = (e: Key, w: Widget) => {
    if (!on || e.target !== e.currentTarget) return;
    if (e.key === 'Backspace' || e.key === 'Delete') return e.preventDefault(), put(dropWidget(list, w.id));
    if (e.key === 'Enter') {
      const r = e.currentTarget.getBoundingClientRect();
      return setMenu({ id: w.id, x: r.left + 20, y: r.top + 20 });
    }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (e.shiftKey) return put(resizeWidget(list, w.id, w.w + d[0], w.h + d[1], cols));
    // down means past the neighbour below, or nothing would change
    const below = d[1] > 0 ? Math.min(...list.filter((o) => o.id !== w.id && o.y >= w.y + w.h && o.x < w.x + w.w && w.x < o.x + o.w).map((o) => o.y + 1)) : 0;
    put(moveWidget(list, w.id, w.x + d[0], d[1] > 0 ? (Number.isFinite(below) ? below : w.y) : w.y + d[1], cols));
  };

  const ghost = live?.list?.find((w) => w.id === live.id);
  const open = menu && list.find((w) => w.id === menu.id);
  return (
    <HomeCtx.Provider value={ctx}>
      <div className={`hg ${on ? 'on' : ''} ${live ? 'busy' : ''}`} ref={ref} data-cols={cols} style={{ height: Math.max(0, rowsOf(shown) * (ROW + GAP) - GAP) }}>
        {ghost && <div className="hg-ghost" style={rect(ghost)} />}
        {width > 0 &&
          // in the order they were made, so moving one never moves its element (a video or a text field would start over)
          [...shown].sort((a, b) => (a.id < b.id ? -1 : 1)).map((w) => {
            const moving = live?.id === w.id;
            return (
              <div
                key={w.id}
                data-w={w.id}
                data-t={w.t}
                className={`hw ${w.look} ${w.h <= 2 ? 'flat' : ''} ${w.w === cols ? 'wide' : ''} ${w.x ? 'in' : ''} ${moving ? 'moving' : ''}`}
                style={moving ? live.rect : rect(w)}
                role="group"
                aria-label={WIDGETS[w.t].name}
                tabIndex={on ? 0 : undefined}
                onKeyDown={(e) => key(e, w)}
                onPointerDown={on ? (e: Ptr) => {
                  const t = e.target as Element;
                  if (e.button || t.closest('.hw-more')) return;
                  setMenu(null);
                  grab(e.nativeEvent, w, t.closest('.hw-size') ? 'size' : 'move');
                } : undefined}
                onContextMenu={preview ? undefined : (e: MouseEvent) => {
                  if ((e.target as Element).closest('textarea, input')) return;
                  e.preventDefault();
                  setMenu({ id: w.id, x: e.clientX, y: e.clientY });
                }}
              >
                <section className={`hw-in ${w.look === 'card' ? 'xp-card' : ''}`} {...(on ? ({ inert: '' } as object) : {})}>
                  <Inside w={w} />
                </section>
                {on && (
                  <>
                    <button className="hw-more" data-pop-toggle aria-label={`Options of ${WIDGETS[w.t].name}`} onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu(menu ? null : { id: w.id, x: r.right - MENU, y: r.bottom });
                    }}>
                      <Icon name="more" size={17} stroke={2.6} />
                    </button>
                    <span className="hw-size" aria-hidden="true" />
                  </>
                )}
              </div>
            );
          })}
        {!shown.length && <p className="hg-empty">{on ? 'Drag widgets here from the bar below, or click them.' : 'Nothing here yet. Customize adds widgets.'}</p>}
      </div>
      {open && <WidgetMenu w={open} cols={cols} at={menu} onClose={() => setMenu(null)} data={data} put={({ w: pw, h: ph, ...patch }, k) => {
        const next = list.map((o) => (o.id === open.id ? { ...o, ...patch } : o));
        put(pw || ph ? resizeWidget(next, open.id, pw ?? open.w, ph ?? open.h, cols) : next, k);
      }} drop={() => put(dropWidget(list, open.id))} arrange={on ? undefined : () => edit.start(profile)} />}
    </HomeCtx.Provider>
  );
}

const MENU = 264;
function WidgetMenu({ w, cols, at, data, put, drop, arrange, onClose }: { w: Widget; cols: Cols; at: { x: number; y: number }; data: ReturnType<typeof useStore>['data']; put: (p: Partial<Widget>, key?: string) => void; drop: () => void; arrange?: () => void; onClose: () => void }) {
  const pick = <T extends string>(label: string, opts: { id: T; name: string }[], is: (id: T) => boolean, run: (id: T) => void) => (
    <>
      <p>{label}</p>
      <div className="seg-pick" role="radiogroup" aria-label={label}>
        {opts.map((o) => (
          <button key={o.id} role="radio" aria-checked={is(o.id)} className={is(o.id) ? 'on' : ''} onClick={() => run(o.id)}>
            {o.name}
          </button>
        ))}
      </div>
    </>
  );
  const sizes = sizesFor(w.t, cols, w.h, w.opt);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const choice = (label: string, first: string, list: { id: string; name: string }[]) => (
    <>
      <p>{label}</p>
      <select aria-label={label} value={w.opt ?? ''} onChange={(e) => put({ opt: e.target.value || undefined })}>
        <option value="">{first}</option>
        {list.sort(byName).map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </>
  );
  return (
    <Popover at={{ left: at.x, bottom: at.y, top: at.y }} onClose={onClose} width={MENU} sheet={WIDGETS[w.t].name}>
      <div className="hw-menu">
        {sizes.length > 1 && pick('Size', sizes.map((s) => ({ id: s.name, name: s.name })), (n) => sizes.some((s) => s.name === n && s.w === w.w && s.h === w.h), (n) => {
          const s = sizes.find((x) => x.name === n)!;
          put({ w: s.w, h: s.h });
        })}
        {pick('Look', LOOKS, (l) => l === w.look, (look) => put({ look }))}
        {DESIGNS[w.t] && pick('Design', DESIGNS[w.t]!, (o) => o === w.opt, (o) => put({ opt: o, h: Math.max(w.h, sizeOf(w.t, cols, o).h) }))}
        {w.t === 'notes' && pick('Show', [{ id: '', name: 'Pinned' }, { id: 'recent', name: 'Recent' }], (o) => o === (w.opt ?? ''), (o) => put({ opt: o || undefined }))}
        {w.t === 'plan' && cols > 2 && pick('Columns', ['', '1', '2', '3'].map((n) => ({ id: n, name: n || 'Auto' })), (o) => o === (w.opt ?? ''), (o) => put({ opt: o || undefined }))}
        {w.t === 'focus' && pick('Minutes', ['15', '25', '45'].map((m) => ({ id: m, name: m })), (o) => o === (w.opt ?? '25'), (o) => put({ opt: o }))}
        {w.t === 'one' && choice('Document', 'The last one you opened', data.items.filter((i) => !i.draft).map((i) => ({ id: i.id, name: i.title })))}
        {w.t === 'folder' && choice('Folder', 'The first folder', data.folders.filter((f) => f.space !== 'pages').map((f) => ({ id: f.id, name: folderPath(data, f.id).map((x) => x.name).join(' / ') })))}
        {w.t === 'words' && (
          <>
            <p>Words</p>
            <input aria-label="Words" value={w.opt ?? ''} maxLength={120} placeholder="A headline or a reminder" autoFocus onChange={(e) => put({ opt: e.target.value || undefined }, `words-${w.id}`)} onKeyDown={(e) => e.key === 'Enter' && onClose()} />
          </>
        )}
        <div className="ctx-menu">
          {arrange && (
            <button onClick={() => (onClose(), arrange())}>
              <Icon name="edit" size={14} /> Customize this screen
            </button>
          )}
          <button onClick={() => (onClose(), drop())}>
            <Icon name="x" size={14} /> Take off the start screen
          </button>
        </div>
      </div>
    </Popover>
  );
}

/* ------------------------------------------------------------------ the bar with all widgets */

const MINI = { w: 190, h: 108 };
/** what a widget looks like with your own things in it: the real one, drawn small. Nothing in it can be pressed */
const Mini = memo(({ t, design }: { t: WidgetType; design?: DesignOf }) => {
  const s = MINI.w / (design?.mini ?? MINI_W[t] ?? 340);
  const flat = WIDGETS[t].size[1] <= 2;
  // low ones stand in the middle, in the height they really have
  const h = Math.min(MINI.h / s, (design?.size ?? WIDGETS[t].size)[1] * (ROW + GAP) - GAP);
  const look = WIDGETS[t].look ?? 'box';
  const w: Widget = { id: `mini-${t}`, t, x: 0, y: 0, w: 4, h: flat ? 2 : 8, look, ...(t === 'words' ? { opt: 'You can do this' } : design ? { opt: design.id } : {}) };
  return (
    <div className="ht-mini" aria-hidden="true" {...({ inert: '' } as object)}>
      <WhenSeen className="ht-seen">
        <div className={`hw ${look} ${flat ? 'flat' : ''} ${h < MINI.h / s ? 'low' : ''}`} style={{ width: MINI.w / s, height: h, transform: `translateY(-50%) scale(${s})` }}>
          <section className={`hw-in ${look === 'card' ? 'xp-card' : ''}`}>
            <WidgetBody w={w} />
          </section>
        </div>
      </WhenSeen>
    </div>
  );
});

export function HomeTray({ edit, style, now, cal }: { edit: HomeEdit; style: HomeStyle; now: number; cal: CalendarToday | null }) {
  const ctx = useMemo(() => ({ now, cal, preview: true }), [now, cal]);
  const { update } = useStore();
  const [tab, setTab] = useState<'All' | WidgetGroup | 'start'>('All');
  const e = edit.editing!;
  const cols = edit.grid.current?.cols ?? 12;
  const on = new Set(layoutOf(e.profile, cols).map((w) => w.t));
  const list = useRef<HTMLDivElement>(null);
  // a widget with several designs was clicked: the bar shows those, one of them goes on the screen
  const [of, setOf] = useState<WidgetType | null>(null);
  const openDesigns = (t: WidgetType | null) => (setOf(t), list.current?.scrollTo({ left: 0 }));
  const shown: { t: WidgetType; design?: DesignOf }[] = of ? DESIGNS[of]!.map((design) => ({ t: of, design })) : TYPES.filter((t) => tab === 'All' || WIDGETS[t].group === tab).map((t) => ({ t }));
  const has = ({ t, design }: (typeof shown)[number]) => (design ? layoutOf(e.profile, cols).some((w) => w.t === t && w.opt === design.id) : on.has(t));
  const remove = async () => {
    if (!(await askDelete(e.profile))) return;
    edit.cancel();
    update((d) => ({ ...d, settings: dropProfile(d.settings, e.profile.id) }));
  };
  return (
    <div className="hm-tray" role="region" aria-label="Widgets">
      <div className="ht-top">
        <ProfileTabs style={style} edit={edit} />
        {!isFixed(e) && <input aria-label="Name of this start screen" value={e.profile.name} maxLength={NAME_LENGTH} placeholder="Name" onChange={(x) => edit.change({ ...e.profile, name: x.target.value }, 'name')} onKeyDown={(x) => x.key === 'Enter' && x.currentTarget.blur()} />}
        {!e.isNew && (
          <button className="icon-btn" onClick={() => void remove()} aria-label="Delete this start screen" title="Delete this start screen">
            <Icon name="trash" size={16} />
          </button>
        )}
        <span className="flex1" />
        <button className="btn" onClick={edit.undo} aria-label="Undo" disabled={!e.past.length}>
          <Icon name="undo" size={15} /> <span>Undo</span>
        </button>
        <button className="btn" onClick={edit.cancel}>Cancel</button>
        <button className="btn primary" onClick={edit.done}>Done</button>
      </div>
      {of ? (
        <div className="ht-of">
          <button className="btn" onClick={() => openDesigns(null)}>
            <Icon name="chevronLeft" size={15} /> All widgets
          </button>
          <b>{WIDGETS[of].name}: choose a design</b>
        </div>
      ) : (
      <div className="ht-tabs" role="tablist" aria-label="Kinds of widgets">
        {(['All', ...GROUPS, 'start'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => (setTab(t), list.current?.scrollTo({ left: 0 }))}>
            {t === 'start' ? 'Start from a layout' : t}
          </button>
        ))}
      </div>
      )}
      <HomeCtx.Provider value={ctx}>
      <div className="ht-list" ref={list}>
        {tab === 'start' && !of
          ? PRESETS.map((p) => (
              <button key={p.id} className="ht-pre" onClick={() => edit.change(setLayout(e.profile, cols, refit(presetLayout(p.id), 12, cols)))}>
                <span aria-hidden="true">
                  {p.spots.map(([t, x, y, w, h, look]) => (
                    <i key={t} className={look === 'card' ? 'card' : ''} style={{ left: `${(x / 12) * 100}%`, top: `${(y / 29) * 100}%`, width: `calc(${(w / 12) * 100}% - 3px)`, height: `calc(${(h / 29) * 100}% - 2px)` }} />
                  ))}
                </span>
                {p.name}
              </button>
            ))
          : shown.map((o) => {
              const { t, design } = o;
              const many = design ? undefined : DESIGNS[t];
              const kind = design ?? WIDGETS[t];
              return (
                <div
                  key={design ? `${t}-${design.id}` : t}
                  className={`ht-add ${has(o) ? 'has' : ''} ${many ? 'many' : ''}`}
                  data-add={t}
                  data-design={design?.id}
                  onPointerDown={many ? undefined : (x) => !x.button && edit.grid.current?.grab(x.nativeEvent, t, design?.id)}
                  onClick={many ? () => openDesigns(t) : (x) => {
                    if (x.detail && edit.grid.current?.dragged()) return;
                    edit.grid.current?.add(t, design?.id);
                    if (design) openDesigns(null);
                  }}
                >
                  <Mini t={t} design={design ?? many?.[0]} />
                  <button title={`${kind.desc}${has(o) ? '. It is on this start screen already' : ''}`}>
                    <span>{kind.name}</span>
                    {many ? <small>{many.length} designs</small> : has(o) && <Icon name="check" size={15} />}
                  </button>
                </div>
              );
            })}
      </div>
      </HomeCtx.Provider>
    </div>
  );
}
