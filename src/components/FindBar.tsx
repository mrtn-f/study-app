/*
 * ⌘F: find (and replace) in the open file — the note or page being edited or read, a PDF (all pages, also those not
 * rendered yet), a notebook's text, the ⌘N side note, or the page on screen when nothing else is in front.
 *
 * - Match count "3 of 12", ↵ / ⇧↵, ⌘G / ⇧⌘G, F3 / ⇧F3 for next / previous (wrapping), Esc closes and leaves the
 *   current match selected (in an editor the caret goes there).
 * - Options: match case (⌥⌘C), whole word (⌥⌘W), regular expression (⌥⌘R), only in the selection (⌥⌘L).
 * - Every match is highlighted (CSS Custom Highlight API, so the DOM — and the editor's undo — are never touched),
 *   the current one stronger; the highlights follow the text while it changes.
 * - Replace (chevron, ⌥⌘F while the bar is open, ⇧⌘H, ⌘K "Find and replace"): Replace (↵ in its field) and Replace
 *   all (⌘↵). Regex replacements understand $1, $<name>, $&. Only editable text is replaced (Text editor, Markdown
 *   textarea); math, galleries and read-only views are skipped. Replace all is one undo step.
 * - The selection (one line) fills the search field; ↑ / ↓ in it go through earlier searches.
 *
 * The text search itself is pure (src/lib/find.ts); views can register a provider (PdfView does) for text that isn't
 * all in the DOM.
 */
import { onScreen } from '../lib/onScreen';
import { viewH } from '../lib/viewport';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { toast } from './Toast';
import { useUi } from '../store';
import { activeEditorEl } from '../lib/editorBus';
import {
  collectText,
  expandReplacement,
  findMatches,
  lineOf,
  nearestMatch,
  providerIn,
  rangeOf,
  type FindOptions,
  type FindProvider,
  type Match,
  type ProviderMatch,
} from '../lib/find';
import { isMacPlatform } from '../lib/platform';

const MOD = isMacPlatform ? '⌘' : 'Ctrl+';
const ALT = isMacPlatform ? '⌥' : 'Alt+';
const SHIFT = isMacPlatform ? '⇧' : 'Shift+';

/** where ⌘F looks: the innermost of these around the last click / focus */
const ROOTS = '[data-find-root], .wm-content, .qn, .fn';
const HISTORY_KEY = 'mystudy/find-history';
/** toolbars at the top of a view: the bar opens below them */
const TOOLBARS = '.view-toolbar, .ne-bar, .qn-head, .nb-objbar';
/** focus / clicks here don't pick what ⌘F searches (the bar itself, the ⌘K search, dialogs) */
const SKIP_FROM = '.findbar, .spotlight, .spotlight-box, [role="dialog"]';

// ---------- outside API (⌘K actions) ----------

/** a place to go to: the words, on which page (PDFs) and which one there, or the text around them (notes) */
export interface FindSpot {
  itemId: string;
  query: string;
  page?: number;
  k?: number;
  before?: string;
  after?: string;
}
type Req = { kind: 'open'; replace: boolean } | { kind: 'at'; spot: FindSpot } | { kind: 'step'; dir: 1 | -1 } | { kind: 'close' };
const listeners = new Set<(r: Req) => void>();
const send = (r: Req) => listeners.forEach((l) => l(r));
let isOpen = false;
export const openFind = (replace = false) => send({ kind: 'open', replace });
/** opens the bar on a document that is just being opened, at one place in it (⌘K search) */
export const findAt = (spot: FindSpot) => send({ kind: 'at', spot });
export const findStep = (dir: 1 | -1) => send({ kind: 'step', dir });
export const findIsOpen = () => isOpen;

let lastEl: Element | null = null;
if (typeof window !== 'undefined') {
  const note = (e: Event) => {
    const t = e.target as Element | null;
    if (!t || !(t instanceof Element) || t.closest(SKIP_FROM)) return;
    lastEl = t;
  };
  window.addEventListener('pointerdown', note, true);
  window.addEventListener('focusin', note, true);
}

