/*
 * A page (Markdown note): one switch ("View") between Edit (the page as text you edit directly) and Split (its Markdown beside a
 * preview, which can be closed: 'source'), an outline of its headings, [[links]] to other pages, math and ==highlights==.
 * Card source links open it scrolled to a heading (anchor = heading slug) and flash that section.
 */
import { onScreen } from '../lib/onScreen';
import { DocScroll } from '../components/DocScroll';
import { diagramMd, EXAMPLES } from '../lib/mermaidMd';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Item } from '../types';
import { linkPlaces } from '../lib/links';
import { Backlinks } from '../components/Backlinks';
import { useStore, useUi } from '../store';
import { headingsOf } from '../lib/ids';
import { inFocusedWindow } from '../lib/windowUi';
import { Md } from '../components/CardView';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { RichEditor } from '../components/RichEditor';
import { HeadingFolds } from '../components/HeadingFolds';
import { EmbedLayer } from '../components/EmbedLayer';
import { VideoLayer } from '../components/VideoLayer';
import { parseVideo, timeMd } from '../lib/video';
import { currentVideo } from '../lib/videoPlayer';
import { Cheatsheet, useHeldCheatsheet } from '../components/Cheatsheet';
import { MOD } from '../components/Search';
import { clearActiveEditor, NOTE_VIEW_EVENT, setActiveEditor } from '../lib/editorBus';
import { storeImage } from '../lib/notes';
import { glideOutline, PageMinimap } from '../components/PageMinimap';
import { ViewBar } from '../components/ToolBox';
import { useDocButtons, useReviewItem } from '../components/DocButtons';
import { CommentSidebar, CommentsToggle, HistoryToggle, flashRange, TextComments, type CommentHandle } from '../components/Comments';
import { ReviewChip, useReviewShown } from '../components/ReviewStatus';
import { DocPlace } from '../components/DocPlace';
import { AskButton, AskRow, askAboutSelection } from '../components/AskClaude';
import { LeftOff } from '../components/LeftOff';
import { useTextWidth } from '../components/TextWidth';

/** edit = the text editor, split = Markdown + preview, source = Split with its preview closed */
type Mode = 'edit' | 'split' | 'source';
/** the view saved for a page; anything else (also the old Read) opens in Edit */
const savedMode = (v: string | undefined): Mode => (v === 'split' || v === 'source' ? v : 'edit');

/* a page just made with "+ File" opens with its title selected, ready to type over "Untitled page" */
let titleFor = '';
export const focusPageTitle = (itemId: string) => void (titleFor = itemId);
const titleRef = (itemId: string) => (el: HTMLInputElement | null) => {
  if (!el || titleFor !== itemId) return;
  titleFor = '';
  window.setTimeout(() => {
    el.focus();
    el.select();
  }, 60);
};

