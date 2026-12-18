/*
 * Collapsible sections: an arrow left of the page next to every heading (h1–h4) of a text. Clicking it hides
 * everything below the heading up to the next heading of the same or a higher level.
 *
 * - Works on the editable text (RichEditor) and the rendered Markdown (NoteView read mode). The arrows live in a
 *   layer beside the text, never inside it, so nothing of this ends up in the saved Markdown.
 * - Hidden blocks get the class `hf-hidden` (display: none); the folded heading `hf-folded`. Both are re-applied
 *   whenever the text changes (the editor may rebuild its HTML), and taken off again by htmlToMarkdown ignoring them.
 * - Moving the caret into a folded section (typing Enter at a folded heading, search, ↑ ↓) opens it again.
 * - Fold state is kept per text (`id`) while the app runs.
 * - `place="after"` (narrow editors: the New note box, the ⌘N side window) puts the arrow right after the heading's
 *   text instead of left of the page, and only once the caret has left that heading, so it never covers the text.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const HEAD = /^H[1-4]$/;
const memory = new Map<string, Set<string>>();

/** fold / unfold every section of the texts on screen (search actions) */
export const FOLD_EVENT = 'mystudy:fold-all';
export const foldAll = (fold: boolean) => window.dispatchEvent(new CustomEvent(FOLD_EVENT, { detail: fold }));

type Spot = { key: string; y: number; h: number; folded: boolean; level: number; x?: number; caret?: boolean };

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

export function HeadingFolds({ root, id, edge = '.ne-page, .note-read', place = 'left' }: { root: HTMLElement | null; id: string; edge?: string; place?: 'left' | 'after' }) {
  const layer = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<Set<string>>(() => memory.get(id) ?? new Set());
  const [spots, setSpots] = useState<Spot[]>([]);
  const [x, setX] = useState(-26);
  const foldedRef = useRef(folded);
  foldedRef.current = folded;

  useEffect(() => setFolded(memory.get(id) ?? new Set()), [id]);
  useEffect(() => void memory.set(id, folded), [id, folded]);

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
    setX(Math.max(page.getBoundingClientRect().left - 26, min, lr.left - 60) - lr.left);
    setSpots(
      hs
        .filter((h) => !h.el.classList.contains('hf-hidden'))
        .map((h) => {
          const r = h.el.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(h.el).lineHeight) || r.height;
          if (place === 'after') {
            // right after the last line of the heading's text
            const rg = document.createRange();
            rg.selectNodeContents(h.el);
            const rects = Array.from(rg.getClientRects()).filter((q) => q.width || q.height);
            const end = rects[rects.length - 1];
            const right = end ? end.right : r.left;
            const top = end ? end.top + end.height / 2 : r.top + Math.min(r.height, lh) / 2;
            const sel = window.getSelection();
            const caret = !!sel?.anchorNode && h.el.contains(sel.anchorNode) && document.activeElement === root;
            return { key: h.key, y: top - lr.top - 11, h: 22, folded: f.has(h.key), level: h.level, x: Math.min(right - lr.left + 6, lr.width - 24), caret };
          }
          return { key: h.key, y: r.top - lr.top, h: Math.min(r.height, lh), folded: f.has(h.key), level: h.level };
        }),
    );
  }, [root, edge, place]);

  useLayoutEffect(apply, [apply, folded]);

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
    const on = (e: Event) => setFolded((e as CustomEvent<boolean>).detail && root ? new Set(headings(root).map((h) => h.key)) : new Set());
    window.addEventListener(FOLD_EVENT, on);
    return () => window.removeEventListener(FOLD_EVENT, on);
  }, [root]);

  const toggle = (key: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div ref={layer} className="hf-layer" aria-hidden={!spots.length}>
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
    </div>
  );
}