/** the part of the window that shows a document */
function rootOf(itemId: string): HTMLElement | null {
  const id = CSS.escape(itemId);
  const all = [...document.querySelectorAll<HTMLElement>(`[data-find-root][data-pic-item="${id}"], .wm-content[data-ref="${id}"]`)].filter((e) => visible(e));
  // open in several windows: the one used last
  return all.find((e) => e.closest('.wm-group.focused')) ?? all[0] ?? null;
}

/** how much of the text around a match is the text around the wanted place (letters and digits only) */
function alike(text: string, m: Match, spot: FindSpot): number {
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const [b, a] = [bare(spot.before ?? ''), bare(spot.after ?? '')];
  const [mb, ma] = [bare(text.slice(Math.max(0, m.start - 120), m.start)), bare(text.slice(m.end, m.end + 160))];
  let n = 0;
  while (n < b.length && n < mb.length && b[b.length - 1 - n] === mb[mb.length - 1 - n]) n++;
  let k = 0;
  while (k < a.length && k < ma.length && a[k] === ma[k]) k++;
  return n + k;
}

const visible = (el: Element | null): el is HTMLElement => onScreen(el);

interface Target {
  root: HTMLElement;
  /** Markdown textarea (Markdown / Split mode) */
  ta?: HTMLTextAreaElement;
  prov?: { el: HTMLElement; p: FindProvider };
}

function pickTarget(): Target {
  const a = document.activeElement;
  const from = (a && a !== document.body && !a.closest(SKIP_FROM) ? a : null) ?? lastEl;
  let root = from?.closest<HTMLElement>(ROOTS) ?? null;
  if (!visible(root)) {
    const ed = activeEditorEl();
    root = ed?.closest<HTMLElement>(ROOTS) ?? null;
  }
  if (!visible(root)) root = document.querySelector<HTMLElement>('main.stage') ?? document.querySelector<HTMLElement>('main') ?? document.body;
  const ed = activeEditorEl();
  const ta = ed instanceof HTMLTextAreaElement && root.contains(ed) && visible(ed) && (from === ed || document.activeElement === ed) ? ed : undefined;
  const prov = ta ? null : providerIn(root);
  return { root, ta, prov: prov ?? undefined };
}

// ---------- highlights ----------

const HL = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
function paint(all: Range[], cur: Range | null, scope: Range | null) {
  if (!HL) return;
  CSS.highlights.set('find-all', new Highlight(...all));
  if (cur) CSS.highlights.set('find-current', new Highlight(cur));
  else CSS.highlights.delete('find-current');
  if (scope) CSS.highlights.set('find-scope', new Highlight(scope));
  else CSS.highlights.delete('find-scope');
}
function unpaint() {
  if (!HL) return;
  ['find-all', 'find-current', 'find-scope'].forEach((k) => CSS.highlights.delete(k));
}

function scrollParent(el: Element | null): HTMLElement | null {
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (/(auto|scroll|overlay)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2) return e as HTMLElement;
  }
  return null;
}
/** scrolls a match into view (a third from the top) unless it is already comfortably on screen */
function reveal(r: Range, bar: HTMLElement | null) {
  const rect = r.getBoundingClientRect();
  if (!rect.width && !rect.height) {
    r.startContainer.parentElement?.scrollIntoView({ block: 'center' });
    return;
  }
  const sp = scrollParent(r.startContainer.parentElement);
  const box = sp ? sp.getBoundingClientRect() : { top: 0, bottom: window.innerHeight, height: window.innerHeight, left: 0, right: window.innerWidth };
  const barB = bar ? bar.getBoundingClientRect().bottom : 0;
  const top = Math.max(box.top, barB) + 12;
  if (rect.top < top || rect.bottom > box.bottom - 24) {
    const dy = rect.top - box.top - box.height / 3;
    (sp ?? document.scrollingElement ?? document.documentElement).scrollBy({ top: dy });
  }
  if (sp && (rect.left < box.left || rect.right > box.right)) sp.scrollBy({ left: rect.left - box.left - (box.right - box.left) / 2 });
}

