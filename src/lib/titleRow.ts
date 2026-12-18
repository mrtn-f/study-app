/*
 * A note's title as the first row of its editor (Notes). It is part of the same contentEditable, so one selection can
 * run from the text into the title, the selection menu sits on top of all of it, and deleting everything leaves the
 * caret in the title. The row has its own rules: plain text only, never removed (an empty one shows the ghost title),
 * no block types, Enter goes down into the text, Backspace at the start of the text goes up without merging.
 * htmlToMarkdown skips it; RichEditor reports its text through `titleRow.onChange`.
 */

export const TITLE_ROW = 'ne-title-row';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const isTitleRow = (n: Node | null | undefined): boolean => !!n && n.nodeType === 1 && (n as HTMLElement).classList.contains(TITLE_ROW);

/** the title row a node is in, if any */
export function titleRowOf(n: Node | null): HTMLElement | null {
  const el = n && (n.nodeType === 1 ? (n as HTMLElement) : n.parentElement);
  return (el?.closest(`.${TITLE_ROW}`) as HTMLElement | null) ?? null;
}

export function titleRowHtml(text: string, placeholder: string): string {
  return `<div class="ne-title ${TITLE_ROW}" data-placeholder="${esc(placeholder)}" role="heading" aria-level="1">${text ? esc(text) : '<br>'}</div>`;
}

/** the row's text: one line, no zero-width spaces, nbsp as space */
export const titleRowText = (row: HTMLElement) => (row.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ').replace(/\s*\n\s*/g, ' ');

const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|HR|FIGURE)$/;

/**
 * Put the title row back in order after an edit: first child of the editor, exactly one, plain text. Blocks the
 * browser merged into it (deleting from the title into a list …) move out below it; formatting is dropped. Returns
 * the row and whether it had to be made again (everything was deleted).
 */
export function ensureTitleRow(root: HTMLElement, placeholder: string): { row: HTMLElement; made: boolean } {
  const rows = Array.from(root.querySelectorAll<HTMLElement>(`.${TITLE_ROW}`));
  let row = rows[0] ?? null;
  let made = false;
  // a second row (copied HTML …) is ordinary text
  rows.slice(1).forEach((r) => {
    r.classList.remove(TITLE_ROW, 'ne-title');
    r.removeAttribute('data-placeholder');
    r.removeAttribute('role');
    r.removeAttribute('aria-level');
  });
  if (!row) {
    const tpl = document.createElement('template');
    tpl.innerHTML = titleRowHtml('', placeholder);
    row = tpl.content.firstElementChild as HTMLElement;
    root.prepend(row);
    made = true;
  } else if (row.parentElement !== root || root.firstChild !== row) {
    root.prepend(row);
  }
  // blocks inside it go below it, in order
  const blocks = Array.from(row.childNodes).filter((c) => c.nodeType === 1 && BLOCK.test((c as HTMLElement).tagName));
  if (blocks.length) row.after(...blocks);
  // plain text only (keep the caret where it is when nothing has to change)
  const plain = Array.from(row.childNodes).every((c) => c.nodeType === 3 || (c.nodeType === 1 && (c as HTMLElement).tagName === 'BR'));
  if (!plain) {
    const t = titleRowText(row);
    row.textContent = t;
    if (!t) row.append(document.createElement('br'));
  }
  if (!row.childNodes.length) row.append(document.createElement('br'));
  if (row.dataset.placeholder !== placeholder) row.dataset.placeholder = placeholder;
  return { row, made };
}

/** caret at the start or end of an element */
export function caretInto(el: HTMLElement, atEnd = true) {
  const s = window.getSelection();
  if (!s) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(!atEnd);
  s.removeAllRanges();
  s.addRange(r);
}
