/*
 * The Notes editor: always editing (no Split). A slim format bar for the everyday things
 * (headings, bold, italic, underline, strike, lists, to-dos, highlight), and an Insert button top right that opens big
 * menu for the rest (pictures, videos and documents on top, then by how often they are used).
 * Pictures can be pasted or dropped, resized with their corner, or set free and moved anywhere; the drawing lies on
 * top of the page. Everything saves as you type.
 */
import { DocScroll } from '../DocScroll';
import { linkPlaces } from '../../lib/links';
import { Backlinks } from '../Backlinks';
import { flashRange } from '../Comments';
import { headingsOf } from '../../lib/ids';
import { LeftOff } from '../LeftOff';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ToolBar, type BarItem } from '../ToolBox';
import { CommentSidebar, CommentsToggle, HistoryToggle, TextComments, type CommentHandle } from '../Comments';
import { AskButton, AskRow, askAboutSelection } from '../AskClaude';
import type { Item, NoteFloat } from '../../types';
import { useStore, useUi } from '../../store';
import { RichEditor, type RichApi } from '../RichEditor';
import { resolveWiki } from '../WindowManager';
import { useNav } from '../../nav';
import { useOpenDoc } from '../DocLinks';
import { useTextWidth } from '../TextWidth';
import { Popover } from '../FolderPicker';
import { Icon } from '../Icon';
import { uid } from '../../lib/ids';
import { imageSize, imageUrl, isEmptyNote, splitTitleLine, storeImage, titleFrom, uncreate, UNTITLED } from '../../lib/notes';
import { MOD } from '../Search';
import { Glyph } from './glyphs';
import { canvasBottom, INK_COLORS, NoteCanvas, type DrawTool } from './NoteCanvas';
import { OverlayScroll } from './OverlayScroll';

import { PicButtons } from '../PictureMenu';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function pickImage(): Promise<File | null> {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'image/*';
    i.onchange = () => res(i.files?.[0] ?? null);
    i.click();
  });
}

/**
 * Backspace (or ↑) with the caret at the very start of an editor's text: move into the title field instead (an empty
 * first line goes with the Backspace). Used by the note editor, the ⌘N side window and the New note box.
 */
export function jumpToTitle(e: React.KeyboardEvent, api: RichApi | null, title: HTMLInputElement | null): boolean {
  if ((e.key !== 'Backspace' && e.key !== 'ArrowUp') || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !title) return false;
  // a gallery's header / caption field
  if ((e.target as HTMLElement).closest?.('.gallery, .vid-pop')) return false;
  const root = api?.root;
  const sel = window.getSelection();
  if (!root || !sel?.rangeCount || !sel.isCollapsed || !root.contains(sel.anchorNode)) return false;
  const before = document.createRange();
  before.setStart(root, 0);
  before.setEnd(sel.anchorNode!, sel.anchorOffset);
  const frag = before.cloneContents();
  if (frag.textContent?.replace(/[\u200b\u00a0]/g, '').trim() || frag.querySelector?.('img, .math, .wiki, input, hr')) return false;
  // only from the first line
  const top = root.firstElementChild;
  if (top && !top.contains(sel.anchorNode) && sel.anchorNode !== root) return false;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Backspace') {
    const first = root.firstElementChild;
    if (first && root.childElementCount > 1 && !first.textContent?.replace(/[\u200b\u00a0]/g, '').trim() && !first.querySelector('img, .math, input, hr')) {
      first.remove();
      api?.save();
    }
  }
  title.focus();
  title.setSelectionRange(title.value.length, title.value.length);
  return true;
}

/** the page's own margins, left + right (.ne-page) */
const PAGE_PAD = 72;
/** Insert: how many of its entries are large buttons at the top */
const INS_TOP = 3;
let titleFocus = '';
/** the next editor that shows this note puts the cursor into its title */
export const focusTitle = (id: string) => void (titleFocus = id);

