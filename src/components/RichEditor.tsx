/*
 * The "Text" way of editing a page: edit the rendered page directly (Notion-like). The page stays Markdown underneath
 * (htmlToMarkdown turns the edited DOM back into it), so the Markdown view and the Claude connector see the same text.
 *   select text  → a menu above it: block type, bold, italic, underline, strike, code, highlight (colours), link, math
 *   type "/"     → the block menu (headings, lists, to-dos, quote, code, math, divider, link to a page …), filter by typing
 *   ⌘B ⌘I ⌘U ⌘⇧X ⌘E (highlight) ⌘⇧M (math);  "# ", "- ", "1. ", "> ", "[] ", "```" at the start of a line turn into blocks
 *   click a formula to edit it
 *   videos: paste a YouTube / Vimeo link on an empty line, "/video", or drop a short clip (lib/video.ts, VideoLayer.tsx)
 *   pictures: paste / drop them (also as part of copied HTML), "/gallery" makes a picture grid (lib/gallery.ts)
 */
import { onScreen, TAB_SHOWN } from '../lib/onScreen';
import { viewH } from '../lib/viewport';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { plainText, renderMarkdown, renderTex, imageSrc } from '../lib/markdown';
import { activeEditorEl, clearActiveEditor, setActiveEditor } from '../lib/editorBus';
import { appendLine, detachGen, genLine, genSpots, lineGenHtml, lineGenIndexFor, lineGensIn, placeGen, splitListAfter, targetKind, type GenSpot } from '../lib/lineGen';
import { LineGenDock, type DockEntry } from './LineGenDock';
import { edgeScroller } from '../lib/edgeScroll';
import { toast } from './Toast';
import { codeText, htmlToMarkdown } from '../lib/htmlToMarkdown';
import { openCardFromSelection } from './CardFromText';
import { Icon } from './Icon';
import { MOD } from './Search';
import { COMMENT_KEY, CommentGlyph } from './Comments';
import { ClaudeMark } from './AskClaude';
import { HeadingFolds } from './HeadingFolds';
import { deleteLines, emptyLine, indentItems, joinBack, joinNext, nextBox, outdentItems, splitItem, toggleList, unnest, type ListKind, plainAfterMark } from '../lib/editorLists';
import { caretPlace, createHistory, patchHtml, revealCaret, scrollPaneOf, type EditorHistory } from '../lib/editorHistory';
import { autocorrectOn, correctionFor } from '../lib/autocorrect';
import { COMMIT, useUi } from '../store';
import { splitPastedTitle } from '../lib/notes';
import { caretInto, ensureTitleRow, isTitleRow, titleRowHtml, titleRowOf, titleRowText } from '../lib/titleRow';
import { markLines, overLines } from '../lib/markLines';
import { CODE_LANGUAGES, codeLanguageName, highlightCode } from '../lib/highlight';
import { galleryHtml, galleryItemHtml, galleryOfElement, NEW_GALLERY } from '../lib/gallery';
import { embedHtml, embedMd, embedOfElement, type Embed } from '../lib/embed';
import { clipTooBig, parseVideo, timeHref, timeLabel, timeLink, tooBigText, videoHtml, videoOfElement, videoUrl, type Video } from '../lib/video';
import { clipPoster, currentVideo, videoInfo } from '../lib/videoPlayer';
import { EmbedLayer, EmbedPop } from './EmbedLayer';
import { VideoLayer, VideoPop } from './VideoLayer';
import { LinkCard, LinkPop, type LinkTo } from './LinkPop';
import { previewSpot } from '../lib/docLinks';
import { WikiPreview } from './DocLinks';
import { linkText, parseWiki, placeOf, webAddress, wikiOf, type LinkPlace } from '../lib/links';
import { confirmDialog } from './Confirm';
import { byTouch } from '../native/galleryHold';
import { GALLERY_HOLD, galleryAspect, galleryPicAt, openGalleryViewer } from './GalleryViewer';
import { registerPicEditor, showPictureBar } from './PictureMenu';
import { readRichClipboard, richClipboardAvailable, uploadFile } from '../lib/api';
import { uid } from '../lib/ids';
import { diagramMd, diagramSource, EXAMPLES, isMermaidLang, MERMAID, mermaidHtml } from '../lib/mermaidMd';
import { dataUrlBlob, fetchBlob, htmlHasImages, imageFiles, imageFilesOf, inlineLoadedImages, isListHtml, pastedHtmlToMarkdown } from '../lib/clipboard';

type Pos = { x: number; y: number; below?: number };
/** Popovers open below the caret (y = caret bottom + 8), or above it when the caret is in the lower part of the window. */
const popAt = (x: number, y: number) =>
  y > viewH() * 0.58 ? { left: x, bottom: window.innerHeight - y + 38 } : { left: x, top: y };