const editableHost = (r: Range): HTMLElement | null => {
  const a = r.startContainer.parentElement;
  const b = r.endContainer.parentElement;
  if (!a?.isContentEditable || !b?.isContentEditable) return null;
  const host = a.closest<HTMLElement>('[contenteditable="true"], [contenteditable=""]');
  return host && host.contains(b) ? host : null;
};

function readHistory(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function pushHistory(q: string) {
  if (!q) return;
  const h = [q, ...readHistory().filter((x) => x !== q)].slice(0, 30);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch {
    /* private mode */
  }
}

// ---------- the bar ----------

export function FindBar() {
  const { ui, setUi } = useUi();
  const opts: FindOptions = { caseSensitive: ui['find.case'] === '1', wholeWord: ui['find.word'] === '1', regex: ui['find.regex'] === '1' };
  const [open, setOpen] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [query, setQuery] = useState('');
  const [rep, setRep] = useState('');
  const [inSel, setInSel] = useState(false);
  const [count, setCount] = useState(0);
  const [cur, setCur] = useState(-1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number; maxW: number } | null>(null);
  const [canReplace, setCanReplace] = useState(false);

  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const repInput = useRef<HTMLInputElement>(null);
  const target = useRef<Target | null>(null);
  /** "in selection": a DOM range, or [start, end] in the textarea */
  const scope = useRef<Range | [number, number] | null>(null);
  /** DOM / textarea matches, or the provider's hits */
  const st = useRef<{ matches: Match[]; ranges: (Range | null)[]; hits: ProviderMatch[]; cur: number; pendingScroll: boolean }>({ matches: [], ranges: [], hits: [], cur: -1, pendingScroll: false });
  const hist = useRef<{ i: number; list: string[] }>({ i: -1, list: [] });
  const live = useRef({ query, opts, inSel });
  live.current = { query, opts, inSel };
  const searchId = useRef(0);
  /** the place the next search starts at (findAt) */
  const want = useRef<FindSpot | null>(null);

  isOpen = open;

  const place = useCallback(() => {
    const t = target.current;
    if (!t) return;
    const r = t.root === document.body ? { top: 0, right: window.innerWidth, width: window.innerWidth } : t.root.getBoundingClientRect();
    // below the view's own toolbar (format bar, Edit / Split, PDF tools) when it has one at the top
    let y = r.top + 10;
    if (t.root !== document.body)
      for (const tb of t.root.querySelectorAll<HTMLElement>(TOOLBARS)) {
        const b = tb.getBoundingClientRect();
        if (b.height && b.top - r.top < 90 && b.bottom > y - 4) y = b.bottom + 6;
      }
    const top = Math.max(8, Math.min(viewH() - 120, y));
    const right = Math.max(8, window.innerWidth - r.right + 16);
    setPos({ top, right, maxW: Math.max(260, Math.min(r.width - 24, window.innerWidth - 16)) });
  }, []);

  /** paints the highlights for the current state; scrolls the current match in when asked */
  const show = useCallback((scroll: boolean) => {
    const t = target.current;
    const s = st.current;
    if (!t) return;
    if (t.ta) {
      unpaint();
      const m = s.matches[s.cur];
      if (m && scroll) {
        const ta = t.ta;
        ta.setSelectionRange(m.start, m.end);
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
        const y = lineOf(ta.value, m.start) * lh;
        if (y < ta.scrollTop + 20 || y > ta.scrollTop + ta.clientHeight - 40) ta.scrollTop = y - ta.clientHeight / 3;
      }
      return;
    }
    let curRange: Range | null = null;
    if (t.prov) {
      // PDF: the hit's page may not be rendered yet; highlight it once its text layer is there
      const h = s.hits[s.cur];
      if (h) {
        const pageEl = t.prov.p.pageEl(h.page);
        const onPage = pageEl ? s.ranges.filter((r) => r && pageEl.contains(r.startContainer)) : [];
        curRange = onPage[Math.min(h.k, onPage.length - 1)] ?? null;
        if (scroll || s.pendingScroll) {
          if (curRange) {
            reveal(curRange, bar.current);
            s.pendingScroll = false;
          } else {
            t.prov.p.reveal(h.page);
            s.pendingScroll = true;
          }
        }
      }
    } else {
      curRange = s.ranges[s.cur] ?? null;
      if (curRange && scroll) reveal(curRange, bar.current);
    }
    paint(s.ranges.filter((r): r is Range => !!r && r !== curRange), curRange, live.current.inSel && scope.current instanceof Range ? scope.current : null);
    if (!HL && curRange && scroll) {
      // no highlight API (old Safari): show the match as the selection
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(curRange);
    }
  }, []);

  /** searches again; `keep` = stay at the match nearest to the current one, else start from the caret / screen */
  const run = useCallback(
    (keep: boolean, scroll: boolean) => {
      const t = target.current;
      if (!t) return;
      if (!t.root.isConnected) {
        setOpen(false);
        return;
      }
      const { query: q, opts: o, inSel: sel } = live.current;
      const s = st.current;
      const prevStart = s.matches[s.cur]?.start ?? -1;
      if (t.prov && !t.ta) {
        // PDF: all pages through the provider (async), the rendered ones from the DOM for the highlights
        const map = collectText(t.prov.el);
        const dom = findMatches(map.text, q, o);
        s.ranges = dom.matches.map((m) => rangeOf(map, m));
        if (keep) {
          show(scroll);
          return;
        }
        const id = ++searchId.current;
        setBusy(true);
        void t.prov.p.search(q, o).then((res) => {
          if (id !== searchId.current) return;
          setBusy(false);
          s.hits = res.hits;
          s.matches = [];
          setError(res.error ?? '');
          setCount(res.hits.length);
          // start at the page on screen
          let i = 0;
          if (res.hits.length) {
            const sc = scrollParent(t.prov!.el);
            const top = sc ? sc.getBoundingClientRect().top : 0;
            const first = res.hits.findIndex((h) => {
              const el = t.prov!.p.pageEl(h.page);
              return !!el && el.getBoundingClientRect().bottom > top + 40;
            });
            i = first < 0 ? 0 : first;
            const w = want.current;
            const on = w ? res.hits.findIndex((h) => h.page === w.page) : -1;
            if (on >= 0) i = Math.max(on, res.hits.findIndex((h) => h.page === w!.page && h.k === w!.k));
          }
          want.current = null;
          s.cur = res.hits.length ? i : -1;
          setCur(s.cur);
          show(scroll && res.hits.length > 0);
        });
        return;
      }
      if (t.ta) {
        const res = findMatches(t.ta.value, q, o);
        let ms = res.matches;
        if (sel && Array.isArray(scope.current)) {
          const [a, b] = scope.current;
          ms = ms.filter((m) => m.start >= a && m.end <= b);
        }
        s.matches = ms;
        s.ranges = [];
        setError(res.error ?? '');
        setCount(ms.length);
        s.cur = keep && prevStart >= 0 ? nearestMatch(ms, prevStart) : nearestMatch(ms, t.ta.selectionStart);
        setCur(s.cur);
        show(scroll);
        return;
      }
      const map = collectText(t.root);
      const res = findMatches(map.text, q, o);
      let ms = res.matches;
      let ranges = ms.map((m) => rangeOf(map, m));
      if (sel && scope.current instanceof Range) {
        const sc = scope.current;
        const keepIt = ranges.map((r) => !!r && sc.compareBoundaryPoints(Range.START_TO_START, r) <= 0 && sc.compareBoundaryPoints(Range.END_TO_END, r) >= 0);
        ms = ms.filter((_, i) => keepIt[i]);
        ranges = ranges.filter((_, i) => keepIt[i]);
      }
      s.matches = ms;
      s.ranges = ranges;
      setError(res.error ?? '');
      setCount(ms.length);
      const w = want.current;
      want.current = null;
      if (w && ms.length) {
        const like = ms.map((m) => alike(map.text, m, w));
        s.cur = like.indexOf(Math.max(...like));
      } else if (keep && prevStart >= 0) s.cur = nearestMatch(ms, prevStart);
      else {
        // from the caret when it is in here, else the first match on screen
        const selNow = window.getSelection();
        const caret = selNow?.rangeCount && t.root.contains(selNow.anchorNode) ? selNow.getRangeAt(0) : null;
        let i = -1;
        if (caret) i = ranges.findIndex((r) => !!r && r.compareBoundaryPoints(Range.START_TO_START, caret) >= 0);
        else {
          const sp = scrollParent(t.root.firstElementChild ?? t.root);
          const top = (sp ?? t.root).getBoundingClientRect().top;
          i = ranges.findIndex((r) => !!r && r.getBoundingClientRect().bottom > top);
        }
        s.cur = ms.length ? (i < 0 ? 0 : i) : -1;
      }
      setCur(s.cur);
      show(scroll);
    },
    [show],
  );

  const step = useCallback(
    (dir: 1 | -1) => {
      const s = st.current;
      const n = target.current?.prov && !target.current.ta ? s.hits.length : s.matches.length;
      if (!n) return;
      s.cur = (s.cur + dir + n) % n;
      setCur(s.cur);
      show(true);
      pushHistory(live.current.query);
    },
    [show],
  );

  const start = useCallback(
    (replace: boolean) => {
      // a fresh target unless the bar is open and the focus is in it
      const inBar = !!document.activeElement?.closest('.findbar');
      if (!open || !inBar || !target.current?.root.isConnected) {
        const t = pickTarget();
        target.current = t;
        // the selection (one line) becomes the query; a longer one can be the "in selection" scope
        let selText = '';
        scope.current = null;
        if (t.ta) {
          const { selectionStart: a, selectionEnd: b, value } = t.ta;
          selText = value.slice(a, b);
          if (b > a) scope.current = [a, b];
        } else {
          const sel = window.getSelection();
          if (sel?.rangeCount && !sel.isCollapsed && t.root.contains(sel.anchorNode)) {
            selText = sel.toString();
            scope.current = sel.getRangeAt(0).cloneRange();
          }
        }
        // one line: search for it; several lines: search inside them
        const multi = selText.trim().includes('\n');
        if (selText.trim() && !multi && selText.length <= 200) {
          setQuery(selText);
          live.current.query = selText;
        }
        setInSel(multi);
        live.current.inSel = multi;
        setCanReplace(!!t.ta || !!t.root.querySelector('[contenteditable="true"]') || t.root.isContentEditable);
        place();
      }
      if (replace) setShowReplace(true);
      setOpen(true);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
        run(false, true);
      });
    },
    [open, place, run],
  );

  const goTo = useCallback(
    (spot: FindSpot) => {
      // the document may still be loading: wait for its text (a few seconds at most)
      const until = Date.now() + 6000;
      const mine = ++searchId.current;
      const look = () => {
        if (mine !== searchId.current) return;
        const root = rootOf(spot.itemId);
        const prov = root && providerIn(root);
        const ready = !!root && (prov ? true : findMatches(collectText(root).text, spot.query, { caseSensitive: false, wholeWord: false, regex: false }).matches.length > 0);
        if (!ready) {
          if (Date.now() < until) window.setTimeout(look, 90);
          return; // words inside a formula, say: the section it is in is open
        }
        // the switches of an earlier search would miss it
        for (const k of ['find.case', 'find.word', 'find.regex']) if (ui[k] === '1') setUi(k, '');
        target.current = { root: root!, prov: prov ?? undefined };
        scope.current = null;
        live.current = { query: spot.query, opts: { caseSensitive: false, wholeWord: false, regex: false }, inSel: false };
        setQuery(spot.query);
        setInSel(false);
        setShowReplace(false);
        setCanReplace(!!root!.querySelector('[contenteditable="true"]'));
        setOpen(true);
        place();
        // after the view has gone to its own section / page
        window.setTimeout(() => {
          want.current = spot;
          run(false, true);
        }, 260);
        // the view's own way there may end later, and a PDF page draws its text again when it is sharp: once more
        const again = searchId.current + 1;
        window.setTimeout(() => searchId.current <= again && findIsOpen() && run(true, true), 1100);
      };
      window.setTimeout(look, 120);
    },
    [place, run, setUi, ui],
  );

  const close = useCallback(
    (focusBack = true) => {
      const t = target.current;
      const s = st.current;
      searchId.current++;
      unpaint();
      setOpen(false);
      setBusy(false);
      if (query) pushHistory(query);
      if (!t || !focusBack) return;
      // leave the current match selected where it is (the caret goes there in an editor)
      if (t.ta) {
        const m = s.matches[s.cur];
        t.ta.focus();
        if (m) t.ta.setSelectionRange(m.start, m.end);
        return;
      }
      let r: Range | null = null;
      if (t.prov) {
        const h = s.hits[s.cur];
        const pageEl = h ? t.prov.p.pageEl(h.page) : null;
        const onPage = pageEl ? s.ranges.filter((x) => x && pageEl.contains(x.startContainer)) : [];
        r = h ? (onPage[Math.min(h.k, onPage.length - 1)] ?? null) : null;
      } else r = s.ranges[s.cur] ?? null;
      if (!r || !r.startContainer.isConnected) return;
      const host = editableHost(r);
      host?.focus({ preventScroll: true });
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    },
    [query],
  );

  // outside requests + keys
  useEffect(() => {
    const onReq = (r: Req) => {
      if (r.kind === 'at') goTo(r.spot);
      else if (r.kind === 'open') window.setTimeout(() => start(r.replace), 40);
      else if (r.kind === 'close') close();
      else if (!open) window.setTimeout(() => start(false), 40);
      else step(r.dir);
    };
    listeners.add(onReq);
    const key = (e: KeyboardEvent) => {
      const mod = isMacPlatform ? e.metaKey : e.ctrlKey;
      const inBar = !!(e.target as Element | null)?.closest?.('.findbar');
      if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyF') {
        // the ⌘K search and dialogs keep their own ⌘F
        if ((e.target as Element | null)?.closest?.('.spot, [role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        start(false);
        return;
      }
      if (mod && e.shiftKey && !e.altKey && e.code === 'KeyH') {
        e.preventDefault();
        e.stopPropagation();
        start(true);
        return;
      }
      if (!open) return;
      if ((mod && e.code === 'KeyG' && !e.altKey) || e.key === 'F3') {
        e.preventDefault();
        e.stopPropagation();
        step(e.shiftKey ? -1 : 1);
        return;
      }
      if (!inBar) return;
      if (mod && e.altKey && !e.shiftKey) {
        const k = { KeyC: 'find.case', KeyW: 'find.word', KeyR: 'find.regex' }[e.code];
        if (k) {
          e.preventDefault();
          e.stopPropagation();
          setUi(k, ui[k] === '1' ? '' : '1');
        } else if (e.code === 'KeyL') {
          e.preventDefault();
          e.stopPropagation();
          setInSel((v) => !v);
        } else if (e.code === 'KeyF') {
          e.preventDefault();
          e.stopPropagation();
          setShowReplace((v) => {
            if (!v) requestAnimationFrame(() => repInput.current?.focus());
            return !v;
          });
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      listeners.delete(onReq);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, start, step, close, goTo, setUi, ui]);

  // search again when the query / options change
  useEffect(() => {
    if (open) run(false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, opts.caseSensitive, opts.wholeWord, opts.regex, inSel]);

  // follow the text while it changes (typing, folding, a PDF page rendering its text layer)
  useEffect(() => {
    if (!open) return;
    const t = target.current;
    if (!t) return;
    let timer = 0;
    const watch = t.ta ?? t.prov?.el ?? t.root;
    const mo = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => run(true, false), 140);
    });
    mo.observe(watch, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    const onInput = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => run(true, false), 140);
    };
    t.ta?.addEventListener('input', onInput);
    const ro = new ResizeObserver(place);
    if (t.root !== document.body) ro.observe(t.root);
    window.addEventListener('resize', place);
    return () => {
      mo.disconnect();
      ro.disconnect();
      t.ta?.removeEventListener('input', onInput);
      window.removeEventListener('resize', place);
      window.clearTimeout(timer);
    };
  }, [open, run, place]);

  useLayoutEffect(() => () => unpaint(), []);

  // ---------- replace ----------

  const replaceRange = (r: Range, text: string): boolean => {
    const host = editableHost(r);
    if (!host) return false;
    host.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    return text ? document.execCommand('insertText', false, text) : document.execCommand('delete');
  };

  const replaceOne = () => {
    const t = target.current;
    const s = st.current;
    if (!t || !query) return;
    const m = s.matches[s.cur];
    if (!m) return;
    const text = expandReplacement(rep, m);
    if (t.ta) {
      const ta = t.ta;
      ta.focus();
      ta.setSelectionRange(m.start, m.end);
      document.execCommand('insertText', false, text);
      repInput.current?.focus();
      // stay at the same place: the next match
      s.matches = findMatches(ta.value, query, opts).matches;
      s.cur = nearestMatch(s.matches, m.start + text.length);
      setCount(s.matches.length);
      setCur(s.cur);
      show(true);
      return;
    }
    const r = s.ranges[s.cur];
    if (!r || !replaceRange(r, text)) {
      toast('This match can’t be replaced here (it is in a read-only part).');
      step(1);
      return;
    }
    repInput.current?.focus();
    run(true, true);
  };

  const replaceAll = () => {
    const t = target.current;
    const s = st.current;
    if (!t || !query || !s.matches.length) return;
    pushHistory(query);
    if (t.ta) {
      const ta = t.ta;
      const v = ta.value;
      let out = '';
      let at = 0;
      for (const m of s.matches) {
        out += v.slice(at, m.start) + expandReplacement(rep, m);
        at = m.end;
      }
      out += v.slice(at);
      const n = s.matches.length;
      ta.focus();
      ta.select();
      // one step for the textarea's own undo
      document.execCommand('insertText', false, out);
      repInput.current?.focus();
      run(false, false);
      toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}`);
      return;
    }
    let done = 0;
    let skipped = 0;
    // from the end, so the earlier ranges stay where they are
    for (let i = s.matches.length - 1; i >= 0; i--) {
      const r = s.ranges[i];
      if (r && replaceRange(r, expandReplacement(rep, s.matches[i]))) done++;
      else skipped++;
    }
    repInput.current?.focus();
    run(false, false);
    toast(skipped ? `Replaced ${done}, ${skipped} in read-only parts left as they are` : `Replaced ${done} ${done === 1 ? 'match' : 'matches'}`);
  };

  // ---------- render ----------

  if (!open || !pos) return null;
  const n = count;
  const label = !query ? '' : busy ? '…' : error ? 'Invalid' : n ? `${cur + 1} of ${n >= 5000 ? '5000+' : n}` : 'No results';
  const toggle = (k: string, title: string, keys: string, text: React.ReactNode) => (
    <button className={`fb-opt ${ui[k] === '1' ? 'on' : ''}`} title={`${title}  ${keys}`} aria-label={title} aria-pressed={ui[k] === '1'} onMouseDown={(e) => e.preventDefault()} onClick={() => setUi(k, ui[k] === '1' ? '' : '1')}>
      {text}
    </button>
  );

  const onFindKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.metaKey) {
      // earlier searches
      e.preventDefault();
      const h = hist.current;
      if (h.i < 0) h.list = readHistory().filter((x) => x !== query);
      const i = Math.max(-1, Math.min(h.list.length - 1, h.i + (e.key === 'ArrowUp' ? 1 : -1)));
      h.i = i;
      setQuery(i < 0 ? '' : h.list[i]);
    }
  };

  return createPortal(
    <div
      ref={bar}
      className={`findbar ${showReplace ? 'with-replace' : ''}`}
      data-find-skip
      role="search"
      aria-label="Find in this file"
      style={{ top: pos.top, right: pos.right, maxWidth: pos.maxW }}
    >
      <button
        className={`fb-chev ${showReplace ? 'open' : ''}`}
        title={`Replace  ${ALT}${MOD}F`}
        aria-label="Show replace"
        aria-expanded={showReplace}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setShowReplace((v) => !v);
          requestAnimationFrame(() => (showReplace ? input.current : repInput.current)?.focus());
        }}
      >
        <Icon name="chevronRight" size={13} />
      </button>
      <div className="fb-rows">
        <div className="fb-row">
          <div className={`fb-field ${error ? 'bad' : ''} ${query && !n && !busy ? 'none' : ''}`}>
            <input
              ref={input}
              value={query}
              placeholder="Find"
              spellCheck={false}
              aria-label="Find"
              aria-invalid={!!error}
              title={error || undefined}
              onChange={(e) => {
                hist.current.i = -1;
                setQuery(e.target.value);
              }}
              onKeyDown={onFindKey}
            />
            {toggle('find.case', 'Match case', `${ALT}${MOD}C`, 'Aa')}
            {toggle('find.word', 'Whole word', `${ALT}${MOD}W`, <span className="fb-word">ab</span>)}
            {toggle('find.regex', 'Regular expression', `${ALT}${MOD}R`, '.*')}
          </div>
          <span className="fb-count" aria-live="polite">
            {label}
          </span>
          <button className="fb-btn" title={`Previous match  ${SHIFT}↵ / ${SHIFT}${MOD}G`} aria-label="Previous match" disabled={!n} onMouseDown={(e) => e.preventDefault()} onClick={() => step(-1)}>
            <Icon name="chevronRight" size={14} className="fb-up" />
          </button>
          <button className="fb-btn" title={`Next match  ↵ / ${MOD}G`} aria-label="Next match" disabled={!n} onMouseDown={(e) => e.preventDefault()} onClick={() => step(1)}>
            <Icon name="chevronDown" size={14} />
          </button>
          <button
            className={`fb-btn ${inSel ? 'on' : ''}`}
            title={scope.current ? `Find in selection  ${ALT}${MOD}L` : 'Find in selection (select text first)'}
            aria-label="Find in selection"
            aria-pressed={inSel}
            disabled={!scope.current}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setInSel((v) => !v)}
          >
            <Icon name="lasso" size={14} />
          </button>
          <button className="fb-btn" title="Close  Esc" aria-label="Close" onMouseDown={(e) => e.preventDefault()} onClick={() => close()}>
            <Icon name="x" size={14} />
          </button>
        </div>
        {showReplace && (
          <div className="fb-row">
            <div className="fb-field">
              <input
                ref={repInput}
                value={rep}
                placeholder={opts.regex ? 'Replace ($1 for groups)' : 'Replace'}
                spellCheck={false}
                aria-label="Replace with"
                disabled={!canReplace}
                onChange={(e) => setRep(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    replaceAll();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    replaceOne();
                  }
                }}
              />
            </div>
            <button className="fb-text" disabled={!n || !canReplace || !!target.current?.prov} title="Replace this match  ↵" onMouseDown={(e) => e.preventDefault()} onClick={replaceOne}>
              Replace
            </button>
            <button className="fb-text" disabled={!n || !canReplace || !!target.current?.prov} title={`Replace every match  ${MOD}↵`} onMouseDown={(e) => e.preventDefault()} onClick={replaceAll}>
              All
            </button>
            {!canReplace && <span className="fb-note">Read only</span>}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
