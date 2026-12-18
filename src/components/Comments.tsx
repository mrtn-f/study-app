/*
 * Comments beside the text (notes, pages, PDFs): blocks in a margin column on the right, each level with the words it
 * is on, which get a soft underline in the text. One switch in every document's top bar shows or hides all comments at
 * once (`ui['comments.show']`, lib/comments.ts).
 *
 *   TextComments   notes and pages: anchors are quotes, found in the rendered text (read view, Text editor, Notes
 *                  editor); the underline is a CSS Custom Highlight, so nothing is written into the editor's DOM.
 *   CommentColumn  the blocks themselves, laid out so they never overlap (`layoutBlocks`); PdfView uses it directly
 *                  with positions from the page + rectangles it saved.
 *   CommentsToggle the top-bar switch (speech bubble + number of open comments).
 *
 * New comment: select words → the comment button in the selection menu (Text editor), the small "Comment" pill (read
 * view, PDF), ⌥⌘M, or ⌘K "Comment on the selection". The block opens with the cursor in it; ⌘↵ saves, esc cancels.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Item, NoteComment } from '../types';
import { useStore, useUi } from '../store';
import { uid } from '../lib/ids';
import { MOD } from './Search';
import { toast } from './Toast';
import '../styles/comments.css';
import { addComment, anchorAt, CONFIRM_KEY, SIDE_KEY, findQuote, historyOf, indexParts, layoutBlocks, patchComment, removeComment, resolveComment, RESOLVED_KEY, shown, SHOW_KEY, strip, tidyQuote, whenLabel } from '../lib/comments';
import { confirmDialog } from './Confirm';

/* ---------------------------------------------------------------- the switch */

export function useCommentsShown(): [boolean, (on: boolean) => void] {
  const { ui, setUi } = useUi();
  return [shown(ui), useCallback((on: boolean) => setUi(SHOW_KEY, on ? '1' : '0'), [setUi])];
}

export function CommentGlyph({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 13.5z" />
      <path d="M8.5 8.5h7M8.5 11.5h4.5" />
    </svg>
  );
}

/** the top-bar switch: all comments of every document on / off */
export function CommentsToggle({ item, className = 'tb-btn' }: { item: Item; className?: string }) {
  const [on, setOn] = useCommentsShown();
  const n = (item.comments ?? []).filter((c) => !c.resolved).length;
  const label = on ? 'Hide comments (all documents)' : 'Show comments (all documents)';
  const { ui, setUi } = useUi();
  const side = ui[SIDE_KEY] === '1';
  return (
    <>
      <button
        className={`${className} cm-toggle ${on ? 'on' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOn(!on)}
        title={`${label}\nComment on selected words: ${MOD}⌥M`}
        aria-label={label}
        aria-pressed={on}
      >
        <CommentGlyph />
        {n > 0 && <span className="cm-count">{n}</span>}
        {!on && <span className="cm-off" aria-hidden />}
      </button>
      <button
        className={`${className} cm-histbtn ${side ? 'on' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setUi(SIDE_KEY, side ? '0' : '1')}
        title={side ? 'Hide the comment history' : 'Comment history: every comment of this document, done ones too'}
        aria-label="Comment history"
        aria-pressed={side}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4.5l3 2" />
        </svg>
      </button>
    </>
  );
}

const stamp = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });

/* ---------------------------------------------------------------- history sidebar */

/** "show me this comment": the document's TextComments / PageComments scroll to its words (or where they were) */
const JUMP = 'mystudy:comment-jump';
export function jumpToComment(itemId: string, id: string) {
  window.dispatchEvent(new CustomEvent(JUMP, { detail: { itemId, id } }));
}
function useJump(itemId: string, go: (id: string) => void) {
  const ref = useRef(go);
  ref.current = go;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ itemId: string; id: string }>).detail;
      if (d.itemId === itemId) ref.current(d.id);
    };
    window.addEventListener(JUMP, on);
    return () => window.removeEventListener(JUMP, on);
  }, [itemId]);
}

/**
 * The comment history beside a document, like the outline: every comment, done ones included, with when it was added,
 * edited, marked done or reopened. A click shows it in the text (a done one: the words it was on flash); the round
 * button on a done one restores it.
 */
