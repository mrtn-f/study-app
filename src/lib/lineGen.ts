/*
 * Quick line (called line generator until Jan 2027, and in the code): a block for notes and pages ("/line", Insert → Quick line, ⌘K "Insert a quick
 * line"). Saved as an empty ```linegen fence (```linegen todo / ul / ol for one that starts its own list). In the Text editor it is a big outlined line with an input:
 * type, press Enter, and the line is appended to the block above it (a new item when that block is a bulleted,
 * numbered or to-do list, a new paragraph in a quote, a new line in a code block, otherwise a new paragraph). The
 * input empties for the next line. Every generator of the page is listed in a small dock beside the editor
 * (`LineGenDock` in RichEditor.tsx) with its own shortcut: ⌃⌥1 … ⌃⌥9 on a Mac, Alt+Shift+1 … 9 elsewhere (the number
 * keys with ⌘ stay the favourite actions). The grip ⠿ on its left drags it to another place (`genSpots`, `detachGen`, `placeGen`). Placed inside a list, it splits the list there (`splitListAfter`). Read mode, previews, exports and titles leave generators out.
 */
import { isMacPlatform } from './platform';

export const LINEGEN = 'linegen';
const LIST_KINDS = ['ul', 'ol', 'todo'];
/** the fence; `kind` (ul | ol | todo) = the list it starts when the block above isn't one */
/** `draft` = what is typed in it and not sent yet: kept as the fence's one line, so it survives closing the note */
export const lineGenMd = (kind = '', draft = '') => {
  const d = draft.replace(/[\r\n]+/g, ' ').replace(/^`{3,}/, '').trim();
  return `\`\`\`linegen${LIST_KINDS.includes(kind) ? ` ${kind}` : ''}\n${d ? `${d}\n` : ''}\`\`\``;
};
const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const MAX_LINEGEN_KEYS = 9;

export const lineGenHtml = (kind = '', draft = '') =>
  `<div class="linegen" contenteditable="false"${LIST_KINDS.includes(kind) ? ` data-kind="${kind}"` : ''}>` +
  '<span class="lg-grip" title="Drag to move the line" aria-hidden="true">⠿</span>' +
  `<input class="lg-input" type="text"${draft.trim() ? ` value="${escAttr(draft.trim())}"` : ''} placeholder="Write a line, ↵ adds it above" aria-label="Quick line: Enter adds the line to the block above" spellcheck="true">` +
  '<button class="lg-x" type="button" tabindex="-1" title="Clear the line" aria-label="Clear the line">×</button>' +
  '<button class="lg-del" type="button" tabindex="-1" title="Remove the quick line" aria-label="Remove the quick line"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button>' +
  '</div>';

/** Markdown without its line generator fences (titles, previews, search text) */
export const stripLineGens = (md: string) => md.replace(/^```linegen[^\n]*\n(?:[^\n]*\n)?```[^\S\n]*(?:\n|$)/gm, '');

/** "⌃⌥1" (Mac) / "Alt+Shift+1" for generator n (0-based) */
export const lineGenKeyLabel = (n: number) => (isMacPlatform ? `⌃⌥${n + 1}` : `Alt+Shift+${n + 1}`);

/** 0–8 for the generator shortcut a key event asks for, else -1 */
export function lineGenIndexFor(e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMacPlatform): number {
  const m = /^Digit([1-9])$/.exec(e.code);
  if (!m || e.metaKey) return -1;
  const ok = mac ? e.ctrlKey && e.altKey && !e.shiftKey : e.altKey && e.shiftKey && !e.ctrlKey;
  return ok ? Number(m[1]) - 1 : -1;
}

const clip = (s: string, n = 34) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** the generators of an editor, top to bottom, each named after what it adds to */
export function lineGensIn(root: HTMLElement): { el: HTMLElement; label: string; kind: string }[] {
  return Array.from(root.querySelectorAll<HTMLElement>(':scope > .linegen, :scope .linegen')).map((el, n) => {
    const prev = el.previousElementSibling as HTMLElement | null;
    // the nearest heading above names it; else the block it adds to
    let heading = '';
    for (let p: Element | null = el.previousElementSibling; p; p = p.previousElementSibling)
      if (/^H[1-6]$/.test(p.tagName)) {
        heading = p.textContent ?? '';
        break;
      }
    const kind = targetKind(prev, el);
    const what = clip(heading) || clip(prev?.textContent ?? '') || `Quick line ${n + 1}`;
    return { el, label: what, kind };
  });
}

/** what Enter adds to: 'todo' | 'ul' | 'ol' | 'quote' | 'code' | 'text' */
export function targetKind(prev: Element | null, gen?: HTMLElement): string {
  const own = gen?.dataset.kind && LIST_KINDS.includes(gen.dataset.kind) ? gen.dataset.kind : '';
  if (!prev) return own || 'text';
  if (prev.tagName === 'UL' || prev.tagName === 'OL') {
    const last = prev.lastElementChild;
    if (last && last.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]')) return 'todo';
    return prev.tagName.toLowerCase();
  }
  if (prev.tagName === 'BLOCKQUOTE') return 'quote';
  if (prev.tagName === 'PRE') return 'code';
  return own || 'text';
}

/**
 * One pasted line for a generator: its own list marker taken off ("- ", "* ", "• ", "1. ", "- [ ] ", "- [x] ") and
 * remembered as `kind` (ul | ol | todo, '' for plain text), `done` for a ticked to-do.
 */
export function genLine(line: string): { text: string; kind: string; done: boolean } {
  const t = line.replace(/\u00a0/g, ' ').trim();
  const todo = /^(?:[-*+•]\s+)?\[( |x|X)\]\s+(.*)$/.exec(t);
  if (todo) return { text: todo[2], kind: 'todo', done: todo[1] !== ' ' };
  const ul = /^[-*+•◦▪‣]\s+(.*)$/.exec(t);
  if (ul) return { text: ul[1], kind: 'ul', done: false };
  const ol = /^\d{1,4}[.)]\s+(.*)$/.exec(t);
  if (ol) return { text: ol[1], kind: 'ol', done: false };
  return { text: t, kind: '', done: false };
}

