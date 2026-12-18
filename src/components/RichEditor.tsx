/*
 * The "Text" way of editing a page: edit the rendered page directly (Notion-like). The page stays Markdown underneath
 * (htmlToMarkdown turns the edited DOM back into it), so the Markdown view and the Claude connector see the same text.
 *   select text  → a menu above it: block type, bold, italic, underline, strike, code, highlight (colours), link, math
 *   type "/"     → the block menu (headings, lists, to-dos, quote, code, math, divider, link to a page …), filter by typing
 *   ⌘B ⌘I ⌘U ⌘⇧X ⌘E (highlight) ⌘⇧M (math);  "# ", "- ", "1. ", "> ", "[] ", "```" at the start of a line turn into blocks
 *   click a formula to edit it
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { renderMarkdown, renderTex, imageSrc } from '../lib/markdown';
import { clearActiveEditor, setActiveEditor } from '../lib/editorBus';
import { codeText, htmlToMarkdown } from '../lib/htmlToMarkdown';
import { Icon } from './Icon';
import { MOD } from './Search';
import { HeadingFolds } from './HeadingFolds';
import { toggleList, unnest, type ListKind } from '../lib/editorLists';
import { createHistory, type EditorHistory } from '../lib/editorHistory';
import { splitPastedTitle } from '../lib/notes';
import { caretInto, ensureTitleRow, isTitleRow, titleRowHtml, titleRowOf, titleRowText } from '../lib/titleRow';
import { CODE_LANGUAGES, codeLanguageName, highlightCode } from '../lib/highlight';

type Pos = { x: number; y: number; below?: number };
/** Popovers open below the caret (y = caret bottom + 8), or above it when the caret is in the lower part of the window. */
const popAt = (x: number, y: number) =>
  y > window.innerHeight * 0.58 ? { left: x, bottom: window.innerHeight - y + 38 } : { left: x, top: y };
interface SlashItem {
  id: string;
  label: string;
  hint?: string;
  icon: string;
  keys?: string;
  group: 'Suggested' | 'Basic blocks' | 'Inline';
  run: () => void;
}

const HL_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple'] as const;
const BLOCK_TYPES = [
  { tag: 'p', label: 'Text', icon: 'T' },
  { tag: 'h1', label: 'Heading 1', icon: 'H1' },
  { tag: 'h2', label: 'Heading 2', icon: 'H2' },
  { tag: 'h3', label: 'Heading 3', icon: 'H3' },
  { tag: 'ul', label: 'Bulleted list', icon: '•' },
  { tag: 'ol', label: 'Numbered list', icon: '1.' },
  { tag: 'blockquote', label: 'Quote', icon: '❝' },
  { tag: 'pre', label: 'Code', icon: '</>' },
] as const;

/** what the Notes editor (format bar, insert menu) can ask the editor to do; see `apiRef` */
export interface RichApi {
  root: HTMLDivElement | null;
  /** run a "/" menu entry by id (h1, ul, todo, code, mathb, mathi, page, hr, quote …) at the last caret position */
  run: (id: string) => void;
  fmt: (cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough') => void;
  block: (tag: string) => void;
  highlight: (color?: string) => void;
  /** insert HTML at the last caret position */
  insertHtml: (html: string) => void;
  /** write the DOM back to Markdown now */
  save: () => void;
  active: () => { b: boolean; i: boolean; u: boolean; s: boolean; block: string };
  /** the next change to the text and something outside it (the title) are one undo step */
  tagNext: (undo: () => void, redo: () => void) => void;
  /** caret into the title row (titleRow mode) */
  focusTitle: (atEnd?: boolean) => void;
}

const exec = (cmd: string, value?: string) => document.execCommand(cmd, false, value);
/** 'green' for <mark class="hl hl-green">, '' for none */
const hlColorOf = (m: HTMLElement | null) => (m ? (/\bhl-(\w+)/.exec(m.className)?.[1] ?? 'yellow') : '');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const mathAtom = (texSrc: string, display: boolean) =>
  display
    ? `<div class="math-block math-atom" contenteditable="false" data-tex="${esc(texSrc)}" data-display="1">${renderTex(texSrc, true)}</div>`
    : `<span class="math-atom" contenteditable="false" data-tex="${esc(texSrc)}" data-display="0">${renderTex(texSrc, false)}</span>`;

/** an empty inline equation while it is being written (Notion-like chip) */
const MATH_PLACEHOLDER = '<span class="math-ph">√x New equation</span>';

/**
 * Put an inline element at a range by hand. execCommand('insertHTML') pushes a contenteditable=false span out of its
 * paragraph when the caret is at the end of a line, so inline math is placed with the DOM instead. The caret goes
 * right after it (on a zero-width space when nothing follows, which htmlToMarkdown drops).
 */
function placeInline(range: Range, html: string): HTMLElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  const node = tpl.content.firstElementChild as HTMLElement;
  range.deleteContents();
  range.insertNode(node);
  let next = node.nextSibling;
  if (!next || next.nodeType !== 3) {
    next = document.createTextNode('\u200b');
    node.after(next);
  }
  const s = window.getSelection();
  const r = document.createRange();
  r.setStart(next, next.textContent?.startsWith('\u200b') ? 1 : 0);
  r.collapse(true);
  s?.removeAllRanges();
  s?.addRange(r);
  return node;
}

/** pasted text keeps its lines: a single line break stays a break (Markdown would join the lines), extra blank lines
 *  stay empty lines; code blocks are left alone */
export function keepLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/(^```[\s\S]*?^```[^\n]*$)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\n{3,}/g, (m) => `\n\n${'&nbsp;\n\n'.repeat(m.length - 2)}`)
            // not before a list item / quote / heading / table row, which start a new block anyway
            .replace(/([^\n])\n(?!\n|\s*(?:[-*+]\s|\d+[.)]\s|>|#|\|))/g, '$1  \n'),
    )
    .join('');
}

/**
 * Text with several lines pasted into a note's title field: the first line goes into the title (at the caret), the
 * lines after it become the start of the text, keeping their line breaks. `apply(title, restMarkdown)` stores both and
 * returns the editor; the caret goes to the end of the pasted text there. A single line pastes as usual.
 */
export function pasteIntoTitle(e: React.ClipboardEvent<HTMLInputElement>, current: string, apply: (title: string, rest: string) => HTMLElement | null) {
  const parts = splitPastedTitle(e.clipboardData.getData('text/plain'));
  if (!parts) return;
  e.preventDefault();
  const t = e.currentTarget;
  const a = t.selectionStart ?? current.length;
  const b = t.selectionEnd ?? current.length;
  const title = current.slice(0, a) + parts.first + current.slice(b);
  const rest = parts.rest ? `${keepLines(parts.rest)}\n` : '';
  const editor = apply(title, rest);
  window.setTimeout(() => {
    if (!rest || !editor) {
      t.focus();
      t.setSelectionRange(a + parts.first.length, a + parts.first.length);
      return;
    }
    // the pasted lines are the first blocks of the text: count them and put the caret after the last one
    const tmp = document.createElement('div');
    tmp.innerHTML = renderMarkdown(rest, { editable: true });
    const n = Math.max(1, Array.from(tmp.childNodes).filter((c) => c.nodeType === 1).length);
    const last = editor.children[Math.min(n, editor.children.length) - 1];
    editor.focus();
    const r = document.createRange();
    r.selectNodeContents(last ?? editor);
    r.collapse(false);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
  }, 40);
}