export function CommentSidebar({ item }: { item: Item }) {
  const { update } = useStore();
  const { setUi } = useUi();
  const rows = historyOf(item);
  const done = rows.filter((r) => r.c.resolved).length;
  return (
    <aside className="cm-side" aria-label="Comment history">
      <div className="cm-side-head">
        <p className="eyebrow">COMMENT HISTORY</p>
        <button className="cm-icon" onClick={() => setUi(SIDE_KEY, '0')} title="Close" aria-label="Close the comment history">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <p className="cm-side-sum">{rows.length ? `${rows.length - done} open · ${done} done` : 'No comments yet. Select words and press ' + MOD + '⌥M.'}</p>
      <div className="cm-side-list">
        {rows.map(({ c, events }) => (
          <div
            key={c.id}
            role="button"
            tabIndex={0}
            className={`cm-hist-row ${c.resolved ? 'done' : ''}`}
            onClick={() => jumpToComment(item.id, c.id)}
            onKeyDown={(e) => e.key === 'Enter' && jumpToComment(item.id, c.id)}
            title={c.resolved ? 'Show where it was' : 'Show it in the text'}
          >
            <div className="cm-hist-body">
              <p className="cm-quote">
                {c.page ? `p. ${c.page} · ` : ''}“{c.quote}”
              </p>
              <p className="cm-text">{c.text || <i className="muted">(empty)</i>}</p>
              <p className="cm-hist-events">
                {events.map((e, n) => (
                  <span key={n}>
                    {e.what} {stamp(e.at)}
                  </span>
                ))}
              </p>
            </div>
            {c.resolved && (
              <button
                className="cm-restore"
                title="Restore: back beside the text"
                aria-label="Restore the comment"
                onClick={(e) => {
                  e.stopPropagation();
                  update((d) => resolveComment(d, item.id, c.id, false));
                  window.setTimeout(() => jumpToComment(item.id, c.id), 60);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" />
                </svg>
              </button>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}

/* ---------------------------------------------------------------- ⌘K / ⌥⌘M: comment on the selection */

/** the comment area that last held a selection: ⌘K runs it after the search box took the focus */
let lastPick: { start: (r?: Range) => boolean; range: Range; alive: () => boolean } | null = null;
export const canComment = () => !!lastPick?.alive();
/** a selection somewhere else that can take a comment (the PDF reader) */
export function rememberCommentPick(start: () => boolean, alive: () => boolean) {
  lastPick = { start: () => start(), range: document.createRange(), alive };
}
export function commentOnSelection(): boolean {
  if (!lastPick?.alive()) return false;
  const p = lastPick;
  window.setTimeout(() => p.start(p.range), 40);
  return true;
}

/* ---------------------------------------------------------------- underline (CSS Custom Highlight API) */

const HL = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const painted = new Map<symbol, { all: Range[]; on: Range[] }>();
/** the words of a comment shown from the history flash for a moment (also done ones and hidden comments) */
let flashTimer = 0;
function flashRange(r: Range) {
  if (!HL) return;
  window.clearTimeout(flashTimer);
  CSS.highlights.set('mystudy-comment-flash', new Highlight(r));
  flashTimer = window.setTimeout(() => CSS.highlights.delete('mystudy-comment-flash'), 2400);
}
function paint() {
  if (!HL) return;
  const all: Range[] = [];
  const on: Range[] = [];
  painted.forEach((p) => (all.push(...p.all), on.push(...p.on)));
  CSS.highlights.set('mystudy-comment', new Highlight(...all));
  CSS.highlights.set('mystudy-comment-on', new Highlight(...on));
}

/* ---------------------------------------------------------------- notes + pages */

export interface CommentHandle {
  /** comment on the current selection (in this text); false when there is none */
  start: () => boolean;
}

/** width the column needs on the right of a scroller of width w (0 = no room: comments only via the switch's count) */
const roomFor = (w: number) => (w >= 980 ? 300 : w >= 640 ? 240 : w >= 420 ? 200 : 0);

export function TextComments({
  item,
  root,
  host,
  skip,
  pill = true,
  handle,
}: {
  item: Item;
  /** the element holding the rendered text */
  root: HTMLElement | null;
  /** the scroller the column lives in (position: relative); it gets `--cm-room` as extra right padding */
  host: HTMLElement | null;
  /** text inside elements matching this is not part of the page (the Notes title row) */
  skip?: string;
  /** show the small "Comment" pill over a selection (read view); the Text editor has a button in its own menu */
  pill?: boolean;
  handle?: React.MutableRefObject<CommentHandle | null>;
}) {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const on = shown(ui);
  const showResolved = ui[RESOLVED_KEY] === '1';
  const comments = useMemo(() => item.comments ?? [], [item.comments]);
  const list = useMemo(() => comments.filter((c) => showResolved || !c.resolved), [comments, showResolved]);
  const [want, setWant] = useState<Record<string, number | null>>({});
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [room, setRoom] = useState(0);
  const [sel, setSel] = useState<DOMRect | null>(null);
  const ranges = useRef<Record<string, Range>>({});
  const me = useMemo(() => Symbol('comments'), []);

  const nodes = useCallback((): Text[] => {
    if (!root) return [];
    const out: Text[] = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const p = n.parentElement;
        if (!p || (skip && p.closest(skip)) || p.closest('[data-cm-skip], .katex-mathml')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (w.nextNode()) out.push(w.currentNode as Text);
    return out;
  }, [root, skip]);

  // re-measure when the text, its size or the host's size changes
  useEffect(() => {
    if (!root || !host) return;
    let raf = 0;
    const bump = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setTick((t) => t + 1));
    };
    const mo = new MutationObserver(bump);
    mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    const ro = new ResizeObserver(() => {
      setRoom(roomFor(host.clientWidth));
      bump();
    });
    ro.observe(root);
    ro.observe(host);
    return () => (mo.disconnect(), ro.disconnect(), cancelAnimationFrame(raf));
  }, [root, host]);

  const visible = on && room > 0 && list.length > 0;
  // the room on the right: a CSS variable on the scroller (React doesn't own it, so it stays)
  useLayoutEffect(() => {
    if (!host) return;
    host.style.setProperty('--cm-room', visible ? `${room}px` : '0px');
    return () => void host.style.removeProperty('--cm-room');
  }, [host, visible, room]);

  // find every comment's words, underline them, and note how far down they are
  useLayoutEffect(() => {
    if (!root || !host || !visible) {
      ranges.current = {};
      painted.delete(me);
      paint();
      return;
    }
    const ns = nodes();
    const ix = indexParts(ns.map((n) => n.data));
    const hb = host.getBoundingClientRect();
    const next: Record<string, number | null> = {};
    const rs: Record<string, Range> = {};
    for (const c of list) {
      const f = findQuote(ix.text, c);
      if (!f) {
        next[c.id] = null;
        continue;
      }
      const [s, e] = [ix.at[f[0]], ix.at[f[1] - 1]];
      const r = document.createRange();
      r.setStart(ns[s[0]], s[1]);
      r.setEnd(ns[e[0]], e[1] + 1);
      rs[c.id] = r;
      next[c.id] = topOf(r, root) - hb.top + host.scrollTop;
    }
    ranges.current = rs;
    setWant((w) => (same(w, next) ? w : next));
    const lit = active ?? hover;
    painted.set(me, { all: list.filter((c) => !c.resolved && !c.hoverOnly && rs[c.id]).map((c) => rs[c.id]), on: lit && rs[lit] ? [rs[lit]] : [] });
    paint();
  }, [root, host, visible, list, tick, active, hover, nodes, me]);
  useEffect(() => () => void (painted.delete(me), paint()), [me]);

  const start = useCallback(
    (given?: Range) => {
      const s = window.getSelection();
      const r = given ?? (s?.rangeCount ? s.getRangeAt(0) : null);
      if (!root || !r || r.collapsed || !root.contains(r.commonAncestorContainer)) {
        toast('Select the words you want to comment on first');
        return false;
      }
      const ns = nodes();
      const ix = indexParts(ns.map((n) => n.data));
      const a = offsetOf(ns, r.startContainer, r.startOffset);
      const b = offsetOf(ns, r.endContainer, r.endOffset);
      if (b <= a) {
        toast('Select some words to comment on (not only a picture or the title)');
        return false;
      }
      const quote = tidyQuote(textBetween(ns, ix.at[a], ix.at[b - 1]));
      const c: NoteComment = { id: uid('cm'), quote, prefix: anchorAt(ix, a).prefix, text: '', createdAt: Date.now() };
      update((d) => addComment(d, item.id, c));
      if (!on) setUi(SHOW_KEY, '1');
      if (showResolved) setUi(RESOLVED_KEY, '0');
      setFresh(c.id);
      setActive(c.id);
      setSel(null);
      return true;
    },
    [root, nodes, update, item.id, on, setUi, showResolved],
  );
  if (handle) handle.current = { start: () => start() };

  // from the history: scroll to its words; an open comment beside the text becomes active, anything else flashes
  useJump(item.id, (id) => {
    const c = comments.find((x) => x.id === id);
    if (!c || !root || !host) return;
    const ns = nodes();
    const ix = indexParts(ns.map((n) => n.data));
    const f = findQuote(ix.text, c);
    if (!f) return toast(`The words “${c.quote.slice(0, 60)}” are no longer in the text`);
    const [a, b] = [ix.at[f[0]], ix.at[f[1] - 1]];
    const r = document.createRange();
    r.setStart(ns[a[0]], a[1]);
    r.setEnd(ns[b[0]], b[1] + 1);
    const y = topOf(r, root) - host.getBoundingClientRect().top + host.scrollTop;
    host.scrollTo({ top: Math.max(0, y - host.clientHeight / 3), behavior: 'smooth' });
    if (visible && list.some((x) => x.id === id)) setActive(id);
    else flashRange(r);
  });

  // the caret in commented words makes that comment active; a selection offers "Comment"
  useEffect(() => {
    if (!root) return;
    const f = () => {
      const s = window.getSelection();
      if (!s?.rangeCount) return;
      const r = s.getRangeAt(0);
      if (!root.contains(r.commonAncestorContainer)) return;
      if (!r.collapsed) {
        lastPick = { start, range: r.cloneRange(), alive: () => root.isConnected };
        setSel(pill && !r.toString().trim() ? null : pill ? r.getBoundingClientRect() : null);
        return;
      }
      setSel(null);
      const hit = Object.entries(ranges.current).find(([, x]) => x.isPointInRange(r.startContainer, r.startOffset));
      setActive((a) => (hit ? hit[0] : a === fresh ? a : null));
    };
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, [root, start, pill, fresh]);

  // ⌥⌘M (Ctrl+Alt+M): comment on the selection
  useEffect(() => {
    if (!root) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.code !== 'KeyM') return;
      const s = window.getSelection();
      if (!s?.rangeCount || !root.contains(s.getRangeAt(0).commonAncestorContainer)) return;
      e.preventDefault();
      start();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [root, start]);

  const jump = (id: string) => {
    const r = ranges.current[id];
    if (!r) return;
    const s = window.getSelection();
    if (root?.isContentEditable) {
      // put the caret at the start of the words without scrolling the column away
      const c = r.cloneRange();
      c.collapse(true);
      s?.removeAllRanges();
      s?.addRange(c);
    }
  };

  if (!host || !visible) return null;
  return (
    <>
      <CommentColumn
        itemId={item.id}
        comments={list}
        want={want}
        active={active}
        fresh={fresh}
        width={room - 36}
        onActive={(id) => (setActive(id), id && jump(id))}
        onHover={setHover}
        onFresh={setFresh}
      />
      {sel &&
        createPortal(
          <div className="cm-pill" style={{ left: Math.min(sel.right, window.innerWidth - 120), top: Math.max(8, sel.top - 40) }}>
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => start()}>
              <CommentGlyph size={14} /> Comment <kbd>{MOD}⌥M</kbd>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

/** top of a range on screen; words in a folded section count as the heading above them */
function topOf(r: Range, root: HTMLElement): number {
  const rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
  if (rect.width || rect.height) return rect.top;
  let el: Element | null = r.startContainer.parentElement;
  while (el && el.parentElement !== root) el = el.parentElement;
  while (el && !(el as HTMLElement).offsetHeight) el = el.previousElementSibling;
  return el ? el.getBoundingClientRect().top : root.getBoundingClientRect().top;
}

/** whitespace-free characters of the text nodes before a point */
function offsetOf(ns: Text[], container: Node, offset: number): number {
  const pt = document.createRange();
  pt.setStart(container, offset);
  let n = 0;
  for (const t of ns) {
    if (t === container) return n + strip(t.data.slice(0, offset)).length;
    if (pt.comparePoint(t, 0) >= 0) return n;
    n += strip(t.data).length;
  }
  return n;
}

/** the text from character [part, off] to [part, off] (both included), across text nodes */
function textBetween(ns: Text[], a: [number, number], b: [number, number]): string {
  if (a[0] === b[0]) return ns[a[0]].data.slice(a[1], b[1] + 1);
  let s = ns[a[0]].data.slice(a[1]);
  for (let i = a[0] + 1; i < b[0]; i++) s += ' ' + ns[i].data;
  return s + ' ' + ns[b[0]].data.slice(0, b[1] + 1);
}

const same = (a: Record<string, number | null>, b: Record<string, number | null>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && (a[k] === b[k] || (a[k] !== null && b[k] !== null && Math.abs(a[k]! - b[k]!) < 0.5)));
};

/* ---------------------------------------------------------------- the blocks */

export function CommentColumn({
  itemId,
  comments,
  want,
  active,
  fresh,
  width,
  onActive,
  onHover,
  onFresh,
}: {
  itemId: string;
  comments: NoteComment[];
  /** top of each comment's words in the scroller (px); null = the words are gone */
  want: Record<string, number | null>;
  active: string | null;
  /** a comment just made: opens with the cursor in it, and goes away again when left empty */
  fresh: string | null;
  width: number;
  onActive: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onFresh: (id: string | null) => void;
}) {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const showResolved = ui[RESOLVED_KEY] === '1';
  const askDone = ui[CONFIRM_KEY] === '1';
  const els = useRef<Record<string, HTMLDivElement | null>>({});
  const [h, setH] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<string | null>(null);

  const placed = comments.filter((c) => want[c.id] != null);
  const lost = comments.filter((c) => want[c.id] == null);
  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    for (const c of comments) next[c.id] = els.current[c.id]?.offsetHeight ?? 60;
    setH((o) => (Object.keys(next).every((k) => o[k] === next[k]) && Object.keys(o).length === Object.keys(next).length ? o : next));
  });
  const tops = layoutBlocks(
    placed.map((c) => ({ id: c.id, want: want[c.id]!, h: h[c.id] ?? 60 })),
    active && want[active] != null ? active : null,
  );
  let y = Math.max(0, ...placed.map((c) => tops[c.id] + (h[c.id] ?? 60) + 10));
  for (const c of lost) {
    tops[c.id] = y;
    y += (h[c.id] ?? 60) + 10;
  }

  const set = (id: string, patch: Partial<NoteComment>) => update((d) => patchComment(d, itemId, id, patch));
  const drop = (c: NoteComment) => {
    update((d) => removeComment(d, itemId, c.id));
    if (c.text) toast('Comment deleted', { label: 'Undo', run: () => update((d) => addComment(d, itemId, c)) });
  };

  return (
    <div className="cm-col" style={{ width, height: y } as CSSProperties} onClick={(e) => e.target === e.currentTarget && onActive(null)}>
      {comments.map((c) => (
        <Block
          key={c.id}
          c={c}
          top={tops[c.id] ?? 0}
          on={active === c.id}
          lost={want[c.id] == null}
          edit={editing === c.id || fresh === c.id}
          refEl={(el) => (els.current[c.id] = el)}
          onPick={() => onActive(c.id)}
          onHover={(x) => onHover(x ? c.id : null)}
          onEdit={() => setEditing(c.id)}
          onSave={(text) => {
            setEditing(null);
            onFresh(null);
            if (!text.trim()) return drop(c);
            set(c.id, { text: text.trim() });
          }}
          onCancel={() => {
            setEditing(null);
            if (fresh === c.id) {
              onFresh(null);
              onActive(null);
              update((d) => removeComment(d, itemId, c.id));
            }
          }}
          onUnderline={(always) => set(c.id, { hoverOnly: always ? undefined : true })}
          onResolve={async () => {
            if (!c.resolved && askDone && !(await confirmDialog({ title: 'Mark this comment as done?', body: `“${c.text || c.quote}”`, ok: 'Mark done' }))) return;
            update((d) => resolveComment(d, itemId, c.id, !c.resolved));
            if (!c.resolved) toast('Comment marked done (still in the history)', { label: 'Undo', run: () => update((d) => resolveComment(d, itemId, c.id, false)) });
            onActive(null);
          }}
          onDelete={() => drop(c)}
        />
      ))}
      {showResolved && (
        <button className="cm-resolved-toggle" style={{ top: y }} onClick={() => setUi(RESOLVED_KEY, '0')}>
          Hide done
        </button>
      )}
      {!showResolved && <ResolvedHint itemId={itemId} top={y} onShow={() => setUi(RESOLVED_KEY, '1')} />}
    </div>
  );
}

/** "✓ 2 resolved" under the last block: shows them again */
function ResolvedHint({ itemId, top, onShow }: { itemId: string; top: number; onShow: () => void }) {
  const { data } = useStore();
  const n = (data.items.find((i) => i.id === itemId)?.comments ?? []).filter((c) => c.resolved).length;
  if (!n) return null;
  return (
    <button className="cm-resolved-toggle" style={{ top }} onClick={onShow}>
      ✓ {n} done
    </button>
  );
}

function Block({
  c,
  top,
  on,
  lost,
  edit,
  refEl,
  onPick,
  onHover,
  onEdit,
  onSave,
  onCancel,
  onResolve,
  onDelete,
  onUnderline,
}: {
  onUnderline: (always: boolean) => void;
  c: NoteComment;
  top: number;
  on: boolean;
  lost: boolean;
  edit: boolean;
  refEl: (el: HTMLDivElement | null) => void;
  onPick: () => void;
  onHover: (on: boolean) => void;
  onEdit: () => void;
  onSave: (text: string) => void;
  onCancel: () => void;
  onResolve: () => void | Promise<void>;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(c.text);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!edit) return;
    setDraft(c.text);
    const t = window.setTimeout(() => {
      const el = ta.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    }, 30);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit]);
  const grow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(() => grow(ta.current), [draft, edit]);

  return (
    <div
      ref={refEl}
      className={`cm-block ${on || edit ? 'on' : ''} ${c.resolved ? 'resolved' : ''} ${lost ? 'lost' : ''}`}
      style={{ transform: `translateY(${top}px)` }}
      onMouseDown={() => !on && onPick()}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onDoubleClick={() => !edit && !c.resolved && onEdit()}
      data-cm={c.id}
    >
      {!edit && !c.resolved && (
        <label className="cm-ul" title={c.hoverOnly ? 'Underline the words only while pointing at this comment (tick to always underline)' : 'Words always underlined (untick: only while pointing at this comment)'} onMouseDown={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={!c.hoverOnly} onChange={(e) => onUnderline(e.target.checked)} aria-label="Always underline its words" />
          <span aria-hidden />
        </label>
      )}
      <p className="cm-quote" title={c.quote}>
        {lost ? <span className="cm-lost">Its words are gone · </span> : null}“{c.quote}”
      </p>
      {edit ? (
        <>
          <textarea
            ref={ta}
            className="cm-input"
            value={draft}
            rows={1}
            placeholder="Add a comment…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onCancel());
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), onSave(draft));
            }}
          />
          <div className="cm-acts">
            <button className="cm-btn" onClick={onCancel}>
              Cancel
            </button>
            <button className="cm-btn primary" disabled={!draft.trim()} onClick={() => onSave(draft)} title={`${MOD}↵`}>
              {c.text ? 'Save' : 'Comment'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="cm-text">{c.text}</p>
          <div className="cm-foot">
            <span className="cm-when">{whenLabel(c.updatedAt ?? c.createdAt)}{c.updatedAt && c.updatedAt - c.createdAt > 60_000 ? ' · edited' : ''}</span>
            <span className="cm-tools">
              {!c.resolved && (
                <IconBtn label="Edit" onClick={onEdit}>
                  <path d="M4 20h4L19 9l-4-4L4 16z M14 6l4 4" />
                </IconBtn>
              )}
              <IconBtn label={c.resolved ? 'Reopen' : 'Mark done'} onClick={() => void onResolve()}>
                {c.resolved ? <path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" /> : <path d="M5 12.5l4.5 4.5L19 7" />}
              </IconBtn>
              <IconBtn label="Delete" onClick={onDelete}>
                <path d="M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13" />
              </IconBtn>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button className="cm-icon" title={label} aria-label={label} onClick={(e) => (e.stopPropagation(), onClick())}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}

/* ---------------------------------------------------------------- PDFs */

/** comments beside a PDF: each sits level with the first rectangle of its words on its page (`.pdf-page[data-page]`) */
export function PageComments({
  item,
  host,
  active,
  fresh,
  onActive,
  onHover,
  onFresh,
  onFlash,
}: {
  item: Item;
  host: HTMLElement | null;
  active: string | null;
  fresh: string | null;
  onActive: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onFresh: (id: string | null) => void;
  /** show a comment's words for a moment (a done one, or while comments are hidden) */
  onFlash: (id: string) => void;
}) {
  const { ui } = useUi();
  const on = shown(ui);
  const showResolved = ui[RESOLVED_KEY] === '1';
  const list = useMemo(() => (item.comments ?? []).filter((c) => showResolved || !c.resolved), [item.comments, showResolved]);
  const [room, setRoom] = useState(0);
  const [tick, setTick] = useState(0);
  const [want, setWant] = useState<Record<string, number | null>>({});
  useEffect(() => {
    if (!host) return;
    const ro = new ResizeObserver(() => (setRoom(roomFor(host.clientWidth)), setTick((t) => t + 1)));
    ro.observe(host);
    if (host.firstElementChild) ro.observe(host.firstElementChild);
    return () => ro.disconnect();
  }, [host]);
  const visible = on && room > 0 && list.length > 0;
  useLayoutEffect(() => {
    if (!host) return;
    host.style.setProperty('--cm-room', visible ? `${room}px` : '0px');
    return () => void host.style.removeProperty('--cm-room');
  }, [host, visible, room]);
  useLayoutEffect(() => {
    if (!host || !visible) return;
    const hb = host.getBoundingClientRect();
    const next: Record<string, number | null> = {};
    for (const c of list) {
      const pg = host.querySelector<HTMLElement>(`.pdf-page[data-page="${c.page}"]`);
      const r = c.rects?.[0];
      if (!pg || !r) {
        next[c.id] = null;
        continue;
      }
      const b = pg.getBoundingClientRect();
      next[c.id] = b.top - hb.top + host.scrollTop + r[1] * b.height;
    }
    setWant((w) => (same(w, next) ? w : next));
  }, [host, visible, list, tick]);
  useJump(item.id, (id) => {
    const c = (item.comments ?? []).find((x) => x.id === id);
    const pg = c && host?.querySelector<HTMLElement>(`.pdf-page[data-page="${c.page}"]`);
    if (!c || !host || !pg) return;
    const y = pg.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop + (c.rects?.[0]?.[1] ?? 0) * pg.offsetHeight;
    host.scrollTo({ top: Math.max(0, y - host.clientHeight / 3), behavior: 'smooth' });
    if (visible && list.some((x) => x.id === id)) onActive(id);
    else onFlash(id);
  });
  if (!host || !visible) return null;
  return <CommentColumn itemId={item.id} comments={list} want={want} active={active} fresh={fresh} width={room - 36} onActive={onActive} onHover={onHover} onFresh={onFresh} />;
}

/** a new comment on a PDF selection (page + rectangles); returns its id */
export function newPdfComment(s: { text: string; page: number; rects: [number, number, number, number][] }): NoteComment {
  return { id: uid('cm'), quote: tidyQuote(s.text), page: s.page, rects: s.rects, text: '', createdAt: Date.now() };
}
