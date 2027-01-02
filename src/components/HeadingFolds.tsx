/*
 * Collapsible sections: an arrow left of the page next to every heading (h1–h4) of a text. Clicking it hides
 * everything below the heading up to the next heading of the same or a higher level.
 *
 * - Works on the editable text (RichEditor) and the rendered Markdown (NoteView's preview). The arrows live in a
 *   layer beside the text, never inside it, so nothing of this ends up in the saved Markdown.
 * - Hidden blocks get the class `hf-hidden` (display: none); the folded heading `hf-folded`. Both are re-applied
 *   whenever the text changes (the editor may rebuild its HTML), and taken off again by htmlToMarkdown ignoring them.
 * - Moving the caret into a folded section (typing Enter at a folded heading, search, ↑ ↓) opens it again.
 * - Fold state is kept per text (`id`) while it is on screen (also across Edit ↔ Split); closing the note / page and
 *   opening it again starts with every section open, except the locked ones.
 * - Lock: a folded section shows an open padlock left of its arrow (after the heading's text when the margin is too
 *   narrow) (the shackle closes when hovered); clicking it locks the
 *   section, which is then folded every time the page opens, even after it was opened in between, until it is
 *   unlocked (the closed padlock stays beside it, it opens when hovered). Saved as `Item.foldLocks`
 *   (`src/lib/foldLocks.ts`), so it works for notes and Library pages alike and syncs.
 * - `place="after"` (narrow editors: the New note box, the ⌘N side window) puts the arrow right after the heading's
 *   text instead of left of the page, and only once the caret has left that heading, so it never covers the text.
 */
import { onScreen } from '../lib/onScreen';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { inFocusedWindow } from '../lib/windowUi';
import { setFoldLocks, startFolds } from '../lib/foldLocks';

const HEAD = /^H[1-4]$/;
const memory = new Map<string, Set<string>>();
/** how many fold layers show a text; when the last one goes (the note was closed) its unlocked folds are forgotten */
const mounted = new Map<string, number>();
const forget = new Map<string, number>();

/** fold / unfold every section of the texts on screen (search actions) */
export const FOLD_EVENT = 'mystudy:fold-all';
export const foldAll = (fold: boolean) => window.dispatchEvent(new CustomEvent(FOLD_EVENT, { detail: fold }));
/** lock every folded section of the text on screen (true) / unlock all of its sections (false) */
export const LOCK_EVENT = 'mystudy:fold-lock-all';
export const lockAll = (lock: boolean) => window.dispatchEvent(new CustomEvent(LOCK_EVENT, { detail: lock }));

type Spot = { key: string; y: number; h: number; folded: boolean; locked: boolean; level: number; x?: number; caret?: boolean; lx: number; ly: number; gap: { top: number; left: number; w: number; h: number } | null };

/** width of the " …" a folded heading gets (CSS ::after), to put the padlock after it */
let measure: CanvasRenderingContext2D | null | undefined;
function dotsWidth(el: HTMLElement) {
  if (measure === undefined) measure = document.createElement('canvas').getContext?.('2d') ?? null;
  const cs = getComputedStyle(el);
  if (!measure) return parseFloat(cs.fontSize) * 1.3 || 20;
  measure.font = `400 ${cs.fontSize} ${cs.fontFamily}`;
  return measure.measureText(' …').width;
}

