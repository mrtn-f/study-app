/*
 * A page (Markdown note): Read, Edit or Split view, an outline of its headings, [[links]] to other pages, math and
 * ==highlights==. Card source links open it scrolled to a heading (anchor = heading slug) and flash that section.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Item } from '../types';
import { useStore, useUi } from '../store';
import { headingsOf, todayKey } from '../lib/ids';
import { Md } from '../components/CardView';
import { Icon } from '../components/Icon';
import { RichEditor } from '../components/RichEditor';
import { HeadingFolds } from '../components/HeadingFolds';
import { Cheatsheet, useHeldCheatsheet } from '../components/Cheatsheet';
import { MOD } from '../components/Search';
import { clearActiveEditor, NOTE_WIDE_EVENT, setActiveEditor } from '../lib/editorBus';
import { storeImage } from '../lib/notes';
import { PageMinimap } from '../components/PageMinimap';
import { ToolBar } from '../components/ToolBox';
import { CommentSidebar, CommentsToggle, HistoryToggle, TextComments, type CommentHandle } from '../components/Comments';
import { AskButton, AskRow, askAboutSelection } from '../components/AskClaude';
import { LeftOff } from '../components/LeftOff';

type Mode = 'read' | 'edit' | 'split';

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
  defaultMode,
  active = true,
  leftOff = true,
}: {
  /** the tab is in front (WindowManager); leaving it saves where you left off */
  active?: boolean;
  /** draw and save "where you left off" (off for side peeks such as a card's source) */
  leftOff?: boolean;
  /** more toolbar buttons (Pages: pin, temporary, copy, delete) */
  extra?: ReactNode;
  defaultMode?: Mode;
  item: Item;
  anchor?: string;
  nonce?: number;
  onWiki: (target: string, fromItemId: string) => void;
  narrow?: boolean;
}) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const [mode, setMode] = useState<Mode>(() => (ui[`note.mode.${item.id}`] as Mode) || defaultMode || (item.content && item.content.length > 40 ? 'read' : 'edit'));
  const readRef = useRef<HTMLDivElement | null>(null);
  // "On this page": bars on the right that open on hover, or (pinned) the heading list always open
  const pinOutline = ui['note.outlinePin'] === '1';
  const content = item.content ?? '';
  // the pane the minimap follows (read pane in Read / Split, the editor's pane in Text), and its heading count
  const [mapPane, setMapPane] = useState<HTMLDivElement | null>(null);
  const [headCount, setHeadCount] = useState(0);
  const folder = data.folders.find((f) => f.id === item.folderId);
  const linkedDecks = data.decks.filter((d) => d.sourceItemId === item.id || data.cards.some((c) => c.deckId === d.id && c.source?.itemId === item.id));

  const setContent = (v: string) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, content: v, updatedAt: Date.now() } : i)) }));
  const toggleWide = () => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, wide: !i.wide || undefined } : i)) }));
  const viewRef = useRef<HTMLDivElement>(null);
  // ⌘K "Full width": the event comes from this page's editor
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const on = () => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, wide: !i.wide || undefined } : i)) }));
    el.addEventListener(NOTE_WIDE_EVENT, on);
    return () => el.removeEventListener(NOTE_WIDE_EVENT, on);
  }, [item.id, update]);
  const setTitle = (v: string) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, title: v, updatedAt: Date.now() } : i)) }));
  // Edit shows the page as text you edit directly (rich) or as its Markdown source
  const editor = ui['note.editor'] === 'markdown' ? 'markdown' : 'text';
  const pages = useMemo(
    () => data.items.filter((i) => i.kind === 'note' && i.id !== item.id).map((i) => ({ title: i.title, headings: headingsOf(i.content ?? '').filter((h) => h.level > 1).map((h) => h.text) })),
    [data.items, item.id],
  );
  const titleLine = /^\s*#\s+(.+)\n/.exec(content);
  const hasTitleLine = !!titleLine && titleLine[1].trim().toLowerCase() === item.title.trim().toLowerCase();
  const body = hasTitleLine ? content.slice(titleLine![0].length).replace(/^\n+/, '') : content;
  const setBody = (md: string) => setContent(hasTitleLine ? `${titleLine![0]}\n${md}` : md);
  // editing (Text, Markdown or Split): hold ⌘/ for the cheat sheet, or pin it open with "?"
  const sourceShown = mode !== 'read';
  // Edit as text (not Markdown): no cheat sheet button, the Markdown syntax isn't what is being written
  const textOnly = mode === 'edit' && editor === 'text';
  const held = useHeldCheatsheet(sourceShown);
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
  // comments beside the text (read view and the Text editor; not in Split or Markdown)
  const [cmHost, setCmHost] = useState<HTMLDivElement | null>(null);
  const [cmRoot, setCmRoot] = useState<HTMLElement | null>(null);
  const cmHandle = useRef<CommentHandle | null>(null);
  const readPane = useCallback(
    (el: HTMLDivElement | null) => {
      readRef.current = el;
      setMapPane(el);
      if (mode === 'read') setCmHost(el);
    },
    [mode],
  );
  const editPane = useCallback((el: HTMLDivElement | null) => {
    setCmHost(el);
    setMapPane(el);
  }, []);
  const showMap = !narrow && !(mode === 'edit' && editor === 'markdown');
  // the comment column keeps clear of the bars (not of the pinned list, which has its own column)
  const barsRoom = showMap && headCount > 1 && !pinOutline ? 16 : 0;
  const commentable = mode === 'read' || (mode === 'edit' && editor === 'text');
  useLayoutEffect(() => setCmRoot(commentable ? (cmHost?.querySelector<HTMLElement>(mode === 'edit' ? '.rt' : '.note-md') ?? null) : null));
  // "where you left off" follows the pane the minimap follows (not the Markdown source)
  const [loRoot, setLoRoot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setLoRoot(mapPane?.querySelector<HTMLElement>(mode === 'edit' ? '.rt' : '.note-md') ?? null));
  const changeMode = (m: Mode) => {
    setMode(m);
    setUi(`note.mode.${item.id}`, m);
  };

  const jump = (slug: string) => {
    const el = readRef.current?.querySelector<HTMLElement>(`#h-${CSS.escape(slug)}`);
    if (!el) return false;
    jumpTo(el);
    return true;
  };
  /** scroll to a heading; in Read also flash its section (the editor's DOM is the saved text, so no classes there) */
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
    if (mode === 'edit') setMode('read');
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
    <div ref={viewRef} data-ask-item={item.id} className={`note-view mode-${mode} ${narrow ? 'narrow' : ''} ${item.wide ? 'wide' : ''}`}>
      <div className="view-toolbar">
        <div className="tb-group seg">
          {(['read', 'edit', 'split'] as Mode[]).map((m) => (
            <button key={m} className={`tb-seg ${mode === m ? 'on' : ''}`} onClick={() => changeMode(m)}>
              {m === 'read' ? 'Read' : m === 'edit' ? 'Edit' : 'Split'}
            </button>
          ))}
        </div>
        {mode === 'edit' && (
          <div className="tb-group seg small" title="Edit the page as text, or its Markdown source">
            <button className={`tb-seg ${editor === 'text' ? 'on' : ''}`} onClick={() => setUi('note.editor', 'text')}>
              Text
            </button>
            <button className={`tb-seg ${editor === 'markdown' ? 'on' : ''}`} onClick={() => setUi('note.editor', 'markdown')}>
              Markdown
            </button>
          </div>
        )}
        <ToolBar
          kind="note"
          items={[
            {
              id: 'sheet',
              node: sourceShown && !textOnly && (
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
              node: !narrow && (
                <button className={`tb-btn ${item.wide ? 'on' : ''}`} title={item.wide ? 'Centred page' : 'Full width'} aria-label="Full width" aria-pressed={!!item.wide} onClick={toggleWide}>
                  <span aria-hidden="true">↔</span>
                </button>
              ),
            },
            {
              id: 'review',
              node: (
                <button
                  className={`tb-chip ${item.reviewDue ? 'on' : ''}`}
                  title="Shows in Up next on the start page"
                  onClick={() => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, reviewDue: i.reviewDue ? undefined : todayKey() } : i)) }))}
                >
                  <Icon name="check" size={14} /> {item.reviewDue ? 'Marked for review' : 'Mark for review'}
                </button>
              ),
            },
            {
              id: 'outline',
              node: showMap && headCount > 1 && (
                <button
                  className={`tb-btn ${pinOutline ? 'on' : ''}`}
                  title={pinOutline ? 'On this page: always open (click to show it on hover only)' : 'On this page: opens on hover (click to keep it open)'}
                  aria-label="Keep On this page open"
                  aria-pressed={pinOutline}
                  onClick={() => setUi('note.outlinePin', pinOutline ? '0' : '1')}
                >
                  <Icon name="menu" size={16} />
                </button>
              ),
            },
          ]}
        />
      </div>
      <AskRow target={{ kind: 'item', id: item.id }} />
      <div className="note-body" ref={bodyRef} style={mode === 'split' ? ({ '--split': split } as React.CSSProperties) : undefined}>
        {mode === 'edit' && editor === 'text' && (
          <div className="note-read note-rich" ref={editPane}>
            <div className="note-head">
              <p className="crumb">{folder ? folder.name : item.space === 'pages' ? 'Pages' : 'Library'} /</p>
              <input ref={titleRef(item.id)} className="note-title" value={item.title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} aria-label="Page title" />
            </div>
            <RichEditor key={item.id} foldId={item.id} value={body} onChange={setBody} pages={pages} onImage={storeImage} onWiki={(t) => onWiki(t, item.id)} onComment={() => cmHandle.current?.start()} onAsk={() => askAboutSelection({ itemId: item.id, cm: cmHandle.current?.anchor() ?? undefined })} />
            <TextComments item={item} root={cmRoot} host={cmHost} pill={false} handle={cmHandle} bars={barsRoom} />
          </div>
        )}
        {((mode === 'edit' && editor === 'markdown') || mode === 'split') && (
          <div className="note-edit">
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={onKey}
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
                  else if (c === 'linegen') typeInto(ta, en, en, '\n```linegen\n```\n', en + 16, en + 16);
                  else if (c === 'highlight') typeInto(ta, s, en, `==${sel}==`, s + 2, en + 2);
                });
              }}
              ref={(ta) => {
                if (!ta) textareaGone();
                else taRef.current = ta;
              }} spellCheck placeholder={`Write in Markdown…  hold ${MOD}/ for the cheat sheet`} />
          </div>
        )}
        {sourceShown && (held || (sheet && !textOnly)) && <Cheatsheet text={textOnly} onClose={sheet ? () => setSheet(false) : undefined} />}
        {mode === 'split' && <div className="note-split" role="separator" aria-orientation="vertical" aria-label="Drag to resize" onPointerDown={dragSplit} onDoubleClick={() => (setSplit(0.5), setUi('note.split', '0.5'))} />}
        {(mode === 'read' || mode === 'split') && (
          <div
            className="note-read"
            ref={readPane}
          >
            <div className="note-head">
              <p className="crumb">{folder ? folder.name : item.space === 'pages' ? 'Pages' : 'Library'} /</p>
              <input ref={titleRef(item.id)} className="note-title" value={item.title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} aria-label="Page title" />
              {linkedDecks.length > 0 && (
                <div className="chips">
                  {linkedDecks.map((d) => (
                    <span key={d.id} className="chip">
                      <Icon name="cards" size={13} /> {d.title}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <ReadFolds id={item.id}>
              <Md className="note-md" src={stripTitle(content, item.title)} onWiki={(t) => onWiki(t, item.id)} />
            </ReadFolds>
            {mode === 'read' && <TextComments item={item} root={cmRoot} host={cmHost} handle={cmHandle} bars={barsRoom} />}
          </div>
        )}
        {showMap && <PageMinimap key={mode} scroller={mapPane} rootSel={mode === 'edit' ? '.rt' : '.note-md'} pinned={pinOutline} onJump={jumpTo} onCount={setHeadCount} />}
        {ui['comments.side'] === '1' && !narrow && <CommentSidebar item={item} />}
        {leftOff && <LeftOff item={item} pane={mapPane} mode={{ kind: 'text', root: loRoot }} active={active} />}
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
      <HeadingFolds root={root} id={id} />
    </div>
  );
}