export function RichEditor({
  value,
  onChange,
  pages,
  onWiki,
  apiRef,
  placeholder,
  onImage,
  foldId,
  titleRow,
}: {
  /** Notes: the title is the first row of the text (lib/titleRow.ts); its text is reported through onChange */
  titleRow?: { text: string; placeholder: string; onChange: (title: string) => void };
  /** remembers which headings are folded (the note's id) */
  foldId?: string;
  /** filled with the editor's commands (Notes: format bar + insert menu) */
  apiRef?: React.MutableRefObject<RichApi | null>;
  placeholder?: string;
  /** pasted / dropped image files: store them and return their src ('file:<id>'); without it images aren't accepted */
  onImage?: (f: File) => Promise<string>;
  value: string;
  onChange: (md: string) => void;
  /** page titles (with their headings) for "link to a page" */
  pages: { title: string; headings: string[] }[];
  onWiki?: (target: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => setRootEl(ref.current), []);
  const last = useRef<string | null>(null);
  const timer = useRef(0);
  const savedRange = useRef<Range | null>(null);
  const [bubble, setBubble] = useState<Pos | null>(null);
  const [blockMenu, setBlockMenu] = useState(false);
  const [hlMenu, setHlMenu] = useState(false);
  const [slash, setSlash] = useState<(Pos & { q: string; sel: number }) | null>(null);
  const [math, setMath] = useState<(Pos & { tex: string; display: boolean; atom: HTMLElement | null; isNew?: boolean }) | null>(null);
  const [link, setLink] = useState<(Pos & { q: string; sel: number }) | null>(null);
  const [active, setActive] = useState({ b: false, i: false, u: false, s: false, block: 'p', hl: '' });

  // the title row (Notes): its latest props, and the text last reported
  const titleRef = useRef(titleRow);
  titleRef.current = titleRow;
  const lastTitle = useRef(titleRow?.text ?? '');
  const rowEl = () => (titleRef.current && ref.current ? ref.current.querySelector<HTMLElement>(':scope > .ne-title-row') : null);

  // (re)render when the page changes from outside (another view, the connector, undo in Markdown view)
  useLayoutEffect(() => {
    if (!ref.current || value === last.current) return;
    const row = rowEl();
    const head = titleRow ? titleRowHtml(row ? titleRowText(row) : titleRow.text, titleRow.placeholder) : '';
    ref.current.innerHTML = head + (renderMarkdown(value, { editable: true }) || '<p><br></p>');
    ref.current.querySelectorAll('input[type=checkbox]').forEach((b) => b.removeAttribute('disabled'));
    last.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // the title changed from outside (renamed in a menu, undo of a paste …): only the row changes
  useLayoutEffect(() => {
    const row = rowEl();
    if (!row || !titleRow) return;
    if (row.dataset.placeholder !== titleRow.placeholder) row.dataset.placeholder = titleRow.placeholder;
    if (titleRow.text === lastTitle.current) return;
    lastTitle.current = titleRow.text;
    if (titleRowText(row).trim() === titleRow.text.trim()) return;
    row.textContent = titleRow.text;
    if (!titleRow.text) row.append(document.createElement('br'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titleRow?.text, titleRow?.placeholder]);

  // search actions (Insert inline math …) act on the editor used last
  const cmdRef = useRef<(c: string) => void>(() => {});
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const focus = () =>
      setActiveEditor(el, (c) => {
        if (!savedRange.current) {
          // no caret yet: put it at the end
          el.focus();
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          savedRange.current = r;
        }
        restoreRange();
        cmdRef.current(c);
      });
    const blur = () => keepRange();
    el.addEventListener('focus', focus);
    el.addEventListener('blur', blur);
    return () => {
      el.removeEventListener('focus', focus);
      el.removeEventListener('blur', blur);
      clearActiveEditor(el);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, 'false');
  }, []);

  // the latest onChange: a save from a timer or the unmount must not use an old one (it would undo a title set since)
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const save = useCallback((now = false) => {
    window.clearTimeout(timer.current);
    const run = () => {
      if (!ref.current) return;
      const md = htmlToMarkdown(ref.current);
      if (md !== last.current) {
        last.current = md;
        onChangeRef.current(md);
      }
      // the title row after the text, so a title set here wins over one taken from the first line
      const row = rowEl();
      if (row && titleRef.current) {
        const t = titleRowText(row).trim();
        if (t !== lastTitle.current.trim()) {
          lastTitle.current = t;
          titleRef.current.onChange(t);
        }
      }
    };
    if (now) run();
    else timer.current = window.setTimeout(run, 250);
  }, []);
  useEffect(() => () => save(true), [save]);

  // ⌘Z / ⇧⌘Z: our own history, because lists, to-dos and math are built with the DOM (lib/editorHistory.ts)
  const hist = useRef<EditorHistory | null>(null);
  const restored = useRef(() => {});
  restored.current = () => {
    save(true);
    document.dispatchEvent(new Event('selectionchange'));
  };
  useEffect(() => {
    if (!ref.current) return;
    const h = createHistory(ref.current, () => restored.current());
    hist.current = h;
    return () => h.stop();
  }, []);

  /* ---------------------------------------------------------- selection */
  const inEditor = (n: Node | null) => !!n && !!ref.current?.contains(n);
  const caretRect = (): DOMRect | null => {
    const s = window.getSelection();
    if (!s?.rangeCount) return null;
    const r = s.getRangeAt(0).cloneRange();
    let rect = r.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      const span = document.createElement('span');
      span.textContent = '​';
      r.insertNode(span);
      rect = span.getBoundingClientRect();
      span.remove();
    }
    return rect;
  };
  const blockOf = (n: Node | null): HTMLElement | null => {
    let el = n && (n.nodeType === 1 ? (n as HTMLElement) : n.parentElement);
    while (el && el !== ref.current) {
      if (/^(P|H[1-6]|LI|BLOCKQUOTE|PRE|DIV)$/.test(el.tagName)) return el;
      el = el.parentElement;
    }
    return null;
  };

  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      if (!s?.rangeCount || !inEditor(s.anchorNode)) {
        if (!document.activeElement?.closest('.rt-pop')) setBubble(null);
        return;
      }
      const blk = blockOf(s.anchorNode);
      const list = blk?.closest('ul,ol');
      setActive({
        b: document.queryCommandState('bold'),
        i: document.queryCommandState('italic'),
        u: document.queryCommandState('underline'),
        s: document.queryCommandState('strikeThrough'),
        block: list ? list.tagName.toLowerCase() : blk?.tagName.toLowerCase() ?? 'p',
        hl: hlColorOf(markAt(s)),
      });
      if (s.isCollapsed) {
        setBubble(null);
        setBlockMenu(false);
        setHlMenu(false);
        return;
      }
      const r = s.getRangeAt(0).getBoundingClientRect();
      setBubble({ x: r.left + r.width / 2, y: r.top, below: r.bottom });
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keepRange = () => {
    const s = window.getSelection();
    savedRange.current = s?.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  };
  const restoreRange = () => {
    ref.current?.focus();
    const s = window.getSelection();
    if (savedRange.current && s) {
      s.removeAllRanges();
      s.addRange(savedRange.current);
    }
  };
  const after = () => {
    save();
    document.dispatchEvent(new Event('selectionchange'));
  };
  // the last caret position inside the editor, so buttons outside it (format bar, insert menu) act where you were
  const lastRange = useRef<Range | null>(null);
  useEffect(() => {
    const track = () => {
      const s = window.getSelection();
      if (s?.rangeCount && inEditor(s.anchorNode)) lastRange.current = s.getRangeAt(0).cloneRange();
    };
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toLast = () => {
    const s = window.getSelection();
    if (s?.rangeCount && inEditor(s.anchorNode)) return;
    ref.current?.focus();
    if (!s) return;
    s.removeAllRanges();
    if (lastRange.current && ref.current?.contains(lastRange.current.startContainer)) s.addRange(lastRange.current);
    else {
      const r = document.createRange();
      r.selectNodeContents(ref.current!);
      r.collapse(false);
      s.addRange(r);
    }
  };

  /** title row: the first block of the text below it (made when there is none) */
  const bodyStart = (): HTMLElement | null => {
    const row = rowEl();
    if (!row) return null;
    let first = row.nextElementSibling as HTMLElement | null;
    if (!first) {
      first = document.createElement('p');
      first.append(document.createElement('br'));
      row.after(first);
    }
    return first;
  };
  /** the caret is in the title row: move it to the start of the text (for inserts, blocks, pictures) */
  const outOfTitle = () => {
    const s = window.getSelection();
    if (!s?.rangeCount || !titleRowOf(s.anchorNode)) return;
    const b = bodyStart();
    if (b) caretInto(b, false);
  };
  /** a selection that starts in the title row starts at the text instead (block types never touch the title);
   *  false when it lies wholly in the title */
  const clampOutOfTitle = (): boolean => {
    const s = window.getSelection();
    const row = rowEl();
    if (!row || !s?.rangeCount) return true;
    const r = s.getRangeAt(0);
    const startIn = row.contains(r.startContainer) || r.startContainer === ref.current && r.startOffset === 0;
    if (!startIn) return true;
    if (row.contains(r.endContainer)) return false;
    const b = bodyStart();
    if (!b) return false;
    const nr = document.createRange();
    nr.setStart(b, 0);
    nr.setEnd(r.endContainer, r.endOffset);
    s.removeAllRanges();
    s.addRange(nr);
    return true;
  };

  /* ---------------------------------------------------------- formatting */
  const fmt = (cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough') => {
    exec(cmd);
    after();
  };
  /** the highlight (or code span) the selection is in, or that the selection covers exactly */
  const markAt = (sel: Selection | null, tag = 'mark'): HTMLElement | null => {
    if (!sel?.rangeCount) return null;
    const within = (n: Node | null) => {
      const el = (n?.nodeType === 1 ? (n as HTMLElement) : n?.parentElement)?.closest(tag) as HTMLElement | null;
      return el && ref.current?.contains(el) ? el : null;
    };
    const a = within(sel.anchorNode);
    if (a && a === within(sel.focusNode)) return a;
    // selected from just outside the highlight: take it when the selection is exactly its text
    const r = sel.getRangeAt(0);
    const box = r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as HTMLElement) : r.commonAncestorContainer.parentElement;
    const text = sel.toString().trim();
    const hit = Array.from(box?.querySelectorAll<HTMLElement>(tag) ?? []).filter((m) => r.intersectsNode(m));
    if (hit.length === 1 && hit[0].textContent?.trim() === text) return hit[0];
    return a ?? within(sel.focusNode);
  };
  /** replace a node through execCommand, so ⌘Z can undo it */
  const replaceNode = (node: HTMLElement, html: string) => {
    const s = window.getSelection();
    if (!s) return;
    const range = document.createRange();
    range.selectNode(node);
    s.removeAllRanges();
    s.addRange(range);
    exec('insertHTML', html);
  };
  /**
   * Highlight / code. Every change goes through execCommand('insertHTML') so it is part of the editor's undo (⌘Z).
   * Highlight: a different colour recolours, the same colour (or ⌘E with no colour) removes the highlight.
   */
  const wrapInline = (tag: 'code' | 'mark', cls = '') => {
    const s = window.getSelection();
    if (!s?.rangeCount) return;
    const inside = markAt(s, tag);
    if (inside) {
      if (tag === 'mark' && cls && !inside.classList.contains(cls)) {
        replaceNode(inside, `<mark class="hl ${cls}">${inside.innerHTML}</mark>&#8203;`);
      } else {
        // a plain-text insert would inherit the highlight again; a wrapper Chrome dissolves does not
        replaceNode(inside, `<span>${inside.innerHTML}</span>&#8203;`);
      }
      return after();
    }
    if (s.isCollapsed) return;
    const text = s.toString();
    const frag = s.getRangeAt(0).cloneContents();
    const div = document.createElement('div');
    div.appendChild(frag);
    // highlights inside the selection are merged into the new one
    div.querySelectorAll('mark').forEach((m) => m.replaceWith(...Array.from(m.childNodes)));
    const inner = tag === 'code' ? esc(text) : div.innerHTML;
    // the trailing zero-width space stops Chrome from dissolving a lone inline element into a styled <span>
    // (htmlToMarkdown drops it again)
    exec('insertHTML', (tag === 'mark' ? `<mark class="hl ${cls || 'hl-yellow'}">${inner}</mark>` : `<code>${inner}</code>`) + '&#8203;');
    after();
  };
  /** bulleted / numbered / to-do list from the selected lines (or back to text); see lib/editorLists.ts */
  const listCmd = (kind: ListKind) => {
    restoreRange();
    if (!clampOutOfTitle()) return;
    const s = window.getSelection();
    if (!ref.current || !s?.rangeCount || !ref.current.contains(s.anchorNode)) return;
    toggleList(ref.current, s.getRangeAt(0), kind);
    setBlockMenu(false);
    after();
  };
  /** kind of the list item the caret is in */
  const caretListKind = (): ListKind | null => {
    const n = window.getSelection()?.anchorNode ?? null;
    const li = (n instanceof Element ? n : n?.parentElement)?.closest('li');
    if (!li || !ref.current?.contains(li)) return null;
    return li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]') ? 'todo' : li.parentElement?.tagName === 'OL' ? 'ol' : 'ul';
  };
  const setBlock = (tag: string) => {
    if (tag === 'ul' || tag === 'ol') return listCmd(tag);
    restoreRange();
    if (!clampOutOfTitle()) return;
    const cur = active.block;
    if (cur === 'ul' || cur === 'ol') {
      // out of the list first, keeping the text
      const s = window.getSelection();
      if (ref.current && s?.rangeCount) toggleList(ref.current, s.getRangeAt(0), caretListKind() ?? cur);
    }
    // an empty line becoming a code block: made by hand (formatBlock can reach into the block above, e.g. the title row)
    const s0 = window.getSelection();
    const here = blockOf(s0?.anchorNode ?? null);
    if (tag === 'pre' && cur !== 'pre' && here?.tagName === 'P' && here.parentElement === ref.current && !(here.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '') && !here.querySelector('img, .math-atom')) {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.className = 'hljs';
      code.append(document.createElement('br'));
      pre.append(code);
      here.replaceWith(pre);
      if (!pre.nextElementSibling) {
        // a line below it, so there is somewhere to continue writing
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        pre.after(p);
      }
      caretInto(code, false);
      setBlockMenu(false);
      after();
      return;
    }
    exec('formatBlock', tag === cur && tag !== 'p' ? 'p' : tag);
    if (ref.current && titleRef.current) ensureTitleRow(ref.current, titleRef.current.placeholder);
    setBlockMenu(false);
    after();
  };

  const openMath = (display: boolean, atom: HTMLElement | null = null) => {
    keepRange();
    const s = window.getSelection();
    const sel = !atom && s && !s.isCollapsed ? s.toString() : '';
    if (!display && !atom) {
      // inline: the chip goes into the line at once and shows the formula live while it is written
      const range = savedRange.current ?? (s?.rangeCount ? s.getRangeAt(0) : null);
      if (!range || !ref.current?.contains(range.commonAncestorContainer)) return;
      atom = placeInline(range, sel.trim() ? mathAtom(sel.trim(), false) : `<span class="math-atom" contenteditable="false" data-tex="" data-display="0">${MATH_PLACEHOLDER}</span>`);
      atom.classList.add('editing');
      keepRange();
      const r = atom.getBoundingClientRect();
      setMath({ x: r.left, y: r.bottom + 8, tex: sel.trim(), display: false, atom, isNew: true });
      setBubble(null);
      return;
    }
    atom?.classList.add('editing');
    const r = atom?.getBoundingClientRect() ?? caretRect();
    setMath({ x: r?.left ?? 200, y: (r?.bottom ?? 200) + 8, tex: atom?.dataset.tex ?? sel, display: atom ? atom.dataset.display === '1' : display, atom });
    setBubble(null);
  };
  /** live preview inside the chip while an inline equation is written */
  const liveMath = (texSrc: string) => {
    const a = math?.atom;
    if (!a || math?.display) return;
    a.innerHTML = texSrc.trim() ? renderTex(texSrc.trim(), false) : MATH_PLACEHOLDER;
  };
  /** caret right after an inline chip */
  const caretAfter = (node: HTMLElement) => {
    ref.current?.focus();
    let next = node.nextSibling;
    if (!next || next.nodeType !== 3) {
      next = document.createTextNode('\u200b');
      node.after(next);
    }
    const r = document.createRange();
    r.setStart(next, next.textContent?.startsWith('\u200b') ? 1 : 0);
    r.collapse(true);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
  };
  const finishMath = (texSrc: string) => {
    const m = math;
    setMath(null);
    if (!m) return;
    const t = texSrc.trim();
    if (m.atom) {
      m.atom.classList.remove('editing');
      if (!t) {
        const prev = m.atom.previousSibling;
        m.atom.remove();
        ref.current?.focus();
        if (prev) {
          const r = document.createRange();
          r.setStartAfter(prev);
          r.collapse(true);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(r);
        }
        return save();
      }
      const tpl = document.createElement('template');
      tpl.innerHTML = mathAtom(t, m.display);
      const fresh = tpl.content.firstElementChild as HTMLElement;
      m.atom.replaceWith(fresh);
      if (!m.display) caretAfter(fresh);
      return save();
    }
    restoreRange();
    if (t) exec('insertHTML', mathAtom(t, m.display) + (m.display ? '<p><br></p>' : '&nbsp;'));
    after();
  };
  const cancelMath = () => {
    const m = math;
    setMath(null);
    if (!m?.atom) return;
    if (m.isNew) {
      // nothing was confirmed: take the chip out again (or keep a formula that came from selected text)
      if (!m.tex) return finishMath('');
      return finishMath(m.tex);
    }
    m.atom.classList.remove('editing');
    m.atom.innerHTML = renderTex(m.tex, m.display);
    if (!m.display) caretAfter(m.atom);
  };

  const openLink = () => {
    keepRange();
    const r = caretRect();
    setLink({ x: r?.left ?? 200, y: (r?.bottom ?? 200) + 8, q: window.getSelection()?.toString().startsWith('http') ? window.getSelection()!.toString() : '', sel: 0 });
    setBubble(null);
  };
  const linkHits = useMemo(() => {
    if (!link) return [];
    const q = link.q.trim().toLowerCase();
    if (/^(https?:|mailto:)/.test(q)) return [];
    const out: { label: string; target: string; sub?: string }[] = [];
    for (const p of pages) {
      if (!q || p.title.toLowerCase().includes(q)) out.push({ label: p.title, target: p.title, sub: 'Page' });
      for (const h of p.headings) if (q && h.toLowerCase().includes(q)) out.push({ label: h, target: `${p.title}#${h}`, sub: `in ${p.title}` });
    }
    return out.slice(0, 8);
  }, [link, pages]);
  const finishLink = (target: string, wiki: boolean) => {
    setLink(null);
    restoreRange();
    const s = window.getSelection();
    const text = s && !s.isCollapsed ? s.toString() : '';
    if (wiki) {
      const [note, section] = target.split('#');
      const label = text || (section ? `${note} › ${section}` : note);
      const t = text ? `${target}|${text}` : target;
      exec('insertHTML', `<a class="wiki" href="#" contenteditable="false" data-wiki="${esc(t)}">${esc(label)}</a>&nbsp;`);
    } else if (target) {
      if (text) exec('createLink', target);
      else exec('insertHTML', `<a href="${esc(target)}">${esc(target)}</a>&nbsp;`);
    }
    after();
  };

  /* ---------------------------------------------------------- slash menu */
  const removeSlashText = () => {
    const s = window.getSelection();
    if (!slash || !s?.rangeCount) return;
    const node = s.anchorNode;
    if (node?.nodeType !== 3) return;
    const t = node.textContent ?? '';
    const off = s.anchorOffset;
    const start = t.lastIndexOf('/', off - 1);
    if (start < 0) return;
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, off);
    s.removeAllRanges();
    s.addRange(r);
    exec('delete');
  };
  const slashItems: SlashItem[] = useMemo(
    () => [
      { id: 'h1', label: 'Heading 1', icon: 'H1', keys: '#', group: 'Suggested', run: () => setBlock('h1') },
      { id: 'math', label: 'Math block', hint: 'A formula on its own line', icon: '∑', keys: '$$', group: 'Suggested', run: () => openMath(true) },
      { id: 'page', label: 'Link to a page', hint: 'Or a section of one', icon: '↗', keys: '[[', group: 'Suggested', run: () => openLink() },
      { id: 'p', label: 'Text', icon: 'T', group: 'Basic blocks', run: () => setBlock('p') },
      { id: 'h1b', label: 'Heading 1', icon: 'H1', keys: '#', group: 'Basic blocks', run: () => setBlock('h1') },
      { id: 'h2', label: 'Heading 2', icon: 'H2', keys: '##', group: 'Basic blocks', run: () => setBlock('h2') },
      { id: 'h3', label: 'Heading 3', icon: 'H3', keys: '###', group: 'Basic blocks', run: () => setBlock('h3') },
      { id: 'ul', label: 'Bulleted list', icon: '•', keys: '-', group: 'Basic blocks', run: () => setBlock('ul') },
      { id: 'ol', label: 'Numbered list', icon: '1.', keys: '1.', group: 'Basic blocks', run: () => setBlock('ol') },
      {
        id: 'todo',
        label: 'To-do list',
        icon: '☐',
        keys: '[]',
        group: 'Basic blocks',
        run: () => listCmd('todo'),
      },
      { id: 'quote', label: 'Quote', icon: '❝', keys: '>', group: 'Basic blocks', run: () => setBlock('blockquote') },
      { id: 'code', label: 'Code block', icon: '</>', keys: '```', group: 'Basic blocks', run: () => setBlock('pre') },
      { id: 'mathb', label: 'Math block', icon: '∑', keys: '$$', group: 'Basic blocks', run: () => openMath(true) },
      {
        id: 'hr',
        label: 'Divider',
        icon: '—',
        keys: '---',
        group: 'Basic blocks',
        run: () => {
          exec('insertHTML', '<hr><p><br></p>');
          after();
        },
      },
      { id: 'mathi', label: 'Inline math', hint: 'A formula inside the line, or type $x^2$', icon: '√x', keys: `${MOD}⇧M`, group: 'Inline', run: () => openMath(false) },
      {
        id: 'hl',
        label: 'Highlight',
        hint: 'Sweeps in on flashcards',
        icon: '🖍',
        keys: `${MOD}E`,
        group: 'Inline',
        run: () => {
          exec('insertHTML', '<mark class="hl hl-yellow">​</mark>');
          after();
        },
      },
      { id: 'link', label: 'Link', icon: '🔗', group: 'Inline', run: () => openLink() },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, pages],
  );
  const slashHits = useMemo(() => {
    if (!slash) return [];
    const q = slash.q.toLowerCase();
    if (!q) return slashItems;
    const seen = new Set<string>();
    return slashItems.filter((i) => {
      const hit = i.label.toLowerCase().includes(q) || i.id.startsWith(q) || i.keys === q;
      if (!hit || seen.has(i.label)) return false;
      seen.add(i.label);
      return true;
    });
  }, [slash, slashItems]);
  const runSlash = (item: SlashItem | undefined) => {
    if (!item) return setSlash(null);
    removeSlashText();
    setSlash(null);
    keepRange();
    item.run();
  };

  /* ---------------------------------------------------------- typing */
  const markdownShortcut = (): boolean => {
    const s = window.getSelection();
    const blk = blockOf(s?.anchorNode ?? null);
    if (!s?.isCollapsed || !blk || blk.tagName === 'PRE' || isTitleRow(blk)) return false;
    const before = (blk.textContent ?? '').slice(0, s.anchorOffset);
    if (s.anchorNode?.nodeType !== 3 || blk.firstChild !== s.anchorNode && blk.firstChild?.firstChild !== s.anchorNode) return false;
    const map: Record<string, () => void> = {
      '#': () => setBlock('h1'),
      '##': () => setBlock('h2'),
      '###': () => setBlock('h3'),
      '-': () => setBlock('ul'),
      '*': () => setBlock('ul'),
      '1.': () => setBlock('ol'),
      '>': () => setBlock('blockquote'),
      '[]': () => listCmd('todo'),
    };
    const fn = map[before];
    if (!fn || blk.tagName === 'LI' && before !== '[]') return false;
    const r = document.createRange();
    r.setStart(s.anchorNode, 0);
    r.setEnd(s.anchorNode, s.anchorOffset);
    s.removeAllRanges();
    s.addRange(r);
    exec('delete');
    keepRange();
    fn();
    return true;
  };

  cmdRef.current = (c) => {
    if (c === 'math-inline') openMath(false);
    else if (c === 'math-block') openMath(true);
    else if (c === 'highlight') wrapInline('mark', markAt(window.getSelection()) ? '' : 'hl-yellow');
    else if (c === 'undo') hist.current?.undo();
    else if (c === 'redo') hist.current?.redo();
    else if (c === 'code-lang') {
      // the code block the caret is in, else the first one
      const n = window.getSelection()?.anchorNode ?? null;
      const pre = ((n instanceof Element ? n : n?.parentElement)?.closest('pre') as HTMLElement | null) ?? ref.current?.querySelector<HTMLElement>('pre') ?? null;
      if (!pre || !ref.current?.contains(pre)) return;
      const r = pre.getBoundingClientRect();
      setLangMenu({ pre, x: r.right - 8, y: r.top + 32, q: '' });
    }
  };

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (slash) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = slashHits.length;
        setSlash({ ...slash, sel: (slash.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % Math.max(1, n) });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return runSlash(slashHits[slash.sel]);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        return setSlash(null);
      }
    }
    if (titleKeys(e)) return;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        if (k === 'z' && !e.shiftKey) hist.current?.undo();
        else hist.current?.redo();
        return;
      }
      if (k === 'b' || k === 'i' || k === 'u') {
        e.preventDefault();
        return fmt(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
      }
      if (k === 'x' && e.shiftKey) {
        e.preventDefault();
        return fmt('strikeThrough');
      }
      if (k === 'e') {
        // ⌘E: highlight in yellow, or remove the highlight the selection is in
        e.preventDefault();
        return wrapInline('mark', markAt(window.getSelection()) ? '' : 'hl-yellow');
      }
      if (k === 'm' && e.shiftKey) {
        e.preventDefault();
        return openMath(false);
      }
    }
    if (e.key === ' ' && markdownShortcut()) e.preventDefault();
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // "```" + Enter → code block, "$$" + Enter → math block, "---" + Enter → divider
      const s = window.getSelection();
      const blk = blockOf(s?.anchorNode ?? null);
      const t = blk?.textContent?.trim();
      // to-do lists: Enter makes the next to-do (with its own box); Enter on an empty one leaves the list
      const an = s?.anchorNode ?? null;
      const li = (an instanceof Element ? an : an?.parentElement)?.closest('li');
      if (li && ref.current?.contains(li) && li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]')) {
        if (!(li.textContent ?? '').replace(/\u00a0/g, ' ').trim()) {
          e.preventDefault();
          const list = li.parentElement!;
          const p = document.createElement('p');
          p.appendChild(document.createElement('br'));
          li.remove();
          list.after(p);
          if (!list.children.length) list.remove();
          const r = document.createRange();
          r.setStart(p, 0);
          s!.removeAllRanges();
          s!.addRange(r);
          save();
          return;
        }
        // split the item at the caret ourselves (synchronously, so fast typing can't outrun it): the rest of the
        // line goes into a new to-do with its own box
        e.preventDefault();
        const r0 = s!.getRangeAt(0);
        r0.deleteContents();
        const tail = document.createRange();
        tail.setStart(r0.startContainer, r0.startOffset);
        tail.setEnd(li, li.childNodes.length);
        const rest = tail.extractContents();
        const nested = Array.from(rest.childNodes).filter((c) => c.nodeType === 1 && /^(UL|OL)$/.test((c as HTMLElement).tagName));
        nested.forEach((c) => rest.removeChild(c));
        const li2 = document.createElement('li');
        const box = document.createElement('input');
        box.type = 'checkbox';
        const pad = document.createTextNode('\u00a0');
        li2.append(box, pad, rest, ...nested);
        li.after(li2);
        const r = document.createRange();
        r.setStart(pad, 1);
        s!.removeAllRanges();
        s!.addRange(r);
        save();
        return;
      }
      if (blk && (t === '```' || t === '$$' || t === '---') && blk.tagName === 'P') {
        e.preventDefault();
        blk.replaceChildren(document.createElement('br'));
        const r = document.createRange();
        r.setStart(blk, 0);
        s!.removeAllRanges();
        s!.addRange(r);
        keepRange();
        if (t === '```') setBlock('pre');
        else if (t === '$$') openMath(true);
        else {
          exec('insertHTML', '<hr><p><br></p>');
          after();
        }
      }
    }
  };

  /**
   * The title row's rules: Enter goes down into the text (taking the words after the caret along), Backspace at the
   * start of the text goes up into the title without merging (an empty first line goes away), the title itself can't
   * be deleted or merged into. True when the key was handled here.
   */
  const titleKeys = (e: RKeyboardEvent<HTMLDivElement>): boolean => {
    const row = rowEl();
    const s = window.getSelection();
    if (!row || !s?.rangeCount || e.metaKey || e.ctrlKey || e.altKey) return false;
    const r = s.getRangeAt(0);
    const inRow = row.contains(r.startContainer) && row.contains(r.endContainer);
    const textBefore = (box: Node) => {
      const pre = document.createRange();
      pre.setStart(box, 0);
      pre.setEnd(r.startContainer, r.startOffset);
      const f = pre.cloneContents();
      return !!f.textContent?.replace(/\u200b/g, '') || !!f.querySelector?.('img, .math-atom, input, hr');
    };
    const textAfter = (box: Node) => {
      const post = document.createRange();
      post.setStart(r.endContainer, r.endOffset);
      post.setEnd(box, box.childNodes.length);
      return !!post.toString().replace(/\u200b/g, '');
    };
    if (inRow && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      r.deleteContents();
      const tail = document.createRange();
      tail.setStart(r.startContainer, r.startOffset);
      tail.setEnd(row, row.childNodes.length);
      const rest = tail.toString().replace(/\u200b/g, '').trim() ? tail.extractContents() : null;
      if (!row.textContent) row.replaceChildren(document.createElement('br'));
      let target = bodyStart()!;
      if (rest) {
        const p = document.createElement('p');
        p.append(rest);
        row.after(p);
        target = p;
      }
      caretInto(target, false);
      save();
      return true;
    }
    if (inRow && r.collapsed && e.key === 'Backspace' && !textBefore(row)) {
      // the start of the title: nothing to delete into
      e.preventDefault();
      return true;
    }
    if (inRow && r.collapsed && e.key === 'Delete' && !textAfter(row)) {
      // the end of the title: the text below doesn't move up into it
      e.preventDefault();
      return true;
    }
    const first = row.nextElementSibling as HTMLElement | null;
    if (e.key === 'Backspace' && r.collapsed && first?.contains(r.startContainer) && /^(P|DIV|H[1-6]|BLOCKQUOTE)$/.test(first.tagName) && !textBefore(first)) {
      e.preventDefault();
      const empty = !first.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !first.querySelector('img, .math-atom, input, hr');
      if (empty && first.nextElementSibling) first.remove();
      caretInto(row);
      save();
      return true;
    }
    return false;
  };

  /** typing "$x^2$" in a line turns it into inline math as soon as the closing $ is typed */
  const inlineMathShortcut = (): boolean => {
    const s = window.getSelection();
    if (!s?.isCollapsed || s.anchorNode?.nodeType !== 3 || blockOf(s.anchorNode)?.tagName === 'PRE' || titleRowOf(s.anchorNode)) return false;
    if (s.anchorNode.parentElement?.closest('code,.math-atom')) return false;
    const t = (s.anchorNode.textContent ?? '').slice(0, s.anchorOffset);
    const m = /(^|[^$\\])\$([^$\s](?:[^$]*[^$\s])?)\$$/.exec(t);
    if (!m) return false;
    const r = document.createRange();
    r.setStart(s.anchorNode, s.anchorOffset - m[2].length - 2);
    r.setEnd(s.anchorNode, s.anchorOffset);
    placeInline(r, mathAtom(m[2], false));
    after();
    return true;
  };

  const onInput = () => {
    // Chrome can leave a list inside a <p> or loose text in the editor: repair it so it saves as it looks
    if (ref.current) unnest(ref.current);
    // the title row stays first, single and plain; when everything was deleted the caret goes back into it
    if (ref.current && titleRef.current) {
      const { row, made } = ensureTitleRow(ref.current, titleRef.current.placeholder);
      const s = window.getSelection();
      if (made || (s?.anchorNode === ref.current && !row.nextElementSibling)) caretInto(row);
    }
    save();
    if (titleRowOf(window.getSelection()?.anchorNode ?? null)) return setSlash(null);
    if (inlineMathShortcut()) return setSlash(null);
    const s = window.getSelection();
    if (!s?.isCollapsed || s.anchorNode?.nodeType !== 3) return setSlash(null);
    const t = (s.anchorNode.textContent ?? '').slice(0, s.anchorOffset);
    const m = /(^|\s)\/([\w ]{0,20})$/.exec(t);
    if (m && !/ {2}$/.test(m[2])) {
      const r = caretRect();
      setSlash((cur) => ({ x: r?.left ?? 0, y: (r?.bottom ?? 0) + 6, q: m[2], sel: cur && cur.q === m[2] ? cur.sel : 0 }));
    } else if (slash) setSlash(null);
  };

  const onClick = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const atom = el.closest('.math-atom') as HTMLElement | null;
    if (atom && ref.current?.contains(atom)) return openMath(atom.dataset.display === '1', atom);
    const a = el.closest('a') as HTMLAnchorElement | null;
    if (a && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (a.classList.contains('wiki')) onWiki?.((a.dataset.wiki ?? '').split('|')[0]);
      else window.open(a.href, '_blank', 'noreferrer');
    }
    if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      if (el.checked) el.setAttribute('checked', '');
      else el.removeAttribute('checked');
      save();
    }
  };

  const insertImages = async (files: File[]) => {
    if (!onImage) return false;
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return false;
    outOfTitle();
    keepRange();
    for (const f of imgs) {
      const src = await onImage(f);
      restoreRange();
      exec('insertHTML', `<img class="note-img" src="${esc(imageSrc(src))}" data-src="${esc(src)}" alt="">`);
      keepRange();
    }
    after();
    return true;
  };
  const onDrop = (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (!onImage || !files.some((f) => f.type.startsWith('image/'))) return;
    e.preventDefault();
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (r) {
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    void insertImages(files);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const pics = Array.from(e.clipboardData.files ?? []);
    if (onImage && pics.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void insertImages(pics);
      return;
    }
    // paste as plain text, but Markdown in it becomes formatting
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    const row = titleRowOf(window.getSelection()?.anchorNode ?? null);
    if (row && ref.current?.contains(row)) {
      // into the title: the first line stays in it, the lines after it start the text (with their line breaks)
      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      while (lines.length > 1 && !lines[0].trim()) lines.shift();
      exec('insertText', lines[0].replace(/^#{1,6}\s+/, ''));
      const rest = lines.slice(1).join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
      if (rest) {
        const tpl = document.createElement('template');
        tpl.innerHTML = renderMarkdown(keepLines(rest), { editable: true }).replace(/>\s*\n\s*</g, '><');
        const blocks = Array.from(tpl.content.childNodes).filter((n) => n.nodeType === 1 || (n.textContent ?? '').trim());
        row.after(...blocks);
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock?.nodeType === 1) caretInto(lastBlock as HTMLElement);
      }
      if (ref.current) ensureTitleRow(ref.current, titleRef.current?.placeholder ?? '');
      save(true);
      return;
    }
    const html = /\n/.test(text) || /[*_=$#`[]/.test(text) ? renderMarkdown(/\n/.test(text) ? keepLines(text) : text, { editable: true, inline: !/\n/.test(text) }) : esc(text);
    // newlines between the rendered blocks would become empty paragraphs in the editor (not inside code blocks)
    exec('insertHTML', html.split(/(<pre[\s\S]*?<\/pre>)/).map((part, i) => (i % 2 ? part : part.replace(/>\s*\n\s*</g, '><'))).join(''));
    save();
  };

  /* ---------------------------------------------------------- code block languages */
  // every code block gets its language as a small button top right ("python ▾", "Plain text ▾" when none);
  // clicking it opens a list to switch the language, and the block is coloured again at once
  const wrapRef = useRef<HTMLDivElement>(null);
  const [codeTags, setCodeTags] = useState<{ pre: HTMLElement; top: number; right: number; lang: string }[]>([]);
  const [langMenu, setLangMenu] = useState<{ pre: HTMLElement; x: number; y: number; q: string } | null>(null);
  useEffect(() => {
    const root = ref.current;
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const wr = wrap.getBoundingClientRect();
        const next = Array.from(root.querySelectorAll<HTMLElement>(':scope > pre, :scope blockquote pre, :scope li pre'))
          .filter((pre) => pre.offsetParent)
          .map((pre) => {
            const r = pre.getBoundingClientRect();
            return { pre, top: r.top - wr.top + 6, right: wr.right - r.right + 8, lang: codeLangOf(pre) };
          });
        setCodeTags((cur) => (cur.length === next.length && cur.every((c, i) => c.pre === next[i].pre && c.top === next[i].top && c.right === next[i].right && c.lang === next[i].lang) ? cur : next));
      });
    };
    // the text below the title is empty: its placeholder shows (CSS .rt-empty-body; a line with a <br> in it isn't empty)
    const markEmpty = () => {
      const blocks = Array.from(root.children).filter((c) => !c.classList.contains('ne-title-row'));
      const empty = blocks.length <= 1 && blocks.every((b) => b.tagName === 'P' && !(b.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '') && !b.querySelector('img, .math-atom, input, hr'));
      if (root.classList.contains('rt-empty-body') !== empty) root.classList.toggle('rt-empty-body', empty);
      const row = root.querySelector<HTMLElement>(':scope > .ne-title-row');
      const noTitle = !!row && !(row.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '');
      if (row && row.classList.contains('is-empty') !== noTitle) row.classList.toggle('is-empty', noTitle);
    };
    const mo = new MutationObserver(() => (markEmpty(), measure()));
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-lang'] });
    markEmpty();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  const setCodeLang = (pre: HTMLElement, lang: string) => {
    let code = pre.querySelector('code');
    const text = codeText(code ?? pre).replace(/\n$/, '');
    if (!code) {
      code = document.createElement('code');
      pre.replaceChildren(code);
    }
    code.className = lang ? `hljs language-${lang}` : 'hljs';
    if (lang) pre.dataset.lang = lang;
    else delete pre.dataset.lang;
    code.innerHTML = `${(lang && highlightCode(text, lang)) || esc(text)}\n`;
    setLangMenu(null);
    save(true);
  };

  if (apiRef)
    apiRef.current = {
      get root() {
        return ref.current;
      },
      run: (id) => {
        toLast();
        outOfTitle();
        keepRange();
        slashItems.find((i) => i.id === id)?.run();
      },
      fmt: (cmd) => {
        toLast();
        fmt(cmd);
      },
      block: (tag) => {
        toLast();
        keepRange();
        setBlock(tag);
      },
      highlight: (color = 'yellow') => {
        toLast();
        wrapInline('mark', `hl-${color}`);
      },
      insertHtml: (html) => {
        toLast();
        outOfTitle();
        exec('insertHTML', html);
        after();
      },
      save: () => save(true),
      active: () => active,
      tagNext: (u, r) => hist.current?.tagNext(u, r),
      focusTitle: (atEnd = true) => {
        const row = rowEl();
        if (!row) return;
        ref.current?.focus();
        caretInto(row, atEnd);
      },
    };

  const blockLabel = BLOCK_TYPES.find((b) => b.tag === active.block)?.label ?? 'Text';
  let lastGroup = '';

  return (
    <div className="rt-wrap" ref={wrapRef}>
      <div
        ref={ref}
        className="rt note-md md"
        contentEditable
        suppressContentEditableWarning
        spellCheck
        onInput={onInput}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onPaste={onPaste}
        onDrop={onDrop}
        onBlur={() => save(true)}
        data-placeholder={placeholder ?? 'Write, or type “/” for blocks'}
        role="textbox"
        aria-multiline="true"
        aria-label="Page text"
      />
      <HeadingFolds root={rootEl} id={foldId ?? ''} />
      {codeTags.map((c, i) => (
        <button
          key={i}
          className={`rt-code-lang ${c.lang ? '' : 'none'}`}
          style={{ top: c.top, right: c.right }}
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setLangMenu(langMenu?.pre === c.pre ? null : { pre: c.pre, x: r.right, y: r.bottom + 6, q: '' });
          }}
          title="Language of this code block"
        >
          {c.lang ? codeLanguageName(c.lang) : 'Plain text'} <span aria-hidden>▾</span>
        </button>
      ))}

      {createPortal(<>
      {langMenu && (
        <LangMenu
          at={langMenu}
          current={codeLangOf(langMenu.pre)}
          onPick={(l) => setCodeLang(langMenu.pre, l)}
          onClose={() => setLangMenu(null)}
        />
      )}
      {bubble && !math && !link && (
        <div
          className="rt-pop rt-bubble"
          style={{ left: bubble.x, top: bubble.y < 120 ? (bubble.below ?? 0) + 10 : bubble.y - 10, transform: bubble.y < 120 ? 'translate(-50%, 0)' : 'translate(-50%, -100%)' }}
          onMouseDown={(e) => {
            if (!(e.target as HTMLElement).closest('input')) e.preventDefault();
          }}
        >
          <div className="rt-row">
            <button className="rt-type" onClick={() => (keepRange(), setBlockMenu(!blockMenu), setHlMenu(false))}>
              {blockLabel} <Icon name="chevronDown" size={12} stroke={2.2} />
            </button>
            <span className="rt-sep" />
            <button className={active.b ? 'on' : ''} onClick={() => fmt('bold')} title={`Bold  ${MOD}B`}>
              <b>B</b>
            </button>
            <button className={active.i ? 'on' : ''} onClick={() => fmt('italic')} title={`Italic  ${MOD}I`}>
              <i>I</i>
            </button>
            <button className={active.u ? 'on' : ''} onClick={() => fmt('underline')} title={`Underline  ${MOD}U`}>
              <u>U</u>
            </button>
            <button className={active.s ? 'on' : ''} onClick={() => fmt('strikeThrough')} title={`Strikethrough  ${MOD}⇧X`}>
              <s>S</s>
            </button>
            <button onClick={() => wrapInline('code')} title="Code">
              {'</>'}
            </button>
            <span className="rt-sep" />
            <button className="rt-hl" onClick={() => (setHlMenu(!hlMenu), setBlockMenu(false))} title={`Highlight  ${MOD}E`}>
              <span className={`rt-hl-swatch ${active.hl ? `hl-${active.hl} on` : ''}`} />
            </button>
            <button onClick={openLink} title="Link to a page or website">
              <Icon name="link" size={15} />
            </button>
            <button onClick={() => openMath(false)} title={`Math  ${MOD}⇧M`}>
              √x
            </button>
          </div>
          {blockMenu && (
            <div className="rt-menu">
              <p className="rt-k">Turn into</p>
              {BLOCK_TYPES.map((b) => (
                <button key={b.tag} className={active.block === b.tag ? 'on' : ''} onClick={() => setBlock(b.tag)}>
                  <span className="rt-ico">{b.icon}</span>
                  {b.label}
                  {active.block === b.tag && <Icon name="check" size={14} />}
                </button>
              ))}
            </div>
          )}
          {hlMenu && (
            <div className="rt-menu rt-colors">
              <p className="rt-k">Highlight</p>
              <div className="rt-swatches">
                {HL_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`sw hl-${c} ${active.hl === c ? 'on' : ''}`}
                    aria-label={active.hl === c ? `Remove the ${c} highlight` : c}
                    aria-pressed={active.hl === c}
                    title={active.hl === c ? 'Click again to remove the highlight' : c}
                    onClick={() => (wrapInline('mark', `hl-${c}`), setHlMenu(false))}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {slash && slashHits.length > 0 && (
        <div className="rt-pop rt-slash" style={popAt(slash.x, slash.y)} onMouseDown={(e) => e.preventDefault()}>
          <div className="rt-slash-list">
            {slashHits.map((it, n) => {
              const head = !slash.q && it.group !== lastGroup ? it.group : '';
              lastGroup = it.group;
              return (
                <div key={it.id}>
                  {head && <p className="rt-k">{head}</p>}
                  <button className={n === slash.sel ? 'on' : ''} onMouseMove={() => n !== slash.sel && setSlash({ ...slash, sel: n })} onClick={() => runSlash(it)} ref={(b) => n === slash.sel && b?.scrollIntoView({ block: 'nearest' })}>
                    <span className="rt-ico">{it.icon}</span>
                    <span className="rt-lab">
                      {it.label}
                      {it.hint && <small>{it.hint}</small>}
                    </span>
                    {it.keys && <kbd>{it.keys}</kbd>}
                  </button>
                </div>
              );
            })}
          </div>
          <button className="rt-close" onClick={() => setSlash(null)}>
            Close menu <kbd>esc</kbd>
          </button>
        </div>
      )}

      {math && <MathPop pos={math} onDone={finishMath} onCancel={cancelMath} onLive={liveMath} />}

      {link && (
        <div className="rt-pop rt-link" style={popAt(link.x, link.y)}>
          <input
            autoFocus
            value={link.q}
            placeholder="Search a page, or paste a link"
            onChange={(e) => setLink({ ...link, q: e.target.value, sel: 0 })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setLink(null);
              if (e.key === 'ArrowDown') setLink({ ...link, sel: Math.min(linkHits.length - 1, link.sel + 1) });
              if (e.key === 'ArrowUp') setLink({ ...link, sel: Math.max(0, link.sel - 1) });
              if (e.key === 'Enter') {
                e.preventDefault();
                if (/^(https?:|mailto:)/i.test(link.q.trim())) finishLink(link.q.trim(), false);
                else if (linkHits[link.sel]) finishLink(linkHits[link.sel].target, true);
              }
            }}
          />
          {linkHits.map((h, n) => (
            <button key={h.target} className={n === link.sel ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => finishLink(h.target, true)}>
              <Icon name="page" size={14} />
              <span className="rt-lab">
                {h.label}
                {h.sub && <small>{h.sub}</small>}
              </span>
            </button>
          ))}
          {/^(https?:|mailto:)/i.test(link.q.trim()) && <p className="rt-hint">↵ to link to this address</p>}
        </div>
      )}
      </>, document.body)}
    </div>
  );
}

function MathPop({
  pos,
  onDone,
  onCancel,
  onLive,
}: {
  pos: { x: number; y: number; tex: string; display: boolean };
  onDone: (t: string) => void;
  onCancel: () => void;
  onLive: (t: string) => void;
}) {
  const [t, setT] = useState(pos.tex);
  const preview = useMemo(() => (pos.display && t.trim() ? renderTex(t, true) : ''), [t, pos.display]);
  const box = useRef<HTMLDivElement>(null);
  // a click anywhere outside confirms, like Notion
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onDone(t);
    };
    document.addEventListener('mousedown', down, true);
    return () => document.removeEventListener('mousedown', down, true);
  }, [t, onDone]);
  if (!pos.display)
    return (
      <div ref={box} className="rt-pop rt-math inline" style={popAt(Math.min(pos.x, window.innerWidth - 400), pos.y)}>
        <input
          autoFocus
          value={t}
          spellCheck={false}
          onChange={(e) => {
            setT(e.target.value);
            onLive(e.target.value);
          }}
          placeholder="E = mc^2"
          aria-label="Inline equation (LaTeX)"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onDone(t);
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
          }}
        />
        <button className="rt-math-done" onMouseDown={(e) => e.preventDefault()} onClick={() => onDone(t)}>
          Done <span aria-hidden="true">↵</span>
        </button>
      </div>
    );
  return (
    <div ref={box} className="rt-pop rt-math" style={popAt(Math.min(pos.x, window.innerWidth - 380), pos.y)}>
      <p className="rt-k">Math block · LaTeX</p>
      <textarea
        autoFocus
        rows={3}
        value={t}
        onChange={(e) => setT(e.target.value)}
        placeholder="e.g. \\chi(t) = \\det(A - tI)"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onDone(t);
          }
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="rt-math-prev" dangerouslySetInnerHTML={{ __html: preview || '<span class="muted">Preview</span>' }} />
      <div className="rt-math-acts">
        <button className="btn ghost small" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary small" onClick={() => onDone(t)}>
          Done
        </button>
      </div>
    </div>
  );
}