/** the window that embeds a document is a tall one: it goes where there is more room, and never beyond the screen */
const embedAt = (x: number, y: number) => {
  const left = Math.max(12, Math.min(x, window.innerWidth - 372));
  const below = viewH() - y - 12;
  const above = y - 50;
  return below >= 440 || below >= above ? { left, top: y, maxHeight: Math.min(480, below) } : { left, bottom: window.innerHeight - y + 38, maxHeight: Math.min(480, above) };
};
interface SlashItem {
  id: string;
  label: string;
  hint?: string;
  /** another name that finds it too */
  also?: string;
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
  /** run a "/" menu entry by id (h1, ul, todo, code, mathb, mathi, page, hr, quote, gallery …) at the last caret position */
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

/** "[text](address)" right before the caret, brackets inside the address in pairs; not a picture's ![…](…) */
const LINK_TYPED = /(?<!!)\[([^[\]\n]*[^[\]\s][^[\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;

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

/** a loaded picture as PNG (for the clipboard) */
function toPng(img: HTMLImageElement): Promise<Blob | null> {
  return new Promise((res) => {
    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      c.getContext('2d')!.drawImage(img, 0, 0);
      c.toBlob((b) => res(b), 'image/png');
    } catch {
      res(null);
    }
  });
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
 * The ghost title of an empty title row (the note's first line) is drawn by CSS on top of the row; the row is made as
 * tall as that text needs (one or two lines, `--ph-lines`) so it never runs into the text below.
 */
function fitTitlePlaceholder(row: HTMLElement, empty: boolean) {
  const ph = row.dataset.placeholder ?? '';
  let lines = 1;
  if (empty && ph && row.clientWidth) {
    const cs = getComputedStyle(row);
    const m = document.createElement('div');
    m.textContent = ph;
    m.style.cssText = `position:absolute;visibility:hidden;left:-99999px;top:0;width:${row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)}px;font:${cs.font};letter-spacing:${cs.letterSpacing};line-height:${cs.lineHeight};white-space:normal;overflow-wrap:break-word`;
    document.body.append(m);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6;
    lines = Math.min(2, Math.max(1, Math.round(m.getBoundingClientRect().height / lh)));
    m.remove();
  }
  if (row.style.getPropertyValue('--ph-lines') !== String(lines)) row.style.setProperty('--ph-lines', String(lines));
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

let defaultsSet = false;
/** how the browser's own commands write; they count for the whole window, and each call lays the page out */
function editorDefaults() {
  if (defaultsSet) return;
  defaultsSet = true;
  document.execCommand('defaultParagraphSeparator', false, 'p');
  document.execCommand('styleWithCSS', false, 'false');
}

export function RichEditor({
  value,
  onChange,
  pages,
  selfId,
  onWiki,
  followLinks,
  apiRef,
  placeholder,
  onImage,
  foldId,
  titleRow,
  foldPlace,
  onPicMoved,
  onComment,
  onAsk,
  picBar = true,
  picExtra,
}: {
  /** a click on a text picture shows the small icon bar above it (PictureMenu.tsx); Notes draws its own frame */
  picBar?: boolean;
  /** more entries in a picture's right-click menu (Notes: Set free) */
  picExtra?: (img: HTMLImageElement) => import('./FolderPicker').MenuItem[];
  /** the selection menu's comment button (components/Comments.tsx) */
  onComment?: () => void;
  /** Ask Claude about the selected words (selection menu) */
  onAsk?: () => void;
  /** Notes: the title is the first row of the text (lib/titleRow.ts); its text is reported through onChange */
  titleRow?: { text: string; placeholder: string; onChange: (title: string) => void };
  /** remembers which headings are folded (the note's id) */
  foldId?: string;
  /** where the fold arrows sit: left of the page (default) or right after the heading once the caret left it */
  foldPlace?: 'left' | 'after';
  /** a picture in the text was dragged (its selection frame is stale) */
  onPicMoved?: () => void;
  /** filled with the editor's commands (Notes: format bar + insert menu) */
  apiRef?: React.MutableRefObject<RichApi | null>;
  placeholder?: string;
  /** pasted / dropped image files: store them and return their src ('file:<id>'); without it images aren't accepted */
  onImage?: (f: Blob) => Promise<string>;
  value: string;
  onChange: (md: string) => void;
  /** what a link can lead to (lib/links.ts linkPlaces), this page included */
  pages: LinkPlace[];
  /** the id of the page being written */
  selfId?: string;
  onWiki?: (target: string) => void;
  /** while just reading (the caret isn't in the text) a plain click follows a link; when editing ⌘ click does */
  followLinks?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(editorDefaults, []); // before the text is in
  useLayoutEffect(() => setRootEl(ref.current), []);
  const last = useRef<string | null>(null);
  const timer = useRef(0);
  const savedRange = useRef<Range | null>(null);
  const [bubble, setBubble] = useState<Pos | null>(null);
  const [blockMenu, setBlockMenu] = useState(false);
  const [hlMenu, setHlMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  /** "Move to section": the headings of the page, while its menu is open */
  const [moveMenu, setMoveMenu] = useState<{ el: HTMLElement; text: string; level: number }[] | null>(null);
  const [slash, setSlash] = useState<(Pos & { q: string; sel: number }) | null>(null);
  const [math, setMath] = useState<(Pos & { tex: string; display: boolean; atom: HTMLElement | null; isNew?: boolean }) | null>(null);
  /** the link window: `a` = the link being changed */
  const [link, setLink] = useState<(Pos & { a?: HTMLAnchorElement; text: string }) | null>(null);
  const [card, setCard] = useState<{ a: HTMLAnchorElement; x: number; y: number; top: number; mouse: boolean } | null>(null);
  const [active, setActive] = useState({ b: false, i: false, u: false, s: false, block: 'p', hl: '' });

  // the title row (Notes): its latest props, and the text last reported
  const titleRef = useRef(titleRow);
  titleRef.current = titleRow;
  const lastTitle = useRef(titleRow?.text ?? '');
  const rowEl = () => (titleRef.current && ref.current ? ref.current.querySelector<HTMLElement>(':scope > .ne-title-row') : null);

  /** how the text reads right after it was drawn: until something is edited there is nothing to save (the same words can be
   *  written a little differently in Markdown, and a page that was only opened must not count as changed) */
  const drawn = useRef<string | null>(null);
  // (re)render when the page changes from outside (another view, the connector, undo in Markdown view)
  useLayoutEffect(() => {
    // only blank space at the ends differs (an emptied page comes back as '' instead of '\n'): nothing to draw
    if (!ref.current || value === last.current) return;
    if (last.current !== null && value.trim() === last.current.trim()) return void (last.current = value);
    const row = rowEl();
    const head = titleRow ? titleRowHtml(row ? titleRowText(row) : titleRow.text, titleRow.placeholder) : '';
    const pane = last.current === null ? null : scrollPaneOf(ref.current);
    const top = pane?.scrollTop ?? 0;
    const caret = caretPlace(ref.current);
    patchHtml(ref.current, head + (renderMarkdown(value, { editable: true }) || '<p><br></p>'));
    if (pane) pane.scrollTop = top;
    ref.current.querySelectorAll('input[type=checkbox]').forEach((b) => b.removeAttribute('disabled'));
    caret?.();
    last.current = value;
    drawn.current = htmlToMarkdown(ref.current);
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
          el.focus({ preventScroll: true });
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



  // the latest onChange: a save from a timer or the unmount must not use an old one (it would undo a title set since)
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const save = useCallback((now = false) => {
    window.clearTimeout(timer.current);
    const run = () => {
      if (!ref.current) return;
      const md = htmlToMarkdown(ref.current);
      if (md !== last.current && md !== drawn.current) {
        drawn.current = null;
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
  // its tab or the Library went to the back (a shortcut, no click that would close them): save, and no menu stays over the next page
  useEffect(() => {
    const on = () => {
      if (onScreen(ref.current)) return;
      save(true);
      setBubble(null), setSlash(null), setMath(null), setLink(null), setCard(null), setLangMenu(null);
      setBlockMenu(false), setHlMenu(false), setMoreMenu(false), setMoveMenu(null);
    };
    window.addEventListener(TAB_SHOWN, on);
    return () => window.removeEventListener(TAB_SHOWN, on);
  }, [save]);
  // the window closes, or someone else's version arrives: hand over the last words now (store.tsx)
  useEffect(() => {
    const now = () => save(true);
    window.addEventListener(COMMIT, now);
    return () => window.removeEventListener(COMMIT, now);
  }, [save]);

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
      const range = s.getRangeAt(0);
      // a picture picked by a click (selected as a whole so ⌘X / ⌘C / ⌫ act on it) or a gallery field: no text menu
      const onePic = range.startContainer === range.endContainer && range.endOffset - range.startOffset === 1 && range.startContainer.childNodes[range.startOffset]?.nodeName === 'IMG';
      if (s.isCollapsed || onePic || document.activeElement?.closest('.gallery')) {
        setBubble(null);
        setBlockMenu(false);
        setHlMenu(false);
        setMoreMenu(false);
        setMoveMenu(null);
        return;
      }
      const r = range.getBoundingClientRect();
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
    ref.current?.focus({ preventScroll: true });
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
    ref.current?.focus({ preventScroll: true });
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
    // over several lines: each one gets its own highlight
    const root = ref.current;
    if (tag === 'mark' && root && !s.isCollapsed && overLines(root, s.getRangeAt(0))) {
      if (!clampOutOfTitle()) return;
      hist.current?.cut();
      markLines(root, s.getRangeAt(0), cls);
      return after();
    }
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
    exec('insertHTML', (tag === 'mark' ? `<mark class="hl ${cls || 'hl-yellow'}" data-new="1">${inner}</mark>` : `<code>${inner}</code>`) + '&#8203;');
    if (tag === 'mark') {
      // keep the new highlight selected, so the menu stays open and a second click on its button offers the colours
      const m = ref.current?.querySelector<HTMLElement>('mark[data-new]');
      if (m) {
        m.removeAttribute('data-new');
        const r = document.createRange();
        r.selectNodeContents(m);
        s.removeAllRanges();
        s.addRange(r);
      }
    }
    after();
  };
  /** the highlight button in the selection menu: yellow at once; on a highlight it opens the colours */
  const highlightButton = () => {
    setBlockMenu(false);
    setMoveMenu(null);
    setMoreMenu(false);
    if (active.hl || markAt(window.getSelection())) return setHlMenu(!hlMenu);
    setHlMenu(false);
    wrapInline('mark', 'hl-yellow');
  };
  /** the headings the selection can be moved under (not the ones inside it) */
  const sectionTargets = () => {
    const root = ref.current;
    const sel = window.getSelection();
    if (!root || !sel?.rangeCount) return [];
    const r = sel.getRangeAt(0);
    return Array.from(root.querySelectorAll<HTMLElement>(':scope > h1, :scope > h2, :scope > h3, :scope > h4'))
      .filter((h) => !r.intersectsNode(h) && h.textContent?.replace(/\u200b/g, '').trim())
      .map((h) => ({ el: h, text: h.textContent!.replace(/\u200b/g, '').trim(), level: +h.tagName[1] }));
  };
  const openMove = () => {
    keepRange();
    setBlockMenu(false);
    setHlMenu(false);
    setMoreMenu(false);
    setMoveMenu(moveMenu ? null : sectionTargets());
  };
  /**
   * Move the selected text to the end of a heading's section (before the next heading of the same or a higher level).
   * Both steps go through execCommand, so ⌘Z puts it back.
   */
  const moveToSection = (heading: HTMLElement) => {
    setMoveMenu(null);
    restoreRange();
    const root = ref.current;
    const sel = window.getSelection();
    if (!root || !sel?.rangeCount || sel.isCollapsed || !root.contains(heading)) return;
    const range = sel.getRangeAt(0);
    if (range.intersectsNode(heading)) return;
    const html = sectionHtml(range);
    if (!html) return;
    // where the section ends: the next heading of the same or a higher level (or the end of the page)
    const level = +heading.tagName[1];
    let stop: Element | null = heading.nextElementSibling;
    while (stop && !(/^H[1-6]$/.test(stop.tagName) && +stop.tagName[1] <= level)) stop = stop.nextElementSibling;
    exec('delete');
    dropEmptyItem(root);
    // the deletion can leave an empty line behind; it stays (⌘Z restores it exactly)
    let lastOf = (stop ? stop.previousElementSibling : root.lastElementChild) ?? heading;
    // line generators at the end of the section stay last: the text goes above them
    while (lastOf !== heading && lastOf.classList.contains('linegen')) lastOf = lastOf.previousElementSibling ?? heading;
    const r = document.createRange();
    if (lastOf !== heading && (lastOf.tagName === 'UL' || lastOf.tagName === 'OL')) {
      // the section ends in a list: the moved lines become items of that list (bullets, numbers or to-dos)
      const todo = !!lastOf.lastElementChild?.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');
      const lastLi = lastOf.lastElementChild;
      if (!lastLi) return;
      // each line: a new item after the last one (native Enter in a list), then its text; all through execCommand,
      // so ⌘Z undoes it
      const tail = (el: Element): Node => {
        let n: Node = el;
        while (n.lastChild && !(n.lastChild.nodeType === 1 && /^(UL|OL)$/.test((n.lastChild as Element).tagName))) n = n.lastChild;
        return n;
      };
      for (const t of lineItems(html)) {
        const li = lastOf.lastElementChild!;
        const end = tail(li);
        r.setStart(end, end.nodeType === 3 ? (end.textContent ?? '').length : end.childNodes.length);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        exec('insertParagraph');
        exec('insertHTML', `${todo ? '<input type="checkbox">&nbsp;' : ''}${t}`);
        r.selectNodeContents(lastOf);
      }
      if (ref.current) unnest(ref.current);
      after();
      heading.classList.add('rt-moved-to');
      window.setTimeout(() => heading.classList.remove('rt-moved-to'), 900);
      return;
    }
    if (lastOf.tagName === 'P' && !lastOf.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !lastOf.querySelector('img, input, .math-atom, mermaid-diagram')) {
      // an empty line at the end of the section: fill that
      r.selectNodeContents(lastOf);
    } else if (/^(P|H[1-6])$/.test(lastOf.tagName)) {
      // after a text line: a new line, then the text
      r.selectNodeContents(lastOf);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      exec('insertParagraph');
      afterMove(html, heading);
      return;
    } else {
      // after a list, code block, table …: an empty line of our own to put it in (⌘Z leaves that empty line)
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      lastOf.after(p);
      r.selectNodeContents(p);
    }
    sel.removeAllRanges();
    sel.addRange(r);
    afterMove(html, heading);
  };
  /**
   * After the moved text was deleted: an emptied list item (a lone bullet, number or to-do box) goes too, through
   * execCommand so ⌘Z still restores everything; a list left without items goes as a whole.
   */
  const dropEmptyItem = (root: HTMLElement) => {
    const sel = window.getSelection();
    const at = sel?.anchorNode;
    const li = (at?.nodeType === 1 ? (at as Element) : at?.parentElement)?.closest('li');
    if (!sel || !li || !root.contains(li)) return;
    if (li.textContent?.replace(/[\u200b\u00a0\s]/g, '') || li.querySelector('img, .math-atom, .linegen, ul, ol')) return;
    const deepEnd = (el: Node): [Node, number] => {
      let n = el;
      while (n.lastChild) n = n.lastChild;
      return [n, n.nodeType === 3 ? (n.textContent ?? '').length : n.childNodes.length];
    };
    const r = document.createRange();
    const prev = li.previousElementSibling;
    const next = li.nextElementSibling;
    if (prev) {
      // from the end of the item above to the end of the empty one: the empty item disappears
      r.setStart(...deepEnd(prev));
      r.setEnd(li, li.childNodes.length);
    } else if (next) {
      // the first item: from its start to the start of the next one, which moves up into its place
      r.setStart(li, 0);
      r.setEnd(next, 0);
    } else {
      // the only item: from the end of the line above the list, so the list goes as a whole; with no text line above it
      // the item turns back into a plain (empty) line
      const above = li.parentElement?.previousElementSibling;
      if (!above || !/^(P|H[1-6])$/.test(above.tagName)) {
        exec('outdent');
        return;
      }
      r.setStart(...deepEnd(above));
      r.setEnd(li, li.childNodes.length);
    }
    sel.removeAllRanges();
    sel.addRange(r);
    exec('delete');
  };
  const afterMove = (html: string, heading: HTMLElement) => {
    exec('insertHTML', html);
    if (ref.current) unnest(ref.current);
    after();
    heading.classList.add('rt-moved-to');
    window.setTimeout(() => heading.classList.remove('rt-moved-to'), 900);
  };
  /** the moved text as list item contents: one per line / item (to-do boxes left out, they are added again) */
  const lineItems = (html: string): string[] => {
    const div = document.createElement('div');
    div.innerHTML = html;
    const out: string[] = [];
    const take = (el: Element) => {
      el.querySelectorAll(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]').forEach((b) => b.remove());
      const h = el.innerHTML.replace(/^(\s|&nbsp;)+/, '').trim();
      if (el.textContent?.replace(/[\u200b\u00a0\s]/g, '') || el.querySelector('img, .math-atom')) out.push(h);
    };
    for (const n of Array.from(div.children)) {
      if (n.tagName === 'UL' || n.tagName === 'OL') Array.from(n.children).forEach(take);
      else if (n.tagName === 'PRE' || n.tagName === 'TABLE') out.push(esc(n.textContent ?? '').replace(/\n+$/, '').replace(/\n/g, '<br>'));
      else take(n);
    }
    return out;
  };
  /** the selection as block HTML: text from inside one line becomes a line of its own, list items keep their list */
  const sectionHtml = (range: Range): string => {
    const div = document.createElement('div');
    div.appendChild(range.cloneContents());
    div.querySelectorAll('.hf-hidden, .hf-folded').forEach((e) => e.classList.remove('hf-hidden', 'hf-folded'));
    if (!div.textContent?.replace(/[\u200b\s]/g, '') && !div.querySelector('img, .math-atom, .math-block, hr')) return '';
    const kids = Array.from(div.childNodes);
    const isBlock = (n: Node) => n.nodeType === 1 && /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|HR|DIV)$/.test((n as Element).tagName);
    if (!kids.some(isBlock)) {
      const anc = range.commonAncestorContainer;
      const el = (anc.nodeType === 1 ? (anc as Element) : anc.parentElement)?.closest('h1,h2,h3,h4,h5,h6,blockquote,pre');
      // a piece of a heading / quote / code block stays that kind of block
      if (el && ref.current?.contains(el) && el.tagName !== 'PRE') return `<${el.tagName.toLowerCase()}>${div.innerHTML}</${el.tagName.toLowerCase()}>`;
      if (el?.tagName === 'PRE') return `<pre>${esc(div.textContent ?? '')}</pre>`;
      return `<p>${div.innerHTML}</p>`;
    }
    if (kids.some((n) => n.nodeType === 1 && (n as Element).tagName === 'LI')) {
      const anc = range.commonAncestorContainer;
      const list = (anc.nodeType === 1 ? (anc as Element) : anc.parentElement)?.closest('ul,ol');
      const tag = list?.tagName.toLowerCase() ?? 'ul';
      let out = '';
      let items = '';
      for (const n of kids) {
        if (n.nodeType === 1 && (n as Element).tagName === 'LI') items += (n as Element).outerHTML;
        else {
          if (items) (out += `<${tag}>${items}</${tag}>`), (items = '');
          out += n.nodeType === 1 ? (n as Element).outerHTML : n.textContent?.trim() ? `<p>${esc(n.textContent)}</p>` : '';
        }
      }
      return out + (items ? `<${tag}>${items}</${tag}>` : '');
    }
    return kids.map((n) => (n.nodeType === 1 ? (n as Element).outerHTML : n.textContent?.trim() ? `<p>${esc(n.textContent)}</p>` : '')).join('');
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
    ref.current?.focus({ preventScroll: true });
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
        ref.current?.focus({ preventScroll: true });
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

  /* ---------------------------------------------------------- links (lib/links.ts, LinkPop.tsx) */
  const linkTo = (a: HTMLAnchorElement): LinkTo => (a.classList.contains('wiki') ? { wiki: a.dataset.wiki ?? '' } : { url: a.getAttribute('href') ?? '' });
  const linkAt = (n: Node | null): HTMLAnchorElement | null => {
    const a = (n instanceof Element ? n : n?.parentElement)?.closest('a') as HTMLAnchorElement | null;
    return a && inEditor(a) && !a.closest('.vid-block, .emb-block, .gallery') ? a : null;
  };
  /** the window for a new link at the caret / around the selected words, or for the link there */
  const openLink = (a = linkAt(window.getSelection()?.anchorNode ?? null)) => {
    setCard(null);
    setBubble(null);
    if (a) {
      const r = a.getBoundingClientRect();
      return setLink({ x: r.left, y: r.bottom + 8, a, text: a.textContent ?? '' });
    }
    const s = window.getSelection();
    if (!s?.isCollapsed && !clampOutOfTitle()) return void toast('Links go into the text, not into the title');
    outOfTitle();
    keepRange();
    const r = caretRect();
    setLink({ x: r?.left ?? 200, y: (r?.bottom ?? 200) + 8, text: window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '' });
  };
  const linkHtml = (text: string, to: LinkTo) =>
    'wiki' in to ? `<a class="wiki" href="#" contenteditable="false" data-wiki="${esc(to.wiki)}">${esc(text)}</a>` : `<a href="${esc(to.url)}">${esc(text)}</a>`;
  const finishLink = (text: string, to: LinkTo) => {
    const l = link;
    setLink(null);
    if (!l) return;
    if ('wiki' in to) {
      text = linkText(text);
      const w = parseWiki(to.wiki);
      // written by hand with a title: from now on found by its id, so either side can be renamed
      const id = w.id ?? (w.title ? placeOf(to.wiki, pages, selfId)?.place.id : null);
      to = { wiki: id === undefined ? `${to.wiki.split('|')[0]}|${text}` : wikiOf(id, w.section, text) };
    }
    if (l.a) {
      if (!l.a.isConnected) return;
      hist.current?.cut();
      if ('url' in to && !l.a.classList.contains('wiki')) {
        l.a.setAttribute('href', to.url);
        l.a.classList.toggle('vid-time', !!timeLink(to.url));
        // bold or highlighted words in it stay when only the address changed
        if (text !== l.text) l.a.textContent = text;
      } else l.a.outerHTML = linkHtml(text, to);
      ref.current?.focus({ preventScroll: true });
      return save(true);
    }
    restoreRange();
    const s = window.getSelection();
    const picked = !!s && !s.isCollapsed;
    if (picked && 'url' in to && text === l.text) exec('createLink', to.url);
    else {
      // a space after it, unless the text goes on with one
      const end = s?.rangeCount ? s.getRangeAt(0) : null;
      const next = end?.endContainer.nodeType === 3 ? (end.endContainer.textContent ?? '')[end.endOffset] : undefined;
      exec('insertHTML', linkHtml(text, to) + (next === undefined || (!picked && /[\p{L}\p{N}]/u.test(next)) ? '&nbsp;' : ''));
    }
    after();
  };
  /** the text stays, the link goes */
  const removeLink = (a: HTMLAnchorElement) => {
    setLink(null);
    setCard(null);
    if (!a.isConnected) return;
    hist.current?.cut();
    a.replaceWith(...(a.classList.contains('wiki') ? [document.createTextNode(a.textContent ?? '')] : Array.from(a.childNodes)));
    ref.current?.normalize();
    save(true);
  };
  const followLink = (a: HTMLAnchorElement) => {
    setCard(null);
    if (!a.classList.contains('wiki')) {
      const u = a.getAttribute('href') ?? '';
      if (/^(https?:|mailto:)/i.test(u)) window.open(u, '_blank', 'noreferrer');
      return;
    }
    const w = a.dataset.wiki ?? '';
    if (!placeOf(w, pages, selfId)) return void toast('The page this link leads to isn’t there anymore');
    onWiki?.(w.split('|')[0]);
  };
  // the card on a link: resting the pointer on it, or a click while editing
  const cardTimer = useRef(0);
  /** where the card stands, with the linked part of the document while a mouse rests on the link */
  const cardLook = (c: NonNullable<typeof card>) => {
    const to = linkTo(c.a);
    const place = 'wiki' in to && c.mouse ? placeOf(to.wiki, pages, selfId)?.place : null;
    if (!('wiki' in to) || !place || place.kind === 'file')
      return { at: { left: Math.max(12, Math.min(c.x, window.innerWidth - 392)), ...(c.y > viewH() - 70 ? { bottom: window.innerHeight - c.top + 6 } : { top: c.y + 6 }) } };
    const { up, style } = previewSpot({ left: c.x, top: c.top, bottom: c.y }, window.innerWidth, viewH());
    if (up) style.bottom = window.innerHeight - c.top + 6;
    return { at: style, up, preview: <WikiPreview wiki={to.wiki} self={selfId} onOpen={() => followLink(c.a)} /> };
  };
  const showCard = (a: HTMLAnchorElement, mouse = window.matchMedia('(hover: hover)').matches) => {
    window.clearTimeout(cardTimer.current);
    const r = a.getClientRects()[0] ?? a.getBoundingClientRect();
    setCard({ a, x: r.left, y: r.bottom, top: r.top, mouse });
  };
  const hideCard = (ms = 260) => {
    window.clearTimeout(cardTimer.current);
    cardTimer.current = window.setTimeout(() => setCard(null), ms);
  };
  useEffect(() => {
    if (!rootEl) return;
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const a = linkAt(e.target as Node);
      if (!a) return;
      window.clearTimeout(cardTimer.current);
      cardTimer.current = window.setTimeout(() => a.isConnected && showCard(a, true), 380);
    };
    const out = (e: PointerEvent) => linkAt(e.target as Node) && hideCard();
    rootEl.addEventListener('pointerover', over);
    rootEl.addEventListener('pointerout', out);
    return () => {
      window.clearTimeout(cardTimer.current);
      rootEl.removeEventListener('pointerover', over);
      rootEl.removeEventListener('pointerout', out);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootEl]);
  useEffect(() => {
    if (!card) return;
    const off = () => setCard(null);
    const down = (e: Event) => !(e.target as Element).closest?.('.rt-linkcard') && off();
    // the preview in the card scrolls by itself (to its page)
    const moved = (e: Event) => !(e.target instanceof Element && e.target.closest('.rt-linkcard')) && off();
    document.addEventListener('scroll', moved, true);
    document.addEventListener('keydown', off, true);
    document.addEventListener('pointerdown', down, true);
    return () => {
      document.removeEventListener('scroll', moved, true);
      document.removeEventListener('keydown', off, true);
      document.removeEventListener('pointerdown', down, true);
    };
  }, [card]);
  /** a web address typed out becomes a link with the space after it */
  const linkTyped = () => {
    const s = window.getSelection();
    const n = s?.anchorNode;
    if (!s?.isCollapsed || n?.nodeType !== 3 || linkAt(n) || titleRowOf(n) || n.parentElement?.closest('pre, code, .gallery')) return;
    const off = s.anchorOffset;
    const m = /(?:^|[\s\u00a0(])((?:https?:\/\/|www\.)[^\s\u00a0]+?)[.,;:!?)]*$/i.exec((n as Text).data.slice(0, off));
    const url = m && webAddress(m[1]);
    if (!m || !url) return;
    const from = m.index + m[0].indexOf(m[1]);
    hist.current?.cut();
    const word = (n as Text).splitText(from);
    const rest = word.splitText(m[1].length);
    const a = Object.assign(document.createElement('a'), { textContent: m[1] });
    a.setAttribute('href', url);
    word.replaceWith(a);
    // the caret behind it, outside of the link
    if (!rest.data) rest.data = '\u200b';
    s.collapse(rest, Math.min(rest.length, Math.max(off - from - m[1].length, rest.data === '\u200b' ? 1 : 0)));
    save();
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

  /* ---------------------------------------------------------- Mermaid diagrams (lib/mermaidMd.ts, drawn by lib/mermaid.ts) */
  /** the window to write a diagram; `el` = the one being edited */
  const [mmd, setMmd] = useState<{ x: number; y: number; src: string; el: HTMLElement | null } | null>(null);
  const diagramNode = (src: string): HTMLElement => {
    const tpl = document.createElement('template');
    tpl.innerHTML = mermaidHtml(src, true);
    return document.importNode(tpl.content.firstElementChild as HTMLElement, true);
  };
  const openDiagram = (el: HTMLElement | null = null) => {
    if (!el) {
      outOfTitle();
      keepRange();
    }
    el?.classList.add('editing');
    const r = el?.getBoundingClientRect() ?? caretRect();
    setMmd({ x: r?.left ?? 200, y: (r?.bottom ?? 200) + 8, src: el ? diagramSource(el) : EXAMPLES[0].src, el });
    setBubble(null);
  };
  const finishDiagram = (src: string | null) => {
    const m = mmd;
    setMmd(null);
    if (!m) return;
    m.el?.classList.remove('editing');
    if (src === null || !ref.current) return m.el ? undefined : restoreRange();
    const t = src.replace(/\s+$/, '');
    if (m.el) {
      if (!m.el.isConnected || t === m.src) return;
      // the keyboard goes back to the page, so ⌘Z takes the change back
      ref.current.focus({ preventScroll: true });
      if (t.trim()) m.el.replaceWith(diagramNode(t));
      else {
        const next = m.el.nextElementSibling as HTMLElement | null;
        m.el.remove();
        if (next) caretIn(next, true);
      }
      return save(true);
    }
    restoreRange();
    if (t.trim()) placeBlock(diagramNode(t));
  };
  const slashItems: SlashItem[] = useMemo(
    () => [
      { id: 'h1', label: 'Heading 1', icon: 'H1', keys: '#', group: 'Suggested', run: () => setBlock('h1') },
      { id: 'math', label: 'Math block', hint: 'A formula on its own line', icon: '∑', keys: '$$', group: 'Suggested', run: () => openMath(true) },
      { id: 'page', label: 'Link', hint: 'A web address, page, section or file', icon: '↗', keys: '[[', group: 'Suggested', run: () => openLink() },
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
      { id: 'mermaid', label: 'Diagram', hint: 'Mermaid: flowchart, mind map, timeline …', icon: '◇', keys: '```mermaid', group: 'Basic blocks', run: () => openDiagram() },
      { id: 'linegen', label: 'Quick line', also: 'line generator', hint: 'Type a line, ↵ adds it to the list or text above', icon: '↵', group: 'Basic blocks', run: () => insertLineGen() },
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
      { id: 'gallery', label: 'Gallery', hint: 'A grid of pictures with headers and captions', icon: '▦', group: 'Basic blocks', run: () => insertGallery() },
      { id: 'embed', label: 'Document', hint: 'Show a PDF, note, notebook or picture inside this page', icon: '▤', keys: '![[', group: 'Basic blocks', run: () => openEmbed() },
      { id: 'video', label: 'Video', hint: 'A YouTube or Vimeo link, or a short clip', icon: '▶', group: 'Basic blocks', run: () => openVideo() },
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
      const hit = i.label.toLowerCase().includes(q) || i.also?.includes(q) || i.id.startsWith(q) || i.keys === q;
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

  /* ---------------------------------------------------------- line generators (lib/lineGen.ts) */
  /** the child of the editor that holds a node */
  const topBlock = (n: Node | null): HTMLElement | null => {
    let el = n && (n.nodeType === 1 ? (n as HTMLElement) : n.parentElement);
    while (el && el.parentElement !== ref.current) el = el.parentElement;
    return el ?? null;
  };
  const caretIn = (el: HTMLElement, atStart: boolean) => {
    ref.current?.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(atStart);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    const pane = scrollPaneOf(el);
    if (pane) revealCaret(pane);
  };
  /** `at` = where in the visible pane it should land, as a share of its height (shortcuts / dock: ¾ down) */
  const jumpToGen = (gen: HTMLElement, at?: number) => {
    gen.classList.remove('hf-hidden');
    const pane = at === undefined ? null : scrollPaneOf(gen);
    if (pane) {
      const p = pane === document.scrollingElement ? { top: 0, height: window.innerHeight } : pane.getBoundingClientRect();
      const r = gen.getBoundingClientRect();
      pane.scrollBy({ top: r.top + r.height / 2 - (p.top + p.height * at!), behavior: 'smooth' });
    } else gen.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    gen.querySelector<HTMLInputElement>('.lg-input')?.focus({ preventScroll: true });
    gen.classList.remove('lg-flash');
    void gen.offsetWidth;
    gen.classList.add('lg-flash');
  };
  /** puts a generator below the caret's block (attached to the list the caret is in; an empty line becomes it) */
  const insertLineGen = () => {
    const root = ref.current;
    if (!root) return;
    restoreRange();
    const s = window.getSelection();
    const at = s?.rangeCount && root.contains(s.anchorNode) ? s.anchorNode : null;
    let blk = topBlock(at);
    let kind = '';
    let rest: HTMLElement | null = null;
    const li = (at instanceof Element ? at : at?.parentElement)?.closest('li');
    if (blk && li && (blk.tagName === 'UL' || blk.tagName === 'OL')) {
      kind = li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]') ? 'todo' : blk.tagName.toLowerCase();
      // in the middle of a list: the items below the caret's item go into a list after the generator
      rest = splitListAfter(blk, li);
      // an empty item the caret was in (typed "- /line…"): the generator makes the items instead
      if (!(li.textContent ?? '').replace(/[\u00a0\u200b]/g, '').trim() && !li.querySelector('ul,ol,img')) {
        if (rest?.tagName === 'OL') rest.setAttribute('start', String(Number(rest.getAttribute('start')) - 1));
        li.remove();
        if (!blk.children.length) {
          const p = document.createElement('p');
          blk.replaceWith(p);
          blk = p;
        }
      }
    }
    const tmp = document.createElement('div');
    tmp.innerHTML = lineGenHtml(kind);
    const gen = tmp.firstElementChild as HTMLElement;
    const empty = blk?.tagName === 'P' && !(blk.textContent ?? '').replace(/[\u00a0\u200b]/g, '').trim() && !blk.querySelector('img,input,.math-atom');
    if (!blk) root.append(gen);
    else if (empty) blk.replaceWith(gen);
    else blk.after(gen);
    if (rest) gen.after(rest);
    // somewhere to write after it
    if (!gen.nextElementSibling) gen.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
    setSlash(null);
    save(true);
    jumpToGen(gen);
  };
  /** keys inside a generator's input: ↵ appends the line above, ↑ / ↓ / esc leave it */
  const lineGenKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    const input = e.target as HTMLInputElement;
    const gen = input.closest('.linegen') as HTMLElement;
    if (!input.classList?.contains('lg-input') || e.nativeEvent.isComposing) return;
    const z = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (z === 'z' || z === 'y')) {
      // text still in the input: the input's own undo. Empty: undo / redo the lines it added to the page
      if (input.value) return;
      e.preventDefault();
      const root = ref.current!;
      const at = Array.from(root.querySelectorAll('.linegen')).indexOf(gen);
      if (z === 'z' && !e.shiftKey) hist.current?.undo();
      else hist.current?.redo();
      // the page was rebuilt: back into the same generator, if it is still there
      const all = root.querySelectorAll<HTMLElement>('.linegen');
      all[Math.min(at, all.length - 1)]?.querySelector<HTMLInputElement>('.lg-input')?.focus({ preventScroll: true });
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      // ⌘↵ adds the line too; around the editor (the ⌘N side window) it would mean "done"
      e.stopPropagation();
      const text = input.value;
      if (!text.trim()) return;
      hist.current?.cut();
      // the draft leaves the input before the line is added, so undo doesn't bring it back twice
      input.value = '';
      input.removeAttribute('value');
      appendLine(gen, renderMarkdown(text, { editable: true, inline: true }), text);
      save(true);
      gen.scrollIntoView({ block: 'nearest' });
      return;
    }
    const prev = gen.previousElementSibling as HTMLElement | null;
    const next = gen.nextElementSibling as HTMLElement | null;
    if (e.key === 'ArrowUp' && prev && input.selectionStart === 0) {
      e.preventDefault();
      caretIn(prev, false);
    } else if ((e.key === 'ArrowDown' && input.selectionEnd === input.value.length) || e.key === 'Escape') {
      e.preventDefault();
      if (next) caretIn(next, true);
      else input.blur();
    }
  };
  // ⌃⌥1 … ⌃⌥9 (Alt+Shift+1 … elsewhere): jump into generator n of the editor in use
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const n = lineGenIndexFor(e);
      const root = ref.current;
      if (n < 0 || !root) return;
      const act = activeEditorEl();
      // focus anywhere in the notes sidebar (its header, the knobs, not only the text): that note's generators
      const side = document.activeElement?.closest('.qn');
      if (side ? !side.contains(root) : !(root.contains(document.activeElement) || act === root || (!act && onScreen(root) && Array.from(document.querySelectorAll('.rt')).filter(onScreen).length === 1))) return;
      e.preventDefault();
      const g = lineGensIn(root)[n];
      if (g) jumpToGen(g.el, 0.75);
      else toast(`No quick line ${n + 1} in this page. Type “/line” to add one.`);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // drag a generator by its grip to another place: between blocks or between the items of a list. The dock and the
  // numbering follow by themselves (the dock watches the DOM; a list split by the generator counts on)
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const down = (e: PointerEvent) => {
      const grip = (e.target as HTMLElement).closest?.('.lg-grip');
      const gen = grip?.closest('.linegen') as HTMLElement | null;
      if (!grip || !gen || e.button !== 0) return;
      e.preventDefault();
      (grip as HTMLElement).setPointerCapture?.(e.pointerId);
      const line = document.createElement('div');
      line.className = 'lg-drop';
      document.body.append(line);
      gen.classList.add('lg-dragging');
      const box = root.getBoundingClientRect();
      const first = root.firstElementChild?.getBoundingClientRect();
      let pick: { spot: GenSpot; y: number } | null = null;
      let lastEv: PointerEvent | null = null;
      // near the pane's top / bottom edge the note scrolls along; the spots are measured again after each step
      const edge = edgeScroller(scrollPaneOf(root), () => lastEv && move(lastEv, true));
      const move = (ev: PointerEvent, fromScroll = false) => {
        lastEv = ev;
        if (!fromScroll) edge.move(ev.clientY);
        // spots move with scrolling: measure again
        const now = genSpots(root, gen, (el) => el.getBoundingClientRect());
        pick = now.reduce<{ spot: GenSpot; y: number } | null>((b, c) => (!b || Math.abs(c.y - ev.clientY) < Math.abs(b.y - ev.clientY) ? c : b), null);
        if (!pick) return;
        const inList = 'after' in pick.spot;
        const left = (first?.left ?? box.left) + (inList ? 24 : 0);
        Object.assign(line.style, { top: `${pick.y - 1}px`, left: `${left}px`, width: `${Math.max(60, (first?.right ?? box.right) - left)}px` });
      };
      const up = () => {
        edge.stop();
        removeMove();
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        line.remove();
        gen.classList.remove('lg-dragging');
        const p = pick as { spot: GenSpot } | null;
        if (!p || ('before' in p.spot && p.spot.before === gen.nextElementSibling)) return;
        detachGen(gen);
        placeGen(root, gen, p.spot);
        save(true);
        jumpToGen(gen);
      };
      const onMove = (ev: PointerEvent) => move(ev);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      removeMove = () => window.removeEventListener('pointermove', onMove);
    };
    let removeMove = () => {};
    // a triple click selects its own line: next to a non-editable block (a line generator, a math block) Chrome
    // otherwise runs the selection on past it into the following paragraph
    const tri = (e: MouseEvent) => {
      if (e.detail < 3 || e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (!root.contains(t) || t.closest('.linegen, .math-atom, pre')) return;
      const line = t.closest('li, p, h1, h2, h3, h4, h5, h6, td, th') as HTMLElement | null;
      if (!line || !root.contains(line)) return;
      e.preventDefault();
      const r = document.createRange();
      r.selectNodeContents(line);
      const nested = Array.from(line.children).find((c) => /^(UL|OL)$/.test(c.tagName));
      if (nested) r.setEndBefore(nested);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      // a list entry running over several rows: only the row that was clicked
      const at = line.tagName === 'LI' ? document.caretRangeFromPoint?.(e.clientX, e.clientY) : null;
      if (!sel || !at || !r.isPointInRange(at.startContainer, at.startOffset)) return;
      sel.collapse(at.startContainer, at.startOffset);
      sel.modify('move', 'backward', 'lineboundary');
      sel.modify('extend', 'forward', 'lineboundary');
      const row = sel.rangeCount ? sel.getRangeAt(0) : null;
      if (row && !row.collapsed && r.isPointInRange(row.startContainer, row.startOffset) && r.isPointInRange(row.endContainer, row.endOffset)) return;
      sel.removeAllRanges();
      sel.addRange(r);
    };
    root.addEventListener('pointerdown', down);
    root.addEventListener('mousedown', tri);
    return () => {
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('mousedown', tri);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // the dock beside the editor lists them
  const [gens, setGens] = useState<DockEntry[]>([]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let raf = 0;
    const read = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const next = lineGensIn(root);
        setGens((cur) => (cur.length === next.length && cur.every((g, i) => g.el === next[i].el && g.label === next[i].label && g.kind === next[i].kind) ? cur : next));
      });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
    };
  }, []);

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
    else if (c === 'link') openLink();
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
    else if (c === 'move-section') {
      const s = window.getSelection();
      if (!s?.rangeCount || s.isCollapsed) return;
      document.dispatchEvent(new Event('selectionchange'));
      // the selection menu opens a moment later; open its section list then
      window.setTimeout(() => (keepRange(), setMoveMenu(sectionTargets())), 60);
    }
    else if (c === 'gallery') insertGallery();
    else if (c === 'linegen') insertLineGen();
    else if (c === 'video') openVideo();
    else if (c === 'embed') openEmbed();
    else if (c === 'mermaid') openDiagram();
    else if (c === 'video-time') insertTimestamp();
    else if (c === 'linegen-jump') {
      const g = ref.current?.querySelector<HTMLElement>('.linegen');
      if (g) jumpToGen(g, 0.75);
    }
  };

  /* ---------------------------------------------------------- videos (lib/video.ts, VideoLayer.tsx plays them) */
  /** the window to add a video, or to edit the one in `block` */
  const [videoPop, setVideoPop] = useState<{ x: number; y: number; block?: HTMLElement } | null>(null);
  const blankBlock = (el: Element | null | undefined): boolean => el?.tagName === 'P' && !(el.textContent ?? '').replace(/[\u00a0\u200b\s]/g, '') && !el.querySelector('img, input, .math-atom, mermaid-diagram');
  const onEmptyLine = () => {
    const s = window.getSelection();
    return !!s?.isCollapsed && blankBlock(topBlock(s.anchorNode));
  };
  const clipsOf = (dt: DataTransfer | null) => Array.from(dt?.files ?? []).filter((f) => f.type.startsWith('video/'));
  const videoNode = (v: Video): HTMLElement => {
    const tpl = document.createElement('template');
    tpl.innerHTML = videoHtml(v, imageSrc, true);
    return tpl.content.firstElementChild as HTMLElement;
  };
  /* documents inside the text (lib/embed.ts, EmbedLayer.tsx shows them) */
  const [embedPop, setEmbedPop] = useState<{ x: number; y: number } | null>(null);
  const embedNode = (e: Embed): HTMLElement => {
    const tpl = document.createElement('template');
    tpl.innerHTML = embedHtml(e, true);
    return tpl.content.firstElementChild as HTMLElement;
  };
  const openEmbed = () => {
    outOfTitle();
    keepRange();
    const r = caretRect();
    setEmbedPop({ x: r?.left ?? 200, y: (r?.bottom ?? 200) + 8 });
  };
  const changeEmbed = (block: HTMLElement, next: Embed | null) => {
    if (!ref.current?.contains(block)) return;
    hist.current?.cut();
    if (next) {
      block.replaceWith(embedNode(next));
      return save(true);
    }
    void confirmDialog({ title: 'Take this document out of the page?', body: 'The document itself stays where it is.', ok: 'Take out', danger: true }).then((yes) => {
      const root = ref.current;
      if (!yes || !root?.contains(block)) return;
      const below = block.nextElementSibling as HTMLElement | null;
      block.remove();
      if (!root.childElementCount) root.innerHTML = '<p><br></p>';
      else if (below) caretIn(below, true);
      save(true);
    });
  };
  const openVideo = () => {
    outOfTitle();
    keepRange();
    const r = caretRect();
    setVideoPop({ x: r?.left ?? window.innerWidth / 2 - 160, y: (r?.bottom ?? 160) + 8 });
  };
  /** a video or diagram as a block of its own at the caret (in place of an empty line), the caret on the line below it */
  const placeVideo = (v: Video): HTMLElement | null => placeBlock(videoNode(v));
  const placeBlock = (node: HTMLElement): HTMLElement | null => {
    const root = ref.current;
    if (!root) return null;
    restoreRange();
    outOfTitle();
    const blk = topBlock(window.getSelection()?.anchorNode ?? null);
    if (!blk || isTitleRow(blk)) {
      if (blk) blk.after(node);
      else root.append(node);
    } else if (blankBlock(blk)) blk.replaceWith(node);
    else blk.after(node);
    let next = node.nextElementSibling as HTMLElement | null;
    if (!next || next.tagName !== 'P') {
      next = Object.assign(document.createElement('p'), { innerHTML: '<br>' });
      node.after(next);
    }
    caretIn(next, true);
    save(true);
    return node;
  };
  const setVideo = (block: HTMLElement, v: Video) => {
    if (!ref.current?.contains(block)) return;
    block.replaceWith(videoNode(v));
    save(true);
  };
  const insertVideo = async (v: Video) => {
    const node = placeVideo(v);
    if (!node) return;
    // its title and picture, as soon as YouTube / Vimeo answered
    const info = await videoInfo(v);
    const now = info.title || info.poster ? videoOfElement(node) : null;
    if (now) setVideo(node, { ...now, title: now.title || (info.title ?? ''), ...(info.poster ? { poster: info.poster } : {}) });
  };
  const insertClip = async (f: File, picked = false) => {
    if (clipTooBig(f)) return toast(tooBigText(f));
    if (!picked) {
      outOfTitle();
      keepRange();
    }
    try {
      const id = uid('b');
      const pic = await clipPoster(f);
      await uploadFile(id, f);
      const poster = pic && onImage ? await onImage(pic) : '';
      placeVideo({ kind: 'clip', id, key: `clip:${id}`, t: 0, title: f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), mime: f.type, ...(poster.startsWith('file:') ? { poster } : {}) });
      keepRange();
    } catch (e) {
      toast(`“${f.name}” couldn’t be added: ${(e as Error).message}`);
    }
  };
  const videoToLink = (block: HTMLElement) => {
    const v = videoOfElement(block);
    if (!v || !ref.current?.contains(block)) return;
    const p = document.createElement('p');
    p.innerHTML = `<a href="${esc(videoUrl(v))}" target="_blank" rel="noreferrer">${esc(v.title || videoUrl(v))}</a>`;
    block.replaceWith(p);
    save(true);
  };
  /** a link to the current moment of the video used last, at the caret (below the video when there is none) */
  const insertTimestamp = (block?: HTMLElement) => {
    const root = ref.current;
    const cur = currentVideo();
    const own = block && videoOfElement(block);
    if (!root) return;
    if (!cur || (own && own.key !== cur.video.key)) return void toast('Play the video first, then add the moment you are at');
    const sel = window.getSelection();
    // the caret stays where it was while the player has the keyboard
    const r = sel?.rangeCount && inEditor(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : lastRange.current;
    if (r && root.contains(r.startContainer) && !titleRowOf(r.startContainer)) {
      savedRange.current = r;
      restoreRange();
      window.getSelection()?.collapseToEnd();
    } else {
      const v = block ?? Array.from(root.querySelectorAll<HTMLElement>('.vid-block')).find((b) => videoOfElement(b)?.key === cur.video.key);
      root.focus({ preventScroll: true });
      if (v && !blankBlock(v.nextElementSibling)) v.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
      const line = (v?.nextElementSibling ?? root.lastElementChild) as HTMLElement | null;
      if (line) caretIn(line, !!v);
    }
    exec('insertHTML', `<a class="vid-time" href="${esc(timeHref(cur.video, cur.t))}" target="_blank" rel="noreferrer">${timeLabel(cur.t)}</a>&nbsp;`);
    keepRange();
    after();
  };
  /** the buttons below a video (its picture and timestamps: VideoLayer.tsx) */
  const videoClick = (block: HTMLElement, el: HTMLElement, e: React.MouseEvent) => {
    const open = el.closest<HTMLAnchorElement>('a.vid-open, a.vid-frame');
    if (open) {
      e.preventDefault();
      if (open.href) window.open(open.href, '_blank', 'noreferrer');
      return;
    }
    const act = el.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'time') insertTimestamp(block);
    else if (act === 'edit') {
      const r = el.getBoundingClientRect();
      setVideoPop({ x: r.left - 160, y: r.bottom + 8, block });
    } else if (act === 'remove')
      void confirmDialog({ title: 'Remove this video from the page?', body: videoOfElement(block)?.title || undefined, ok: 'Remove', danger: true }).then((yes) => {
        const root = ref.current;
        if (!yes || !root?.contains(block)) return;
        const next = block.nextElementSibling as HTMLElement | null;
        block.remove();
        if (!root.childElementCount) root.innerHTML = '<p><br></p>';
        else if (next) caretIn(next, true);
        save(true);
      });
  };

  /* ---------------------------------------------------------- gallery (see lib/gallery.ts) */
  const pickImages = (): Promise<File[]> =>
    new Promise((res) => {
      const i = document.createElement('input');
      i.type = 'file';
      i.accept = 'image/*';
      i.multiple = true;
      i.onchange = () => res(Array.from(i.files ?? []));
      i.click();
    });
  /**
   * A change made straight to the DOM (galleries, dragged pictures). Field values are copied into attributes first, so
   * the HTML of the editor (and a snapshot of it, as the note history takes one) holds what was typed.
   */
  const domChange = (_nodes: (Node | null | undefined)[], mutate: () => void) => {
    const root = ref.current;
    if (!root) return;
    mutate();
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.gallery input.g-head, .gallery textarea.g-cap').forEach((f) => {
      if (f.tagName === 'INPUT') f.setAttribute('value', f.value);
      else f.textContent = f.value;
    });
    unnest(root);
    // the keyboard back in the editor (a drag or a gallery button took it), so ⌘Z / ⌘⇧Z reach it at once
    if (!root.contains(document.activeElement) || document.activeElement?.closest('.gallery')) root.focus({ preventScroll: true });
    save(true);
  };
  const addToGallery = async (g: HTMLElement, files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!onImage || !imgs.length) return;
    const srcs: string[] = [];
    for (const f of imgs) srcs.push(await onImage(f));
    if (!g.isConnected) return;
    domChange([g], () => {
      for (const src of srcs) {
        const tpl = document.createElement('template');
        tpl.innerHTML = galleryItemHtml({ src, head: '', cap: '' }, imageSrc, true);
        g.querySelector('.g-grid')?.insertBefore(tpl.content.firstElementChild!, g.querySelector('.g-add'));
      }
    });
  };
  /** a new, empty gallery where the caret is ("Add pictures" in it, or drop / drag pictures onto it) */
  const insertGallery = () => {
    if (!onImage) return;
    exec('insertHTML', galleryHtml(NEW_GALLERY, imageSrc, true).replace('<div class="gallery', '<div data-new="1" class="gallery') + '<p><br></p>');
    after();
    const g = ref.current?.querySelector<HTMLElement>('.gallery[data-new]');
    if (!g) return;
    g.removeAttribute('data-new');
    // a block of its own: not inside a list item, quote or paragraph (it would be lost when saved)
    let top: HTMLElement = g;
    while (top.parentElement && top.parentElement !== ref.current) top = top.parentElement;
    if (top !== g) {
      const host = g.parentElement;
      top.after(g);
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      g.after(p);
      if (host && host !== top && !host.textContent?.replace(/[\u200b\u00a0]/g, '').trim() && !host.querySelector('img, input, .math-atom, mermaid-diagram')) host.remove();
      if (!top.textContent?.replace(/[\u200b\u00a0]/g, '').trim() && !top.querySelector('img, input, .math-atom, mermaid-diagram')) top.remove();
      save(true);
    }
  };
  /** clicks on a gallery's own buttons */
  const galleryClick = (el: HTMLElement): boolean => {
    const g = el.closest('.gallery.g-edit') as HTMLElement | null;
    if (!g || !ref.current?.contains(g)) return false;
    const btn = el.closest('button');
    if (btn?.classList.contains('g-add')) void pickImages().then((f) => addToGallery(g, f));
    else if (btn?.classList.contains('g-del')) {
      domChange([g], () => btn.closest('figure')?.remove());
    } else if (btn?.dataset.size) {
      const size = btn.dataset.size as 's' | 'm' | 'l';
      // a new block rather than changed attributes, so the change is a step of the note's history
      domChange([g], () => {
        const tpl = document.createElement('template');
        tpl.innerHTML = galleryHtml({ ...galleryOfElement(g), size }, imageSrc, true);
        g.replaceWith(tpl.content.firstElementChild!);
      });
    } else if (btn?.classList.contains('g-scroll-t')) {
      domChange([g], () => {
        const gal = galleryOfElement(g);
        const tpl = document.createElement('template');
        tpl.innerHTML = galleryHtml({ ...gal, scroll: !gal.scroll }, imageSrc, true);
        g.replaceWith(tpl.content.firstElementChild!);
      });
    } else if (btn?.classList.contains('g-remove')) {
      // through the editor's delete, so ⌘Z brings it back
      const r = document.createRange();
      r.selectNode(g);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(r);
      exec('delete');
      after();
    }
    return true;
  };
  /**
   * Backspace at the start of the line below a gallery or a line generator (Delete at the end of the line above it)
   * never deletes it: the caret jumps to the line above it (below it for Delete), made when there is none. (A line
   * generator goes only with its own × button.)
   */
  const galleryGuard = (e: RKeyboardEvent<HTMLDivElement>): boolean => {
    if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.metaKey || e.ctrlKey || e.altKey) return false;
    const root = ref.current;
    const s = window.getSelection();
    if (!root || !s?.rangeCount || !s.isCollapsed) return false;
    const r = s.getRangeAt(0);
    const back = e.key === 'Backspace';
    const isGal = (n: Node | null | undefined): n is HTMLElement => !!n && n.nodeType === 1 && (n as HTMLElement).matches('.gallery, .linegen, .vid-block, .emb-block, mermaid-diagram');
    let gal: HTMLElement | null = null;
    let line: HTMLElement | null = null;
    if (r.startContainer === root) {
      const c = root.childNodes[back ? r.startOffset - 1 : r.startOffset];
      if (isGal(c)) gal = c;
    } else {
      let top: Node = r.startContainer;
      while (top.parentNode && top.parentNode !== root) top = top.parentNode;
      if (top.parentNode !== root || top.nodeType !== 1) return false;
      line = top as HTMLElement;
      const sib = back ? line.previousElementSibling : line.nextElementSibling;
      if (!isGal(sib)) return false;
      // only with the caret at the very start (end) of that block
      const part = document.createRange();
      part.selectNodeContents(line);
      if (back) part.setEnd(r.startContainer, r.startOffset);
      else part.setStart(r.startContainer, r.startOffset);
      if (part.toString().replace(/[\u200b\u00a0\s]/g, '') || part.cloneContents().querySelector('img, .math-atom, input:not([type=checkbox])')) return false;
      gal = sib;
    }
    if (!gal) return false;
    e.preventDefault();
    if (line && back && /^(UL|OL)$/.test(line.tagName)) {
      // a list right below: Backspace takes the first item's bullet / number / box away (it becomes a text line)
      const li = line.firstElementChild as HTMLElement | null;
      if (li?.tagName === 'LI') {
        const kind: ListKind = li.querySelector(':scope > input[type=checkbox]') ? 'todo' : line.tagName === 'OL' ? 'ol' : 'ul';
        const rr = document.createRange();
        rr.selectNodeContents(li);
        rr.collapse(true);
        toggleList(root, rr, kind);
        const p = gal.nextElementSibling as HTMLElement | null;
        if (p && p.tagName === 'P') {
          p.querySelector(':scope > input[type=checkbox]')?.remove();
          caretIn(p, true);
        }
        save(true);
        return true;
      }
    }
    if (line && line.tagName === 'P' && !line.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !line.querySelector('img, input, .math-atom, mermaid-diagram')) {
      // an empty line beside the gallery goes; the caret to the line past the gallery
      line.remove();
      save(true);
    }
    jumpPast(gal, back);
    return true;
  };
  /** the caret on the line above (back) / below a gallery, made when there is none */
  const jumpPast = (gal: HTMLElement, back: boolean) => {
    const textBlock = (el: Element | null): el is HTMLElement => !!el && !el.matches('.gallery, .linegen, .vid-block, .emb-block, mermaid-diagram') && el.getAttribute('contenteditable') !== 'false' && !el.classList.contains('math-block');
    let to = back ? gal.previousElementSibling : gal.nextElementSibling;
    if (!textBlock(to)) {
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      if (back) gal.before(p);
      else gal.after(p);
      to = p;
      save(true);
    }
    // into the nearest line of a list / quote
    let into = to as HTMLElement;
    while (/^(UL|OL|BLOCKQUOTE)$/.test(into.tagName) && (back ? into.lastElementChild : into.firstElementChild)) into = (back ? into.lastElementChild : into.firstElementChild) as HTMLElement;
    caretIn(into, !back);
    into.scrollIntoView({ block: 'nearest' });
  };
  /**
   * The last line of defence (any other way a delete would take a gallery or a line generator: the caret in or right beside it, a selection
   * of the gallery, other browsers): the browser's own delete is stopped when the part it would delete holds a gallery.
   * A selection with text around galleries deletes the text and keeps the galleries; otherwise the caret jumps past it.
   */
  const beforeInput = useRef<(e: InputEvent) => void>(() => {});
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const bi = (e: InputEvent) => beforeInput.current(e);
    root.addEventListener('beforeinput', bi);
    return () => root.removeEventListener('beforeinput', bi);
  }, []);
  beforeInput.current = (e: InputEvent) => {
    const root = ref.current;
    if (!root) return;
    {
      // several list lines selected and deleted, cut or typed over: none of them leaves an empty line behind
      const sel = window.getSelection();
      if ((e.inputType === 'insertText' || /^delete(?!ByDrag)/.test(e.inputType)) && sel?.rangeCount && !galleryField(e.target) && deleteLines(root, sel.getRangeAt(0), () => hist.current?.cut())) {
        if (e.inputType === 'insertText') return;
        e.preventDefault();
        return after();
      }
      if (!e.inputType.startsWith('delete') || e.inputType === 'deleteByCut' || e.inputType === 'deleteByDrag') return;
      if (galleryField(e.target) || (e.target as HTMLElement).closest?.('.linegen')) return;
      const s = window.getSelection();
      const ranges: (Range | StaticRange)[] = [...(e.getTargetRanges?.() ?? [])];
      if (s?.rangeCount) ranges.push(s.getRangeAt(0));
      const hit = (g: Element) =>
        ranges.some((r) => {
          if (g.contains(r.startContainer) || g.contains(r.endContainer)) return true;
          const rr = document.createRange();
          rr.setStart(r.startContainer, r.startOffset);
          rr.setEnd(r.endContainer, r.endOffset);
          return rr.intersectsNode(g) && !rr.collapsed;
        });
      const gals = Array.from(root.querySelectorAll<HTMLElement>('.gallery, .linegen, .vid-block, .emb-block, mermaid-diagram')).filter(hit);
      if (!gals.length) return;
      e.preventDefault();
      const back = !e.inputType.endsWith('Forward');
      const sr = s?.rangeCount ? s.getRangeAt(0) : null;
      const inside = !sr || gals.some((g) => g.contains(sr.startContainer) && g.contains(sr.endContainer));
      if (sr && !sr.collapsed && !inside) {
        // text and galleries selected: the text goes, the galleries stay (just above the line the caret ends on)
        gals.forEach((g) => g.remove());
        exec('delete');
        let top: Node | null = window.getSelection()?.anchorNode ?? null;
        while (top && top.parentNode !== root) top = top.parentNode;
        if (top) (top as Element).before(...gals);
        else root.append(...gals);
        after();
        return;
      }
      jumpPast(back ? gals[0] : gals[gals.length - 1], back);
    }
  };
  /** a gallery picture large: a click (finger: a hold) shows it, a double click opens the cutout editor (GalleryViewer.tsx) */
  const picTimer = useRef(0);
  const dragEnd = useRef(0);
  const openPic = (img: HTMLImageElement, crop: boolean) => {
    const g = img.closest('.gallery.g-edit') as HTMLElement | null;
    const fig = img.closest('figure.g-item');
    if (!g || !fig) return;
    const figs = Array.from(g.querySelectorAll('figure.g-item'));
    openGalleryViewer({
      pics: galleryOfElement(g).pics,
      index: Math.max(0, figs.indexOf(fig)),
      resolve: imageSrc,
      aspect: galleryAspect(g),
      crop,
      onCrop: (n, c) => {
        const f = figs[n] as HTMLElement | undefined;
        if (!f?.isConnected) return;
        const pic = galleryOfElement(g).pics[Array.from(g.querySelectorAll('figure.g-item')).indexOf(f)];
        if (!pic) return;
        // a new figure rather than changed attributes, so the change is a step of the note's history (⌘Z)
        domChange([f], () => {
          const tpl = document.createElement('template');
          tpl.innerHTML = galleryItemHtml({ ...pic, crop: c }, imageSrc, true);
          f.replaceWith(tpl.content.firstElementChild!);
        });
      },
    });
  };
  const picClick = (img: HTMLImageElement, clicks: number) => {
    window.clearTimeout(picTimer.current);
    // a finger holds a picture to open it
    if (Date.now() - dragEnd.current < 300 || byTouch()) return;
    if (clicks >= 2) openPic(img, true);
    else picTimer.current = window.setTimeout(() => openPic(img, false), 250);
  };
  /** a picture taken out of the page (picture menus, PictureMenu.tsx): one undo step; a line it stood on alone goes too */
  const removePic = (img: HTMLImageElement) => {
    const root = ref.current;
    if (!root?.contains(img)) return;
    const fig = img.closest('figure.g-item');
    if (fig) return domChange([fig], () => fig.remove());
    const line = img.parentElement;
    domChange([img], () => {
      img.remove();
      if (line && line !== root && line.tagName === 'P' && !line.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !line.querySelector('img, input, .math-atom, mermaid-diagram')) line.remove();
    });
    onPicMoved?.();
  };
  const picApi = useRef({ removePic, openPic, picExtra });
  picApi.current = { removePic, openPic, picExtra };
  useEffect(() => {
    if (!rootEl) return;
    const held = (e: Event) => picApi.current.openPic(e.target as HTMLImageElement, false);
    rootEl.addEventListener(GALLERY_HOLD, held);
    const off = registerPicEditor(rootEl, {
      remove: (img) => picApi.current.removePic(img),
      open: (img, crop) => picApi.current.openPic(img, crop),
      extra: (img) => picApi.current.picExtra?.(img) ?? [],
    });
    return () => (rootEl.removeEventListener(GALLERY_HOLD, held), off());
  }, [rootEl]);
  /** typing in a picture's header / caption: kept in the figure's data attributes, which htmlToMarkdown reads */
  const galleryField = (el: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | null => {
    const f = el as HTMLElement | null;
    return f && (f.tagName === 'INPUT' || f.tagName === 'TEXTAREA') && f.closest('.gallery') && ref.current?.contains(f) ? (f as HTMLInputElement | HTMLTextAreaElement) : null;
  };

  /**
   * A to-do box with the focus (it was just clicked, or reached with Tab): Tab / ↓ goes to the next box, ⇧Tab / ↑ to
   * the one before, Enter and space tick it, Esc puts the caret into its line.
   */
  const boxKeys = (e: RKeyboardEvent<HTMLDivElement>): boolean => {
    const box = e.target as HTMLInputElement;
    const root = ref.current;
    if (!root || box.tagName !== 'INPUT' || box.type !== 'checkbox' || !box.closest('li') || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === ' ') return true;
    if (e.key === 'Enter') box.click();
    else if (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const to = nextBox(root, box, e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey));
      to?.focus({ preventScroll: true });
      to?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Escape' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const li = box.parentElement!;
      const r = document.createRange();
      r.selectNodeContents(li);
      const sub = Array.from(li.children).find((c) => /^(UL|OL)$/.test(c.tagName));
      if (sub) r.setEndBefore(sub);
      r.collapse(false);
      root.focus({ preventScroll: true });
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  /**
   * Tab / ⇧Tab in a list: sub-points; Enter on an empty sub-point and Backspace at its start: one level up. Enter above
   * sub-points starts the new line at their depth; Backspace / Delete between two items joins them, sub-points stay
   */
  const listKeys = (e: RKeyboardEvent<HTMLDivElement>): boolean => {
    const root = ref.current;
    const s = window.getSelection();
    if (!root || !s?.rangeCount || e.nativeEvent.isComposing) return false;
    const own = (fn: (root: HTMLElement, r: Range, begin: () => void) => boolean) => {
      if (!fn(root, s.getRangeAt(0), () => hist.current?.cut())) return false;
      e.preventDefault();
      after();
      return true;
    };
    if (e.key === 'Delete') return own(joinNext);
    if (e.metaKey || e.ctrlKey || e.altKey) return e.key === 'Backspace' && own(joinBack);
    // Enter over several selected lines: they go, the caret stays on the first
    if (e.key === 'Enter' && !e.shiftKey && own(deleteLines)) return true;
    const n = s.anchorNode;
    const li = (n instanceof Element ? n : n?.parentElement)?.closest('li') as HTMLElement | null;
    if (!li || !root.contains(li)) return false;
    const r = s.getRangeAt(0);
    if (e.key === 'Tab') {
      e.preventDefault();
      hist.current?.cut();
      if (e.shiftKey ? outdentItems(root, r) : indentItems(root, r)) after();
      return true;
    }
    if (e.key === 'Enter' && !e.shiftKey && own(splitItem)) return true;
    if (!s.isCollapsed || (e.key !== 'Enter' && e.key !== 'Backspace') || (e.key === 'Enter' && e.shiftKey)) return false;
    const blank = (x: string) => !x.replace(/[\u200b\u00a0\s]/g, '');
    const sub = li.parentElement?.parentElement?.tagName === 'LI';
    const empty = blank(li.textContent ?? '') && !li.querySelector('img, .math-atom, ul, ol');
    if (e.key === 'Backspace') {
      const pre = document.createRange();
      pre.setStart(li, 0);
      pre.setEnd(r.startContainer, r.startOffset);
      // (the space after a to-do box counts as its start)
      if (!blank(pre.toString()) || pre.cloneContents().querySelector('img, .math-atom')) return false;
      // an empty line with lines of its list below it just goes; the last one goes a level up
      const gone = li.querySelector('ul, ol') ? emptyLine(li) : empty && !!li.nextElementSibling;
      if (!sub || gone) return own(joinBack);
    } else if (!sub || !empty) return false;
    e.preventDefault();
    hist.current?.cut();
    outdentItems(root, r);
    after();
    return true;
  };

  /* ---------------------------------------------------------- automatic corrections (lib/autocorrect.ts) */
  const fixes = autocorrectOn(useUi().ui);
  /** the last correction, for Esc */
  const fixed = useRef<{ node: Text; at: number; to: string; typed: string } | null>(null);
  const autocorrect = () => {
    const s = window.getSelection();
    const node = s?.anchorNode;
    if (!fixes || !s?.isCollapsed || node?.nodeType !== 3 || node.parentElement?.closest('code, pre, .math-atom')) return;
    const off = s.anchorOffset;
    const blk = blockOf(node);
    if (!blk) return;
    const line = document.createRange();
    line.setStart(blk, 0);
    line.setEnd(node, off);
    const c = correctionFor(line.toString());
    if (!c || c.len + c.tail > off) return;
    const t = node as Text;
    // a step of its own: ⌘Z also goes back to what was typed
    hist.current?.cut();
    const at = off - c.len - c.tail;
    t.replaceData(at, c.len, c.to);
    s.collapse(t, at + c.to.length + c.tail);
    fixed.current = { node: t, at, to: c.to, typed: c.typed };
    save();
  };
  /** Esc right after a correction (or while still in the next word) */
  const unfix = (): boolean => {
    const f = fixed.current;
    fixed.current = null;
    const s = window.getSelection();
    if (!f?.node.isConnected || !s?.isCollapsed || s.anchorNode !== f.node) return false;
    const end = f.at + f.to.length;
    const off = s.anchorOffset;
    if (f.node.data.slice(f.at, end) !== f.to || off < end || !/^[\s\u00a0]?\S*$/.test(f.node.data.slice(end, off))) return false;
    hist.current?.cut();
    f.node.replaceData(f.at, f.to.length, f.typed);
    s.collapse(f.node, off + f.typed.length - f.to.length);
    after();
    return true;
  };

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest?.('.linegen')) return lineGenKey(e);
    if (boxKeys(e)) return;
    const field = galleryField(e.target);
    if (field) {
      // the fields are single lines: Enter goes from the header to the caption, and out of the caption
      if (e.key === 'Enter') {
        e.preventDefault();
        if (field.classList.contains('g-head')) (field.parentElement?.querySelector('.g-cap') as HTMLElement | null)?.focus();
        else field.blur();
      }
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !['Shift', 'Alt', 'Meta', 'Control'].includes(e.key)) pickGallery(null);
    if (galleryGuard(e)) return;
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
    if (e.key === 'Escape' && unfix()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (mod && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      return insertTimestamp();
    }
    if (titleKeys(e)) return;
    if (listKeys(e)) return;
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
      if (k === 'k' && e.shiftKey) {
        e.preventDefault();
        return openLink();
      }
    }
    if (e.key === ' ' && !mod && !e.altKey) linkTyped();
    if (e.key === ' ' && markdownShortcut()) e.preventDefault();
    if (e.key === 'ArrowDown' && !mod && !e.shiftKey && !e.altKey) {
      // ↓ on the last line of a code block at the end of the page: a new text line below it
      const s = window.getSelection();
      const blk = (s?.anchorNode instanceof Element ? s.anchorNode : s?.anchorNode?.parentElement)?.closest('pre');
      if (s?.isCollapsed && blk && ref.current?.contains(blk) && !blk.nextElementSibling && blk.parentElement === ref.current) {
        const rest = document.createRange();
        rest.setStart(s.anchorNode!, s.anchorOffset);
        rest.setEnd(blk, blk.childNodes.length);
        if (!rest.toString().replace(/\n$/, '').includes('\n')) {
          e.preventDefault();
          return lineAfter(blk);
        }
      }
    }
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
        // Enter at the end of highlighted words: no empty highlight in the new to-do
        rest.querySelectorAll('mark').forEach((m) => !m.textContent?.replace(/\u200b/g, '') && !m.querySelector('img, .math-atom') && m.remove());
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
      if (blk && (t === '```' || t === '```mermaid' || t === '$$' || t === '---') && blk.tagName === 'P') {
        e.preventDefault();
        blk.replaceChildren(document.createElement('br'));
        const r = document.createRange();
        r.setStart(blk, 0);
        s!.removeAllRanges();
        s!.addRange(r);
        keepRange();
        if (t === '```') setBlock('pre');
        else if (t === '```mermaid') openDiagram();
        else if (t === '$$') openMath(true);
        else {
          exec('insertHTML', '<hr><p><br></p>');
          after();
        }
        return;
      }
      if (blk && s?.isCollapsed && enterAtStart(blk, s)) e.preventDefault();
    }
  };
  /**
   * Enter with the caret at the very start of a line with text (a heading, a highlighted line …): an empty plain line
   * goes above it, the caret stays in front of the text. The browser's own Enter would give the new line the heading
   * and the highlight of the line it splits.
   */
  const enterAtStart = (blk: HTMLElement, s: Selection): boolean => {
    const root = ref.current;
    if (!root || !/^(P|H[1-6])$/.test(blk.tagName) || blk.closest('li, .ne-title-row') || !(blk.parentElement === root || blk.parentElement?.tagName === 'BLOCKQUOTE')) return false;
    const r = s.getRangeAt(0);
    if (!blk.contains(r.startContainer)) return false;
    const before = document.createRange();
    before.selectNodeContents(blk);
    before.setEnd(r.startContainer, r.startOffset);
    if (before.toString().replace(/[\u200b\u00a0]/g, '') || before.cloneContents().querySelector('img, .math-atom, input, br')) return false;
    // nothing after the caret either: an empty line, the browser's Enter is fine
    if (!(blk.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '') && !blk.querySelector('img, .math-atom')) return false;
    const p = document.createElement('p');
    p.appendChild(document.createElement('br'));
    blk.before(p);
    const keep = document.createRange();
    keep.setStart(r.startContainer, r.startOffset);
    keep.collapse(true);
    s.removeAllRanges();
    s.addRange(keep);
    save();
    return true;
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
      return !!f.textContent?.replace(/\u200b/g, '') || !!f.querySelector?.('img, .math-atom, mermaid-diagram, input, hr');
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
    // Backspace at the start of the first item of a list right under the title takes its bullet / number / box away
    // first; the next Backspace goes on into the title
    const li = (r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement)?.closest('li');
    if (e.key === 'Backspace' && r.collapsed && li && first && /^(UL|OL)$/.test(first.tagName) && li === first.firstElementChild && !textBefore(li)) {
      e.preventDefault();
      const todo = !!li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');
      toggleList(ref.current!, r, todo ? 'todo' : (first.tagName.toLowerCase() as ListKind));
      save();
      return true;
    }
    if (e.key === 'Backspace' && r.collapsed && first?.contains(r.startContainer) && /^(P|DIV|H[1-6]|BLOCKQUOTE)$/.test(first.tagName) && !textBefore(first)) {
      e.preventDefault();
      const empty = !first.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !first.querySelector('img, .math-atom, mermaid-diagram, input, hr');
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

  /** typing "[text](address)" turns it into a link as soon as the closing bracket is typed */
  const inlineLinkShortcut = (): boolean => {
    const s = window.getSelection();
    if (!s?.isCollapsed || s.anchorNode?.nodeType !== 3 || s.anchorNode.parentElement?.closest('pre, code, a')) return false;
    const m = LINK_TYPED.exec((s.anchorNode.textContent ?? '').slice(0, s.anchorOffset));
    const url = m && webAddress(m[2]);
    if (!m || !url) return false;
    const r = document.createRange();
    r.setStart(s.anchorNode, s.anchorOffset - m[0].length);
    r.setEnd(s.anchorNode, s.anchorOffset);
    placeInline(r, `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(m[1].trim())}</a>`);
    after();
    return true;
  };

  const onInput = (e: React.FormEvent) => {
    // typing in a line generator: its unsent text is saved too (in the fence), so closing the note keeps it
    if ((e.target as HTMLElement).closest?.('.linegen')) return save();
    const field = galleryField(e.target);
    if (field) {
      field.closest('figure')?.setAttribute(field.classList.contains('g-head') ? 'data-head' : 'data-cap', field.value);
      if (field.tagName === 'INPUT') field.setAttribute('value', field.value);
      else field.textContent = field.value;
      if (field.tagName === 'TEXTAREA') {
        field.style.height = 'auto';
        field.style.height = `${field.scrollHeight}px`;
      }
      return save();
    }
    // Chrome can leave a list inside a <p> or loose text in the editor: repair it so it saves as it looks
    if (ref.current) unnest(ref.current);
    // the title row stays first, single and plain; when everything was deleted the caret goes back into it
    if (ref.current && titleRef.current) {
      const { row, made } = ensureTitleRow(ref.current, titleRef.current.placeholder);
      const s = window.getSelection();
      if (made || (s?.anchorNode === ref.current && !row.nextElementSibling)) caretInto(row);
    }
    const ev = e.nativeEvent as InputEvent;
    if (ev.inputType === 'insertParagraph' || ev.inputType === 'insertLineBreak') hist.current?.amend(() => plainAfterMark(ref.current));
    if (ev.inputType === 'insertText' && !ev.isComposing) autocorrect();
    save();
    if (titleRowOf(window.getSelection()?.anchorNode ?? null)) return setSlash(null);
    if (ev.data === ')' && inlineLinkShortcut()) return setSlash(null);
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

  /** a new empty text line right after a block you can't type below (code, math, table, divider, quote), caret in it */
  const lineAfter = (blk: Element) => {
    const p = document.createElement('p');
    p.appendChild(document.createElement('br'));
    blk.after(p);
    const r = document.createRange();
    r.setStart(p, 0);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    save();
  };
  const STUCK = (n: Element | null) => !!n && (/^(PRE|TABLE|HR|BLOCKQUOTE)$/.test(n.tagName) || n.classList.contains('math-block') || n.matches('.gallery, .linegen, .vid-block, .emb-block, mermaid-diagram'));
  /** a click in the empty space below a code block (or math, table, divider, quote, gallery, line generator) continues
   *  with a text line there */
  const clickBelow = (e: { target: EventTarget | null; clientY: number }): boolean => {
    const root = ref.current;
    if (!root || e.target !== root) return false;
    const kids = Array.from(root.children).filter((c) => !c.classList.contains('hf-hidden'));
    // the block just above the click, and what follows it
    let above: Element | null = null;
    for (const c of kids) if (c.getBoundingClientRect().bottom <= e.clientY + 1) above = c;
    if (!STUCK(above)) return false;
    const next = above!.nextElementSibling;
    if (next && next.getBoundingClientRect().top <= e.clientY) return false;
    if (next?.tagName === 'P') {
      // a text line is already there: go into it
      const r = document.createRange();
      r.selectNodeContents(next);
      r.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(r);
      return true;
    }
    root.focus({ preventScroll: true });
    lineAfter(above!);
    return true;
  };
  // the empty part of the pane below the page: writing goes on at its end (below a gallery or the like, on a new line)
  const belowPage = useRef<(e: MouseEvent) => void>(() => {});
  belowPage.current = (e) => {
    const root = ref.current;
    const t = e.target as HTMLElement;
    const pane = root && e.button === 0 ? scrollPaneOf(root, true) : null;
    if (!root || !pane || t === root || root.contains(t) || !pane.contains(t) || !t.contains(root) || e.clientX > pane.getBoundingClientRect().left + pane.clientWidth) return;
    const last = Array.from(root.children).filter((c) => !c.classList.contains('hf-hidden')).pop();
    if (!last || e.clientY <= last.getBoundingClientRect().bottom || last !== root.lastElementChild) return;
    e.preventDefault();
    root.focus({ preventScroll: true });
    if (STUCK(last)) return lineAfter(last);
    let line = last as HTMLElement;
    while (/^(UL|OL|LI)$/.test(line.tagName) && line.lastElementChild && /^(UL|OL|LI)$/.test(line.lastElementChild.tagName)) line = line.lastElementChild as HTMLElement;
    caretInto(line);
  };
  useEffect(() => {
    const on = (e: MouseEvent) => belowPage.current(e);
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, []);

  const onClick = (e: React.MouseEvent) => {
    if (clickBelow(e)) return;
    const el = e.target as HTMLElement;
    const gen = el.closest('.linegen') as HTMLElement | null;
    if (gen) {
      if (el.closest('.lg-x')) {
        // ✕ empties the line, as if its text was selected and deleted: ⌘Z in it brings the text back
        const input = gen.querySelector<HTMLInputElement>('.lg-input')!;
        input.focus({ preventScroll: true });
        input.select();
        if (!document.execCommand('delete') || input.value) input.value = '';
        save();
      } else if (el.closest('.lg-del')) {
        hist.current?.cut();
        const next = gen.nextElementSibling;
        gen.remove();
        if (next) caretIn(next as HTMLElement, true);
        save(true);
      }
      return;
    }
    const vid = el.closest('.vid-block') as HTMLElement | null;
    if (vid && ref.current?.contains(vid)) return videoClick(vid, el, e);
    const gp = galleryPicAt(el);
    if (gp && gp.closest('.gallery.g-edit') && ref.current?.contains(gp)) return picClick(gp, e.detail);
    if (galleryClick(el)) return;
    if (picBar && el instanceof HTMLImageElement && el.classList.contains('note-img') && ref.current?.contains(el) && Date.now() - dragEnd.current > 300) {
      // the picture itself is selected (⌘X / ⌘C / ⌫ act on it) and the icon bar shows above it
      const r = document.createRange();
      r.selectNode(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      return showPictureBar(el);
    }
    const diagram = el.closest('mermaid-diagram') as HTMLElement | null;
    if (diagram && ref.current?.contains(diagram)) return openDiagram(diagram);
    const atom = el.closest('.math-atom') as HTMLElement | null;
    if (atom && ref.current?.contains(atom)) return openMath(atom.dataset.display === '1', atom);
    const a = el.closest('a') as HTMLAnchorElement | null;
    if (a && (e.metaKey || e.ctrlKey || (followLinks && !wasEditing.current && window.getSelection()?.isCollapsed !== false))) {
      e.preventDefault();
      if (!e.metaKey && !e.ctrlKey) ref.current?.blur(); // still reading: the next link opens with a plain click too
      followLink(a);
    } else if (a && linkAt(a) && window.getSelection()?.isCollapsed !== false) {
      e.preventDefault();
      showCard(a);
    }
    if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      if (el.checked) el.setAttribute('checked', '');
      else el.removeAttribute('checked');
      // the box keeps the keyboard: Tab goes on to the next one, Enter ticks (a tap leaves the screen keyboard alone)
      if (!lastTouch.current && el.closest('li')) el.focus({ preventScroll: true });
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
      exec('insertHTML', `<img class="note-img" src="${esc(imageSrc(src))}" data-src="${esc(src)}" alt="" draggable="false">`);
      keepRange();
    }
    after();
    return true;
  };
  const onDrop = (e: React.DragEvent) => {
    if ((e.target as HTMLElement).closest?.('.linegen')) return;
    const files = imageFilesOf(e.dataTransfer);
    const clips = clipsOf(e.dataTransfer);
    if (!onImage || (!files.length && !clips.length)) return;
    e.preventDefault();
    const g = (e.target as HTMLElement).closest?.('.gallery.g-edit') as HTMLElement | null;
    if (g && ref.current?.contains(g)) return void addToGallery(g, files);
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (r) {
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    void (async () => {
      if (files.length) await insertImages(files);
      for (const f of clips) await insertClip(f);
    })();
  };
  /** the first line of a paste into the title row that went into the title (left out of the text below) */
  const titleLine = useRef('');
  const dropTitleLine = (md: string) => {
    const want = titleLine.current;
    titleLine.current = '';
    if (!want) return md;
    const norm = (x: string) => plainText(x).replace(/\\/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
    const lines = md.split('\n');
    const at = lines.findIndex((l) => l.trim() && !/^\s*!\[/.test(l));
    if (at >= 0 && norm(lines[at]) === norm(want)) lines.splice(at, 1);
    return lines.join('\n').replace(/^\s*\n/, '');
  };
  /** Markdown → the editor at the caret (one line goes into the line, more lines as blocks) */
  const insertMarkdown = (md0: string) => {
    const md = dropTitleLine(md0);
    if (!md.trim()) return;
    const multi = /\n/.test(md.trim()) || /^(#|>|[-*+] |\d+[.)] |```|:::|\$\$|\|)/.test(md.trim());
    const html = renderMarkdown(md.trim(), { editable: true, inline: !multi });
    // newlines between the rendered blocks would become empty paragraphs in the editor (not inside code blocks)
    exec('insertHTML', html.split(/(<pre[\s\S]*?<\/pre>)/).map((part, i) => (i % 2 ? part : part.replace(/>\s*\n\s*</g, '><'))).join(''));
  };
  const onPaste = (e: React.ClipboardEvent) => {
    titleLine.current = '';
    if ((e.target as HTMLElement).closest?.('.linegen')) return pasteIntoGen(e);
    const pics = imageFilesOf(e.clipboardData);
    // into a gallery's header / caption: text stays plain; pictures join the gallery
    // into the gallery clicked last: the pictures become new entries (also pictures inside copied HTML)
    const picked = pickedGallery.current;
    if (picked?.isConnected && onImage && !galleryField(e.target)) {
      const html = e.clipboardData.getData('text/html');
      if (pics.length) {
        e.preventDefault();
        void addToGallery(picked, pics);
        return;
      }
      if (html && htmlHasImages(html)) {
        e.preventDefault();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const urls = Array.from(doc.querySelectorAll('img')).map((i) => i.getAttribute('src') ?? '').filter(Boolean);
        void imageFiles(urls).then((f) => (f.length ? addToGallery(picked, f) : toast('That picture could not be loaded')));
        return;
      }
    }
    // into the title row: plain text only (its first line; the rest starts the text, see pasteText)
    const tRow = titleRowOf(window.getSelection()?.anchorNode ?? null);
    if (tRow) {
      const t = e.clipboardData.getData('text/plain');
      const h = e.clipboardData.getData('text/html');
      const withPics = !!onImage && (imageFilesOf(e.clipboardData).length > 0 || htmlHasImages(h) || (richClipboardAvailable() && /Mac/i.test(navigator.platform) && e.clipboardData.types.includes('text/rtf')));
      if (!withPics) {
        e.preventDefault();
        if (t) pasteText(t);
        return;
      }
      // text with pictures: the first line goes into the title, the rest with its pictures starts the text (the
      // paste goes on below as into the text, with that first line left out: titleLine)
      const first = t.replace(/\r\n?/g, '\n').split('\n').find((l) => l.trim()) ?? '';
      if (first) exec('insertText', first.trim().replace(/^#{1,6}\s+/, ''));
      titleLine.current = first.trim();
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      tRow.after(p);
      caretInto(p, false);
      if (ref.current) ensureTitleRow(ref.current, titleRef.current?.placeholder ?? '');
    }
    const clips = onImage && !galleryField(e.target) ? clipsOf(e.clipboardData) : [];
    if (clips.length) {
      e.preventDefault();
      void (async () => {
        for (const f of clips) await insertClip(f);
      })();
      return;
    }
    // a link to a video, alone on an empty line: the video
    const pasted = galleryField(e.target) ? '' : e.clipboardData.getData('text/plain').trim();
    const linked = pasted ? parseVideo(pasted) : null;
    if (linked && linked.kind !== 'clip' && onEmptyLine()) {
      e.preventDefault();
      keepRange();
      void insertVideo(linked);
      return;
    }
    // a web address: the selected words become the link, without a selection it stands there itself
    const address = /^(https?:\/\/|mailto:|www\.)\S+$/i.test(pasted) ? webAddress(pasted) : '';
    const at = window.getSelection();
    if (address && at?.rangeCount && !linkAt(at.anchorNode) && !(at.anchorNode instanceof Element ? at.anchorNode : at.anchorNode?.parentElement)?.closest('pre, code')) {
      e.preventDefault();
      if (!at.isCollapsed) exec('createLink', address);
      else exec('insertHTML', `<a href="${esc(address)}">${esc(pasted)}</a>&#8203;`);
      after();
      return;
    }
    const field = galleryField(e.target);
    if (field) {
      const g = field.closest('.gallery') as HTMLElement;
      if (pics.length && onImage) {
        e.preventDefault();
        void addToGallery(g, pics);
      }
      return;
    }
    const html = e.clipboardData.getData('text/html');
    const text0 = e.clipboardData.getData('text/plain');
    // lists (copied bullet points, to-dos …) and several lines pasted into a list item: one item per line
    const types0 = Array.from(e.clipboardData.types);
    if (!pics.length && !htmlHasImages(html) && !types0.includes('text/rtf') && (isListHtml(html) || (caretItem() && /\S[^\S\n]*\n[\s\S]*\S/.test(text0)))) {
      e.preventDefault();
      void pasteListAware(html, text0);
      return;
    }
    // rich text from a Mac app (Apple Notes, Pages, TextEdit …): its pictures sit in RTFD attachments that the page
    // never sees, so the Mac's server reads the clipboard natively (server/clipboard.ts)
    const types = Array.from(e.clipboardData.types);
    if (onImage && !pics.length && richClipboardAvailable() && /Mac/i.test(navigator.platform) && (types.includes('text/rtf') || !!html)) {
      e.preventDefault();
      keepRange();
      void readRichClipboard().then(async (rich) => {
        const files = (rich.images ?? []).map((i, n) => {
          const b = dataUrlBlob(`data:${i.mime};base64,${i.b64}`);
          return b ? new File([b], i.name || `Picture ${n + 1}.png`, { type: i.mime }) : null;
        });
        let md = '';
        if (html && htmlHasImages(html)) md = await pastedHtmlToMarkdown(html, onImage, files.filter((f): f is File => !!f));
        else if (rich.text && files.some(Boolean)) {
          // the text with each picture where it stood (U+FFFC)
          let from = 0;
          for (const [n, im] of (rich.images ?? []).entries()) {
            md += keepLines(rich.text.slice(from, im.at).replace(/\ufffc/g, ''));
            from = im.at + 1;
            const f = files[n];
            if (f) md += `\n\n![](${await onImage(f)})\n\n`;
          }
          md += keepLines(rich.text.slice(from).replace(/\ufffc/g, ''));
        }
        restoreRange();
        if (md.trim()) {
          insertMarkdown(md.replace(/\n{3,}/g, '\n\n'));
          after();
        } else if (html && htmlHasImages(html)) {
          const m = await pastedHtmlToMarkdown(html, onImage, []);
          restoreRange();
          if (m.trim()) insertMarkdown(m);
          after();
        } else if (text0 || isListHtml(html)) await pasteListAware(html, text0, true);
      });
      return;
    }
    // HTML with pictures (copied in MyStudy, a web page, Pages, Word …): text and pictures together
    if (html && htmlHasImages(html)) {
      e.preventDefault();
      keepRange();
      void pastedHtmlToMarkdown(html, onImage, pics).then((md) => {
        restoreRange();
        if (md.trim()) insertMarkdown(md);
        after();
      });
      return;
    }
    const text = e.clipboardData.getData('text/plain');
    // a picture (screenshot, "Copy image", a photo), or text and pictures whose HTML doesn't hold them (Notes, Pages):
    // the text first, the pictures after it (a lone link or the file's own name is not text to keep)
    if (onImage && pics.length) {
      e.preventDefault();
      const t = text.trim();
      if (t && !/^https?:\/\/\S+$/.test(t) && !pics.some((f) => f.name === t)) pasteText(text);
      void insertImages(pics);
      return;
    }
    if (!text) return;
    e.preventDefault();
    pasteText(text);
  };
  /**
   * Several lines pasted into a line generator: each line is added as if typed and sent with ↵ (list items, to-dos,
   * paragraphs …, whatever the generator adds). Their own bullets / numbers / boxes are taken off; pasted list lines
   * under plain text start that kind of list. One line stays an ordinary paste into the input.
   */
  const pasteIntoGen = (e: React.ClipboardEvent) => {
    const input = e.target as HTMLInputElement;
    const gen = input.closest?.('.linegen') as HTMLElement | null;
    if (!gen || !input.classList?.contains('lg-input')) return;
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const raw = text.split('\n').filter((l) => l.replace(/[\u200b\u00a0]/g, '').trim());
    if (raw.length < 2) return;
    e.preventDefault();
    const lines = raw.map(genLine);
    // what was in the input around the selection joins the first / last line
    const v = input.value;
    lines[0].text = v.slice(0, input.selectionStart ?? v.length) + lines[0].text;
    lines[lines.length - 1].text += v.slice(input.selectionEnd ?? v.length);
    const prev = gen.previousElementSibling;
    const target = targetKind(prev, gen);
    const kinds = new Set(lines.map((l) => l.kind));
    const own = kinds.size === 1 ? lines[0].kind : '';
    if (target === 'text' && own) gen.dataset.kind = own;
    for (const l of lines) {
      if (!l.text.trim()) continue;
      const added = appendLine(gen, renderMarkdown(l.text, { editable: true, inline: true }), l.text);
      if (l.done) added.querySelector<HTMLInputElement>('input[type=checkbox]')?.setAttribute('checked', '');
    }
    input.value = '';
    save(true);
    gen.scrollIntoView({ block: 'nearest' });
  };
  /** the list item the caret is in (in this editor), if any */
  const caretItem = (): HTMLLIElement | null => {
    const n = window.getSelection()?.anchorNode ?? null;
    const li = (n instanceof Element ? n : n?.parentElement)?.closest('li');
    return li && ref.current?.contains(li) ? li : null;
  };
  /**
   * A paste that may hold several lines or a list: HTML with a list is read as Markdown (its bullets, numbers and
   * boxes kept), else the plain text. Into a list item every line becomes an item of that list; elsewhere as usual.
   */
  const pasteListAware = async (html: string, text: string, restored = false) => {
    if (!restored) keepRange();
    const md = isListHtml(html) ? await pastedHtmlToMarkdown(html) : '';
    restoreRange();
    if (pasteLinesIntoItem(md || text)) return after();
    if (md.trim()) {
      insertMarkdown(md);
      after();
    } else if (text) pasteText(text);
  };
  /**
   * Several lines pasted with the caret in a list item: the first joins the item at the caret, every further line
   * becomes a new item of the same list (a to-do with its own box), the words after the caret go along to the last.
   * The lines' own markers ("- ", "1. ", "- [x] ") are taken off. False (nothing done) for one line or outside a list.
   */
  const pasteLinesIntoItem = (md: string): boolean => {
    const li = caretItem();
    const s = window.getSelection();
    const lines = md
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .filter((l) => l.replace(/[\u200b\u00a0]/g, '').trim() && l.trim() !== '&nbsp;')
      .map(genLine);
    if (!li || !s?.rangeCount || lines.length < 2) return false;
    const r0 = s.getRangeAt(0);
    r0.deleteContents();
    const todo = !!li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');
    const holderOf = (item: HTMLElement) => (item.querySelector(':scope > p') as HTMLElement | null) ?? item;
    // the words after the caret (nested lists stay with the first item)
    const tail = document.createRange();
    tail.setStart(r0.startContainer, r0.startOffset);
    tail.setEnd(holderOf(li), holderOf(li).childNodes.length);
    const rest = tail.extractContents();
    const nested = Array.from(rest.childNodes).filter((c) => c.nodeType === 1 && /^(UL|OL)$/.test((c as HTMLElement).tagName));
    nested.forEach((c) => rest.removeChild(c));
    const frag = (t: string) => {
      const tpl = document.createElement('template');
      tpl.innerHTML = renderMarkdown(t, { editable: true, inline: true });
      return tpl.content;
    };
    const at = document.createRange();
    at.setStart(r0.startContainer, r0.startOffset);
    at.insertNode(frag(lines[0].text));
    let last: HTMLElement = li;
    for (const l of lines.slice(1)) {
      const item = document.createElement('li');
      if (todo) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        if (l.done) box.setAttribute('checked', '');
        item.append(box, document.createTextNode('\u00a0'));
      }
      item.append(frag(l.text));
      last.after(item);
      last = item;
    }
    // the caret after the last pasted line, the words that stood after it (and nested lists) behind it
    const end = document.createRange();
    end.selectNodeContents(last);
    end.collapse(false);
    last.append(rest, ...nested);
    s.removeAllRanges();
    s.addRange(end);
    return true;
  };
  /** paste as plain text, but Markdown in it becomes formatting */
  const pasteText = (text0: string) => {
    const had = !!titleLine.current;
    const text = dropTitleLine(text0);
    if (had && !text.trim()) return;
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
    const html2 = /\n/.test(text) || /[*_=$#`[]/.test(text) ? renderMarkdown(/\n/.test(text) ? keepLines(text) : text, { editable: true, inline: !/\n/.test(text) }) : esc(text);
    // newlines between the rendered blocks would become empty paragraphs in the editor (not inside code blocks)
    exec('insertHTML', html2.split(/(<pre[\s\S]*?<\/pre>)/).map((part, i) => (i % 2 ? part : part.replace(/>\s*\n\s*</g, '><'))).join(''));
    save();
  };
  /** the text of a copied piece as the page shows it (its lines), measured off screen */
  const plainOf = (div: HTMLElement): string => {
    const box = document.createElement('div');
    box.className = 'rt';
    box.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px;white-space:normal';
    box.append(div.cloneNode(true));
    document.body.append(box);
    const t = box.innerText;
    box.remove();
    return t.replace(/\u200b/g, '').replace(/\n{3,}/g, '\n\n').trim();
  };
  /** copying pictures out: other apps get them as data: URLs (they can't load this app's file URLs) */
  const onCopy = (e: React.ClipboardEvent, cut = false) => {
    if (galleryField(e.target)) return;
    const s = window.getSelection();
    if (!s?.rangeCount || s.isCollapsed || !inEditor(s.anchorNode)) return;
    const range = s.getRangeAt(0);
    const div = document.createElement('div');
    div.appendChild(range.cloneContents());
    if (!div.querySelector('img, .gallery, .linegen, .vid-block, .emb-block, mermaid-diagram')) return;
    // galleries go out as plain picture grids (headers, captions, pictures; not their buttons and switches), which
    // MyStudy reads back as galleries (galleryOfElement); line generators stay behind
    div.querySelectorAll<HTMLElement>('.gallery.g-edit').forEach((g) => {
      const tpl = document.createElement('template');
      tpl.innerHTML = galleryHtml(galleryOfElement(g), imageSrc, false);
      g.replaceWith(tpl.content);
    });
    div.querySelectorAll('.linegen').forEach((g) => g.remove());
    // videos without their buttons
    div.querySelectorAll<HTMLElement>('.vid-block').forEach((b) => {
      const v = videoOfElement(b);
      const tpl = document.createElement('template');
      if (v) tpl.innerHTML = videoHtml(v, imageSrc, false);
      b.replaceWith(tpl.content);
    });
    // embedded documents: their title for other apps, their line in the plain text
    div.querySelectorAll<HTMLElement>('.emb-block').forEach((b) => {
      const e = embedOfElement(b);
      const p = document.createElement('p');
      p.textContent = e ? embedMd(e) : '';
      b.replaceWith(p);
    });
    // diagrams as their source: a code block for other apps, its fence in the plain text (MyStudy draws it again)
    const plain = div.cloneNode(true) as HTMLElement;
    for (const [part, fence] of [[div, false], [plain, true]] as const)
      part.querySelectorAll('mermaid-diagram').forEach((d) => {
        const pre = document.createElement('pre');
        pre.innerHTML = fence ? esc(diagramMd(diagramSource(d))) : `<code class="language-mermaid">${esc(diagramSource(d))}\n</code>`;
        d.replaceWith(pre);
      });
    inlineLoadedImages(div);
    e.preventDefault();
    e.clipboardData.setData('text/html', div.innerHTML);
    e.clipboardData.setData('text/plain', plainOf(plain));
    // one picked picture: also as a real image (PNG), which Finder, Preview, Messages, Mail … take
    const one = range.startContainer === range.endContainer && range.endOffset - range.startOffset === 1 ? range.startContainer.childNodes[range.startOffset] : null;
    if (one instanceof HTMLImageElement && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const png = fetchBlob(one.currentSrc || one.src).then((b) => (b && b.type === 'image/png' ? b : toPng(one)));
      const html = new Blob([div.innerHTML], { type: 'text/html' });
      void navigator.clipboard.write([new ClipboardItem({ 'image/png': png.then((b) => b ?? new Blob([], { type: 'image/png' })), 'text/html': html })]).catch(() => undefined);
    }
    if (cut) {
      exec('delete');
      after();
    }
  };

  /* ---------------------------------------------------------- dragging a picture (press on it and move)
   * A picture in the text or in a gallery: drop it somewhere in the text (a caret shows where), into a gallery (between
   * its pictures), or move it inside its gallery. Pictures leaving a gallery keep their header as alt text. */
  /** the gallery clicked last (not its fields): ⌘V adds the pasted pictures to it (onPaste) */
  const pickedGallery = useRef<HTMLElement | null>(null);
  const pickGallery = (g: HTMLElement | null) => {
    if (pickedGallery.current === g) return;
    pickedGallery.current?.classList.remove('g-picked');
    pickedGallery.current = g;
    g?.classList.add('g-picked');
  };
  useEffect(() => {
    // a click outside the editor, or typing in it, lets go of the gallery
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.('.gallery.g-edit')) pickGallery(null);
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);
  const lastTouch = useRef(false);
  /** the caret was in the text already when the pointer went down */
  const wasEditing = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    lastTouch.current = e.pointerType === 'touch';
    wasEditing.current = !!ref.current?.contains(document.activeElement);
    const el = e.target as HTMLElement;
    const root = ref.current;
    const clickedGallery = el.closest?.('.gallery.g-edit') as HTMLElement | null;
    if (clickedGallery && root?.contains(clickedGallery) && !galleryField(el)) {
      pickGallery(clickedGallery);
      // the keyboard in the editor, so ⌘V reaches it
      if (document.activeElement !== root && e.pointerType !== 'touch') root.focus({ preventScroll: true });
    } else pickGallery(null);
    if (!root || !(el instanceof HTMLImageElement) || e.button !== 0 || e.pointerType === 'touch' || !root.contains(el)) return;
    const fig = el.classList.contains('g-pic') ? (el.closest('figure.g-item') as HTMLElement | null) : null;
    if (!fig && !el.classList.contains('note-img')) return;
    if (fig && !fig.closest('.gallery.g-edit')) return;
    // our own drag (the browser's drags only a selected picture, and only as a copy)
    e.preventDefault();
    const moving: HTMLElement = fig ?? el;
    const sx = e.clientX;
    const sy = e.clientY;
    const ir = el.getBoundingClientRect();
    const gw = Math.min(ir.width, 220);
    const k = gw / Math.max(1, ir.width);
    let ghost: HTMLImageElement | null = null;
    let mark: HTMLDivElement | null = null;
    type Target = { range: Range } | { gallery: HTMLElement; before: Element | null };
    let target: Target | null = null;
    const clearDrop = () => root.querySelectorAll('.g-drop').forEach((g) => g.classList.remove('g-drop'));
    const showMark = (left: number, top: number, height: number) => Object.assign(mark!.style, { display: 'block', left: `${left - 1}px`, top: `${top}px`, height: `${Math.max(16, height)}px` });
    let lastEv: PointerEvent | null = null;
    // near the pane's top / bottom edge the note scrolls along (the drop spot is found again after each step)
    const edge = edgeScroller(scrollPaneOf(root), () => lastEv && mv(lastEv, true));
    const mv = (ev: PointerEvent, fromScroll = false) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        ghost = el.cloneNode() as HTMLImageElement;
        ghost.className = 'rt-drag-ghost';
        ghost.removeAttribute('style');
        ghost.removeAttribute('width');
        ghost.style.width = `${gw}px`;
        mark = document.createElement('div');
        mark.className = 'rt-drop-caret';
        document.body.append(ghost, mark);
        moving.classList.add('rt-dragged');
        onPicMoved?.();
      }
      lastEv = ev;
      if (!fromScroll) edge.move(ev.clientY);
      ghost.style.left = `${ev.clientX - (sx - ir.left) * k}px`;
      ghost.style.top = `${ev.clientY - (sy - ir.top) * k}px`;
      clearDrop();
      const at = document.elementFromPoint(ev.clientX, ev.clientY);
      const g = at?.closest('.gallery.g-edit') as HTMLElement | null;
      if (g && root.contains(g)) {
        // between the gallery's pictures: before the one under the cursor (or after it, on its right half)
        g.classList.add('g-drop');
        const items = Array.from(g.querySelectorAll('figure.g-item')).filter((f) => f !== moving);
        let before: Element | null = null;
        let line: DOMRect | null = null;
        for (const f of items) {
          const r = f.getBoundingClientRect();
          if (ev.clientY < r.top - 6 || ev.clientY > r.bottom + 6) continue;
          if (ev.clientX < r.left + r.width / 2) {
            before = f;
            line = r;
            break;
          }
          before = f.nextElementSibling === moving ? moving.nextElementSibling : f.nextElementSibling;
          line = new DOMRect(r.right + 6, r.top, 0, r.height);
        }
        if (before === g.querySelector('.g-add') || (before && !before.matches('figure.g-item'))) before = null;
        target = { gallery: g, before };
        if (line) showMark(line.left - (line.width ? 6 : 0), line.top, line.height);
        else mark!.style.display = 'none';
        return;
      }
      const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
      const r = doc.caretRangeFromPoint?.(ev.clientX, ev.clientY);
      const host = r && (r.startContainer.nodeType === 1 ? (r.startContainer as HTMLElement) : r.startContainer.parentElement);
      if (!r || !host || !root.contains(host) || host.closest('.gallery, .math-atom, pre')) {
        target = null;
        mark!.style.display = 'none';
        return;
      }
      target = { range: r };
      const rect = r.getClientRects()[0] ?? host.getBoundingClientRect();
      showMark(rect.left, rect.top, rect.height);
    };
    const onMove = (ev: PointerEvent) => mv(ev);
    const up = () => {
      edge.stop();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', up);
      if (!ghost) return; // a click: NoteEditor picks the picture (a gallery picture opens large, onClick)
      dragEnd.current = Date.now();
      ghost.remove();
      mark?.remove();
      moving.classList.remove('rt-dragged');
      clearDrop();
      const t = target;
      if (!t) return;
      const src = fig ? fig.dataset.src ?? '' : el.dataset.src || el.getAttribute('src') || '';
      const line = moving.parentElement;
      if ('range' in t && moving.contains(t.range.startContainer)) return;
      domChange([moving, 'gallery' in t ? t.gallery : t.range.startContainer], () => {
      if ('gallery' in t) {
        let item: Element = moving;
        if (!fig) {
          const tpl = document.createElement('template');
          tpl.innerHTML = galleryItemHtml({ src, head: el.alt ?? '', cap: '' }, imageSrc, true);
          item = tpl.content.firstElementChild!;
          el.remove();
        }
        const grid = t.gallery.querySelector('.g-grid');
        grid?.insertBefore(item, t.before ?? t.gallery.querySelector('.g-add'));
      } else {
        let img: HTMLElement = el;
        if (fig) {
          // out of the gallery: an ordinary picture in the text
          const tpl = document.createElement('template');
          tpl.innerHTML = `<img class="note-img" src="${esc(imageSrc(src))}" data-src="${esc(src)}" alt="${esc(fig.dataset.head ?? '')}" draggable="false">`;
          img = tpl.content.firstElementChild as HTMLElement;
          fig.remove();
        }
        t.range.insertNode(img);
        const sel = window.getSelection();
        const r = document.createRange();
        r.setStartAfter(img);
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
      // the line a text picture stood on alone goes with it
      if (!fig && line && line !== root && line.tagName === 'P' && !line.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !line.querySelector('img, input, .math-atom, mermaid-diagram')) line.remove();
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up);
    window.addEventListener('blur', up);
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
      const empty = blocks.length <= 1 && blocks.every((b) => b.tagName === 'P' && !(b.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '') && !b.querySelector('img, .math-atom, mermaid-diagram, input, hr'));
      if (root.classList.contains('rt-empty-body') !== empty) root.classList.toggle('rt-empty-body', empty);
      const row = root.querySelector<HTMLElement>(':scope > .ne-title-row');
      const noTitle = !!row && !(row.textContent ?? '').replace(/[\u200b\u00a0\s]/g, '');
      if (row && row.classList.contains('is-empty') !== noTitle) row.classList.toggle('is-empty', noTitle);
      if (row) fitTitlePlaceholder(row, noTitle);
    };
    const mo = new MutationObserver(() => (markEmpty(), measure()));
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-lang', 'data-placeholder'] });
    markEmpty();
    const ro = new ResizeObserver(() => (measure(), markEmpty()));
    ro.observe(root);
    // the title row shows at most two lines unless the caret (or a selection) is in it
    const caretRow = () => {
      const row = root.querySelector<HTMLElement>(':scope > .ne-title-row');
      if (!row) return;
      const s = window.getSelection();
      const r = s?.rangeCount ? s.getRangeAt(0) : null;
      const inRow = !!r && root.contains(r.commonAncestorContainer) && r.intersectsNode(row);
      if (row.classList.contains('caret-in') !== inRow) row.classList.toggle('caret-in', inRow);
    };
    document.addEventListener('selectionchange', caretRow);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      document.removeEventListener('selectionchange', caretRow);
      window.removeEventListener('resize', measure);
    };
  }, []);
  const setCodeLang = (pre: HTMLElement, lang: string) => {
    let code = pre.querySelector('code');
    const text = codeText(code ?? pre).replace(/\n$/, '');
    if (isMermaidLang(lang)) {
      setLangMenu(null);
      const node = diagramNode(text.trim() ? text : EXAMPLES[0].src);
      pre.replaceWith(node);
      save(true);
      if (!text.trim()) openDiagram(node);
      return;
    }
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
        ref.current?.focus({ preventScroll: true });
        caretInto(row, atEnd);
        row.scrollIntoView({ block: 'nearest' });
      },
    };

  const blockLabel = BLOCK_TYPES.find((b) => b.tag === active.block)?.label ?? 'Text';
  let lastGroup = '';

  return (
    <div className="rt-wrap" ref={wrapRef}>
      <div
        ref={ref}
        className="rt note-md md"
        data-card-item={selfId}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        onInput={onInput}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onPaste={onPaste}
        onCopy={(e) => onCopy(e)}
        onCut={(e) => onCopy(e, true)}
        onDrop={onDrop}
        onPointerDown={onPointerDown}
        onBlur={() => save(true)}
        data-placeholder={placeholder ?? 'Write, or type “/” for blocks'}
        role="textbox"
        aria-multiline="true"
        aria-label="Page text"
      />
      <HeadingFolds root={rootEl} id={foldId ?? ''} place={foldPlace} />
      <VideoLayer root={rootEl} />
      <EmbedLayer root={rootEl} self={selfId} onChange={changeEmbed} />
      <LineGenDock root={rootEl} gens={gens} onJump={(g) => jumpToGen(g, 0.75)} />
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
            <button className="rt-type" onClick={() => (keepRange(), setBlockMenu(!blockMenu), setHlMenu(false), setMoreMenu(false), setMoveMenu(null))}>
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
            <span className="rt-sep" />
            <button className="rt-hl" onClick={highlightButton} title={active.hl ? 'Highlight colour' : `Highlight in yellow  ${MOD}E · click again for colours`}>
              <span className={`rt-hl-swatch ${active.hl ? `hl-${active.hl} on` : ''}`} />
            </button>
            <button onClick={() => openLink()} title={`Link  ${MOD}⇧K`} aria-label="Link">
              <Icon name="link" size={15} />
            </button>
            <button onClick={() => openMath(false)} title={`Math  ${MOD}⇧M`}>
              √x
            </button>
            <span className="rt-sep" />
            {onComment && (
              <button onClick={() => (setBubble(null), onComment())} title={`Comment  ${COMMENT_KEY}`} aria-label="Comment">
                <CommentGlyph size={15} />
              </button>
            )}
            {onAsk && (
              <button className="ask-sel" onClick={() => (setBubble(null), onAsk())} title="Ask Claude about the selected words" aria-label="Ask Claude">
                <ClaudeMark size={15} />
              </button>
            )}
            <button className={moreMenu || moveMenu ? 'on' : ''} onClick={() => (keepRange(), setBlockMenu(false), setHlMenu(false), setMoveMenu(null), setMoreMenu(!moreMenu && !moveMenu))} title="More" aria-label="More" aria-haspopup="menu" aria-expanded={moreMenu}>
              <Icon name="more" size={16} />
            </button>
          </div>
          {moreMenu && (
            <div className="rt-menu rt-more" role="menu">
              <button role="menuitem" onClick={() => (setMoreMenu(false), wrapInline('code'))}>
                <span className="rt-ico">{'</>'}</span> Code
              </button>
              {selfId && (
                <button role="menuitem" onClick={() => (setMoreMenu(false), openCardFromSelection() && setBubble(null))}>
                  <span className="rt-ico"><Icon name="cards" size={15} /></span> Card from these words
                </button>
              )}
              <button role="menuitem" onClick={openMove}>
                <span className="rt-ico"><MoveGlyph /></span> Move to a section
              </button>
            </div>
          )}
          {moveMenu && (
            <div className="rt-menu rt-move">
              <p className="rt-k">Move to the end of</p>
              {moveMenu.length ? (
                moveMenu.map((h, n) => (
                  <button key={n} style={{ paddingLeft: 10 + (h.level - 1) * 12 }} onClick={() => moveToSection(h.el)}>
                    <span className="rt-ico">H{h.level}</span>
                    <span className="rt-lab">{h.text}</span>
                  </button>
                ))
              ) : (
                <p className="rt-hint">This page has no headings yet.</p>
              )}
            </div>
          )}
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

      {videoPop && (
        <VideoPop
          key={videoPop.block ? 'edit' : 'new'}
          at={videoPop}
          video={videoPop.block ? videoOfElement(videoPop.block) : null}
          onSave={(v) => {
            const b = videoPop.block;
            setVideoPop(null);
            if (b) setVideo(b, v);
            else void insertVideo(v);
          }}
          onFile={
            onImage && !videoPop.block
              ? (f) => {
                  setVideoPop(null);
                  void insertClip(f, true);
                }
              : undefined
          }
          onLink={() => {
            const b = videoPop.block;
            setVideoPop(null);
            if (b) videoToLink(b);
          }}
          onClose={() => setVideoPop(null)}
        />
      )}

      {embedPop && (
        <EmbedPop
          at={embedAt(embedPop.x, embedPop.y)}
          places={pages}
          self={selfId}
          onPick={(e) => {
            setEmbedPop(null);
            placeBlock(embedNode(e));
          }}
          onClose={() => {
            setEmbedPop(null);
            if (savedRange.current) restoreRange();
          }}
        />
      )}

      {mmd && <DiagramPop pos={mmd} onDone={finishDiagram} onCancel={() => finishDiagram(null)} />}
      {math && <MathPop pos={math} onDone={finishMath} onCancel={cancelMath} onLive={liveMath} />}

      {link && (
        <LinkPop
          key={link.a ? 'edit' : 'new'}
          at={popAt(Math.max(12, Math.min(link.x, window.innerWidth - 352)), link.y)}
          text={link.text}
          to={link.a ? linkTo(link.a) : undefined}
          places={pages}
          self={selfId}
          onSave={finishLink}
          onRemove={link.a ? () => removeLink(link.a!) : undefined}
          onClose={() => {
            setLink(null);
            if (!link.a && savedRange.current) restoreRange();
          }}
        />
      )}
      {card && card.a.isConnected && !link && !bubble && !math && (
        <LinkCard
          {...cardLook(card)}
          to={linkTo(card.a)}
          places={pages}
          self={selfId}
          onOpen={() => followLink(card.a)}
          onEdit={() => openLink(card.a)}
          onCopy={() => {
            const to = linkTo(card.a);
            void navigator.clipboard?.writeText('url' in to ? to.url : `[[${to.wiki}]]`).then(() => toast('Link copied'));
            setCard(null);
          }}
          onRemove={() => removeLink(card.a)}
          onEnter={() => window.clearTimeout(cardTimer.current)}
          onLeave={() => hideCard()}
        />
      )}
      </>, document.body)}
    </div>
  );
}

/** "Move to a section": lines with an arrow going down into the last one */
function MoveGlyph() {
  const st = { stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <svg width="17" height="16" viewBox="0 0 17 16" aria-hidden="true">
      <path d="M1.5 2.5h7M1.5 6.5h5M1.5 13.5h9" {...st} />
      <path d="M13 2v8.5M10.5 8 13 10.5 15.5 8" {...st} />
    </svg>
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

/** a Mermaid diagram as text, with its drawing below. A click outside keeps it, like the math window */
function DiagramPop({ pos, onDone, onCancel }: { pos: { x: number; y: number; src: string; el: HTMLElement | null }; onDone: (t: string) => void; onCancel: () => void }) {
  const [t, setT] = useState(pos.src);
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const prev = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onDone(t);
    };
    document.addEventListener('mousedown', down, true);
    return () => document.removeEventListener('mousedown', down, true);
  }, [t, onDone]);
  // one element for the whole time, so the last good drawing stays while a line is half written
  useEffect(() => {
    const d = document.createElement('mermaid-diagram');
    d.setAttribute('live', '');
    prev.current?.replaceChildren(d);
    if (!pos.el) area.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => prev.current?.firstElementChild?.setAttribute('data-mmd', encodeURIComponent(t)), [t]);
  // kept inside the window: the drawing below makes it taller than the other popovers
  const [top, setTop] = useState(pos.y);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setTop(Math.max(12, Math.min(pos.y, viewH() - el.offsetHeight - 12)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pos.y]);
  return (
    <div ref={box} className="rt-pop rt-mmd" role="dialog" aria-label="Diagram" style={{ left: Math.max(12, Math.min(pos.x, window.innerWidth - 572)), top }}>
      <div className="rt-mmd-head">
        <p className="rt-k">Diagram · Mermaid</p>
        {!pos.el && (
          <select aria-label="Start with" onChange={(e) => (setT(EXAMPLES[Number(e.target.value)].src), area.current?.focus())}>
            {EXAMPLES.map((x, i) => (
              <option key={x.label} value={i}>
                {x.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <textarea
        ref={area}
        autoFocus
        rows={Math.min(10, Math.max(5, pos.src.split('\n').length + 1))}
        value={t}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label="Diagram (Mermaid)"
        onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onDone(t);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Tab' && !e.shiftKey) {
            e.preventDefault();
            document.execCommand('insertText', false, '  ');
          }
        }}
      />
      <div ref={prev} className="rt-mmd-prev" />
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
  const name = (l: string) => (l === MERMAID ? 'Mermaid diagram' : l ? codeLanguageName(l) : 'Plain text');
  const qq = q.trim().toLowerCase();
  const opts = ['', ...[...CODE_LANGUAGES, MERMAID].sort((a, b) => name(a).localeCompare(name(b)))].filter((l) => !qq || name(l).toLowerCase().includes(qq) || l.includes(qq));
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.rt-code-lang') && onClose();
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const top = Math.max(8, Math.min(at.y, viewH() - 320));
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