/**
 * Append a line to the block above the generator. `html` is the line rendered as inline Markdown, `text` the plain
 * text (for code blocks). Returns the element that holds the new line.
 */
export function appendLine(gen: HTMLElement, html: string, text: string): HTMLElement {
  let prev = gen.previousElementSibling as HTMLElement | null;
  const kind = targetKind(prev, gen);
  if (LIST_KINDS.includes(kind)) {
    // a list generator under something else starts its own list
    const tag = kind === 'ol' ? 'OL' : 'UL';
    if (!prev || prev.tagName !== tag || targetKind(prev) !== kind) {
      prev = document.createElement(tag.toLowerCase());
      gen.before(prev);
    }
    gen.dataset.kind = kind;
    const li = document.createElement('li');
    const last = prev.lastElementChild;
    const loose = !!last?.querySelector(':scope > p');
    const holder = loose ? document.createElement('p') : li;
    if (kind === 'todo') {
      const box = document.createElement('input');
      box.type = 'checkbox';
      holder.append(box, document.createTextNode('\u00a0'));
    }
    const tmp = document.createElement('span');
    tmp.innerHTML = html;
    holder.append(...Array.from(tmp.childNodes));
    if (loose) li.append(holder);
    prev.append(li);
    // the rest of a numbered list split by the generator counts on
    const next = gen.nextElementSibling;
    if (kind === 'ol' && next?.tagName === 'OL' && next.hasAttribute('start')) next.setAttribute('start', String(Number(next.getAttribute('start')) + 1));
    return li;
  }
  if (prev && kind === 'code') {
    const code = prev.querySelector('code') ?? prev;
    const cur = (code.textContent ?? '').replace(/\n$/, '');
    code.textContent = `${cur ? `${cur}\n` : ''}${text}\n`;
    return prev;
  }
  const p = document.createElement('p');
  p.innerHTML = html;
  if (prev && kind === 'quote') prev.append(p);
  else gen.before(p);
  return p;
}

/**
 * A generator placed inside a list: the top-level items after the one holding `li` move into a new list of the same
 * kind (numbered lists keep counting), returned so it can go after the generator. null when `li` is in the last item.
 */
export function splitListAfter(list: HTMLElement, li: Element): HTMLElement | null {
  const items = Array.from(list.children);
  const at = items.findIndex((c) => c === li || c.contains(li));
  if (at < 0 || at === items.length - 1) return null;
  const rest = document.createElement(list.tagName.toLowerCase());
  if (list.tagName === 'OL') rest.setAttribute('start', String(Number(list.getAttribute('start') ?? 1) + at + 1));
  rest.append(...items.slice(at + 1));
  return rest;
}

/* ------------------------------------------------------------------ moving a generator (drag its grip) */

/** where a dragged generator can go: before a block of the editor, at the end, or inside a list after an item */
export type GenSpot = { before: Element } | { end: true } | { after: Element };

/** take a generator out; a list it split in two joins up again */
export function detachGen(gen: HTMLElement): void {
  const prev = gen.previousElementSibling;
  const next = gen.nextElementSibling;
  gen.remove();
  if (prev && next && prev.tagName === next.tagName && /^(UL|OL)$/.test(prev.tagName) && targetKind(prev) === targetKind(next)) {
    prev.append(...Array.from(next.children));
    next.remove();
  }
}

/** every place a generator can be dropped in `root`, with its height on screen (`y` from `rectOf`) */
export function genSpots(root: HTMLElement, gen: HTMLElement, rectOf: (el: Element) => { top: number; bottom: number }): { spot: GenSpot; y: number }[] {
  const out: { spot: GenSpot; y: number }[] = [];
  const blocks = Array.from(root.children).filter((b) => b !== gen && !b.classList.contains('hf-hidden'));
  blocks.forEach((b, i) => {
    const r = rectOf(b);
    const prev = i ? rectOf(blocks[i - 1]) : null;
    out.push({ spot: { before: b }, y: prev ? (prev.bottom + r.top) / 2 : r.top });
    if (/^(UL|OL)$/.test(b.tagName)) {
      const items = Array.from(b.children);
      items.slice(0, -1).forEach((li, k) => out.push({ spot: { after: li }, y: (rectOf(li).bottom + rectOf(items[k + 1]).top) / 2 }));
    }
  });
  if (blocks.length) out.push({ spot: { end: true }, y: rectOf(blocks[blocks.length - 1]).bottom });
  return out;
}

/** put a generator at a spot (after `detachGen`); it then adds what the block above it is: list items or text */
export function placeGen(root: HTMLElement, gen: HTMLElement, spot: GenSpot): void {
  if ('after' in spot) {
    const list = spot.after.parentElement;
    if (!list || !root.contains(list)) return void root.append(gen);
    const rest = splitListAfter(list, spot.after);
    list.after(gen);
    if (rest) gen.after(rest);
  } else if ('before' in spot && spot.before.parentElement === root) spot.before.before(gen);
  else root.append(gen);
  const prev = gen.previousElementSibling;
  const kind = prev && /^(UL|OL)$/.test(prev.tagName) ? targetKind(prev) : '';
  if (kind) gen.dataset.kind = kind;
  else delete gen.dataset.kind;
  // somewhere to write after it
  if (!gen.nextElementSibling) gen.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
}