/** the language of a code block in the editor ('' = plain text) */
function codeLangOf(pre: HTMLElement): string {
  return pre.dataset.lang || /language-(\S+)/.exec(pre.querySelector('code')?.className ?? '')?.[1] || '';
}

/** the code block language list: a filter field and every language highlight.js knows here */
function LangMenu({ at, current, onPick, onClose }: { at: { x: number; y: number }; current: string; onPick: (l: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const name = (l: string) => (l ? codeLanguageName(l) : 'Plain text');
  const qq = q.trim().toLowerCase();
  const opts = ['', ...[...CODE_LANGUAGES].sort((a, b) => name(a).localeCompare(name(b)))].filter((l) => !qq || name(l).toLowerCase().includes(qq) || l.includes(qq));
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.rt-code-lang') && onClose();
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const top = Math.min(at.y, window.innerHeight - 320);
  return (
    <div ref={box} className="rt-pop rt-lang" style={{ left: Math.max(8, at.x - 200), top }}>
      <input
        autoFocus
        value={q}
        placeholder="Language…"
        onChange={(e) => (setQ(e.target.value), setSel(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % Math.max(1, opts.length));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (opts[sel] !== undefined) onPick(opts[sel]);
          } else if (e.key === 'Escape') onClose();
        }}
        aria-label="Find a language"
      />
      <div className="rt-lang-list">
        {opts.map((l, i) => (
          <button key={l || 'plain'} className={`${l === current ? 'on' : ''} ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => onPick(l)}>
            {name(l)}
            {l === current && <span className="rt-lang-tick">✓</span>}
          </button>
        ))}
        {!opts.length && <p className="muted">No such language</p>}
      </div>
    </div>
  );
}