export function NoteEditor({
  item,
  variant = 'page',
  actions,
  autoFocus,
  onlyWithText,
  onEmptied,
}: {
  item: Item;
  variant?: 'page' | 'side';
  /** buttons before the others: for an open note (variant 'page') one by one, so each can be dragged (ToolBox.tsx) */
  actions?: ReactNode | BarItem[];
  autoFocus?: boolean;
  /** the ⌘N side window: the note is stored only while something is written in it (added at the first keystroke,
   *  removed again when everything is deleted); `item` may be a note that isn't in the data yet */
  onlyWithText?: boolean;
  /** onlyWithText: the note was emptied and taken out of the data; this is what the window shows now */
  onEmptied?: (i: Item) => void;
}) {
  const { data, update } = useStore();
  const nav = useNav();
  const openDoc = useOpenDoc();
  const api = useRef<RichApi | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [insert, setInsert] = useState<DOMRect | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState<DrawTool>('pen');
  const [ink, setInk] = useState(INK_COLORS[1]);
  const [act, setAct] = useState({ b: false, i: false, u: false, s: false, block: 'p' });
  const [img, setImg] = useState<{ el: HTMLImageElement; r: { x: number; y: number; w: number; h: number } } | null>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const rootRef = useRef<HTMLDivElement>(null);

  const { body } = splitTitleLine(item.content ?? '', item.title, item.autoTitle);
  // no title typed: the first line names the note (shown greyed in the title field)
  // (a typed title stays typed even when the first line says the same: only notes without the flag are guessed)
  const auto = item.autoTitle ?? (item.title === UNTITLED || item.title === titleFrom(body));
  /** every change to the note goes through here */
  const patchItem = (f: (i: Item) => Item) => {
    let emptied: Item | null = null;
    update((d) => {
      const stored = d.items.find((i) => i.id === item.id);
      if (!onlyWithText) return stored ? { ...d, items: d.items.map((i) => (i.id === item.id ? f(i) : i)) } : d;
      const next = f(stored ?? itemRef.current);
      if (!isEmptyNote(next)) return stored ? { ...d, items: d.items.map((i) => (i.id === item.id ? next : i)) } : { ...d, items: [...d.items, next] };
      // nothing left: the note isn't kept (the window goes on showing it, empty)
      emptied = next;
      itemRef.current = next;
      return stored ? uncreate(d, item.id) : d;
    });
    if (emptied) onEmptied?.(emptied);
  };
  const set = (patch: Partial<Item>) => patchItem((i) => ({ ...i, ...patch, updatedAt: Date.now() }));
  const setBody = (md: string) => {
    const cur = itemRef.current;
    const t = splitTitleLine(cur.content ?? '', cur.title, cur.autoTitle);
    const wasAuto = cur.autoTitle ?? (cur.title === UNTITLED || cur.title === titleFrom(t.body));
    // a "# Heading" typed as the first line stays in the text (autoTitle keeps splitTitleLine off it)
    bodyNow.current = md;
    set(wasAuto ? { content: md, title: titleFrom(md), autoTitle: true } : { content: t.join(md) });
  };

  const links = useMemo(
    () => linkPlaces(data.items),
    [data.items],
  );

  const tw = useTextWidth(
    rootRef,
    () => {
      const pane = scrollRef.current;
      const st = pane && getComputedStyle(pane);
      const d = pageRef.current ? parseFloat(getComputedStyle(pageRef.current).getPropertyValue('--page-d')) : 780;
      return { max: pane && st ? pane.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight) - PAGE_PAD : 708, base: d - PAGE_PAD };
    },
    PAGE_PAD,
    variant === 'page' ? undefined : 'The side window has one width: open the note first',
  );

  // which formats are on where the caret is
  useEffect(() => {
    const on = () => {
      const s = window.getSelection();
      if (s?.anchorNode && api.current?.root?.contains(s.anchorNode)) {
        // the editor updates its own state in the same event; read it a tick later
        window.setTimeout(() => api.current && setAct(api.current.active()), 0);
      }
    };
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, []);

  // a note made with "+ Note" starts with the cursor in its title
  const scrollRef = useRef<HTMLDivElement>(null);
  // comments beside the text: only on the full Notes page (the ⌘N side window and the New note box are too narrow)
  const comments = variant === 'page';
  const sideOpen = useUi().ui['comments.side'] === '1';
  const cmHandle = useRef<CommentHandle | null>(null);
  const [cm, setCm] = useState<{ host: HTMLDivElement | null; root: HTMLElement | null }>({ host: null, root: null });
  useLayoutEffect(() => {
    const host = comments ? scrollRef.current : null;
    const root = host ? (pageRef.current?.querySelector<HTMLElement>(':scope > .rt-wrap > .rt') ?? null) : null;
    setCm((o) => (o.host === host && o.root === root ? o : { host, root }));
  });
  useEffect(() => {
    if (titleFocus !== item.id) return;
    titleFocus = '';
    const t = window.setTimeout(() => api.current?.focusTitle(), 80);
    return () => window.clearTimeout(t);
  }, [item.id]);

  // the quick note starts in its title row
  useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => api.current?.focusTitle(), 60);
    return () => window.clearTimeout(t);
  }, [autoFocus, item.id]);

  const bodyNow = useRef(body);
  bodyNow.current = body;
  // opened at a section (a link, a search hit, "Linked from"): scroll to the heading and flash it
  const at = variant === 'page' && nav.page === 'pages' && nav.pageId === item.id ? nav.pageAnchor : undefined;
  useEffect(() => {
    if (!at) return;
    const t = window.setTimeout(() => {
      // the editor's headings carry no ids: same order as in the Markdown
      const n = headingsOf(bodyNow.current).findIndex((h) => h.slug === at.anchor);
      const heads = [...(api.current?.root?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? [])].filter((h) => !h.closest('pre, .g-bar, .ne-title-row, [data-find-skip]'));
      const el = heads[n];
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const r = document.createRange();
      r.setStartBefore(el);
      let last: Element = el;
      while (last.nextElementSibling && !/^H[1-6]$/.test(last.nextElementSibling.tagName)) last = last.nextElementSibling;
      r.setEndAfter(last);
      flashRange(r);
    }, 120);
    return () => window.clearTimeout(t);
  }, [at?.nonce]);

  // the title is the first row of the editor (lib/titleRow.ts): typing there renames the note, emptying it goes back
  // to the title taken from the first line
  const setTitle = (t: string) => {
    const b = bodyNow.current;
    if (t) set({ title: t, content: b, autoTitle: false });
    else set({ title: b.trim() ? titleFrom(b) : UNTITLED, content: b, autoTitle: true });
  };

  /* ------------------------------------------------------------------ pictures */
  const addFloat = async (file: File, x?: number, y?: number) => {
    const src = await storeImage(file);
    const page = pageRef.current;
    const maxW = Math.min(360, (page?.clientWidth ?? 600) * 0.5);
    const { w } = await imageSize(imageUrl(src), maxW);
    const scroller = page?.parentElement;
    const f: NoteFloat = { id: uid('fl'), src, x: x ?? Math.max(0, (page?.clientWidth ?? 600) - w - 40), y: y ?? (scroller ? scroller.scrollTop + 80 : 80), w: Math.round(w) };
    patchItem((i) => ({ ...i, floats: [...(i.floats ?? []), f], updatedAt: Date.now() }));
  };
  const inlineImage = async (file: File) => {
    const src = await storeImage(file);
    api.current?.insertHtml(`<img class="note-img" src="${esc(imageUrl(src))}" data-src="${esc(src)}" alt="">&nbsp;`);
  };
  const floatToText = (f: NoteFloat) => {
    // back into the text where the picture is now: before the first block whose middle lies below its top edge
    const root = api.current?.root;
    const page = pageRef.current;
    if (root && page) {
      const top = page.getBoundingClientRect().top;
      const before = (Array.from(root.children) as HTMLElement[]).find((b) => {
        const r = b.getBoundingClientRect();
        return r.height > 0 && r.top - top + r.height / 2 > f.y;
      });
      const p = document.createElement('p');
      p.innerHTML = `<img class="note-img" src="${esc(imageUrl(f.src))}" data-src="${esc(f.src)}" alt="" width="${Math.round(f.w)}" draggable="false">`;
      root.insertBefore(p, before ?? null);
      api.current?.save();
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, floats: (i.floats ?? []).filter((x) => x.id !== f.id), updatedAt: Date.now() } : i)) }));
      return;
    }
    const cur = itemRef.current;
    const t = splitTitleLine(cur.content ?? '', cur.title, cur.autoTitle);
    const md = `${t.body.replace(/\s+$/, '')}\n\n![|${Math.round(f.w)}](${f.src})\n`;
    patchItem((i) => ({ ...i, content: t.join(md), floats: (i.floats ?? []).filter((x) => x.id !== f.id), updatedAt: Date.now() }));
  };
  // an inline picture: click it for the resize corner and "Set free"
  const pickInline = (target: EventTarget | null) => {
    const el = target as HTMLElement;
    if (el instanceof HTMLImageElement && el.classList.contains('note-img') && api.current?.root?.contains(el)) {
      const pr = pageRef.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      // the picture itself is selected (no blinking caret): ⌘X, ⌘C, ⌫ and typing act on it like on selected text
      api.current?.root?.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNode(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      setImg({ el, r: { x: r.left - pr.left, y: r.top - pr.top, w: r.width, h: r.height } });
    } else if (!(el as HTMLElement)?.closest?.('.ni-box')) setImg(null);
  };
  const resizeInline = (e: React.PointerEvent) => {
    if (!img) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const w0 = img.r.w;
    const ratio = img.r.h / Math.max(1, img.r.w);
    const mv = (ev: PointerEvent) => {
      const w = Math.round(Math.max(60, Math.min((api.current?.root?.clientWidth ?? 800) - 4, w0 + ev.clientX - sx)));
      img.el.setAttribute('width', String(w));
      setImg((s) => (s ? { ...s, r: { ...s.r, w, h: w * ratio } } : s));
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      api.current?.save();
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const setFree = (el: HTMLImageElement | undefined = img?.el) => {
    if (!el || !pageRef.current) return;
    const pr = pageRef.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const src = el.dataset.src || el.getAttribute('src') || '';
    const f: NoteFloat = { id: uid('fl'), src, x: Math.round(r.left - pr.left), y: Math.round(r.top - pr.top), w: Math.round(r.width) };
    // the line it stood on alone goes with it
    const line = el.parentElement;
    el.remove();
    if (line?.tagName === 'P' && line.parentElement === api.current?.root && !line.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !line.querySelector('img, input, .math-atom')) line.remove();
    api.current?.save();
    setImg(null);
    patchItem((i) => ({ ...i, floats: [...(i.floats ?? []), f], updatedAt: Date.now() }));
  };

  // the first INS_TOP are the large buttons; the rest from what is used most to what is used least
  const tiles: { id: string; label: string; glyph: string; hint?: string; run: () => void }[] = [
    { id: 'img', label: 'Picture', glyph: 'image', run: () => void pickImage().then((f) => f && inlineImage(f)) },
    { id: 'video', label: 'Video', glyph: 'video', run: () => api.current?.run('video') },
    { id: 'embed', label: 'Document', glyph: 'pdf', run: () => api.current?.run('embed') },
    { id: 'link', label: 'Link', glyph: 'link', hint: `${MOD}⇧K`, run: () => api.current?.run('page') },
    { id: 'todo', label: 'To-do list', glyph: 'todo', hint: '[]', run: () => api.current?.run('todo') },
    {
      id: 'table',
      label: 'Table',
      glyph: 'table',
      run: () => api.current?.insertHtml('<table><tbody><tr><th>Column</th><th>Column</th></tr><tr><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>'),
    },
    { id: 'gallery', label: 'Gallery', glyph: 'gallery', run: () => api.current?.run('gallery') },
    { id: 'draw', label: 'Drawing', glyph: 'draw', hint: 'Pen & marker', run: () => setDrawing(true) },
    { id: 'hr', label: 'Divider', glyph: 'divider', hint: '---', run: () => api.current?.run('hr') },
    { id: 'quote', label: 'Quote', glyph: 'quote', hint: '>', run: () => api.current?.block('blockquote') },
    { id: 'float', label: 'Free picture', glyph: 'float', hint: 'Move it anywhere', run: () => void pickImage().then((f) => f && addFloat(f)) },
    { id: 'code', label: 'Code block', glyph: 'code', hint: '```', run: () => api.current?.run('code') },
    { id: 'math', label: 'Math block', glyph: 'math', hint: '$$', run: () => api.current?.run('mathb') },
    { id: 'mathi', label: 'Inline math', glyph: 'inlineMath', hint: `${MOD}⇧M`, run: () => api.current?.run('mathi') },
    { id: 'mermaid', label: 'Diagram', glyph: 'diagram', hint: 'Mermaid', run: () => api.current?.run('mermaid') },
    { id: 'linegen', label: 'Line generator', glyph: 'linegen', hint: '↵ adds lines', run: () => api.current?.run('linegen') },
  ];

  const keep = (e: React.MouseEvent) => e.preventDefault();
  const insertBtn = (
    <button data-pop-toggle className={`ne-insert ${insert ? 'on' : ''} ${variant === 'side' ? 'icon' : ''}`} onMouseDown={keep} onClick={(e) => setInsert(insert ? null : e.currentTarget.getBoundingClientRect())} title="Insert code, math, pictures, a drawing…" aria-label="Insert">
      <Icon name="plus" size={15} stroke={2.2} />
      {variant !== 'side' && ' Insert'}
    </button>
  );
  const fmtBtn = (label: ReactNode, title: string, on: boolean, run: () => void) => (
    <button className={`nfb ${on ? 'on' : ''}`} title={title} aria-label={title} aria-pressed={on} onMouseDown={keep} onClick={run}>
      {label}
    </button>
  );
  const blk = act.block;
  const floats = item.floats ?? [];
  const sketch = item.sketch ?? [];
  const minH = canvasBottom(floats, sketch) + (drawing ? 320 : 60);

  return (
    <div ref={rootRef} data-find-root data-ask-item={comments ? item.id : undefined} data-pic-item={item.id} className={`ne ne-v-${variant} ${drawing ? 'drawing' : ''} ${tw.className}`} style={tw.style}>
      {tw.menu}
      <div className="ne-bar">
        {drawing ? (
          <div className="ne-fmt ne-draw" role="toolbar" aria-label="Drawing">
            {(['pen', 'marker', 'eraser'] as DrawTool[]).map((t) => (
              <button key={t} className={`nfb ${tool === t ? 'on' : ''}`} onClick={() => setTool(t)} title={t[0].toUpperCase() + t.slice(1)} aria-label={t}>
                <Icon name={t} size={16} />
              </button>
            ))}
            <span className="nfb-sep" />
            {INK_COLORS.map((c) => (
              <button key={c} className={`ink-sw ${ink === c ? 'on' : ''}`} style={{ background: c }} onClick={() => (setInk(c), tool === 'eraser' && setTool('pen'))} aria-label={`Colour ${c}`} />
            ))}
            <span className="nfb-sep" />
            <button className="nfb" title="Undo the last line" aria-label="Undo the last line" disabled={!sketch.length} onClick={() => set({ sketch: sketch.slice(0, -1) })}>
              <Icon name="undo" size={16} />
            </button>
            <button className="btn primary small ne-draw-done" onClick={() => setDrawing(false)}>
              Done
            </button>
          </div>
        ) : (
          <div className="ne-fmt" role="toolbar" aria-label="Format">
            {fmtBtn('H1', 'Heading', blk === 'h1', () => api.current?.block('h1'))}
            {fmtBtn('H2', 'Subheading', blk === 'h2', () => api.current?.block('h2'))}
            {variant === 'page' && fmtBtn('H3', 'Small heading', blk === 'h3', () => api.current?.block('h3'))}
            <span className="nfb-sep" />
            {fmtBtn(<b>B</b>, `Bold  ${MOD}B`, act.b, () => api.current?.fmt('bold'))}
            {fmtBtn(<i>I</i>, `Italic  ${MOD}I`, act.i, () => api.current?.fmt('italic'))}
            {fmtBtn(<u>U</u>, `Underline  ${MOD}U`, act.u, () => api.current?.fmt('underline'))}
            {fmtBtn(<s>S</s>, `Strikethrough  ${MOD}⇧X`, act.s, () => api.current?.fmt('strikeThrough'))}
            <span className="nfb-sep" />
            {fmtBtn(<ListGlyph kind="ul" />, 'Bulleted list', blk === 'ul', () => api.current?.block('ul'))}
            {fmtBtn(<ListGlyph kind="ol" />, 'Numbered list', blk === 'ol', () => api.current?.block('ol'))}
            {fmtBtn(<ListGlyph kind="todo" />, 'To-do list', false, () => api.current?.run('todo'))}
            {fmtBtn(<span className="nfb-hl">ab</span>, `Highlight  ${MOD}E`, false, () => api.current?.highlight('yellow'))}
          </div>
        )}
        {variant === 'page' ? (
          <div className="ne-right">
            <ToolBar
              kind="page"
              items={[
                ...(Array.isArray(actions) ? (actions as BarItem[]) : []),
                { id: 'ask', node: <AskButton target={{ kind: 'item', id: item.id }} label="Ask Claude about this note" /> },
                { id: 'comments', node: <CommentsToggle item={item} className="nfb" /> },
                { id: 'history', node: <HistoryToggle className="nfb" /> },
                {
                  id: 'wide',
                  node: (
                    <button className={`nfb ne-widebtn ${tw.changed ? 'on' : ''}`} {...tw.button}>
                      <WideGlyph wide={tw.wide} />
                    </button>
                  ),
                },
                { id: 'insert', node: insertBtn },
              ]}
            />
          </div>
        ) : (
          <div className="ne-right">
            {actions as ReactNode}
            {comments && <AskButton target={{ kind: 'item', id: item.id }} label="Ask Claude about this note" />}
            {comments && <CommentsToggle item={item} className="nfb" />}
            {comments && <HistoryToggle className="nfb" />}
            {insertBtn}
          </div>
        )}
      </div>
      {comments && <AskRow target={{ kind: 'item', id: item.id }} />}
      <div className="ne-row">
      <DocScroll pane=".ne-scroll" />
      <div className="ne-scroll" ref={scrollRef} onScroll={() => img && setImg(null)}>
        <OverlayScroll target={scrollRef} bar={false} />
        {comments && <TextComments item={item} root={cm.root} host={cm.host} skip=".ne-title-row" pill={false} handle={cmHandle} />}
        {comments && <LeftOff item={item} pane={cm.host} mode={{ kind: 'text', root: cm.root, skip: '.ne-title-row' }} />}
        <div
          className={`ne-page ${img ? 'img-on' : ''}`}
          ref={pageRef}
          style={{ minHeight: minH }}
          onClick={(e) => pickInline(e.target)}
          onKeyDown={(e) => img && !((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') && !['Meta', 'Control', 'Shift', 'Alt'].includes(e.key) && setImg(null)}
          onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        >
          <RichEditor
            key={item.id}
            foldId={item.id}
            foldPlace={variant === 'side' ? 'after' : 'left'}
            value={body}
            onChange={setBody}
            titleRow={{ text: auto ? '' : item.title, placeholder: auto && item.title !== UNTITLED ? item.title : 'Title', onChange: setTitle }}
            pages={links}
            selfId={item.id}
            apiRef={api}
            onImage={storeImage}
            onPicMoved={() => setImg(null)}
            picBar={false}
            picExtra={(el) => (el.classList.contains('note-img') ? [{ label: 'Set free', icon: 'float', run: () => setFree(el) }] : [])}
            placeholder="Write, or type “/”"
            onWiki={(t) => openWiki(t)}
            onComment={comments ? () => cmHandle.current?.start() : undefined}
            onAsk={comments ? () => askAboutSelection({ itemId: item.id, cm: cmHandle.current?.anchor() ?? undefined }) : undefined}
          />
          {variant === 'page' && <Backlinks item={item} />}
          <NoteCanvas
            floats={floats}
            sketch={sketch}
            drawing={drawing}
            tool={tool}
            color={ink}
            onFloats={(f) => set({ floats: f })}
            onSketch={(s) => set({ sketch: s })}
            onToText={floatToText}
          />
          {img && (
            <div className="ni-box" style={{ left: img.r.x, top: img.r.y, width: img.r.w, height: img.r.h }}>
              <span className="nf-size" onPointerDown={resizeInline} aria-label="Resize" />
              <div className="nf-bar">
                <PicButtons
                  img={img.el}
                  onDone={() => setImg(null)}
                  extra={
                    <button onMouseDown={keep} onClick={() => setFree()} title="Take the picture out of the text and move it anywhere">
                      Set free
                    </button>
                  }
                />
              </div>
            </div>
          )}
        </div>
      </div>
      {comments && sideOpen && <CommentSidebar item={item} />}
      </div>
      {insert && (
        <Popover at={insert} onClose={() => setInsert(null)} width={292} sheet="Insert">
          <div className="ins" onMouseDown={keep}>
            {[tiles.slice(0, INS_TOP), tiles.slice(INS_TOP)].map((part, n) => (
              <div key={n} className={n ? 'ins-rows' : 'ins-top'}>
                {part.map((t) => (
                  <button
                    key={t.id}
                    className={n ? 'ins-row' : 'ins-big'}
                    onClick={() => {
                      setInsert(null);
                      t.run();
                    }}
                  >
                    <Glyph name={t.glyph} />
                    <span>{t.label}</span>
                    {t.hint && <small className={/[a-z]/i.test(t.hint) ? undefined : 'key'}>{t.hint}</small>}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );

  function openWiki(target: string) {
    const r = resolveWiki(data, target, item.id);
    if (r) openDoc(r.itemId, r.anchor);
  }
}

/** text width button: a page between two margins, arrows pointing out (or in) */
function WideGlyph({ wide }: { wide: boolean }) {
  const st = { stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden="true">
      <line x1="1.5" y1="2" x2="1.5" y2="16" {...st} />
      <line x1="18.5" y1="2" x2="18.5" y2="16" {...st} />
      {wide ? (
        <path d="M5 9h10M7.5 6.5 5 9l2.5 2.5M12.5 6.5 15 9l-2.5 2.5" {...st} />
      ) : (
        <path d="M5 9h3.5M15 9h-3.5M6.5 6.5 9 9l-2.5 2.5M13.5 6.5 11 9l2.5 2.5" {...st} />
      )}
    </svg>
  );
}

/** list buttons: three dots, or 1 2 / a ticked and an empty box (two rows, so they stay sharp this small), each with a line */
export function ListGlyph({ kind }: { kind: 'ul' | 'ol' | 'todo' }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden="true" className="nfb-list">
      {kind === 'ul' && [3.5, 9, 14.5].map((y) => <circle key={y} cx="3" cy={y} r="1.6" fill="currentColor" />)}
      {kind === 'ol' && <path d="M2 2.6 3.6 1.5V7.5 M1.4 11.9a1.75 1.75 0 1 1 3.1 1.2L1.3 16.5H5" strokeWidth="1.4" {...line} />}
      {kind === 'todo' && (
        <>
          <path fillRule="evenodd" fill="currentColor" d="M1.9 1h3.7a1.4 1.4 0 0 1 1.4 1.4v3.7a1.4 1.4 0 0 1-1.4 1.4H1.9A1.4 1.4 0 0 1 .5 6.1V2.4A1.4 1.4 0 0 1 1.9 1Zm3.2 1.7L3.2 4.7l-.9-.9-.8.8 1.7 1.7 2.7-2.8Z" />
          <rect x="1.1" y="11.1" width="5.3" height="5.3" rx="1.1" strokeWidth="1.2" {...line} />
        </>
      )}
      {(kind === 'ul' ? [3.5, 9, 14.5] : [4.5, 13.5]).map((y) => <path key={y} d={`M${kind === 'ul' ? 8 : 10} ${y}H19`} strokeWidth="1.7" {...line} />)}
    </svg>
  );
}
