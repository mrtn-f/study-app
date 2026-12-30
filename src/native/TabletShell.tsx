/*
 * The iPad frame (any design, `npm run ios:*` builds on a tablet): the window fills the whole screen, one bar with the
 * sections, Search, New (+) and More (Bin, Settings) floats over it. The bar is dragged to any edge (`ui['tablet.dock']`,
 * lib/menuBar.ts); at the sides it stands upright. Over an open document it is one button that opens it on a tap, so the
 * document has the whole screen. More → "Show the sidebar" shows the sections as a sidebar instead (`ui['tablet.sidebar']`).
 * Section labels and icons come from RAIL in App.tsx, like the iPhone's tab bar (PhoneShell.tsx). Layout: tablet.css.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
import { DOCK_KEY, dockOf, DOCKS, nearestDock, SIDE_KEY, type Dock } from '../lib/menuBar';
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
  if (d.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(() => flushSync(f));
  else f();
}

/**
 * The bar follows the finger once it has moved a little (a tap stays a tap) and settles at the nearest edge. Whenever its
 * shape or place changes (`shape`), it grows from where it was into where it is now.
 */
function useDrag(onDock: (to: Dock) => void, shape: string) {
  const bar = useRef<HTMLElement>(null);
  const was = useRef<{ r: DOMRect; shape: string; drag: boolean } | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; to: Dock } | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return void (was.current = null);
    const a = was.current, b = el.getBoundingClientRect();
    if (a && !drag && (a.shape !== shape || a.drag) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const dx = a.r.x + a.r.width / 2 - b.x - b.width / 2, dy = a.r.y + a.r.height / 2 - b.y - b.height / 2;
      const size = (r: DOMRect) => ({ width: `${r.width}px`, height: `${r.height}px` });
      el.animate([{ translate: `${dx}px ${dy}px`, ...size(a.r) }, { translate: '0 0', ...size(b) }], { duration: 440, easing: 'cubic-bezier(0.22, 1.12, 0.32, 1)' });
      if (a.shape !== shape) for (const c of Array.from(el.children)) c.animate([{ opacity: 0 }, {}], { duration: 260, delay: 80, fill: 'backwards' });
    }
    was.current = { r: b, shape, drag: !!drag };
  });
  useEffect(() => {
    const f = () => bar.current && was.current && (was.current.r = bar.current.getBoundingClientRect());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (stop.current || (e.pointerType === 'mouse' && e.button)) return;
    const id = e.pointerId, sx = e.clientX, sy = e.clientY;
    let on = false;
    dragged.current = false;
    const to = (m: PointerEvent) => nearestDock(m.clientX, m.clientY, window.innerWidth, window.innerHeight);
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id || (!on && Math.hypot(m.clientX - sx, m.clientY - sy) < 10)) return;
      on = dragged.current = true;
      setDrag({ x: m.clientX - sx, y: m.clientY - sy, to: to(m) });
    };
    const end = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      stop.current?.();
      if (!on) return;
      if (m.type === 'pointerup') onDock(to(m));
    };
    stop.current = () => {
      stop.current = null;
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
  const due = queueFor(data, '').length;
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const dock = dockOf(ui);
  const ws = useWorkspace();
  /** a document has the window: the bar gets out of its way */
  const inDoc = nav.page === 'library' ? groupsOf(ws.ws.root).some((g) => g.active !== HOME) : nav.page === 'pages' && !!nav.pageId;
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [inDoc, nav.page]);
  const { bar, drag, onPointerDown, wasDragged } = useDrag((to) => setUi(DOCK_KEY, to), `${dock} ${inDoc && !open}`);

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
          style={drag ? { translate: `${drag.x}px ${drag.y}px` } : undefined}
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
      {drag && DOCKS.map((d) => <i key={d.id} className={`tt-spot s-${d.id} ${drag.to === d.id ? 'on' : ''}`} />)}
      <main className="stage">{children}</main>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
