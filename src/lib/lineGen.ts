/*
 * Line generator: a block for notes and pages ("/line generator", Insert → Line generator, ⌘K "Insert a line
 * generator"). Saved as an empty ```linegen fence (```linegen todo / ul / ol for one that starts its own list). In the Text editor it is a big outlined line with an input:
 * type, press Enter, and the line is appended to the block above it (a new item when that block is a bulleted,
 * numbered or to-do list, a new paragraph in a quote, a new line in a code block, otherwise a new paragraph). The
 * input empties for the next line. Every generator of the page is listed in a small dock beside the editor
 * (`LineGenDock` in RichEditor.tsx) with its own shortcut: ⌃⌥1 … ⌃⌥9 on a Mac, Alt+Shift+1 … 9 elsewhere (the number
 * keys with ⌘ stay the favourite actions). Placed inside a list, it splits the list there (`splitListAfter`). Read mode, previews, exports and titles leave generators out.
 */
import { isMacPlatform } from './platform';

export const LINEGEN = 'linegen';
const LIST_KINDS = ['ul', 'ol', 'todo'];
/** the fence; `kind` (ul | ol | todo) = the list it starts when the block above isn't one */
export const lineGenMd = (kind = '') => `\`\`\`linegen${LIST_KINDS.includes(kind) ? ` ${kind}` : ''}\n\`\`\``;
export const MAX_LINEGEN_KEYS = 9;

export const lineGenHtml = (kind = '') =>
  `<div class="linegen" contenteditable="false"${LIST_KINDS.includes(kind) ? ` data-kind="${kind}"` : ''}>` +
  '<input class="lg-input" type="text" placeholder="Write a line, ↵ adds it above" aria-label="Line generator: Enter adds the line to the block above" spellcheck="true">' +
  '<button class="lg-x" type="button" tabindex="-1" title="Remove the line generator" aria-label="Remove the line generator">×</button>' +
  '</div>';

/** Markdown without its line generator fences (titles, previews, search text) */
export const stripLineGens = (md: string) => md.replace(/^```linegen[^\n]*\n```[^\S\n]*(?:\n|$)/gm, '');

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
    const what = clip(heading) || clip(prev?.textContent ?? '') || `Line generator ${n + 1}`;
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
