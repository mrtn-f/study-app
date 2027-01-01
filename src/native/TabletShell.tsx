/*
 * The iPad frame (any design, `npm run ios:*` builds on a tablet): the window fills the whole screen, one bar with the
 * sections, Search, New (+) and More (Bin, Settings) floats over it. The bar is dragged to any edge (`ui['tablet.dock']`,
 * lib/menuBar.ts); at the sides it stands upright. Over an open document it is one button that opens it on a tap, so the
 * document has the whole screen. More → "Show the sidebar" shows the sections as a sidebar instead (`ui['tablet.sidebar']`).
 * Section labels and icons come from RAIL in App.tsx, like the iPhone's tab bar (PhoneShell.tsx). Layout: tablet.css.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { sectionOf, useNav, type Page } from '../nav';
import { useStore, useUi } from '../store';
import { groupsOf, HOME, useWorkspace } from '../workspace';
import { Icon } from '../components/Icon';
import { FocusPill } from '../components/FocusTimer';
import { useActionCtx, useSpotlight } from '../components/Search';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { ACTIONS } from '../lib/commands';
import { queueFor } from '../lib/derived';
import { DOCK_KEY, dockOf, DOCKS, dropDock, nearestDock, SIDE_KEY, SPRING_STEP, springPath, type Dock } from '../lib/menuBar';
import { NATIVE } from './platform';
import { useSwipeBack } from './swipeBack';

export function useTablet() {
  const get = () => NATIVE && document.documentElement.dataset.device === 'tablet' && window.innerWidth > 760;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (!NATIVE) return;
    const f = () => setOn(get());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return on;
}

/** View Transition where the browser has one, so the tab bar and the sidebar morph into each other */
function morph(f: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return f();
  // named only now: in a page switch the bar would be a still picture meanwhile
  const root = document.documentElement;
  root.dataset.morph = '';
  const done = () => void delete root.dataset.morph;
  (d.startViewTransition(() => flushSync(f)) as { finished?: Promise<unknown> }).finished?.then(done, done);
}

/** what flies right now: the bar's animations and the picture of its old shape */
let flying: { runs: Animation[]; ghost?: HTMLElement } | null = null;
function stopFlying() {
  const f = flying;
  flying = null;
  f?.runs.forEach((r) => r.cancel());
  f?.ghost?.remove();
}
/**
 * From where it was let go of to its new place, on with the finger's speed (`springPath`). Only position, size as a scale
 * and opacity move, so the browser never lays anything out or blurs on the way. Between lying and standing the old shape
 * goes along as a picture and fades into the new one.
 */