/** keys of the headings: level, text and how often that heading occurred before (two "Notes" headings differ) */
function headings(root: HTMLElement) {
  const seen = new Map<string, number>();
  const out: { el: HTMLElement; key: string; level: number }[] = [];
  for (const el of Array.from(root.children) as HTMLElement[]) {
    if (!HEAD.test(el.tagName)) continue;
    const base = `${el.tagName}:${(el.textContent ?? '').trim()}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ el, key: `${base}:${n}`, level: Number(el.tagName[1]) });
  }
  return out;
}

const NONE: string[] = [];

export function HeadingFolds({ root, id, edge = '.ne-page, .note-read', place = 'left' }: { root: HTMLElement | null; id: string; edge?: string; place?: 'left' | 'after' }) {
  const layer = useRef<HTMLDivElement>(null);
  const { data, update } = useStore();
  const locks = (id && data.items.find((i) => i.id === id)?.foldLocks) || NONE;
  const locksRef = useRef(locks);
  locksRef.current = locks;
  const [folded, setFolded] = useState<Set<string>>(() => startFolds(memory.get(id), locks));
  const [spots, setSpots] = useState<Spot[]>([]);
  const [x, setX] = useState(-26);
  const foldedRef = useRef(folded);
  foldedRef.current = folded;
  const [snap, setSnap] = useState('');
  /** just clicked, the pointer still on it: its hover look (the other state) waits for the next time */
  const [held, setHeld] = useState('');

  useEffect(() => setFolded(startFolds(memory.get(id), locksRef.current)), [id]);
  useEffect(() => void memory.set(id, folded), [id, folded]);
  // closing the note: forget its folds a moment later (Edit ↔ Split mounts a new layer at once and keeps them)
  useEffect(() => {
    if (!id) return;
    clearTimeout(forget.get(id));
    mounted.set(id, (mounted.get(id) ?? 0) + 1);
    return () => {
      const n = (mounted.get(id) ?? 1) - 1;
      mounted.set(id, n);
      if (n <= 0) forget.set(id, window.setTimeout(() => !mounted.get(id) && memory.delete(id), 800));
    };
  }, [id]);

  /** hide / show the blocks and measure where the arrows go */
  const apply = useCallback(() => {
    const L = layer.current;
    if (!root || !L) return;
    const f = foldedRef.current;
    const hs = headings(root);
    const keyOf = new Map(hs.map((h) => [h.el, h]));
    let hideBelow = 0; // level of the folded heading whose section we are in (0 = none)
    for (const el of Array.from(root.children) as HTMLElement[]) {
      const h = keyOf.get(el);
      if (h && hideBelow && h.level <= hideBelow) hideBelow = 0;
      el.classList.toggle('hf-hidden', !!hideBelow);
      if (h) {
        const on = f.has(h.key) && !hideBelow;
        el.classList.toggle('hf-folded', f.has(h.key));
        if (on) hideBelow = h.level;
      }
    }
    const lr = L.getBoundingClientRect();
    // just outside the page's left edge; inside its margin when the scroll area would cut it off
    const page = L.closest<HTMLElement>(edge) ?? L;
    let clip = page.parentElement;
    while (clip && clip !== document.body && getComputedStyle(clip).overflowX === 'visible' && getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement;
    const min = (clip?.getBoundingClientRect().left ?? 0) + 4;
    let bx = Math.max(page.getBoundingClientRect().left - 26, lr.left - 60);
    // little room: nearer to the text than to the window's edge
    if (bx < min + 10) bx = Math.max(min, Math.min(lr.left - 28, min + 10));
    const ax = bx - lr.left;
    setX(ax);
    // the padlock goes left of the arrow when the margin has room for it, else after the heading's text
    const leftLock = ax - 24 + lr.left >= min ? ax - 24 : null;
    const lk = locksRef.current;
    setSpots(
      hs
        .filter((h) => !h.el.classList.contains('hf-hidden'))
        .map((h) => {
          const r = h.el.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(h.el).lineHeight) || r.height;
          const isFolded = f.has(h.key);
          const locked = lk.includes(h.key);
          // right after the last line of the heading's text
          const rg = document.createRange();
          rg.selectNodeContents(h.el);
          const rects = Array.from(rg.getClientRects()).filter((q) => q.width || q.height);
          const end = rects[rects.length - 1];
          const right = end ? end.right : r.left;
          const mid = end ? end.top + end.height / 2 : r.top + Math.min(r.height, lh) / 2;
          // the padlock: after the text (and its " …" when folded), after the arrow when that sits there too
          const tail = right + (isFolded ? dotsWidth(h.el) : 0) - lr.left;
          const ly = mid - lr.top;
          // the strip from the window's edge to the heading's first letter, as tall as the heading
          const gap = place === 'left' && lr.left > min ? { top: r.top - lr.top, left: min - lr.left, w: lr.left - min, h: r.height } : null;
          if (place === 'after') {
            const sel = window.getSelection();
            const caret = !!sel?.anchorNode && h.el.contains(sel.anchorNode) && document.activeElement === root;
            const ax = Math.min(tail + 6, lr.width - 24);
            return { gap, key: h.key, y: mid - lr.top - 11, h: 22, folded: isFolded, locked, level: h.level, x: ax, caret, lx: Math.min(ax + 22, lr.width - 22), ly };
          }
          const h2 = Math.min(r.height, lh);
          if (leftLock !== null) return { gap, key: h.key, y: r.top - lr.top, h: h2, folded: isFolded, locked, level: h.level, lx: leftLock, ly: r.top - lr.top + h2 / 2 };
          return { gap, key: h.key, y: r.top - lr.top, h: h2, folded: isFolded, locked, level: h.level, lx: Math.min(tail + 6, lr.width - 22), ly };
        }),
    );
  }, [root, edge, place]);

  useLayoutEffect(apply, [apply, folded, locks]);

  useEffect(() => {
    if (!root) return;
    let raf = 0;
    const soon = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(apply);
    };
    // class changes are ours: watch the text, not attributes (no loop)
    const mo = new MutationObserver(soon);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(soon);
    ro.observe(root);
    window.addEventListener('resize', soon);
    // the caret went into a folded section: open it
    const onSel = () => {
      if (place === 'after') soon();
      const s = window.getSelection();
      let n: Node | null = s?.anchorNode ?? null;
      if (!n || !root.contains(n) || !foldedRef.current.size) return;
      while (n && n.parentNode !== root) n = n.parentNode;
      const el = n as HTMLElement | null;
      if (!el || !(el.classList?.contains('hf-hidden'))) return;
      // every folded heading above whose section holds the caret
      const hs = headings(root);
      const open = new Set(foldedRef.current);
      const kids = Array.from(root.children);
      const at = kids.indexOf(el);
      for (const h of hs) {
        const i = kids.indexOf(h.el);
        if (i >= at || !open.has(h.key)) continue;
        const next = hs.find((o) => kids.indexOf(o.el) > i && o.level <= h.level);
        if (!next || kids.indexOf(next.el) > at) open.delete(h.key);
      }
      if (open.size !== foldedRef.current.size) setFolded(open);
    };
    document.addEventListener('selectionchange', onSel);
    root.addEventListener('blur', soon);
    return () => {
      root.removeEventListener('blur', soon);
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('selectionchange', onSel);
    };
  }, [root, apply, place]);

  useEffect(() => {
    const on = (e: Event) => {
      if (!inFocusedWindow(root)) return;
      setFolded((e as CustomEvent<boolean>).detail && root ? new Set(headings(root).map((h) => h.key)) : new Set());
    };
    window.addEventListener(FOLD_EVENT, on);
    return () => window.removeEventListener(FOLD_EVENT, on);
  }, [root]);

  useEffect(() => {
    const on = (e: Event) => {
      if (!root || !id || !onScreen(root) || !inFocusedWindow(root)) return; // only the text in use, not hidden tabs or other windows
      const keys = headings(root).map((h) => h.key);
      const lock = (e as CustomEvent<boolean>).detail;
      update((d) => setFoldLocks(d, id, lock ? keys.filter((k) => foldedRef.current.has(k)) : keys, lock, keys));
    };
    window.addEventListener(LOCK_EVENT, on);
    return () => window.removeEventListener(LOCK_EVENT, on);
  }, [root, id, update]);

  const toggleLock = (key: string) => {
    if (!root || !id) return;
    const on = !locksRef.current.includes(key);
    update((d) => setFoldLocks(d, id, [key], on, headings(root).map((h) => h.key)));
    setSnap(key);
    setHeld(key);
  };

  const toggle = (key: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div ref={layer} className="hf-layer" aria-hidden={!spots.length}>
      {/* the pointer between arrow and heading still counts as on the text, so the arrows stay */}
      {spots.map((s) => s.gap && <i key={`gap:${s.key}`} className="hf-gap" style={{ top: s.gap.top, left: s.gap.left, width: s.gap.w, height: s.gap.h }} />)}
      {spots.filter((s) => s.folded || !s.caret).map((s) => (
        <button
          key={s.key}
          className={`hf-btn ${s.folded ? 'folded' : ''} ${place === 'after' ? 'after' : ''}`}
          style={{ top: s.y + s.h / 2, left: s.x ?? x }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggle(s.key)}
          title={s.folded ? 'Show this section' : 'Fold this section'}
          aria-label={s.folded ? 'Show this section' : 'Fold this section'}
          aria-expanded={!s.folded}
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ))}
      {id &&
        spots
          .filter((s) => s.locked || (s.folded && !s.caret))
          .map((s) => (
            <button
              key={`lock:${s.key}`}
              className={`hf-lock ${s.locked ? 'locked' : ''} ${s.folded ? 'folded' : ''} ${snap === s.key ? 'snap' : ''} ${held === s.key ? 'held' : ''}`}
              style={{ top: s.ly, left: s.lx }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleLock(s.key)}
              onMouseLeave={() => setHeld('')}
              onAnimationEnd={() => setSnap('')}
              title={s.locked ? 'Unlock: open this section again when the page opens' : 'Lock: keep this section folded whenever the page opens'}
              aria-label={s.locked ? 'Unlock this section' : 'Lock this section folded'}
              aria-pressed={s.locked}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path className="hf-shackle" d="M5.2 7.2V5.1a2.8 2.8 0 0 1 5.6 0v2.1" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                <rect className="hf-body" x="3.2" y="7.2" width="9.6" height="6.8" rx="1.8" fill="currentColor" />
              </svg>
            </button>
          ))}
    </div>
  );
}
