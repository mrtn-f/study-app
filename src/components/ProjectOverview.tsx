/*
 * The project overview (nav.studyId = `<project>#sheet`): on the left the tree of its headings (lib/overview.ts), from the goals
 * down to what comes out of them, on the right the note itself. A click on a heading jumps to its section, scrolling in the text
 * moves the mark in the tree.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as PE } from 'react';
import type { Project } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { headingsOf } from '../lib/ids';
import { resolveWiki } from '../lib/links';
import { overviewTree, pathTo, type OvNode } from '../lib/overview';
import { askWhole, newFor, oldSheet, wholeNote } from '../lib/projectAcross';
import { makeOf } from '../lib/projectTypes';
import { NoteView } from '../views/NoteView';
import { NATIVE } from '../native/platform';
import { Icon } from './Icon';
import { PageTitle } from './PageTitle';
import { AskWindow } from './ProjectWhole';
import { toast } from './Toast';
import '../styles/overview.css';

const SHARE = 'overview.split';
const ALL = 'overview.all';
/** the text glides to a section: until it is there the sections it passes don't move the mark */
const GLIDE = 1100;

export function OverviewPage({ p }: { p: Project }) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const [ask, setAsk] = useState(false);
  const note = wholeNote(data, p, 'sheet');
  const text = note?.content ?? '';
  const tree = useMemo(() => overviewTree(text), [text]);
  const wish = data.wishes?.find((x) => x.project?.id === p.id && x.write?.kind === 'sheet');
  const busy = !!wish && !wish.error;
  const old = !!note && oldSheet(data, p, text);
  const fresh = note && !old ? newFor(data, p, 'sheet') : [];
  const [at, setAt] = useState('');
  const [go, setGo] = useState({ slug: '', n: 0 });
  // what is open below `at`: clicking the marked one again closes it
  const [shut, setShut] = useState(false);
  const all = ui[ALL] === '1';
  const box = useRef<HTMLDivElement>(null);
  const quiet = useRef(0);
  const way = pathTo(tree, at);

  const pick = (n: OvNode) => {
    setShut(n.slug === at && !shut && n.children.length > 0);
    setAt(n.slug);
    quiet.current = Date.now() + GLIDE;
    setGo((g) => ({ slug: n.slug, n: g.n + 1 }));
  };

  // the section at the top of the text is the marked one
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const pane = el.querySelector<HTMLElement>('.note-read');
      if (!pane || Date.now() < quiet.current) return;
      const edge = pane.getBoundingClientRect().top + 90;
      const heads = [...pane.querySelectorAll<HTMLElement>('.rt :is(h1, h2, h3, h4, h5, h6)')].filter((h) => !h.closest('pre, .g-bar, [data-find-skip]'));
      let i = -1;
      while (i + 1 < heads.length && heads[i + 1].getBoundingClientRect().top <= edge) i++;
      const h = headingsOf(text)[Math.max(0, i)];
      if (h) setAt((was) => (was === h.slug ? was : (setShut(false), h.slug)));
    };
    const on = () => (frame ||= requestAnimationFrame(look));
    el.addEventListener('scroll', on, true);
    return () => (el.removeEventListener('scroll', on, true), cancelAnimationFrame(frame));
  }, [text]);

  // the mark stays in sight
  useEffect(() => {
    box.current?.querySelector('.ov-tree [aria-selected="true"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [at, shut]);

  const [live, setLive] = useState<number | null>(null);
  const share = live ?? (Number(ui[SHARE]) || 0.4);
  const drag = (e: PE<HTMLDivElement>) => {
    e.preventDefault();
    const row = box.current!.getBoundingClientRect();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let v = share;
    const move = (m: PointerEvent) => setLive((v = Math.min(0.65, Math.max(0.24, (m.clientX - row.left) / row.width))));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setUi(SHARE, v.toFixed(3));
      setLive(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>('.ov-hit')];
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? list[i + 1] : e.key === 'ArrowUp' ? list[i - 1] : e.key === 'ArrowLeft' ? list[i]?.closest('ul')?.closest('li')?.querySelector<HTMLElement>('.ov-hit') : e.key === 'ArrowRight' ? list[i]?.closest('li')?.querySelector<HTMLElement>('ul .ov-hit') ?? undefined : null;
    if (to === null) return;
    e.preventDefault();
    if (to) to.focus();
    else if (e.key === 'ArrowRight') list[i]?.click();
  };
  const said = () => toast(NATIVE ? 'Your Mac writes it as soon as MyStudy is open there' : 'Claude is on it. You can go on meanwhile');
  const bare = (t: string) => t.replace(/\.(pdf|md)$/i, '');

  const row = (n: OvNode) => {
    const on = way.includes(n);
    const open = n.children.length > 0 && (all || (on && !(n.slug === at && shut)));
    return (
      <li key={n.slug} role="none" className={`${n.kind}${on ? ' way' : ''}`}>
        <button type="button" role="treeitem" className="ov-hit" aria-selected={n.slug === at} aria-expanded={n.children.length ? open : undefined} onClick={() => pick(n)}>
          <i aria-hidden="true">{n.kind === 'question' ? '?' : ''}</i>
          <span>
            {n.answer && <b>{n.answer}</b>}
            {n.title}
          </span>
          {n.kind === 'goal' && n.children.length > 0 && <Icon name="chevronRight" size={15} />}
        </button>
        {open && <ul role="group">{n.children.map(row)}</ul>}
      </li>
    );
  };

  return (
    <div className="page xp pg ov">
      <header className="page-head xp-head">
        <PageTitle title="Project overview" to={p.title} back={() => nav.upTo('project', p.id)} />
        <div className="lib-acts">
          {note && <button className="btn" onClick={() => nav.openItem(note.id)}>Open as a page</button>}
          <button className={`btn ${note && !old ? '' : 'primary'}`} disabled={busy} onClick={() => setAsk(true)}>
            {busy ? 'Claude is writing …' : note && !old ? 'Write again' : 'Write it'}
          </button>
        </div>
      </header>
      {wish?.error && <p className="sl-hint warn" role="alert">{wish.error}</p>}
      {old && !busy && <div className="pg-say"><span>This is still the look-up sheet from before, sorted by lectures. “Write it” makes an overview from your documents that leads from the goals to the formulas.</span></div>}
      {fresh.length > 0 && !busy && (
        <div className="pg-say">
          <span>{fresh.length === 1 ? `“${bare(fresh[0].title)}” isn’t in it yet.` : `${fresh.length} documents aren’t in it yet.`} The rest stays as it is.</span>
          <button className="btn small" onClick={() => (update((d) => askWhole(d, p.id, 'sheet', { itemIds: fresh.map((i) => i.id), add: true })), said())}>
            Add {fresh.length === 1 ? 'it' : 'them'}
          </button>
        </div>
      )}
      {!note && <p className="hm-none">{makeOf('sheet').desc}. Nothing is written yet.</p>}
      {note && (
        <div ref={box} className="ov-two" style={{ '--pc': p.color, '--share': share } as CSSProperties}>
          <nav className="ov-tree" aria-label="Goals and questions" onKeyDown={keys}>
            <ul role="tree" aria-label="Project overview">{tree.map(row)}</ul>
            {tree.some((n) => n.children.length) && (
              <button type="button" className="ov-all" aria-pressed={all} onClick={() => setUi(ALL, all ? '0' : '1')}>
                {all ? 'Show only where I am' : 'Show the whole tree'}
              </button>
            )}
          </nav>
          <div className="ov-grip" role="separator" aria-orientation="vertical" title="Drag to change the width" onPointerDown={drag} onDoubleClick={() => setUi(SHARE, '0.4')} />
          <div className="ov-text">
            <NoteView
              key={note.id}
              item={note}
              plain
              narrow
              leftOff={false}
              anchor={go.slug || undefined}
              nonce={go.n}
              onWiki={(t, from) => {
                const to = resolveWiki(data, t, from);
                if (!to) return;
                if (to.itemId !== note.id) return nav.openItem(to.itemId, to.anchor);
                const n = pathTo(tree, to.anchor ?? '').pop();
                if (n && n.slug !== at) pick(n);
              }}
            />
          </div>
        </div>
      )}
      {ask && <AskWindow p={p} what="sheet" onClose={() => setAsk(false)} />}
    </div>
  );
}