function fly(el: HTMLElement, a: { r: DOMRect; v?: [number, number]; ghost?: HTMLElement; dock?: Dock }, b: DOMRect) {
  stopFlying();
  const dx = a.r.x + a.r.width / 2 - b.x - b.width / 2, dy = a.r.y + a.r.height / 2 - b.y - b.height / 2;
  // a hard flick swings past the edge a little, never off the screen
  const keep = (v: number, from: number, to: number) => Math.max(-from, Math.min(to, v));
  const path = springPath(dx, dy, ...(a.v ?? [0, 0])).map(([x, y]) => [keep(x, b.x, innerWidth - b.right), keep(y, b.y, innerHeight - b.bottom)]);
  const ms = (path.length - 1) * SPRING_STEP;
  const turned = Math.abs(a.r.width - b.width) > 40 || Math.abs(a.r.height - b.height) > 40;
  const at = (x: number, y: number, s: number) => `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
  const near = (k: number) => 1 - (1 - k) ** 3;
  const me: { runs: Animation[]; ghost?: HTMLElement } = { runs: [] };
  flying = me;
  const last = path.length - 1;
  me.runs.push(el.animate(path.map(([x, y], i) => ({ transform: at(x, y, turned ? 0.7 + 0.3 * near(i / last) : 1) })), { duration: ms }));
  if (turned) {
    me.runs.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 170 }));
    const g = a.ghost;
    if (g && el.parentElement) {
      // in a frame that still has the old edge, so it keeps its looks
      const box = document.createElement('div');
      box.className = `tt-ghost dock-${a.dock}`;
      box.append(g);
      me.ghost = box;
      g.classList.add('ghost');
      g.setAttribute('aria-hidden', 'true');
      Object.assign(g.style, { transform: '', left: `${b.x + b.width / 2 - a.r.width / 2}px`, top: `${b.y + b.height / 2 - a.r.height / 2}px`, width: `${a.r.width}px`, height: `${a.r.height}px` });
      el.parentElement.insertBefore(box, el);
      me.runs.push(g.animate(path.map(([x, y], i) => ({ transform: at(x, y, 1 - 0.3 * near(i / last)) })), { duration: ms }));
      const out = g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, fill: 'forwards' });
      me.runs.push(out);
      out.onfinish = () => box.remove();
    }
  }
  me.runs[0].onfinish = () => flying === me && stopFlying();
}

/**
 * The bar follows the finger once it has moved a little (a tap stays a tap) and settles at the nearest edge, or flies on to
 * the edge it was flicked to. While it moves only its own transform changes, once per frame: React hears of the start, of
 * another edge being nearest, and of the end. Whenever its shape or place changes (`shape`), it grows from where it was
 * into where it is now.
 */
function useDrag(dock: Dock, onDock: (to: Dock) => void, shape: string) {
  const bar = useRef<HTMLElement>(null);
  const was = useRef<{ r: DOMRect; shape: string; drag: boolean; v?: [number, number]; ghost?: HTMLElement; dock?: Dock } | null>(null);
  const [drag, setDrag] = useState<Dock | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return void (was.current = null);
    if (drag) return void (was.current = { r: el.getBoundingClientRect(), shape, drag: true });
    const a = was.current;
    let b = el.getBoundingClientRect();
    if (a && (a.shape !== shape || a.drag) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // caught in flight by another change: on from where it is
      if (flying) stopFlying(), (b = el.getBoundingClientRect());
      fly(el, a, b);
    }
    was.current = { r: b, shape, drag: false };
  });
  useEffect(() => {
    const f = () => bar.current && was.current && (was.current.r = bar.current.getBoundingClientRect());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    const el = bar.current;
    if (!el || stop.current || (e.pointerType === 'mouse' && e.button)) return;
    const id = e.pointerId, sx = e.clientX, sy = e.clientY;
    let on = false, raf = 0, ox = 0, oy = 0, x = sx, y = sy, hx = 0, hy = 0;
    let near: Dock | null = null;
    /** where the finger was in the last moments: how fast it goes when it lifts */
    let trace: [number, number, number][] = [[e.timeStamp, sx, sy]];
    dragged.current = false;
    const place = () => {
      raf = 0;
      // the finger can leave the screen, the bar stays on it
      const [w, h] = [innerWidth - 40, innerHeight - 40];
      const dx = Math.max(40, Math.min(w, x)) - ox + hx, dy = Math.max(40, Math.min(h, y)) - oy + hy;
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      (x = m.clientX), (y = m.clientY);
      trace.push([m.timeStamp, x, y]);
      trace = trace.filter((t) => m.timeStamp - t[0] < 90);
      if (!on) {
        if (Math.hypot(x - sx, y - sy) < 8) return;
        on = dragged.current = true;
        // still flying: it is taken from where it is
        const at = el.getBoundingClientRect();
        stopFlying();
        const home = el.getBoundingClientRect();
        (hx = at.x + at.width / 2 - home.x - home.width / 2), (hy = at.y + at.height / 2 - home.y - home.height / 2);
        // the end of the touch comes here even when the button under the finger is gone by then
        try {
          el.setPointerCapture(id);
        } catch {
          /* it has ended already */
        }
        (ox = x), (oy = y);
      }
      raf ||= requestAnimationFrame(place);
      const to = nearestDock(x, y, window.innerWidth, window.innerHeight);
      if (to !== near) setDrag((near = to));
    };
    const end = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      if (on) place();
      const r = el.getBoundingClientRect();
      stop.current?.();
      if (!on) return;
      const [t, px, py] = trace[0];
      const dt = Math.max(16, m.timeStamp - t);
      const v: [number, number] = [(m.clientX - px) / dt, (m.clientY - py) / dt];
      const up = m.type === 'pointerup';
      was.current = { r, shape, drag: true, v: up ? v : undefined, ghost: el.cloneNode(true) as HTMLElement, dock };
      if (up) onDock(dropDock(dock, m.clientX, m.clientY, ...v, window.innerWidth, window.innerHeight));
    };
    stop.current = () => {
      stop.current = null;
      cancelAnimationFrame(raf);
      el.style.transform = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  /** the click a drag ends with is not a tap, however late it comes */
  const wasDragged = () => dragged.current;
  return { bar, drag, onPointerDown, wasDragged };
}

export function TabletShell({ rail, children }: { rail: { page: Page; label: string; icon: string }[]; children: ReactNode }) {
  const nav = useNav();
  useSwipeBack(nav.back);
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const { open: search } = useSpotlight();
  const ctx = useActionCtx();
  const side = ui[SIDE_KEY] === '1';
  const due = useMemo(() => queueFor(data, '').length, [data]);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  // it settles first, then the place is saved: saving renders the whole app again
  const saved = dockOf(ui);
  const [moved, setMoved] = useState<Dock | null>(null);
  const dock = moved ?? saved;
  useEffect(() => {
    if (!moved) return;
    const t = window.setTimeout(() => (moved !== saved && setUi(DOCK_KEY, moved), setMoved(null)), 480);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);
  const ws = useWorkspace();
  /** a document has the window: the bar gets out of its way */
  const inDoc = nav.page === 'library' ? groupsOf(ws.ws.root).some((g) => g.active !== HOME) : nav.page === 'pages' && !!nav.pageId;
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [inDoc, nav.page]);
  const { bar, drag, onPointerDown, wasDragged } = useDrag(dock, setMoved, `${dock} ${inDoc && !open}`);

  const go = (p: Page) => (setOpen(false), nav.go(p));
  const toggle = () => morph(() => setUi(SIDE_KEY, side ? '0' : '1'));
  const run = (id: string) => () => {
    const a = ACTIONS.find((x) => x.id === id);
    if (a && (!a.when || a.when(ctx))) a.run(ctx);
  };
  const at = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!side && dock === 'bottom') return { x: Math.min(r.left, window.innerWidth - 268), y: r.top - 8 };
    if (!side && dock === 'left') return { x: r.right + 14, y: r.top + 6 };
    if (!side && dock === 'right') return { x: r.left - 276, y: r.top + 6 };
    return { x: Math.min(r.left, window.innerWidth - 268), y: r.bottom + 6 };
  };
  const newMenu = (e: React.MouseEvent) =>
    setMenu({
      ...at(e),
      items: [
        { label: 'New note', icon: 'page', run: run('new-page') },
        { label: 'New notebook', icon: 'notebook', run: run('new-notebook') },
        { label: 'New flashcard set', icon: 'cards', run: run('new-set') },
        { label: 'Create a quiz', icon: 'quiz', run: run('create-quiz') },
        { label: 'Import files', icon: 'upload', run: run('import') },
      ],
    });
  const moreMenu = (e: React.MouseEvent) =>
    setMenu({
      ...at(e),
      items: [
        { label: 'Bin', icon: 'trash', run: () => nav.go('bin') },
        { label: 'Settings', icon: 'settings', run: () => nav.go('settings') },
        { label: side ? 'Show the tab bar' : 'Show the sidebar', icon: 'sidebar', run: toggle },
      ],
    });

  const badge = (p: Page) => p === 'flashcards' && due > 0 && <span className="tt-badge">{due}</span>;
  const cur = rail.find((r) => r.page === sectionOf(nav.page));
  const mini = inDoc && !open;

  return (
    <div
      className={`shell tablet ${data.settings.design} page-${nav.page} ${side ? 'with-side' : `with-tabs dock-${dock}`} ${inDoc ? 'in-doc' : ''}`}
      onPointerDownCapture={(e) => {
        // a tap beside the opened bar (or its menu) closes it again
        if (inDoc && open && !menu && !bar.current?.contains(e.target as Node)) setOpen(false);
      }}
    >
      {side ? (
        <nav className="tt-side" aria-label="Sections">
          <div className="tt-side-top">
            <button className="tt-toggle" onClick={toggle} aria-label="Show the tab bar" title="Show the tab bar">
              <Icon name="sidebar" size={21} stroke={1.9} />
            </button>
            <div className="tt-tools">
              <button className="tt-round" onClick={search} aria-label="Search">
                <Icon name="search" size={20} stroke={2} />
              </button>
              <button className="tt-round tt-new" onClick={newMenu} aria-label="New">
                <Icon name="plus" size={21} stroke={2.2} />
              </button>
            </div>
          </div>
          <h2 className="tt-title">MyStudy</h2>
          {rail.map((r) => (
            <button key={r.page} className={`tt-row ${sectionOf(nav.page) === r.page ? 'on' : ''}`} onClick={() => go(r.page)} aria-current={sectionOf(nav.page) === r.page ? 'page' : undefined}>
              <Icon name={r.icon} size={20} stroke={1.9} />
              <span>{r.label}</span>
              {badge(r.page)}
            </button>
          ))}
          <div className="flex1" />
          <FocusPill place="tablet" />
          <button className={`tt-row ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')}>
            <Icon name="trash" size={20} stroke={1.9} />
            <span>Bin</span>
          </button>
          <button className={`tt-row ${nav.page === 'settings' ? 'on' : ''}`} onClick={() => nav.go('settings')}>
            <Icon name="settings" size={20} stroke={1.9} />
            <span>Settings</span>
          </button>
        </nav>
      ) : (
        <nav
          ref={bar}
          className={`tt-bar ${mini ? 'mini' : ''} ${drag ? 'drag' : ''}`}
          onPointerDown={onPointerDown}
          onClickCapture={(e) => e.detail > 0 && wasDragged() && (e.stopPropagation(), e.preventDefault())}
          aria-label="Sections"
        >
          {mini ? (
            <button className="tt-tab on" onClick={() => setOpen(true)} aria-label={`Menu, ${cur?.label ?? ''}`} aria-expanded={false}>
              <Icon name={cur?.icon ?? 'home'} size={21} stroke={1.9} />
            </button>
          ) : (
            <>
              {rail.map((r) => (
                <button key={r.page} className={`tt-tab ${cur?.page === r.page ? 'on' : ''}`} onClick={() => go(r.page)} aria-current={cur?.page === r.page ? 'page' : undefined}>
                  <Icon name={r.icon} size={20} stroke={1.9} />
                  <span>{r.label}</span>
                  {badge(r.page)}
                </button>
              ))}
              <i className="tt-line" />
              <FocusPill place="tablet" />
              <button className="tt-tab tool" onClick={search} aria-label="Search">
                <Icon name="search" size={20} stroke={2} />
              </button>
              <button className="tt-tab tool tt-new" onClick={newMenu} aria-label="New">
                <Icon name="plus" size={21} stroke={2.2} />
              </button>
              <button className="tt-tab tool" onClick={moreMenu} aria-label="More">
                <Icon name="more" size={21} stroke={2.6} />
              </button>
            </>
          )}
        </nav>
      )}
      {drag && DOCKS.map((d) => <i key={d.id} className={`tt-spot s-${d.id} ${drag === d.id ? 'on' : ''}`} />)}
      <main className="stage">{children}</main>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
