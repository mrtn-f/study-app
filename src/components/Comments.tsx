/*
 * Comments beside the text (notes, pages, PDFs): blocks in a margin column on the right, each level with the words it
 * is on, which get a soft underline in the text. A switch in every document's top bar shows or hides them in that
 * window (`ui['comments.show']`, lib/comments.ts, lib/windowUi.ts).
 *
 *   TextComments   notes and pages: anchors are quotes, found in the rendered text (read view, Text editor, Notes
 *                  editor); the band and line under the words are drawn in a layer behind the text (`Bands`), so
 *                  nothing is written into the editor's DOM.
 *   CommentColumn  the blocks themselves, laid out so they never overlap (`layoutBlocks`); PdfView uses it directly
 *                  with positions from the page + rectangles it saved.
 *   CommentsToggle the top-bar switch (speech bubble + number of open comments).
 *
 * New comment: select words → the comment button in the selection menu (Text editor), the small "Comment" pill (read
 * view, PDF), ⇧⌘C, or ⌘K "Comment on the selection". The block opens with the cursor in it; ⌘↵ saves, esc cancels.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { spotY } from '../lib/pdfDom';
import type { Item, NoteComment } from '../types';
import { useStore, useUi } from '../store';
import { uid } from '../lib/ids';
import { isMacPlatform } from '../lib/platform';
import { toast } from './Toast';
import { imageSrc, renderMarkdown } from '../lib/markdown';
import '../styles/comments.css';
import { ClaudeMark, askAboutSelection, askFollowUpOnComment } from './AskClaude';
import { addComment, anchorAt, onWhat, picKey, picLabel, CONFIRM_KEY, SIDE_KEY, bandRows, type Row, findQuote, historyOf, indexParts, layoutBlocks, patchComment, removeComment, resolveComment, restoreComment, RESOLVED_KEY, shown, showDeleted, SHOW_KEY, strip, tidyQuote, together, whenLabel, hiddenLook, markGroups } from '../lib/comments';
import { confirmDialog } from './Confirm';
import { pinLabel, takesPins } from '../lib/pins';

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

/** the top-bar switch: the comments in this window on / off (a single window: also for the next document) */
export function CommentsToggle({ item, className = 'tb-btn' }: { item: Item; className?: string }) {
  const [on, setOn] = useCommentsShown();
  const n = (item.comments ?? []).filter((c) => !c.resolved).length;
  const label = on ? 'Hide comments' : 'Show comments';
  return (
    <button
      className={`${className} cm-toggle ${on ? 'on' : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setOn(!on)}
      title={`${label}\nComment on ${takesPins(item) ? 'a spot' : 'selected words'}: ${COMMENT_KEY}`}
      aria-label={label}
      aria-pressed={on}
    >
      <CommentGlyph />
      {n > 0 && <span className="cm-count">{n}</span>}
      {!on && <span className="cm-off" aria-hidden />}
    </button>
  );
}

/** opens / closes the comment history beside the document */
export function HistoryToggle({ className = 'tb-btn' }: { className?: string }) {
  const { ui, setUi } = useUi();
  const side = ui[SIDE_KEY] === '1';
  return (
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
  );
}

const stamp = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });

/* ---------------------------------------------------------------- history sidebar */

/** "show me this comment": the document's TextComments / PageComments scroll to its words (or where they were) */
const JUMP = 'mystudy:comment-jump';
/** `from`: something in the same window, when the document is open in several */
export function jumpToComment(itemId: string, id: string, from?: Element | null) {
  // the document may just be opening: its comments pick it up when they are there
  pending = from ? null : { itemId, id, until: Date.now() + 6000 };
  window.dispatchEvent(new CustomEvent(JUMP, { detail: { itemId, id, win: from?.closest('.wm-group') } }));
}
let pending: { itemId: string; id: string; until: number } | null = null;
export function useJump(itemId: string, host: HTMLElement | null | undefined, go: (id: string) => void) {
  const ref = useRef({ go, host });
  ref.current = { go, host };
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ itemId: string; id: string; win?: Element | null }>).detail;
      const { go, host } = ref.current;
      if (d.itemId === itemId && (!d.win || !host || d.win.contains(host))) (host && (pending = null), go(d.id));
    };
    window.addEventListener(JUMP, on);
    return () => window.removeEventListener(JUMP, on);
  }, [itemId]);
  useEffect(() => {
    if (!host || pending?.itemId !== itemId) return;
    const t = window.setTimeout(() => {
      const p = pending;
      pending = null;
      if (p?.itemId === itemId && Date.now() < p.until) ref.current.go(p.id);
    }, 450); // once the text / pages are laid out
    return () => window.clearTimeout(t);
  }, [host, itemId]);
}

/**
 * The comment history beside a document, like the outline: every comment, done ones included, with when it was added,
 * edited, marked done or reopened. A click shows it in the text (a done one: the words it was on flash); the round
 * button on a done one restores it.
 */
export function CommentSidebar({ item }: { item: Item }) {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const rows = historyOf(item, showDeleted(ui));
  const gone = rows.filter((r) => r.deleted).length;
  const done = rows.filter((r) => !r.deleted && r.c.resolved).length;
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
      <p className="cm-side-sum">{rows.length ? `${rows.length - done - gone} open · ${done} done${gone ? ` · ${gone} deleted` : ''}` : `No comments yet. ${takesPins(item) ? 'Press' : 'Select words and press'} ${COMMENT_KEY}${takesPins(item) ? ', then click a spot' : ''}.`}</p>
      <div className="cm-side-list">
        {rows.map(({ c, deleted, events }) => (
          <div
            key={c.id}
            role="button"
            tabIndex={0}
            className={`cm-hist-row ${c.resolved ? 'done' : ''} ${deleted ? 'deleted' : ''}`}
            onClick={(e) => jumpToComment(item.id, c.id, e.currentTarget)}
            onKeyDown={(e) => e.key === 'Enter' && jumpToComment(item.id, c.id, e.currentTarget)}
            title={deleted || c.resolved ? 'Show where it was' : takesPins(item) ? 'Show it on the page' : 'Show it in the text'}
          >
            <div className="cm-hist-body">
              <p className="cm-quote">
                {deleted && <span className="cm-hist-tag">Deleted · </span>}
                {c.page ? `p. ${c.page} · ` : ''}{c.pin ? pinLabel(item, c) : onWhat(c)}
              </p>
              {c.ai && (
                <p className="cm-ai-q">
                  <ClaudeMark size={12} /> {c.ai.q}
                  {c.ai.more?.length ? <span className="cm-hist-n"> · +{c.ai.more.length} follow-up{c.ai.more.length > 1 ? 's' : ''}</span> : null}
                </p>
              )}
              <p className="cm-text">{c.text || <i className="muted">(empty)</i>}</p>
              <p className="cm-hist-events">
                {events.map((e, n) => (
                  <span key={n}>
                    {e.what} {stamp(e.at)}
                  </span>
                ))}
              </p>
            </div>
            {(c.resolved || deleted) && (
              <button
                className="cm-restore"
                title={deleted ? 'Restore the deleted comment: back beside the text' : 'Restore: back beside the text'}
                aria-label="Restore the comment"
                onClick={(e) => {
                  e.stopPropagation();
                  const from = e.currentTarget.closest('.wm-group');
                  update((d) => (deleted ? restoreComment(d, item.id, c.id) : resolveComment(d, item.id, c.id, false)));
                  window.setTimeout(() => jumpToComment(item.id, c.id, from), 60);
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

/* ---------------------------------------------------------------- ⌘K / ⇧⌘C: comment on the selection */

/** ⇧⌘C (Ctrl+Shift+C): comment on the selection. ⌥⌘M too in a browser (the Mac app's Window menu takes ⌥⌘M); ⌥⌘C opens Cards */
const MOD = isMacPlatform ? '⌘' : 'Ctrl+';
export const COMMENT_KEY = isMacPlatform ? '⇧⌘C' : 'Ctrl+Shift+C';
export const isCommentKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && ((e.shiftKey && !e.altKey && e.code === 'KeyC') || (e.altKey && !e.shiftKey && e.code === 'KeyM'));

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
/** the words of a comment shown from the history flash for a moment (also done ones and hidden comments) */
let flashTimer = 0;
export function flashRange(r: Range) {
  if (!HL) return;
  window.clearTimeout(flashTimer);
  CSS.highlights.set('mystudy-comment-flash', new Highlight(r));
  flashTimer = window.setTimeout(() => CSS.highlights.delete('mystudy-comment-flash'), 2400);
}
/* ---------------------------------------------------------------- the band + line under commented words */

const LINE = 'p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, pre, figcaption, summary, div';
/** where the words of a comment are, one box per row, relative to `box`: a formula counts as a whole, not letter by letter */
function bandsOf(ns: Text[], from: [number, number], to: [number, number], box: DOMRect): Row[] {
  const parts: (Row & { line: unknown })[] = [];
  const add = (r: DOMRect, line: unknown) => r.width > 0 && r.height > 0 && parts.push({ l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top, line });
  let math: Element | null = null;
  const rg = document.createRange();
  for (let i = from[0]; i <= to[0]; i++) {
    const n = ns[i];
    const line = n.parentElement?.closest(LINE);
    const k = n.parentElement?.closest('.katex');
    if (k) {
      if (k !== math) for (const b of k.querySelectorAll('.base')) add(b.getBoundingClientRect(), line);
      math = k;
      continue;
    }
    rg.setStart(n, i === from[0] ? from[1] : 0);
    rg.setEnd(n, i === to[0] ? to[1] + 1 : n.length);
    if (rg.toString().trim()) for (const r of rg.getClientRects()) add(r, line);
  }
  return bandRows(parts);
}

/** behind the text: an even band per row with a line below it. Highlights and code keep their own colour on top of it */
function Bands({ all, on }: { all: Row[]; on: Row[] }) {
  const box = (r: Row, i: number, line = false) => <i key={i} style={{ left: r.l, top: line ? r.b : r.t, width: r.r - r.l, height: line ? undefined : r.b - r.t }} />;
  return (
    <div className="cm-bands" aria-hidden>
      <div className="soft">{all.map((r, i) => box(r, i))}</div>
      <div className="strong">{on.map((r, i) => box(r, i))}</div>
      <div className="lines">{[...all, ...on].map((r, i) => box(r, i, true))}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- notes + pages */

export interface CommentHandle {
  /** comment on the current selection (in this text); false when there is none */
  start: () => boolean;
  /** where a comment on the current selection would sit (its words + prefix), without adding one: Ask Claude saves its answer there */
  anchor: () => { quote: string; prefix?: string } | null;
}

/** width the column needs on the right of a scroller of width w (0 = no room: comments only via the switch's count) */
export const roomFor = (w: number) => (w >= 980 ? 300 : w >= 640 ? 240 : w >= 420 ? 200 : 0);

/**
 * Where the comment column and the text go. With a centred text column (`textMax`) the comments sit close beside the
 * text (`GAP`), and the text stays at its usual spot (centred as if there were no comments) as long as the column fits
 * between it and the "On this page" bars (`bars` px kept clear at the scroller's right edge). Otherwise, in order: the
 * text moves left as far as needed, then it gets narrower down to `minText`, then the comments get narrower.
 * Full-width pages and the collapsed icon column (`!canShrink`) keep the column at the right edge, clear of the bars.
 * Hidden comments (icons, `like` = the room the shown ones take) leave the text exactly where it is beside shown ones; only
 * a text that had to get much narrower for them (under 640 px) grows again, to the right (up to `softMax`), its left edge stays.
 * Returns `shift` (column's distance from the right edge beyond 16 px), `pad` (extra text padding beyond the column's
 * room, may be negative) and the column's `room`.
 */
export function fitBesideBars(o: { width: number; room: number; bars: number; textMax: number; canShrink: boolean; minText?: number; like?: number; softMax?: number }): { shift: number; pad: number; room: number } {
  const { width, room, bars, textMax, canShrink } = o;
  const minText = o.minText ?? 480;
  if (!room || width <= 0) return { shift: 0, pad: 0, room };
  if (textMax && !canShrink && o.like) {
    const on = fitBesideBars({ ...o, room: o.like, canShrink: true, like: undefined });
    let P = 40 + on.room + on.pad;
    const tw = width - 40 - P;
    // a little narrower than usual is no reason to wrap every line anew
    if (tw < Math.min(textMax, 640)) P = Math.min(P, width - 40 - Math.max(tw, Math.min(o.softMax ?? textMax, width - 80 - room - bars)));
    return { shift: bars, pad: P - 40 - room, room };
  }
  if (!textMax || !canShrink) {
    if (!bars) return { shift: 0, pad: 0, room };
    const avail = width - 80 - room;
    const slack = textMax ? Math.max(0, (avail - textMax) / 2) : 0;
    if (slack >= bars) return { shift: bars, pad: 0, room };
    if (avail - bars >= minText || !canShrink) return { shift: bars, pad: Math.ceil(bars - slack), room };
    return { shift: bars, pad: 0, room: room - bars };
  }
  const GAP = 28;
  const EDGE = 16;
  let col = room - 36;
  const limit = width - EDGE - bars; // the column's right edge stays left of this
  let tw = Math.max(0, Math.min(textMax, width - 80));
  let left = (width - tw) / 2; // the text's usual spot
  const over = left + tw + GAP + col - limit;
  if (over > 0) left = Math.max(40, left - over);
  if (left + tw + GAP + col > limit) {
    const fit = limit - GAP - col - 40;
    if (fit >= minText) tw = fit;
    else {
      tw = Math.min(tw, minText);
      col = Math.max(120, limit - GAP - tw - 40);
    }
  }
  // the right padding that puts a centred text of width tw at `left`
  const P = tw < textMax ? width - 40 - tw : 40 + width - tw - 2 * left;
  const colRight = width - (left + tw + GAP + col);
  return { shift: Math.max(0, Math.round(colRight - EDGE)), pad: Math.round(P - 40 - (col + 36)), room: col + 36 };
}

/* ---------------------------------------------------------------- comments on pictures */

const PICS = 'img.note-img, img.g-pic';
/** a picture's own source ('file:<id>' …), as a picture comment keeps it (`NoteComment.pic`) */
export function picKeyOf(img: HTMLImageElement): string {
  const fig = img.closest('figure.g-item') as HTMLElement | null;
  return picKey(fig?.dataset.src || img.dataset.src || img.getAttribute('src') || '');
}
/** the picture a comment is on: the picN-th picture with its source (the last one when there are fewer now) */
function findPic(root: HTMLElement, c: Pick<NoteComment, 'pic' | 'picN'>, skip?: string): HTMLImageElement | null {
  if (!c.pic) return null;
  const all = Array.from(root.querySelectorAll<HTMLImageElement>(PICS)).filter((i) => !(skip && i.closest(skip)) && picKeyOf(i) === c.pic);
  return all[Math.min(c.picN ?? 0, all.length - 1)] ?? null;
}
/** where a comment on this picture sits: its source, which one of the pictures with that source, and its label */
export function picAnchor(root: HTMLElement, img: HTMLImageElement): { quote: string; pic: string; picN?: number } {
  const pic = picKeyOf(img);
  const n = Array.from(root.querySelectorAll<HTMLImageElement>(PICS)).filter((i) => picKeyOf(i) === pic).indexOf(img);
  const fig = img.closest('figure.g-item') as HTMLElement | null;
  const name = fig?.dataset.head || fig?.querySelector('.g-head')?.textContent || (fig ? '' : img.alt);
  return { quote: picLabel(name), pic, ...(n > 0 ? { picN: n } : {}) };
}
/** top of a picture on screen; one in a folded section counts as the heading above it */
function picTop(img: HTMLImageElement, root: HTMLElement): number {
  const r = img.getBoundingClientRect();
  if (r.width || r.height) return r.top;
  let el: Element | null = img;
  while (el && el.parentElement !== root) el = el.parentElement;
  while (el && !(el as HTMLElement).offsetHeight) el = el.previousElementSibling;
  return el ? el.getBoundingClientRect().top : root.getBoundingClientRect().top;
}

/** the comment columns showing pictures (TextComments): the picture menus comment through them (PictureMenu.tsx) */
const picCommenters = new Map<HTMLElement, (img: HTMLImageElement) => void>();
export function pictureCommenter(img: HTMLImageElement): ((img: HTMLImageElement) => void) | null {
  for (const [root, f] of picCommenters) if (root.isConnected && root.contains(img)) return f;
  return null;
}

export function TextComments({
  item,
  root,
  host,
  skip,
  pill = true,
  handle,
  bars = 0,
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
  /** px the column must keep clear of the scroller's right edge for the "On this page" bars (0 = none) */
  bars?: number;
}) {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const on = shown(ui);
  const showResolved = ui[RESOLVED_KEY] === '1';
  const comments = useMemo(() => item.comments ?? [], [item.comments]);
  const list = useMemo(() => comments.filter((c) => showResolved || !c.resolved), [comments, showResolved]);
  const [want, setWant] = useState<Record<string, number | null>>({});
  // the active comment(s): beside their words, slid out; several when they are on the same words
  const [act, setAct] = useState<string[]>([]);
  const setActive = useCallback((id: string | null) => setAct((a) => (id ? (a.length === 1 && a[0] === id ? a : [id]) : a.length ? [] : a)), []);
  const [hover, setHover] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [room, setRoom] = useState(0);
  const [hostW, setHostW] = useState(0);
  const [sel, setSel] = useState<DOMRect | null>(null);
  const ranges = useRef<Record<string, Range>>({});
  const picEls = useRef<Record<string, HTMLImageElement>>({});
  const [bands, setBands] = useState<{ all: Row[]; on: Row[] }>(NO_BANDS);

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

  /** the words of a selection and the characters before them, as a comment keeps them (null: no words in it) */
  const anchorOf = useCallback(
    (r: Range): { quote: string; prefix: string } | null => {
      const ns = nodes();
      const ix = indexParts(ns.map((n) => n.data));
      const a = offsetOf(ns, r.startContainer, r.startOffset);
      const b = offsetOf(ns, r.endContainer, r.endOffset);
      if (b <= a) return null;
      return { quote: tidyQuote(textBetween(ns, ix.at[a], ix.at[b - 1])), prefix: anchorAt(ix, a).prefix };
    },
    [nodes],
  );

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
      setHostW(host.clientWidth);
      bump();
    });
    ro.observe(root);
    ro.observe(host);
    return () => (mo.disconnect(), ro.disconnect(), cancelAnimationFrame(raf));
  }, [root, host]);

  // something beside the page came or went: the new width counts at once, not a frame later
  useLayoutEffect(() => {
    if (!host || host.clientWidth === hostW) return;
    setRoom(roomFor(host.clientWidth));
    setHostW(host.clientWidth);
  });

  // hidden comments stay as small boxes with a comment icon (mini), which open on hover
  const beside = !!host?.closest('.session-side'); // the lecture beside a flashcard: too slim for the column = small boxes too
  const mini = !on || (beside && !room);
  // Settings → Comments: or as a number beside their line (marks), or not at all
  const look = hiddenLook(ui);
  const marks = !on && look === 'marks';
  const visible = (room > 0 || (beside && hostW >= 240)) && list.length > 0 && (on || look !== 'none');
  const [textRight, setTextRight] = useState(0);
  // beside the "On this page" bars: move the column left, then the text, then narrow the column (fitBesideBars)
  const wide = !!host?.closest('.tw-wide');
  // the document's own text width (components/TextWidth.tsx)
  const textW = parseFloat(host?.closest<HTMLElement>('.note-view, .ne')?.style.getPropertyValue('--text-w') ?? '') || 760;
  const slim = !!host?.closest('.note-view.narrow');
  // a Notes page counts its own padding, a narrow note has less beside it: how wide the text gets without its left edge moving
  const page = root?.closest('.ne-page');
  const softMax = page ? (parseFloat(getComputedStyle(page).maxWidth) || 780) - 80 : slim ? textW - 20 : textW;
  const fit = fitBesideBars({ width: hostW, room: mini ? MINI_ROOM : room, bars: visible ? bars : 0, textMax: wide ? 0 : textW, canShrink: !mini, minText: beside ? 300 : undefined, like: mini && !beside ? room : undefined, softMax });
  // fitBesideBars counts with 40 px beside the text, a narrow note has 20
  const iconSpace = Math.max(0, fit.room + fit.pad) + (slim && (!mini || (!beside && !wide)) ? 20 : 0);
  // marks: the text keeps its usual spot and only gives way where there is no room for them beside it
  const markNeed = MARK_GAP + MARK_W + markEdge(bars);
  const space = !marks ? iconSpace : wide || (hostW - textW) / 2 < markNeed ? markNeed - (slim ? 20 : 40) : 0;
  // the room on the right: CSS variables on the scroller (React doesn't own them, so they stay)
  useLayoutEffect(() => {
    if (!host) return;
    host.style.setProperty('--cm-room', visible ? `${space}px` : '0px');
    host.style.setProperty('--cm-shift', `${fit.shift}px`);
    return () => {
      host.style.removeProperty('--cm-room');
      host.style.removeProperty('--cm-shift');
    };
  }, [host, visible, space, fit.shift]);

  // find every comment's words, underline them, and note how far down they are
  useLayoutEffect(() => {
    if (!root || !host || !visible) {
      ranges.current = {};
      setBands(NO_BANDS);
      return;
    }
    const ns = nodes();
    const ix = indexParts(ns.map((n) => n.data));
    const hb = host.getBoundingClientRect();
    const next: Record<string, number | null> = {};
    const rs: Record<string, Range> = {};
    const pe: Record<string, HTMLImageElement> = {};
    const rows: Record<string, Row[]> = {};
    const box = root.parentElement!.getBoundingClientRect();
    for (const c of list) {
      if (c.pic) {
        const img = findPic(root, c, skip);
        if (img) pe[c.id] = img;
        next[c.id] = img ? picTop(img, root) - hb.top + host.scrollTop : null;
        continue;
      }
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
      rows[c.id] = bandsOf(ns, s, e, box);
      next[c.id] = topOf(r, root) - hb.top + host.scrollTop;
    }
    ranges.current = rs;
    picEls.current = pe;
    setWant((w) => (same(w, next) ? w : next));
    setTextRight(Math.round(root.getBoundingClientRect().right - hb.left));
    // an unticked comment (hoverOnly) and every hidden one light their words only while the block is pointed at
    const quiet = (id: string) => mini || !!list.find((c) => c.id === id)?.hoverOnly;
    const lit = hover ? [hover] : act.filter((id) => !quiet(id));
    const drawn = { all: mini ? [] : list.filter((c) => !c.resolved && !c.hoverOnly).flatMap((c) => rows[c.id] ?? []), on: lit.flatMap((id) => rows[id] ?? []) };
    setBands((o) => (JSON.stringify(o) === JSON.stringify(drawn) ? o : drawn));
  }, [root, host, visible, mini, list, tick, act, hover, nodes, skip]);

  const start = useCallback(
    (given?: Range) => {
      const s = window.getSelection();
      const r = given ?? (s?.rangeCount ? s.getRangeAt(0) : null);
      if (!root || !r || r.collapsed || !root.contains(r.commonAncestorContainer)) {
        toast('Select the words you want to comment on first');
        return false;
      }
      const at = anchorOf(r);
      if (!at) {
        toast('Select some words to comment on (not only a picture or the title)');
        return false;
      }
      const c: NoteComment = { id: uid('cm'), ...at, text: '', createdAt: Date.now() };
      update((d) => addComment(d, item.id, c));
      if (!on) setUi(SHOW_KEY, '1');
      if (showResolved) setUi(RESOLVED_KEY, '0');
      setFresh(c.id);
      setActive(c.id);
      setSel(null);
      return true;
    },
    [root, anchorOf, update, item.id, on, setUi, showResolved],
  );
  // a comment on a picture (picture menus): beside the picture, nothing underlined
  const startPic = useCallback(
    (img: HTMLImageElement) => {
      if (!root?.contains(img)) return;
      const c: NoteComment = { id: uid('cm'), ...picAnchor(root, img), text: '', createdAt: Date.now() };
      update((d) => addComment(d, item.id, c));
      if (!on) setUi(SHOW_KEY, '1');
      if (showResolved) setUi(RESOLVED_KEY, '0');
      if (!room) toast('The window is too narrow for comments beside the page');
      setFresh(c.id);
      setActive(c.id);
    },
    [root, update, item.id, on, setUi, showResolved, room, setActive],
  );
  useEffect(() => {
    if (!root) return;
    picCommenters.set(root, startPic);
    return () => {
      if (picCommenters.get(root) === startPic) picCommenters.delete(root);
    };
  }, [root, startPic]);
  // a click on a picture shows the comments on it
  useEffect(() => {
    if (!root) return;
    const click = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!(t instanceof HTMLImageElement) || !t.matches(PICS)) return;
      const hits = Object.entries(picEls.current)
        .filter(([, el]) => el === t)
        .map(([id]) => id);
      if (hits.length) setAct((a) => (same1(a, hits) ? a : hits));
    };
    root.addEventListener('click', click);
    return () => root.removeEventListener('click', click);
  }, [root]);
  if (handle)
    handle.current = {
      start: () => start(),
      anchor: () => {
        const s = window.getSelection();
        const r = s?.rangeCount ? s.getRangeAt(0) : null;
        return root && r && !r.collapsed && root.contains(r.commonAncestorContainer) ? anchorOf(r) : null;
      },
    };

  // from the history: scroll to its words; an open comment beside the text becomes active, anything else flashes
  useJump(item.id, host, (id) => {
    const c = comments.find((x) => x.id === id) ?? item.deletedComments?.find((x) => x.id === id);
    if (!c || !root || !host) return;
    if (c.pic) {
      const img = findPic(root, c, skip);
      if (!img) return toast('That picture is no longer on the page');
      const y = picTop(img, root) - host.getBoundingClientRect().top + host.scrollTop;
      host.scrollTo({ top: Math.max(0, y - host.clientHeight / 3), behavior: 'smooth' });
      if (visible && !mini && list.some((x) => x.id === id)) setActive(id);
      return;
    }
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
    if (visible && !mini && list.some((x) => x.id === id)) setActive(id);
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
      // every comment on these words shows: the one starting nearest the caret first, the others right below it
      const hits = Object.entries(ranges.current)
        .filter(([, x]) => x.isPointInRange(r.startContainer, r.startOffset))
        .sort(([, a], [, b]) => b.compareBoundaryPoints(Range.START_TO_START, a))
        .map(([id]) => id);
      setAct((a) => (hits.length ? (same1(a, hits) ? a : hits) : a[0] === fresh && fresh ? a : a.length ? [] : a));
    };
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, [root, start, pill, fresh]);

  // ⇧⌘C (Ctrl+Shift+C): comment on the selection
  useEffect(() => {
    if (!root) return;
    const key = (e: KeyboardEvent) => {
      if (!isCommentKey(e)) return;
      const s = window.getSelection();
      if (!s?.rangeCount || s.isCollapsed || !root.contains(s.getRangeAt(0).commonAncestorContainer)) return;
      e.preventDefault();
      start();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [root, start]);

  if (!host) return null;
  return (
    <>
      {visible && marks && <CommentMarks itemId={item.id} comments={list} want={want} x={Math.min(textRight + MARK_GAP, hostW - markEdge(bars) - MARK_W)} hostW={hostW} edge={markEdge(bars)} onHover={setHover} />}
      {visible && !marks && (
        <CommentColumn
          itemId={item.id}
          comments={list}
          want={want}
          active={act}
          fresh={fresh}
          width={fit.room - 36}
          mini={mini}
          onActive={setActive}
          onHover={setHover}
          onFresh={setFresh}
        />
      )}
      {root?.parentElement && (bands.all.length > 0 || bands.on.length > 0) && createPortal(<Bands {...bands} />, root.parentElement)}
      {sel && (
        <SelectionMenu
          at={sel}
          onComment={() => start()}
          onAsk={() => {
            const s = window.getSelection();
            const r = s?.rangeCount ? s.getRangeAt(0) : null;
            askAboutSelection({ itemId: item.id, cm: r && root?.contains(r.commonAncestorContainer) ? (anchorOf(r) ?? undefined) : undefined });
            setSel(null);
          }}
        />
      )}
    </>
  );
}

/** hidden comments as numbers beside their line: their size, how far from the text, and how far from the window's edge (with the chapter bars there: clear of them) */
const MARK_W = 28;
const MARK_GAP = 12;
const markEdge = (bars: number) => (bars ? 42 : 12);

/**
 * Hidden comments as small numbers beside their line (Settings → Comments). A click opens the comments of that line
 * beside the mark, or below it where there is no room, one line at a time; Esc or a click elsewhere closes them.
 */
function CommentMarks({ itemId, comments, want, x, hostW, edge, onHover, onReveal }: { itemId: string; comments: NoteComment[]; want: Record<string, number | null>; /** left edge of the marks in the scroller */ x: number; hostW: number; edge: number; onHover: (id: string | null) => void; onReveal?: (page: number, y: number) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = markGroups(comments.map((c) => ({ id: c.id, y: want[c.id] ?? null })));
  const at = open ? groups.find((g) => g.ids.includes(open)) : undefined;
  useEffect(() => {
    if (!at) return;
    const away = (e: Event) => {
      const t = e.target as Element;
      // a comment being written stays open
      if (t.closest?.('.cm-col.one, .cm-mark, .toasts, [role=dialog], .rt-pop') || document.querySelector('.cm-col.one textarea')) return;
      setOpen(null);
      onHover(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.cm-col.one textarea')) return;
      e.stopPropagation();
      setOpen(null);
      onHover(null);
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc, true);
    return () => (document.removeEventListener('pointerdown', away), window.removeEventListener('keydown', esc, true));
  }, [at, onHover]);
  const width = Math.min(264, hostW - edge - 12);
  const beside = x + MARK_W + 8 + width <= hostW - edge;
  const shownIn = at ? comments.filter((c) => at.ids.includes(c.id)) : [];
  return (
    <>
      {groups.map((g) => {
        const first = comments.find((c) => c.id === g.ids[0])!;
        const ai = g.ids.every((id) => comments.find((c) => c.id === id)?.ai);
        return (
          <button
            key={g.ids[0]}
            className={`cm-mark ${g === at ? 'on' : ''} ${ai ? 'cm-ai' : ''}`}
            style={{ left: x, top: g.y }}
            aria-expanded={g === at}
            aria-label={g.ids.length === 1 ? `1 comment: ${first.text || first.quote}` : `${g.ids.length} comments`}
            onMouseEnter={() => !at && onHover(g.ids[0])}
            onMouseLeave={() => !at && onHover(null)}
            onClick={() => (setOpen(g === at ? null : g.ids[0]), onHover(g === at ? null : g.ids[0]))}
          >
            {g.ids.length}
          </button>
        );
      })}
      {at && (
        <CommentColumn
          itemId={itemId}
          comments={shownIn}
          want={Object.fromEntries(shownIn.map((c) => [c.id, at.y + (beside ? 0 : MARK_W + 8)]))}
          active={null}
          fresh={null}
          width={width}
          left={beside ? x + MARK_W + 8 : hostW - edge - width}
          onActive={NO_OP}
          onHover={(id) => onHover(id ?? at.ids[0])}
          onFresh={NO_OP}
          onReveal={onReveal}
        />
      )}
    </>
  );
}
const NO_OP = () => undefined;

/** lines a long comment shows before "… more" */
const LINES = 5;
/** room on the right while comments are hidden: a slim strip of comment-icon boxes */
export const MINI_ROOM = 52;
/** height of a hidden comment's box */
const MINI_H = 30;

/**
 * The floating menu over selected words where the text isn't edited (a Library page's Read view, PDFs): comment on
 * them, copy them. Shown above the selection like the Text editor's menu.
 */
export function SelectionMenu({ at, onComment, onAsk, extra }: { at: DOMRect; onComment: () => void; onAsk?: () => void; extra?: ReactNode }) {
  const top = at.top > 70 ? at.top - 48 : at.bottom + 10;
  return createPortal(
    <div className="rt-pop rt-bubble cm-selmenu" style={{ left: Math.min(Math.max(at.left + at.width / 2, 140), window.innerWidth - 140), top, transform: 'translate(-50%, 0)' }} onMouseDown={(e) => e.preventDefault()}>
      <div className="rt-row">
        <button className="cm-selmenu-main" onClick={onComment} title={`Comment  ${COMMENT_KEY}`}>
          <CommentGlyph size={15} /> Comment <kbd>{COMMENT_KEY}</kbd>
        </button>
        <span className="rt-sep" />
        <button
          onClick={() => {
            const t = window.getSelection()?.toString() ?? '';
            void navigator.clipboard?.writeText(t).then(() => toast('Copied'));
          }}
          title={`Copy  ${MOD}C`}
          aria-label="Copy"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M9 9h11v11H9z M5 15H4V4h11v1" />
          </svg>
        </button>
        {onAsk && (
          <button className="ask-sel" onClick={onAsk} title="Ask Claude about the selected words" aria-label="Ask Claude">
            <ClaudeMark size={15} />
          </button>
        )}
        {extra}
      </div>
    </div>,
    document.body,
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

const NO_BANDS: { all: Row[]; on: Row[] } = { all: [], on: [] };
const same1 = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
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
  mini = false,
  tapOpens = false,
  onActive,
  onHover,
  onFresh,
  onReveal,
  numbers,
  draft,
  onPick,
  left,
}: {
  /** the comments of one mark (CommentMarks): where they open in the scroller */
  left?: number;
  /** pins: the number on each comment's pin */
  numbers?: Record<string, number>;
  /** pins: a comment that isn't saved yet (its pin was just placed). Saved with its text, gone when left empty */
  draft?: { id: string; save: (text: string) => void; discard: () => void; type: (text: string) => void };
  /** a click on a comment (pins: show its spot) */
  onPick?: (id: string) => void;
  /** PDFs: go to one of a comment's further passages */
  onReveal?: (page: number, y: number) => void;
  /** comments are hidden: small comment-icon boxes that open on hover */
  mini?: boolean;
  /** a tap on a small icon opens the comment for good (not only while pointing at it) */
  tapOpens?: boolean;
  itemId: string;
  comments: NoteComment[];
  /** top of each comment's words in the scroller (px); null = the words are gone */
  want: Record<string, number | null>;
  /** the active comment, or several on the same words (the first sits level with them) */
  active: string | string[] | null;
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
  /** where the comment being edited was when that began: it keeps still while it grows, the others make room */
  const editAt = useRef(0);

  const acts = (Array.isArray(active) ? active : active ? [active] : []).filter((id) => want[id] != null);
  const placed = comments.filter((c) => want[c.id] != null);
  const lost = comments.filter((c) => want[c.id] == null);
  const [, bump] = useState(0);
  const measure = useCallback(() => {
    const next: Record<string, number> = {};
    for (const c of comments) next[c.id] = mini ? MINI_H : (els.current[c.id]?.offsetHeight ?? 60);
    setH((o) => (Object.keys(next).every((k) => o[k] === next[k]) && Object.keys(o).length === Object.keys(next).length ? o : next));
  }, [comments, mini]);
  useLayoutEffect(measure);
  // a block growing by itself ("…more", typing) moves the ones below it
  useEffect(() => {
    const ro = new ResizeObserver(() => bump((t) => t + 1));
    Object.values(els.current).forEach((el) => el && ro.observe(el));
    return () => ro.disconnect();
  }, [comments, mini]);
  const tops = layoutBlocks(
    placed.map((c) => ({ id: c.id, want: editing === c.id ? editAt.current : want[c.id]!, h: h[c.id] ?? 60 })),
    left != null ? placed.map((c) => c.id) : editing && want[editing] != null ? editing : acts.length ? acts : null,
  );

  // pointing at a block shows it as active at once: outlined, slid out, its words lit, and a thin line from it to its
  // words. It stays where it is (moving it would slide it away from under the pointer); the caret in its words or a
  // jump from the history line it up with them.
  const [pointed, setPointed] = useState<string | null>(null);
  const point = (id: string | null) => {
    if (mini) return onHover(id);
    setPointed(id);
    onHover(id);
  };
  let y = Math.max(0, ...placed.map((c) => tops[c.id] + (h[c.id] ?? 60) + 10));
  for (const c of lost) {
    tops[c.id] = y;
    y += (h[c.id] ?? 60) + 10;
  }

  const set = (id: string, patch: Partial<NoteComment>) => update((d) => patchComment(d, itemId, id, patch));
  const drop = (c: NoteComment) => {
    update((d) => removeComment(d, itemId, c.id));
    if (c.text) toast('Comment deleted (restore it from the history)', { label: 'Undo', run: () => update((d) => restoreComment(d, itemId, c.id)) });
  };
  const link = pointed && want[pointed] != null && tops[pointed] != null ? { from: want[pointed]! + 9, to: tops[pointed] + 16 } : null;

  return (
    <div
      className={`cm-col ${mini ? 'mini' : ''} ${left != null ? 'one' : ''}`}
      style={{ ...(left != null ? { left, right: 'auto' } : {}), width: mini ? MINI_H : width, height: y, ['--cm-w' as string]: `${Math.max(width, 220)}px` } as CSSProperties}
      onClick={(e) => {
        if (e.target === e.currentTarget) return onActive(null);
        const id = (e.target as Element).closest<HTMLElement>('[data-cm]')?.dataset.cm;
        if (tapOpens && mini && id && !(e.target as Element).closest('button, label')) onActive(id);
        if (id && !(e.target as Element).closest('button, label, textarea')) onPick?.(id);
      }}
    >
      {left == null && link && Math.abs(link.from - link.to) > 6 && (
        <svg className="cm-link" style={{ top: Math.min(link.from, link.to) - 2, height: Math.abs(link.from - link.to) + 4 }} viewBox={`0 0 16 ${Math.abs(link.from - link.to) + 4}`} preserveAspectRatio="none" aria-hidden>
          <path
            d={(() => {
              const h = Math.abs(link.from - link.to);
              const [a, b] = link.from < link.to ? [2, h + 2] : [h + 2, 2];
              return `M0 ${a} C 10 ${a}, 6 ${b}, 16 ${b}`;
            })()}
          />
        </svg>
      )}
      {comments.map((c) => (
        <Block
          key={c.id}
          c={c}
          top={tops[c.id] ?? 0}
          on={acts.includes(c.id) || pointed === c.id}
          lost={want[c.id] == null}
          edit={!mini && (editing === c.id || fresh === c.id)}
          mini={mini}
          refEl={(el) => (els.current[c.id] = el)}
          onHover={(x) => point(x ? c.id : null)}
          onEdit={() => ((editAt.current = tops[c.id] ?? 0), setEditing(c.id))}
          number={numbers?.[c.id]}
          onDraft={draft?.id === c.id ? draft : undefined}
          onSave={(text) => {
            setEditing(null);
            if (draft?.id === c.id) return text.trim() ? draft.save(text.trim()) : draft.discard();
            onFresh(null);
            // a pin's comment emptied by hand stays as it was (deleting asks first)
            if (!text.trim()) return c.pin ? undefined : drop(c);
            set(c.id, { text: text.trim() });
          }}
          onCancel={() => {
            setEditing(null);
            if (draft?.id === c.id) return draft.discard();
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
          onDelete={async () => {
            if (c.pin && !(await confirmDialog({ title: 'Delete this comment?', body: `“${c.text}”`, ok: 'Delete', danger: true }))) return;
            drop(c);
          }}
          onReveal={onReveal}
          onDropSpot={(k) => set(c.id, { spots: c.spots?.filter((_, i) => i !== k) })}
          onFollowUp={() => {
            const el = els.current[c.id];
            if (el) askFollowUpOnComment(itemId, c, el.getBoundingClientRect());
          }}
        />
      ))}
      {!mini && showResolved && (
        <button className="cm-resolved-toggle" style={{ top: y }} onClick={() => setUi(RESOLVED_KEY, '0')}>
          Hide done
        </button>
      )}
      {!mini && !showResolved && <ResolvedHint itemId={itemId} top={y} onShow={() => setUi(RESOLVED_KEY, '1')} />}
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
  onHover,
  onEdit,
  onSave,
  onCancel,
  onResolve,
  onDelete,
  onUnderline,
  onFollowUp,
  onReveal,
  onDropSpot,
  mini,
  number,
  onDraft,
}: {
  number?: number;
  /** an unsaved pin comment: what is typed, and leaving the block saves or drops it */
  onDraft?: { type: (text: string) => void; save: (text: string) => void; discard: () => void };
  onReveal?: (page: number, y: number) => void;
  onDropSpot: (k: number) => void;
  mini: boolean;
  /** an AI comment: reopen the conversation to ask Claude a follow-up question */
  onFollowUp: () => void;
  onUnderline: (always: boolean) => void;
  c: NoteComment;
  top: number;
  on: boolean;
  lost: boolean;
  edit: boolean;
  refEl: (el: HTMLDivElement | null) => void;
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
  // a long comment shows five lines; the last one stops a little early with "… more" right after its words
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState<number | null>(null);
  const tx = useRef<HTMLParagraphElement>(null);
  // a question to Claude: the answer is Markdown, shown rendered; five lines, then "more" (measured on the rendered block)
  const aiRef = useRef<HTMLDivElement>(null);
  const [aiLong, setAiLong] = useState(false);
  const aiHtml = useMemo(() => (c.ai ? renderMarkdown(c.text) : ''), [c.ai, c.text]);
  const more = c.ai?.more ?? [];
  const moreHtml = useMemo(() => (open ? more.map((t) => renderMarkdown(t.a)) : []), [open, more]);
  useLayoutEffect(() => {
    const el = aiRef.current;
    if (!el || open) return;
    const long = el.scrollHeight > el.clientHeight + 2;
    if (long !== aiLong) setAiLong(long);
  });
  // measured again only when its words, width or type changed: every try makes the browser lay the page out
  const cutFor = useRef('');
  useLayoutEffect(() => {
    const el = tx.current;
    if (!el || edit) return;
    const st = getComputedStyle(el);
    const key = [el.clientWidth, st.font, st.letterSpacing, c.text].join('\n');
    if (key === cutFor.current) return;
    cutFor.current = key;
    const lh = parseFloat(st.lineHeight) || 19;
    const max = lh * LINES + 2;
    const probe = el.cloneNode(false) as HTMLElement;
    probe.style.cssText = `position:absolute;visibility:hidden;max-height:none;width:${el.clientWidth}px`;
    el.parentElement!.appendChild(probe);
    const fits = (n: number) => ((probe.textContent = c.text.slice(0, n).trimEnd() + '… more'), probe.offsetHeight <= max);
    probe.textContent = c.text;
    let n: number | null = null;
    if (probe.offsetHeight > max) {
      let [lo, hi] = [0, c.text.length];
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (fits(m)) lo = m;
        else hi = m - 1;
      }
      // end on a whole word, and leave a little room on the line
      const sp = c.text.lastIndexOf(' ', Math.max(0, lo - 6));
      n = sp > lo * 0.6 ? sp : Math.max(0, lo - 6);
    }
    probe.remove();
    if (n !== cut) setCut(n);
  });
  return (
    <div
      ref={refEl}
      className={`cm-block ${c.ai ? 'cm-ai' : ''} ${on || edit ? 'on' : ''} ${c.resolved ? 'resolved' : ''} ${lost ? 'lost' : ''} ${mini ? 'mini' : ''}`}
      style={{ transform: `translateY(${top}px)` }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onDoubleClick={() => !edit && !c.resolved && onEdit()}
      data-cm={c.id}
      onBlur={
        onDraft
          ? (e) => {
              const box = e.currentTarget;
              // focus went somewhere else in the app (not just the window losing it): save what was typed, or drop the pin
              window.setTimeout(() => {
                if (!box.isConnected || box.contains(document.activeElement)) return;
                if (draft.trim()) onDraft.save(draft.trim());
                else onDraft.discard();
              }, 0);
            }
          : undefined
      }
    >
      {mini && (
        <span className="cm-mini-icon" aria-hidden>
          <CommentGlyph size={15} />
        </span>
      )}
      {!edit && !c.resolved && !c.pic && !c.pin && (
        <label className="cm-ul" title={c.hoverOnly ? 'Underline the words only while pointing at this comment (tick to always underline)' : 'Words always underlined (untick: only while pointing at this comment)'} onMouseDown={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={!c.hoverOnly} onChange={(e) => onUnderline(e.target.checked)} aria-label="Always underline its words" />
          <span aria-hidden />
        </label>
      )}
      {c.pin ? (
        <p className="cm-quote cm-pin-q">
          {number != null && <span className="cm-pin-n">{number}</span>}
          <span className={lost ? 'cm-lost' : ''}>{c.quote}</span>
        </p>
      ) : c.pic ? (
        <p className="cm-quote cm-pic-q" title={c.quote}>
          {lost ? <span className="cm-lost">The picture is gone · </span> : null}
          {!c.pic.startsWith('h:') && <img src={imageSrc(c.pic)} alt="" aria-hidden />}
          <span>{c.quote}</span>
        </p>
      ) : (
        <p className="cm-quote" title={c.quote}>
          {lost ? <span className="cm-lost">Its words are gone · </span> : null}“{c.quote}”
        </p>
      )}
      {!!c.spots?.length && (
        <div className="cm-spots">
          {c.spots.map((s, k) => (
            <span key={k}>
              <button onClick={(e) => (e.stopPropagation(), onReveal?.(s.page, s.rects[0]?.[1] ?? 0))} title={`Also on “${s.quote}”`}>
                also p. {s.page}
              </button>
              <button aria-label="Take this passage off the comment" title="Take this passage off the comment" onClick={(e) => (e.stopPropagation(), onDropSpot(k))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {c.ai && (
        <p className="cm-ai-q" title="A question you asked Claude about these words">
          <span className="cm-ai-tag">
            <ClaudeMark size={12} /> Asked Claude{c.ai.short ? ' · short' : ''}
          </span>
          <b>{c.ai.q}</b>
        </p>
      )}
      {edit ? (
        <>
          <textarea
            ref={ta}
            className="cm-input"
            value={draft}
            rows={1}
            placeholder="Add a comment…"
            onChange={(e) => (setDraft(e.target.value), onDraft?.type(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onCancel());
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), onSave(draft));
            }}
          />
          {/* the buttons don't take the focus (Safari doesn't give it to them, which would count as leaving) */}
          <div className="cm-acts" onMouseDown={(e) => e.preventDefault()}>
            <button className="cm-btn" onClick={onCancel}>
              Cancel
            </button>
            <button className="cm-btn primary" disabled={!draft.trim()} onClick={() => onSave(draft)} title={`${MOD}↵`}>
              {c.text ? 'Save' : 'Comment'}
            </button>
          </div>
        </>
      ) : c.ai ? (
        <>
          <div
            ref={aiRef}
            className={`cm-text cm-ai-a md ${open ? 'open' : ''} ${aiLong || more.length ? 'can-open' : ''}`}
            dangerouslySetInnerHTML={{ __html: aiHtml }}
            onClick={(e) => {
              // a click on the answer opens it (and its follow-ups) / folds it again
              if ((e.target as HTMLElement).closest('a,button') || !(aiLong || more.length || open)) return;
              e.stopPropagation();
              if (!window.getSelection()?.toString()) setOpen(!open);
            }}
          />
          {open &&
            more.map((t, i) => (
              <div key={i} className="cm-follow">
                <p className="cm-follow-q">
                  <span className="cm-follow-tag">Follow-up</span>
                  <b>{t.q}</b>
                </p>
                <div className="cm-text cm-ai-a open md" dangerouslySetInnerHTML={{ __html: moreHtml[i] ?? '' }} />
              </div>
            ))}
          {(aiLong || open || more.length > 0) && (
            <button className={`cm-more ${open ? 'less' : ''}`} onClick={(e) => (e.stopPropagation(), setOpen(!open))} onDoubleClick={(e) => e.stopPropagation()}>
              {open ? 'less' : more.length ? `${aiLong ? 'more · ' : ''}${more.length} follow-up${more.length > 1 ? 's' : ''}` : 'more'}
            </button>
          )}
          <AiFoot c={c} onResolve={onResolve} onDelete={onDelete} onEdit={onEdit} onFollowUp={onFollowUp} />
        </>
      ) : (
        <>
          <p ref={tx} className="cm-text">
            {cut != null && !open ? c.text.slice(0, cut).trimEnd() + '…' : c.text}
            {open && cut != null && (
              <button className="cm-more less" onClick={(e) => (e.stopPropagation(), setOpen(false))}>
                less
              </button>
            )}
            {!open && cut != null && (
              <button className="cm-more" onClick={(e) => (e.stopPropagation(), setOpen(true))} onDoubleClick={(e) => e.stopPropagation()}>
                more
              </button>
            )}
          </p>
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

/** the foot of a question to Claude: when, and the same tools as a comment */
function AiFoot({ c, onResolve, onDelete, onEdit, onFollowUp }: { c: NoteComment; onResolve: () => void | Promise<void>; onDelete: () => void; onEdit: () => void; onFollowUp: () => void }) {
  return (
    <div className="cm-foot">
      <span className="cm-when">{whenLabel(c.updatedAt ?? c.createdAt)}</span>
      <span className="cm-tools">
        {!c.resolved && (
          <button className="cm-follow-btn" title="Ask Claude a follow-up question (saved in this comment)" onClick={(e) => (e.stopPropagation(), onFollowUp())} onDoubleClick={(e) => e.stopPropagation()}>
            <ClaudeMark size={12} /> Follow up
          </button>
        )}
        {!c.resolved && (
          <IconBtn label="Edit the answer" onClick={onEdit}>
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
  onReveal,
}: {
  /** go to a place in the PDF (it may be folded away) */
  onReveal: (page: number, y: number) => void;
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
    // the pages themselves: they get their new size a moment after the column took its room
    const pages = host.querySelector('.pdf-pages');
    if (pages) ro.observe(pages);
    return () => ro.disconnect();
  }, [host]);
  // beside the workspace there is little room: small icons, and an opened comment lies over the page's edge
  const tight = room > 0 && room < 240;
  const mini = !on || (tight && !active && !fresh);
  const look = hiddenLook(ui);
  const marks = !on && look === 'marks';
  const visible = room > 0 && list.length > 0 && (on || look !== 'none');
  const [pageRight, setPageRight] = useState(0);
  // hidden: the pages keep their place as far as they were at their full width (1100 + 48, PdfView.tsx); else they grow
  const space = tight ? MINI_ROOM : mini ? Math.max(MINI_ROOM, Math.min(room, (host?.clientWidth ?? 0) - 1148)) : room;
  useLayoutEffect(() => {
    if (!host) return;
    host.style.setProperty('--cm-room', visible ? `${space}px` : '0px');
    return () => void host.style.removeProperty('--cm-room');
  }, [host, visible, space]);
  useLayoutEffect(() => {
    if (!host || !visible) return;
    const hb = host.getBoundingClientRect();
    const next: Record<string, number | null> = {};
    for (const c of list) {
      const r = c.rects?.[0];
      const y = c.page && r ? spotY(host, c.page, r[1]) : null;
      next[c.id] = y === null ? null : y - hb.top + host.scrollTop;
    }
    setWant((w) => (same(w, next) ? w : next));
    setPageRight(Math.round((host.querySelector('.pdf-page')?.getBoundingClientRect().right ?? hb.right) - hb.left));
  }, [host, visible, list, tick]);
  useJump(item.id, host, (id) => {
    const c = (item.comments ?? []).find((x) => x.id === id) ?? item.deletedComments?.find((x) => x.id === id);
    if (!c?.page || !host) return;
    onReveal(c.page, c.rects?.[0]?.[1] ?? 0);
    if (visible && on && list.some((x) => x.id === id)) onActive(id);
    else onFlash(id);
  });
  if (!host || !visible) return null;
  if (marks) return <CommentMarks itemId={item.id} comments={list} want={want} x={Math.min(pageRight + MARK_GAP, host.clientWidth - 12 - MARK_W)} hostW={host.clientWidth} edge={12} onHover={onHover} onReveal={onReveal} />;
  // comments whose rectangles overlap show together
  const group = active ? together(list, active) : null;
  return <CommentColumn itemId={item.id} comments={list} want={want} active={group} fresh={fresh} width={(tight ? 260 : room) - 36} mini={mini} tapOpens={on} onActive={onActive} onHover={onHover} onFresh={onFresh} onReveal={onReveal} />;
}

/** a new comment on a PDF selection (page + rectangles); returns its id */
export function newPdfComment(s: { text: string; page: number; rects: [number, number, number, number][] }): NoteComment {
  return { id: uid('cm'), quote: tidyQuote(s.text), page: s.page, rects: s.rects, text: '', createdAt: Date.now() };
}