export function NoteView({
  item,
  anchor,
  nonce,
  onWiki,
  narrow,
  extra,
  active = true,
  leftOff = true,
  plain = false,
}: {
  /** only the text: no buttons, no title (the project overview has its own) */
  plain?: boolean;
  /** the tab is in front (WindowManager); leaving it saves where you left off */
  active?: boolean;
  /** draw and save "where you left off" (off for side peeks such as a card's source) */
  leftOff?: boolean;
  /** more toolbar buttons (Pages: pin, temporary, copy, delete) */
  extra?: ReactNode;
  item: Item;
  anchor?: string;
  nonce?: number;
  onWiki: (target: string, fromItemId: string) => void;
  narrow?: boolean;
}) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const docButtons = useDocButtons();
  const review = useReviewItem();
  const [mode, setMode] = useState<Mode>(() => (plain ? 'edit' : savedMode(ui[`note.mode.${item.id}`])));
  const readRef = useRef<HTMLDivElement | null>(null);
  // "On this page": bars on the right that open on hover, or (pinned) the heading list always open
  const pinOutline = ui['note.outlinePin'] === '1';
  const content = item.content ?? '';
  // the pane the minimap follows (the preview in Split, else the editor's pane), and its heading count
  const [mapPane, setMapPane] = useState<HTMLDivElement | null>(null);
  const [headCount, setHeadCount] = useState(0);
  const folder = data.folders.find((f) => f.id === item.folderId);

  const setContent = (v: string) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, content: v, updatedAt: Date.now() } : i)) }));
  const viewRef = useRef<HTMLDivElement>(null);
  const tw = useTextWidth(viewRef, () => {
    const pane = viewRef.current?.querySelector<HTMLElement>('.note-read');
    const st = pane && getComputedStyle(pane);
    return { max: pane && st ? pane.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight) : 760, base: 760 };
  }, 0, mode === 'split' ? 'In Split the line in the middle sets the width' : undefined);
  const setTitle = (v: string) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, title: v, updatedAt: Date.now() } : i)) }));
  const pages = useMemo(
    () => linkPlaces(data.items),
    [data.items],
  );
  const titleLine = /^\s*#\s+(.+)\n/.exec(content);
  const hasTitleLine = !!titleLine && titleLine[1].trim().toLowerCase() === item.title.trim().toLowerCase();
  const body = hasTitleLine ? content.slice(titleLine![0].length).replace(/^\n+/, '') : content;
  const setBody = (md: string) => setContent(hasTitleLine ? `${titleLine![0]}\n${md}` : md);
  // hold ⌘/ for the cheat sheet, or pin it open with "?" (not in Edit: Markdown syntax isn't what is being written)
  const textOnly = mode === 'edit';
  const held = useHeldCheatsheet(true);
  const [sheet, setSheet] = useState(false);
  // Split: drag the line between source and page (share of the source, 0.2–0.8)
  const bodyRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(() => Number(ui['note.split']) || 0.5);
  const dragSplit = (e: React.PointerEvent) => {
    e.preventDefault();
    const box = bodyRef.current?.getBoundingClientRect();
    if (!box) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let last = split;
    const move = (ev: PointerEvent) => {
      last = Math.min(0.8, Math.max(0.2, (ev.clientX - box.left) / box.width));
      setSplit(last);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setUi('note.split', last.toFixed(3));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  // comments beside the text (in Edit, not in Split)
  const [cmHost, setCmHost] = useState<HTMLDivElement | null>(null);
  const [cmRoot, setCmRoot] = useState<HTMLElement | null>(null);
  const cmHandle = useRef<CommentHandle | null>(null);
  const readPane = useCallback((el: HTMLDivElement | null) => {
    readRef.current = el;
    setMapPane(el);
  }, []);
  const editRef = useRef<HTMLDivElement | null>(null);
  const editPane = useCallback((el: HTMLDivElement | null) => {
    editRef.current = el;
    setCmHost(el);
    setMapPane(el);
  }, []);
  const hasReview = useReviewShown(item);
  const showMap = !narrow && mode !== 'source';
  // the comment column keeps clear of the bars (not of the pinned list, which has its own column)
  const barsRoom = showMap && headCount > 1 && !pinOutline ? 16 : 0;
  useLayoutEffect(() => setCmRoot(textOnly ? (cmHost?.querySelector<HTMLElement>('.rt') ?? null) : null));
  // "where you left off" follows the pane the minimap follows (not the Markdown source)
  const [loRoot, setLoRoot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setLoRoot(mapPane?.querySelector<HTMLElement>(mode === 'edit' ? '.rt' : '.note-md') ?? null));
  const changeMode = (m: Mode) => {
    setMode(m);
    setUi(`note.mode.${item.id}`, m);
  };
  // ⌘K "Split view" / "Close the preview": for the page in front, in the window in use
  useEffect(() => {
    const on = (e: Event) => {
      const el = viewRef.current;
      if (plain || !active || !el || !onScreen(el) || !inFocusedWindow(el)) return;
      e.preventDefault();
      if ((e as CustomEvent<string>).detail === 'preview') changeMode(mode === 'split' ? 'source' : 'split');
      else changeMode(mode === 'edit' ? 'split' : 'edit');
    };
    window.addEventListener(NOTE_VIEW_EVENT, on);
    return () => window.removeEventListener(NOTE_VIEW_EVENT, on);
  });

  const jump = (slug: string) => {
    const rt = editRef.current?.querySelector<HTMLElement>('.rt');
    if (rt) {
      // the editor's headings carry no ids (its DOM is the saved text): same order as in the Markdown
      const at = headingsOf(body).findIndex((h) => h.slug === slug);
      const el = at < 0 ? undefined : [...rt.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('pre, .g-bar, [data-find-skip]'))[at];
      if (!el) return false;
      jumpTo(el);
      // flash the heading and the text up to the next one, painted over the text instead of put into it
      const r = document.createRange();
      r.setStartBefore(el);
      let last: Element = el;
      while (!plain && last.nextElementSibling && !/^H[1-6]$/.test(last.nextElementSibling.tagName)) last = last.nextElementSibling;
      r.setEndAfter(last);
      flashRange(r);
      return true;
    }
    const el = readRef.current?.querySelector<HTMLElement>(`#h-${CSS.escape(slug)}`);
    if (!el) return false;
    jumpTo(el);
    return true;
  };
  /** scroll to a heading; in the preview also flash its section (the editor's DOM is the saved text, so no classes there) */
  const jumpTo = (el: HTMLElement) => {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (el.isContentEditable || el.closest('[contenteditable="true"]')) return;
    // flash the heading and the text up to the next heading
    const els: HTMLElement[] = [el];
    let n = el.nextElementSibling as HTMLElement | null;
    while (n && !/^H[1-6]$/.test(n.tagName)) {
      els.push(n);
      n = n.nextElementSibling as HTMLElement | null;
    }
    els.forEach((x) => {
      x.classList.remove('flash');
      void x.offsetWidth;
      x.classList.add('flash');
    });
  };

  // open at a section (card source)
  useEffect(() => {
    if (!anchor || /^p\d+$/.test(anchor)) return;
    if (mode === 'source') setMode('split');
    const t = window.setTimeout(() => jump(anchor), 80);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, anchor]);

  // edits made from the keyboard go through execCommand('insertText') so the textarea's own undo (⌘Z) keeps them
  const typeInto = (ta: HTMLTextAreaElement, from: number, to: number, text: string, selFrom: number, selTo: number) => {
    ta.focus();
    ta.setSelectionRange(from, to);
    if (!document.execCommand('insertText', false, text)) {
      // very old engines: fall back to a plain change (not undoable)
      const v = ta.value;
      setContent(v.slice(0, from) + text + v.slice(to));
    }
    requestAnimationFrame(() => ta.setSelectionRange(selFrom, selTo));
  };
  const typeTimestamp = (ta: HTMLTextAreaElement) => {
    const cur = currentVideo();
    if (!cur) return void toast('Play the video first, then add the moment you are at');
    const text = `${timeMd(cur.video, cur.t)} `;
    typeInto(ta, ta.selectionEnd, ta.selectionEnd, text, ta.selectionEnd + text.length, ta.selectionEnd + text.length);
  };
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaGone = () => {
    if (taRef.current) clearActiveEditor(taRef.current);
    taRef.current = null;
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const { selectionStart: s, selectionEnd: en, value: v } = ta;
    if (e.key === 'Tab') {
      e.preventDefault();
      typeInto(ta, s, en, '  ', s + 2, s + 2);
    }
    if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      return typeTimestamp(ta);
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
      // ⌘E: wrap the selection in ==highlight==, or remove the highlight around it
      e.preventDefault();
      const m = /==(\{\w+\})?$/.exec(v.slice(0, s));
      if (m && v.slice(en, en + 2) === '==') {
        typeInto(ta, s - m[0].length, en + 2, v.slice(s, en), s - m[0].length, en - m[0].length);
      } else if (/^==(\{\w+\})?[\s\S]*==$/.test(v.slice(s, en))) {
        const inner = v.slice(s, en).replace(/^==(\{\w+\})?/, '').slice(0, -2);
        typeInto(ta, s, en, inner, s, s + inner.length);
      } else {
        typeInto(ta, s, en, '==' + v.slice(s, en) + '==', s + 2, en + 2);
      }
    }
  };

  return (
    <div ref={viewRef} data-ask-item={item.id} className={`note-view mode-${mode} ${narrow ? 'narrow' : ''} ${tw.className}`} style={tw.style}>
      {tw.menu}
        {!plain && <ViewBar
          kind="note"
          leadId="view"
          mark={review.mark}
          lead={
            <button
              className="note-view-switch"
              role="switch"
              aria-checked={!textOnly}
              aria-label="Split view"
              title={textOnly ? "Split: show the page's Markdown with a preview beside it" : 'Back to editing the page as text'}
              onClick={() => changeMode(textOnly ? 'split' : 'edit')}
            >
              <span>View</span>
              <span className={`switch ${textOnly ? '' : 'on'}`} aria-hidden="true" />
            </button>
          }
          items={[
            {
              id: 'sheet',
              node: !textOnly && (
                <button className={`tb-btn ${sheet ? 'on' : ''}`} title={`Markdown cheat sheet (hold ${MOD}/)`} aria-label="Markdown cheat sheet" onClick={() => setSheet(!sheet)}>
                  ?
                </button>
              ),
            },
            { id: 'bin', node: extra },
            { id: 'ask', node: <AskButton target={{ kind: 'item', id: item.id }} label="Ask Claude about this page" /> },
            { id: 'comments', node: <CommentsToggle item={item} /> },
            { id: 'history', node: <HistoryToggle /> },
            {
              id: 'wide',
              node: !narrow && textOnly && (
                <button className={`tb-btn ${tw.changed ? 'on' : ''}`} {...tw.button}>
                  <span aria-hidden="true">↔</span>
                </button>
              ),
            },
            {
              id: 'review',
              node: hasReview && <ReviewChip item={item} />,
            },
            {
              id: 'outline',
              node: showMap && headCount > 1 && (
                <button
                  className={`tb-btn ${pinOutline ? 'on' : ''}`}
                  title={pinOutline ? 'On this page: always open (click to show it on hover only)' : 'On this page: opens on hover (click to keep it open)'}
                  aria-label="Keep On this page open"
                  aria-pressed={pinOutline}
                  onClick={() => glideOutline(mapPane, () => setUi('note.outlinePin', pinOutline ? '0' : '1'))}
                >
                  <Icon name="outline" size={16} />
                </button>
              ),
            },
            ...docButtons,
          ]}
        />}
      <AskRow target={{ kind: 'item', id: item.id }} />
      <div className="note-body" ref={bodyRef} style={mode === 'split' ? ({ '--split': split } as React.CSSProperties) : undefined}>
        {(textOnly || mode === 'split') && <DocScroll key={mode} pane=".note-read" />}
        {textOnly && (
          <div className="note-read note-rich" ref={editPane}>
            {!plain && <div className="note-head">
              <p className="crumb">{folder ? folder.name : item.space === 'pages' ? 'Pages' : 'Library'} /</p>
              <input ref={titleRef(item.id)} className="note-title" value={item.title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} aria-label="Page title" />
              <DocPlace item={item} />
            </div>}
            <RichEditor key={item.id} followLinks foldId={item.id} value={body} onChange={setBody} pages={pages} selfId={item.id} onImage={storeImage} onWiki={(t) => onWiki(t, item.id)} onComment={() => cmHandle.current?.start()} onAsk={() => askAboutSelection({ itemId: item.id, cm: cmHandle.current?.anchor() ?? undefined })} />
            {leftOff && <Backlinks item={item} />}
            <TextComments item={item} root={cmRoot} host={cmHost} pill={false} handle={cmHandle} bars={barsRoom} />
          </div>
        )}
        {!textOnly && (
          <div className="note-edit">
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={onKey}
              onPaste={(e) => {
                // a video's link alone on an empty line becomes the video
                const ta = e.currentTarget;
                const link = e.clipboardData.getData('text/plain').trim();
                const { selectionStart: s, selectionEnd: en, value: v } = ta;
                if (s !== en || (s > 0 && v[s - 1] !== '\n') || (en < v.length && v[en] !== '\n') || !parseVideo(link)) return;
                e.preventDefault();
                const text = `![Video](${link})`;
                typeInto(ta, s, en, text, s + text.length, s + text.length);
              }}
              onFocus={(e) => {
                const ta = e.currentTarget;
                setActiveEditor(ta, (c) => {
                  const { selectionStart: s, selectionEnd: en, value: v } = ta;
                  const sel = v.slice(s, en);
                  if (c === 'math-inline') typeInto(ta, s, en, `$${sel || 'x'}$`, s + 1, s + 1 + (sel || 'x').length);
                  else if (c === 'math-block') typeInto(ta, s, en, `\n$$\n${sel || 'x'}\n$$\n`, s + 4, s + 4 + (sel || 'x').length);
                  else if (c === 'undo' || c === 'redo') (ta.focus(), document.execCommand(c));
                  else if (c === 'code-lang') return;
                  else if (c === 'gallery') typeInto(ta, s, en, `\n::: gallery m\n![Header](image url) Caption\n:::\n`, s + 17, s + 23);
                  else if (c === 'video') typeInto(ta, s, en, '\n![Video](YouTube or Vimeo link)\n', s + 10, s + 31);
                  else if (c === 'embed') typeInto(ta, s, en, '\n![[Title of a document]]\n', s + 4, s + 23);
                  else if (c === 'video-time') typeTimestamp(ta);
                  else if (c === 'mermaid') typeInto(ta, en, en, `\n${diagramMd(EXAMPLES[0].src)}\n`, en + 12, en + 12 + EXAMPLES[0].src.length);
                  else if (c === 'linegen') typeInto(ta, en, en, '\n```linegen\n```\n', en + 16, en + 16);
                  else if (c === 'highlight') typeInto(ta, s, en, `==${sel}==`, s + 2, en + 2);
                });
              }}
              ref={(ta) => {
                if (!ta) textareaGone();
                else taRef.current = ta;
              }} spellCheck placeholder={`Write in Markdown…  hold ${MOD}/ for the cheat sheet`} />
            {mode === 'source' && (
              <button className="note-preview-open" title="Show the preview beside the Markdown" onClick={() => changeMode('split')}>
                <Icon name="columns" size={14} /> Preview
              </button>
            )}
          </div>
        )}
        {(held || (sheet && !textOnly)) && <Cheatsheet text={textOnly} onClose={sheet ? () => setSheet(false) : undefined} />}
        {mode === 'split' && <div className="note-split" role="separator" aria-orientation="vertical" aria-label="Drag to resize" onPointerDown={dragSplit} onDoubleClick={() => (setSplit(0.5), setUi('note.split', '0.5'))} />}
        {mode === 'split' && (
          <div
            className="note-read"
            ref={readPane}
          >
            <button className="note-preview-x" title="Close the preview (only the Markdown stays)" aria-label="Close the preview" onClick={() => changeMode('source')}>
              ×
            </button>
            <div className="note-head">
              <p className="crumb">{folder ? folder.name : item.space === 'pages' ? 'Pages' : 'Library'} /</p>
              <input ref={titleRef(item.id)} className="note-title" value={item.title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} aria-label="Page title" />
              <DocPlace item={item} />
            </div>
            <ReadFolds id={item.id}>
              <Md className="note-md" src={stripTitle(content, item.title)} onWiki={(t) => onWiki(t, item.id)} />
            </ReadFolds>
            {leftOff && <Backlinks item={item} />}
          </div>
        )}
        {showMap && <PageMinimap key={`map-${mode}`} scroller={mapPane} rootSel={mode === 'edit' ? '.rt' : '.note-md'} pinned={pinOutline} onJump={jumpTo} onCount={setHeadCount} />}
        {ui['comments.side'] === '1' && !narrow && <CommentSidebar item={item} />}
        {leftOff && <LeftOff item={item} pane={mapPane} mode={{ kind: 'text', root: loRoot }} active={active} landed={!!anchor} />}
      </div>
    </div>
  );
}

/** the page title is shown in the header — drop a first "# Title" line that repeats it */
function stripTitle(md: string, title: string) {
  const m = /^\s*#\s+(.+)\n/.exec(md);
  if (m && m[1].trim().toLowerCase() === title.trim().toLowerCase()) return md.slice(m[0].length);
  return md;
}

/** the rendered page with fold arrows next to its headings */
function ReadFolds({ id, children }: { id: string; children: React.ReactNode }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setRoot(box?.querySelector<HTMLElement>('.note-md') ?? null));
  return (
    <div className="hf-host" ref={setBox}>
      {children}
      <VideoLayer root={root} />
      <EmbedLayer root={root} self={id} />
      <HeadingFolds root={root} id={id} />
    </div>
  );
}
