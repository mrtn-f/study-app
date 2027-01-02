/*
 * The page side of "Card from selected text": what is selected in a note (RichEditor, [data-card-item]) or a PDF page,
 * as card drafts; and going back to a card's quoted words, which works on whatever view opens the document.
 */
import { onScreen } from './onScreen';
import type { CardSource } from '../types';
import { collectText, rangeOf, type TextMap } from './find';
import { blocks, escapeText, htmlToMarkdown, inline } from './htmlToMarkdown';
import { headingsOf } from './ids';
import { gapDraft, locate, pdfJoin } from './textCard';

export interface TextPick {
  itemId: string;
  pdf: boolean;
  /** the editor's text or the PDF page's text layer */
  root: HTMLElement;
  range: Range;
}

const elementOf = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement);

/** the selection, when it is words in a note or on a PDF page */
export function readPick(given?: Range): TextPick | null {
  const sel = window.getSelection();
  const range = given ?? (sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null);
  if (!range || !range.toString().trim()) return null;
  const el = elementOf(range.commonAncestorContainer);
  const note = el?.closest<HTMLElement>('[data-card-item]');
  if (note) {
    if (el!.closest('.ne-title-row, input, textarea')) return null;
    return { itemId: note.dataset.cardItem!, pdf: false, root: note, range: range.cloneRange() };
  }
  // a selection that runs over two pages counts on the first
  const page = elementOf(range.startContainer)?.closest<HTMLElement>('.pdf-page');
  const root = page?.querySelector<HTMLElement>('.textLayer');
  const itemId = page?.closest('.pdf-view')?.getAttribute('data-ask-item');
  return root && itemId ? { itemId, pdf: true, root, range: range.cloneRange() } : null;
}

/** where a range lies in the collected text of its root */
function spanOf(map: TextMap, r: Range): [number, number] {
  let a = -1;
  let b = -1;
  for (const { node, start } of map.nodes) {
    if (!r.intersectsNode(node)) continue;
    const from = node === r.startContainer ? r.startOffset : 0;
    const to = node === r.endContainer ? r.endOffset : node.data.length;
    if (to <= from) continue;
    if (a < 0) a = start + from;
    b = start + to;
  }
  return a < 0 ? [0, 0] : [a, b];
}

const headsIn = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('pre, .g-bar, .ne-title-row, [data-find-skip]'));
/** the editor's headings carry no ids: the same order as in its Markdown */
const slugsIn = (root: HTMLElement) => headingsOf(htmlToMarkdown(root));

export interface PickDraft {
  /** the selected words, as Markdown */
  words: string;
  gap: { front: string; whole: boolean };
  source: Pick<CardSource, 'anchor' | 'label' | 'page' | 'quote'>;
}

const quoteOf = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 600);

export function draftOf(p: TextPick): PickDraft {
  const r = p.range.cloneRange();
  if (p.pdf) {
    const map = collectText(p.root);
    const { text, marks } = pdfJoin(map.text, spanOf(map, r));
    let [a, b] = marks;
    while (/\s/.test(text[a] ?? '')) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    const pre = escapeText(text.slice(0, a));
    const words = escapeText(text.slice(a, b));
    const full = pre + words + escapeText(text.slice(b));
    return { words, gap: gapDraft(full, pre.length, pre.length + words.length), source: { page: Number(p.root.closest<HTMLElement>('.pdf-page')!.dataset.page), quote: quoteOf(text.slice(a, b)) } };
  }
  // a formula is taken whole
  const mathA = elementOf(r.startContainer)?.closest('.math-atom');
  const mathB = elementOf(r.endContainer)?.closest('.math-atom');
  if (mathA) r.setStartBefore(mathA);
  if (mathB) r.setEndAfter(mathB);

  const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, div:not(.math-block)';
  const blockOf = (n: Node) => {
    const el = elementOf(n)?.closest<HTMLElement>(BLOCKS);
    return el && el !== p.root && p.root.contains(el) ? el : null;
  };
  const block = blockOf(r.startContainer);
  const md = (part: Range) => {
    const box = document.createElement('div');
    box.append(part.cloneContents());
    box.querySelectorAll('ul, ol, input').forEach((x) => x.remove());
    return inline(box).replace(/[ \t]*\n/g, '\n');
  };
  let words: string;
  let gap: PickDraft['gap'];
  if (block && block === blockOf(r.endContainer) && !elementOf(r.startContainer)?.closest('pre')) {
    const pre = document.createRange();
    pre.setStart(block, 0);
    pre.setEnd(r.startContainer, r.startOffset);
    const post = document.createRange();
    post.setStart(r.endContainer, r.endOffset);
    post.setEnd(block, block.childNodes.length);
    const before = md(pre);
    words = md(r);
    gap = gapDraft(before + words + md(post), before.length, before.length + words.length);
  } else {
    const box = document.createElement('div');
    box.append(r.cloneContents());
    words = blocks(box);
    gap = { front: words.trim(), whole: true };
  }
  const map = collectText(p.root);
  const heads = headsIn(p.root);
  let at = -1;
  for (let i = 0; i < heads.length; i++) if (r.comparePoint(heads[i], 0) < 0) at = i;
  const h = at < 0 ? undefined : slugsIn(p.root)[at];
  return { words: words.trim(), gap, source: { anchor: h?.slug, label: h?.text, quote: quoteOf(map.text.slice(...spanOf(map, r))) } };
}

/* ------------------------------------------------------------------ going back to the words */

const HL = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
export function paintPick(name: 'card-pick' | 'card-quote', r: Range | null) {
  if (!HL) return;
  if (r) CSS.highlights.set(name, new Highlight(r));
  else CSS.highlights.delete(name);
}

let aim = 0;
let off = 0;
/**
 * Called when a card's source is opened: waits for the document to be on screen, then scrolls to the quoted words and
 * marks them for a moment. When they are gone, the view's own jump to the section / page stands.
 */
export function aimQuote(s: CardSource) {
  const { itemId, quote, page, anchor } = s;
  const token = ++aim;
  if (!itemId || !quote) return;
  const id = CSS.escape(itemId);
  const where = page ? `.pdf-view[data-ask-item="${id}"] .pdf-page[data-page="${page}"] .textLayer` : `[data-card-item="${id}"], .note-view[data-ask-item="${id}"] .note-md`;
  const start = Date.now();
  const tick = () => {
    if (token !== aim) return;
    for (const root of document.querySelectorAll<HTMLElement>(where)) {
      if (!onScreen(root)) continue;
      const map = collectText(root);
      let from = 0;
      if (anchor && !page) {
        const head = root.querySelector(`#h-${CSS.escape(anchor)}`) ?? headsIn(root)[slugsIn(root).findIndex((h) => h.slug === anchor)];
        from = map.nodes.find((n) => head?.contains(n.node))?.start ?? 0;
      }
      const at = locate(map.text, quote, from);
      const range = at && rangeOf(map, { start: at[0], end: at[1] });
      if (!range) continue;
      elementOf(range.startContainer)?.scrollIntoView({ block: 'center', inline: 'nearest' });
      paintPick('card-quote', range);
      // the view's own flash of the whole section would drown the words
      if (HL) CSS.highlights.delete('mystudy-comment-flash');
      window.clearTimeout(off);
      off = window.setTimeout(() => paintPick('card-quote', null), 2600);
      return;
    }
    if (Date.now() - start < 7000) window.setTimeout(tick, 150);
  };
  // after the view's own scroll to the section or page
  window.setTimeout(tick, 500);
}
