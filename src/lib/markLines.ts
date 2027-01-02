/*
 * Highlighting a selection over several lines (list items, paragraphs, headings): every line gets a highlight of its
 * own. One <mark> around all of them would put list items inside an inline element, which breaks the list.
 */
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, pre, div, figure';
/** never highlighted: code, and blocks that aren't text (galleries, line generators, formulas on their own line …) */
const SKIP = 'pre, [contenteditable="false"]:not(.math-atom), .math-block, .linegen, .gallery';
const bare = (s: string) => s.replace(/[\u200b\s]/g, '');

/** the selected pieces of each line, first to last (words, inline formulas), as ranges */
function pieces(root: HTMLElement, r: Range): Range[] {
  const out: Range[] = [];
  let line: Element | null = null;
  let cur: Range | null = null;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n instanceof Element) return n.matches(SKIP) ? NodeFilter.FILTER_REJECT : n.matches('.math-atom') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      // inside a formula: it counts as a whole
      return n.parentElement?.closest('.math-atom') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  while (w.nextNode()) {
    const n = w.currentNode;
    if (!r.intersectsNode(n)) continue;
    const p = document.createRange();
    if (n instanceof Text) {
      p.setStart(n, n === r.startContainer ? r.startOffset : 0);
      p.setEnd(n, n === r.endContainer ? r.endOffset : n.length);
      if (!bare(p.toString())) continue;
    } else p.selectNode(n);
    const b = n.parentElement!.closest(BLOCK);
    if (!b || !root.contains(b)) continue;
    if (cur && b === line) cur.setEnd(p.endContainer, p.endOffset);
    else {
      cur = p;
      line = b;
      out.push(p);
    }
  }
  return out;
}

/** the highlight that holds all of a piece */
function markOf(root: HTMLElement, p: Range): HTMLElement | null {
  const up = (n: Node, i: number) => {
    const at = n instanceof Element ? (n.childNodes[i] ?? n) : n;
    const m = (at instanceof Element ? at : at.parentElement)?.closest('mark') as HTMLElement | null;
    return m && root.contains(m) ? m : null;
  };
  const a = up(p.startContainer, p.startOffset);
  return a && a === up(p.endContainer, p.endContainer instanceof Element ? p.endOffset - 1 : p.endOffset) ? a : null;
}

/** true when the selection runs over more than one line of text */
export const overLines = (root: HTMLElement, r: Range): boolean => pieces(root, r).length > 1;

/**
 * Highlights every selected line in `cls`. All of them highlighted already, in that colour (or `cls` is ''): the
 * highlights go. The same words stay selected. Returns false when there was nothing to do.
 */
export function markLines(root: HTMLElement, r: Range, cls = ''): boolean {
  const ps = pieces(root, r);
  if (!ps.length) return false;
  const old = ps.map((p) => markOf(root, p));
  const off = old.every((m) => m && (!cls || m.classList.contains(cls)));
  let first: Node | null = null;
  let last: Node | null = null;
  ps.forEach((p, i) => {
    const m = old[i];
    let made: Node[];
    if (off) {
      made = Array.from(m!.childNodes);
      m!.replaceWith(...made);
    } else if (m) {
      m.className = `hl ${cls || 'hl-yellow'}`;
      made = [m];
    } else {
      const mark = document.createElement('mark');
      mark.className = `hl ${cls || 'hl-yellow'}`;
      mark.append(p.extractContents());
      // highlights inside become part of the new one; halves left empty outside go
      mark.querySelectorAll('mark').forEach((x) => x.replaceWith(...Array.from(x.childNodes)));
      p.insertNode(mark);
      for (const s of [mark.previousSibling, mark.nextSibling]) if (s instanceof Element && /^(MARK|B|STRONG|I|EM|U|S|A|CODE|SPAN)$/.test(s.tagName) && !s.textContent && !s.children.length) s.remove();
      made = [mark];
    }
    first ??= made[0] ?? null;
    last = made[made.length - 1] ?? last;
  });
  const s = window.getSelection();
  if (s && first && last) {
    const n = document.createRange();
    n.setStartBefore(first);
    n.setEndAfter(last);
    s.removeAllRanges();
    s.addRange(n);
  }
  return true;
}
