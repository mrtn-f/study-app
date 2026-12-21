/*
 * Ask Claude: a small square Claude button on flashcards, quiz questions, documents and selected words.
 *
 *   AskButton     the square button (top right of a card, in a document's top bar) → opens the question prompt
 *   AskHost       mounted once in App: the prompt (question + "also give the lecture / document" checkbox, default off),
 *                 then the answer bubble below it (bouncing dots + changing words while Claude works, then the answer
 *                 typed in quickly while the bubble grows). The bookmark top right of the bubble saves the question
 *                 and answer, as it is or as Claude's shorter summary (lib/asks.ts → Card.asks / QuizQuestion.asks /
 *                 Item.asks).
 *   AskAround     saved questions as small boxes left and right of a flashcard (below it when narrow)
 *   AskRow        saved questions as a row of boxes below a document's top bar
 *   askAboutSelection()  the selection menus (Text editor, read view, PDF) and ⌘K: the selected words always go along,
 *                 the whole document only with the checkbox. A document root says which item it is: [data-ask-item].
 *
 * Requests go to POST /api/claude/ask and /api/claude/ask/summary (server/claude.ts); the demo build answers itself.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AskNote, Card, Dataset, Item, NoteComment, QuizQuestion } from '../types';
import { addComment, patchComment, SHOW_KEY as COMMENTS_SHOW } from '../lib/comments';
import { useStore } from '../store';
import { api } from '../lib/api';
import { uid } from '../lib/ids';
import { renderMarkdown } from '../lib/markdown';
import { asksOf, cardText, removeAsk, saveAsk, type AskTarget } from '../lib/asks';
import { readDocs } from '../lib/quizJobs';
import { pictureData } from '../lib/pictureData';
import { toast } from './Toast';
import { Md } from './CardView';
import '../styles/ask.css';

/* ------------------------------------------------------------------ the Claude mark */

/** the Ask Claude icon: a rounded square open at its top right corner with two four-pointed sparkles */
export function ClaudeMark({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg className="claude-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M12.3 3.6H8.1A4.5 4.5 0 0 0 3.6 8.1v7.8a4.5 4.5 0 0 0 4.5 4.5h7.8a4.5 4.5 0 0 0 4.5-4.5v-3.6" fill="none" stroke={color} strokeWidth={2.1} strokeLinecap="round" />
      <path d="M15.2 3.4Q15.8 8.3 20.6 8.9Q15.8 9.5 15.2 14.4Q14.6 9.5 9.8 8.9Q14.6 8.3 15.2 3.4Z M8.7 11.2Q9.1 13.9 11.8 14.3Q9.1 14.7 8.7 17.4Q8.3 14.7 5.6 14.3Q8.3 13.9 8.7 11.2Z" fill={color} />
    </svg>
  );
}

/* ------------------------------------------------------------------ opening */

export interface AskOpen {
  target: AskTarget;
  /** where the prompt opens (the button or the selection) */
  anchor: DOMRect;
  /** the card as it is shown (a quiz turns question cards into MC) — context for Claude */
  card?: Card | QuizQuestion;
  /** the selected words: always sent */
  quote?: string;
  page?: number;
  /** where a comment on the selected words sits (notes: quote + prefix; PDFs: page + rects): a saved answer becomes a
   *  comment there, marked as a question to Claude (NoteComment.ai) */
  cm?: AskAnchor;
  /** a picture in a note / page (picture menus, PictureMenu.tsx): sent to Claude as an image */
  image?: { src: string; name?: string };
}

export interface AskAnchor {
  quote: string;
  prefix?: string;
  /** a picture instead of words (NoteComment.pic / picN) */
  pic?: string;
  picN?: number;
  page?: number;
  rects?: [number, number, number, number][];
}

let show: ((o: AskOpen) => void) | null = null;
export function openAsk(o: AskOpen) {
  if (!show) return toast('Ask Claude is not available here');
  show(o);
}

/** what ⌘K "Ask Claude" opens: the card / document whose button is on screen and was used or shown last */
let askable: { el: HTMLElement; open: () => void } | null = null;
/** the last words selected in a document ([data-ask-item]); ⌘K takes the focus (and the selection) away */
let lastSel: { text: string; itemId: string; rect: DOMRect; page?: number; at: number; alive: () => boolean } | null = null;

function itemOfNode(n: Node | null): string | undefined {
  const el = n && (n.nodeType === 1 ? (n as Element) : n.parentElement);
  return el?.closest('[data-ask-item]')?.getAttribute('data-ask-item') ?? undefined;
}

/** asks about the selected words (or `over`, e.g. the PDF's own selection); false when nothing is selected */
export function askAboutSelection(over?: { text?: string; rect?: DOMRect; page?: number; itemId?: string; cm?: AskAnchor }): boolean {
  const s = window.getSelection();
  const r = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
  let text = over?.text ?? r?.toString() ?? '';
  let itemId = over?.itemId ?? (r ? itemOfNode(r.commonAncestorContainer) : undefined);
  let rect = over?.rect ?? r?.getBoundingClientRect();
  let page = over?.page;
  let cm = over?.cm;
  if ((!text.trim() || !itemId) && lastSel?.alive() && Date.now() - lastSel.at < 5 * 60_000) {
    ({ text, itemId, rect, page } = lastSel);
    cm = undefined;
  }
  if (!text.trim() || !itemId || !rect) return false;
  openAsk({ target: { kind: 'item', id: itemId }, anchor: rect, quote: text.trim().slice(0, 12_000), page, cm });
  return true;
}

/** ⌘K "Ask Claude…": the selection if there is one, else the card or document on screen */
export function askFromContext(): boolean {
  if (lastSel?.alive() && Date.now() - lastSel.at < 60_000 && askAboutSelection()) return true;
  if (askable?.el.isConnected) {
    const a = askable;
    window.setTimeout(() => a.open(), 40);
    return true;
  }
  return false;
}
export const canAsk = () => !!askable?.el.isConnected || !!lastSel?.alive();

/* ------------------------------------------------------------------ the button */

export function AskButton({
  target,
  card,
  className = '',
  label = 'Ask Claude',
  page,
}: {
  target: AskTarget;
  card?: Card | QuizQuestion;
  /** PDF: the page on screen (Claude is told) */
  page?: number;
  className?: string;
  label?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const open = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // on a card the prompt opens below the card, so the question stays readable
    const b = el.getBoundingClientRect();
    const c = el.closest('.card-view')?.getBoundingClientRect();
    openAsk({ target, card, page, anchor: c ? new DOMRect(b.left, b.top, b.width, c.bottom - b.top) : b });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(target), card, page]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    askable = { el, open };
    return () => {
      if (askable?.el === el) askable = null;
    };
  }, [open]);
  return (
    <button
      ref={ref}
      className={`ask-btn ${className}`}
      title={`${label}\nAsk a question with this as context`}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        if (ref.current) askable = { el: ref.current, open };
        open();
      }}
    >
      <ClaudeMark size={16} />
    </button>
  );
}

/* ------------------------------------------------------------------ context for Claude */

interface Ctx {
  about: 'card' | 'quiz' | 'document' | 'selection' | 'image';
  /** what the prompt says it is about */
  title: string;
  card?: Card | QuizQuestion;
  /** the document asked about (always sent) */
  doc?: Item;
  /** offered with the checkbox: the lecture of a card, the document of a selection */
  extra: Item[];
  extraLabel?: string;
}

const readable = (i: Item | undefined): i is Item => !!i && (i.kind === 'note' || i.kind === 'pdf');

function contextOf(d: Dataset, o: AskOpen): Ctx {
  const t = o.target;
  if (t.kind === 'card') {
    const c = o.card ?? d.cards.find((x) => x.id === t.id);
    const deck = d.decks.find((k) => k.id === (c as Card | undefined)?.deckId);
    const lec = d.items.find((i) => i.id === (c?.source?.itemId ?? deck?.sourceItemId));
    return { about: 'card', title: 'this card', card: c, extra: readable(lec) ? [lec] : [], extraLabel: readable(lec) ? `the lecture (${lec.title})` : undefined };
  }
  if (t.kind === 'quiz') {
    const set = d.quizSets.find((z) => z.id === t.quizId);
    const q = o.card ?? set?.questions.find((x) => x.id === t.id);
    const own = d.items.find((i) => i.id === q?.source?.itemId);
    const docs = (readable(own) ? [own] : (set?.sourceItemIds ?? []).map((id) => d.items.find((i) => i.id === id))).filter(readable).slice(0, 6);
    return {
      about: 'quiz',
      title: 'this question',
      card: q,
      extra: docs,
      extraLabel: docs.length === 1 ? `the lecture (${docs[0].title})` : docs.length ? `the quiz’s ${docs.length} documents` : undefined,
    };
  }
  const item = d.items.find((i) => i.id === t.id);
  if (o.image) return { about: 'image', title: 'this picture', extra: readable(item) ? [item] : [], extraLabel: readable(item) ? `the whole document (${item.title})` : undefined };
  if (o.quote) return { about: 'selection', title: 'the selected words', extra: readable(item) ? [item] : [], extraLabel: readable(item) ? `the whole document (${item.title})` : undefined };
  return { about: 'document', title: item ? `“${item.title}”` : 'this document', doc: readable(item) ? item : undefined, extra: [] };
}

/* ------------------------------------------------------------------ the host: prompt + answer bubble */

type Phase = { k: 'ask' } | { k: 'wait'; q: string } | { k: 'answer'; q: string; a: string; saved?: string; short?: boolean } | { k: 'error'; q: string; msg: string };

const words = (c: Ctx, withExtra: boolean, summary: boolean) =>
  summary
    ? ['Reading the answer', 'Keeping the key facts', 'Shortening', 'Tidying up', 'Saving']
    : [
        'Reading your question',
        c.about === 'card' ? 'Looking at the card' : c.about === 'quiz' ? 'Looking at the question' : c.about === 'selection' ? 'Reading the selection' : c.about === 'image' ? 'Looking at the picture' : 'Reading the document',
        ...(withExtra ? [c.about === 'selection' || c.about === 'image' ? 'Reading the document' : 'Reading the lecture'] : []),
        'Thinking',
        'Processing',
        'Connecting the ideas',
        'Writing the answer',
        'Replying',
        'Almost there',
      ];

export function AskHost() {
  const { data, update } = useStore();
  const [o, setO] = useState<AskOpen | null>(null);
  const [q, setQ] = useState('');
  const [withExtra, setWithExtra] = useState(false);
  const [phase, setPhase] = useState<Phase>({ k: 'ask' });
  const [summarising, setSummarising] = useState(false);
  const [menu, setMenu] = useState(false);
  const run = useRef(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    show = (x) => {
      run.current++;
      setO(x);
      setQ('');
      setWithExtra(false);
      setPhase({ k: 'ask' });
      setMenu(false);
      setSummarising(false);
    };
    return () => {
      show = null;
    };
  }, []);

  // remember the last words selected in a document (⌘K takes the selection away)
  useEffect(() => {
    const f = () => {
      const s = window.getSelection();
      if (!s?.rangeCount || s.isCollapsed) return;
      const r = s.getRangeAt(0);
      const itemId = itemOfNode(r.commonAncestorContainer);
      const text = r.toString();
      if (!itemId || !text.trim()) return;
      const host = (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as Element) : r.commonAncestorContainer.parentElement)!;
      lastSel = { text, itemId, rect: r.getBoundingClientRect(), at: Date.now(), alive: () => host.isConnected };
    };
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, []);

  useLayoutEffect(() => {
    if (o && phase.k === 'ask') taRef.current?.focus();
  }, [o, phase.k]);

  const close = useCallback(() => {
    run.current++;
    setO(null);
  }, []);
  useEffect(() => {
    if (!o) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (menu) setMenu(false);
        else close();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [o, menu, close]);

  const ctx = useMemo(() => (o ? contextOf(data, o) : null), [o, data]);

  const send = async () => {
    if (!o || !ctx || !q.trim()) return;
    const question = q.trim();
    const my = ++run.current;
    setPhase({ k: 'wait', q: question });
    setMenu(false);
    try {
      const docs = await readDocs([...(ctx.doc ? [ctx.doc] : []), ...(withExtra ? ctx.extra : [])], 150_000);
      const image = o.image ? await pictureData(o.image.src) : undefined;
      const r = await api<{ answer: string }>('/api/claude/ask', {
        method: 'POST',
        json: {
          question,
          about: ctx.about,
          card: ctx.card ? cardText(ctx.card) : undefined,
          selection: o.quote,
          page: o.page,
          image: image && { ...image, name: o.image?.name ?? '' },
          docs: docs.filter((x) => x.text.trim()),
        },
      });
      if (run.current === my) setPhase({ k: 'answer', q: question, a: r.answer });
    } catch (e) {
      if (run.current === my) setPhase({ k: 'error', q: question, msg: (e as Error).message });
    }
  };

  const save = (short?: { q: string; a: string }) => {
    if (!o || phase.k !== 'answer') return;
    // selected words in a document: the answer becomes a comment on them, marked as a question to Claude
    if (o.target.kind === 'item' && o.cm) {
      const itemId = o.target.id;
      const c: NoteComment = {
        id: phase.saved ?? uid('cm'),
        quote: o.cm.quote,
        ...(o.cm.prefix !== undefined ? { prefix: o.cm.prefix } : {}),
        ...(o.cm.pic ? { pic: o.cm.pic, ...(o.cm.picN ? { picN: o.cm.picN } : {}) } : {}),
        ...(o.cm.page ? { page: o.cm.page, rects: o.cm.rects ?? [] } : {}),
        text: short?.a ?? phase.a,
        ai: { q: short?.q ?? phase.q, ...(short ? { short: true } : {}) },
        createdAt: Date.now(),
      };
      update((d) => {
        const it = d.items.find((i) => i.id === itemId);
        const had = it?.comments?.some((x) => x.id === c.id);
        const next = had ? patchComment(d, itemId, c.id, { text: c.text, ai: c.ai, updatedAt: Date.now() }) : addComment(d, itemId, c);
        // comments hidden → show them, so the new one is seen
        return next.settings.ui[COMMENTS_SHOW] === '0' ? { ...next, settings: { ...next.settings, ui: { ...next.settings.ui, [COMMENTS_SHOW]: '1' } } } : next;
      });
      setPhase({ ...phase, saved: c.id, ...(short ? { q: short.q, a: short.a, short: true } : {}) });
      toast(short ? 'Saved the shorter version as a comment' : o.cm.pic ? 'Saved as a comment beside the picture' : 'Saved as a comment on the selected words');
      return;
    }
    const n: AskNote = {
      id: phase.saved ?? uid('ak'),
      q: short?.q ?? phase.q,
      a: short?.a ?? phase.a,
      at: Date.now(),
      ...(o.quote ? { quote: o.quote.slice(0, 600) } : o.image ? { quote: o.image.name ? `Picture “${o.image.name}”` : 'A picture' } : {}),
      ...(o.page ? { page: o.page } : {}),
      ...(short ? { short: true } : {}),
    };
    update((d) => saveAsk(d, o.target, n));
    setPhase({ ...phase, saved: n.id, ...(short ? { q: short.q, a: short.a, short: true } : {}) });
    toast(short ? 'Saved the shorter version' : 'Saved to the ' + (o.target.kind === 'item' ? 'document' : o.target.kind === 'quiz' ? 'question' : 'card'));
  };

  const summarise = async () => {
    if (!o || phase.k !== 'answer') return;
    setMenu(false);
    setSummarising(true);
    const my = run.current;
    try {
      const r = await api<{ question: string; answer: string }>('/api/claude/ask/summary', { method: 'POST', json: { question: phase.q, answer: phase.a } });
      if (run.current === my) save({ q: r.question || phase.q, a: r.answer });
    } catch (e) {
      if (run.current === my) toast(`Couldn’t shorten it: ${(e as Error).message}`);
    } finally {
      if (run.current === my) setSummarising(false);
    }
  };

  const unsave = () => {
    if (!o || phase.k !== 'answer' || !phase.saved) return;
    const id = phase.saved;
    const t = o.target;
    if (t.kind === 'item' && o.cm) update((d) => ({ ...d, items: d.items.map((i) => (i.id === t.id ? { ...i, comments: i.comments?.filter((c) => c.id !== id) } : i)) }));
    else update((d) => removeAsk(d, t, id));
    setPhase({ ...phase, saved: undefined });
    toast('Removed from the saved questions');
  };

  // saved elsewhere meanwhile (the box's ×)
  useEffect(() => {
    if (!o || phase.k !== 'answer' || !phase.saved) return;
    const there =
      o.target.kind === 'item' && o.cm
        ? !!data.items.find((i) => i.id === o.target.id)?.comments?.some((c) => c.id === phase.saved)
        : asksOf(data, o.target).some((n) => n.id === phase.saved);
    if (!there) setPhase({ ...phase, saved: undefined });
  }, [data, o, phase]);

  if (!o || !ctx) return null;

  // placement: below the anchor (above it when it sits low), aligned with the side it is on, inside the window
  const W = Math.min(420, window.innerWidth - 24);
  const a = o.anchor;
  const centre = !!o.quote;
  const left = Math.max(12, Math.min(window.innerWidth - W - 12, centre ? a.left + a.width / 2 - W / 2 : a.right > window.innerWidth / 2 ? a.right - W : a.left));
  const below = a.bottom < window.innerHeight * 0.62;
  const pos: React.CSSProperties = below ? { left, top: a.bottom + 8, width: W, maxHeight: window.innerHeight - a.bottom - 20 } : { left, bottom: window.innerHeight - a.top + 8, width: W, maxHeight: a.top - 20 };

  const busy = phase.k === 'wait';
  return createPortal(
    <div className={`ask-pop ${below ? 'below' : 'above'}`} style={pos} role="dialog" aria-label="Ask Claude" onMouseDown={(e) => e.stopPropagation()}>
      <div className="ask-head">
        <ClaudeMark size={17} />
        <b>Ask Claude</b>
        <span className="ask-about">about {ctx.title}</span>
        <button className="ask-x" onClick={close} aria-label="Close" title="Close  Esc">
          ×
        </button>
      </div>
      {o.image && <img className="ask-pic" src={o.image.src} alt={o.image.name ?? ''} />}
      {o.quote && <blockquote className="ask-quote">{o.quote.length > 240 ? o.quote.slice(0, 240) + '…' : o.quote}</blockquote>}
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={taRef}
          value={q}
          rows={Math.min(5, Math.max(1, q.split('\n').length))}
          placeholder={ctx.about === 'document' ? 'Ask anything about this document…' : ctx.about === 'image' ? 'Ask anything about this picture…' : 'Ask a question…'}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
            e.stopPropagation();
          }}
        />
        <button className="ask-send" type="submit" disabled={!q.trim() || busy} aria-label="Ask" title="Ask  ↵">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 19V5 M6 11l6-6 6 6" />
          </svg>
        </button>
      </form>
      {ctx.extraLabel ? (
        <label className="ask-check">
          <input type="checkbox" checked={withExtra} onChange={(e) => setWithExtra(e.target.checked)} />
          <span>Also give Claude {ctx.extraLabel}</span>
        </label>
      ) : ctx.doc ? (
        <p className="ask-note">Claude reads this document to answer.</p>
      ) : null}

      {phase.k !== 'ask' && (
        <Bubble>
          {phase.k === 'wait' || summarising ? (
            <>
              {phase.k !== 'wait' && <p className="ask-asked">{phase.q}</p>}
              <Waiting words={words(ctx, withExtra, summarising)} />
            </>
          ) : phase.k === 'error' ? (
            <p className="ask-err">{phase.msg}</p>
          ) : (
            <>
              <div className="ask-bm-wrap">
                <button
                  className={`ask-bm ${phase.saved ? 'on' : ''} ${menu ? 'open' : ''}`}
                  onClick={() => (phase.saved ? unsave() : setMenu(!menu))}
                  title={phase.saved ? 'Saved — click to remove it again' : 'Save the question and answer'}
                  aria-label={phase.saved ? 'Remove the saved question' : 'Save'}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill={phase.saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.9} strokeLinejoin="round" aria-hidden>
                    <path d="M6 3h12v18l-6-4.5L6 21z" />
                  </svg>
                </button>
                {menu && (
                  <div className="ask-menu">
                    <button onClick={() => (setMenu(false), save())}>
                      <b>Save</b>
                      <span>{o.cm?.pic ? 'As a comment beside the picture' : o.cm ? 'As a comment on the selected words' : 'The question and the whole answer'}</span>
                    </button>
                    <button onClick={() => void summarise()}>
                      <b>
                        <ClaudeMark size={13} /> Save a shorter version
                      </b>
                      <span>Claude sums both up first</span>
                    </button>
                  </div>
                )}
              </div>
              <p className="ask-asked">
                {phase.short && <span className="ask-short">Shorter version</span>}
                {phase.q}
              </p>
              <Typed key={phase.a} text={phase.a} />
            </>
          )}
        </Bubble>
      )}
    </div>,
    document.body,
  );
}

/** the answer bubble: its height follows the content with a transition, so it grows as the answer is typed */
function Bubble({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    setH(el.offsetHeight);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="ask-bubble" style={{ height: h }}>
      <div ref={inner} className="ask-bubble-in">
        {children}
      </div>
    </div>
  );
}

/** "Thinking" with bouncing dots; the words change every 1.7 s, the last ones take turns */
function Waiting({ words }: { words: string[] }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setN((x) => x + 1), 1700);
    return () => window.clearInterval(t);
  }, []);
  const i = n < words.length ? n : words.length - 2 + ((n - words.length) % 2);
  return (
    <p className="ask-wait" aria-live="polite">
      <span key={i} className="ask-word">
        {words[Math.max(0, i)]}
      </span>
      <span className="ask-dots" aria-hidden>
        <i />
        <i />
        <i />
      </span>
    </p>
  );
}

/** a half-typed answer without half-open Markdown: an unfinished $math$ waits, an open ** / _ / ` is closed */
function partial(s: string): string {
  const fences = (s.match(/^```/gm) ?? []).length;
  if (fences % 2) s += '\n```';
  else {
    const dollars = (s.replace(/\\\$/g, '').match(/\$/g) ?? []).length;
    if (dollars % 2) s = s.slice(0, s.lastIndexOf('$'));
    if ((s.match(/\*\*/g) ?? []).length % 2) s += '**';
    if ((s.match(/`/g) ?? []).length % 2) s += '`';
  }
  return s;
}

/** the answer typed in very quickly (about 1.4 s however long it is), rendered as Markdown as it goes */
function Typed({ text }: { text: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setN(text.length);
    let raf = 0;
    const t0 = performance.now();
    const dur = Math.min(2200, 500 + text.length * 2.2);
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      setN(Math.round(text.length * (1 - Math.pow(1 - p, 1.6))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  const done = n >= text.length;
  const html = useMemo(() => renderMarkdown(done ? text : partial(text.slice(0, n))), [text, n, done]);
  return <div className={`md ask-answer ${done ? '' : 'typing'}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* ------------------------------------------------------------------ saved questions */

function useAsks(target: AskTarget): AskNote[] {
  const { data } = useStore();
  return asksOf(data, target);
}

/** one saved question: the question on one line; hover shows all of it, a click the answer (again: hides it) */
function AskBox({ note, target, side }: { note: AskNote; target: AskTarget; side: 'left' | 'right' | 'row' }) {
  const { update } = useStore();
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const measure = () => {
    const r = slot.current?.getBoundingClientRect();
    if (r) setFlip(r.left + 340 > window.innerWidth - 8);
  };
  return (
    <div ref={slot} className={`ask-slot side-${side}`} onMouseEnter={measure}>
      <div
        className={`ask-box ${open ? 'open' : ''} ${flip ? 'flip' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        title={open ? 'Click to hide the answer' : 'Click to show the answer'}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a,button')) return;
          measure();
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(!open);
          }
        }}
      >
        <span className="ask-box-q">
          <ClaudeMark size={12} />
          <span>{note.q}</span>
        </span>
        {open && (
          <div className="ask-box-a">
            {note.quote && <p className="ask-box-quote">“{note.quote.length > 160 ? note.quote.slice(0, 160) + '…' : note.quote}”{note.page ? ` · p. ${note.page}` : ''}</p>}
            <Md src={note.a} />
            <div className="ask-box-foot">
              <span>{note.short ? 'Shorter version · ' : ''}{new Date(note.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              <button
                onClick={() => {
                  update((d) => removeAsk(d, target, note.id));
                  toast('Removed the saved question', { label: 'Undo', run: () => update((d) => saveAsk(d, target, note)) });
                }}
              >
                Remove
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** a flashcard with its saved questions as small boxes on both sides (below it when there is no room) */
export function AskAround({ target, children }: { target: AskTarget; children: ReactNode }) {
  const notes = useAsks(target);
  if (!notes.length) return <>{children}</>;
  const right = notes.filter((_, i) => i % 2 === 0);
  const left = notes.filter((_, i) => i % 2 === 1);
  return (
    <div className="ask-wrap">
      <div className="ask-around">
        <div className="ask-side left">
          {left.map((n) => (
            <AskBox key={n.id} note={n} target={target} side="left" />
          ))}
        </div>
        <div className="ask-mid">{children}</div>
        <div className="ask-side right">
          {right.map((n) => (
            <AskBox key={n.id} note={n} target={target} side="right" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** a document's saved questions: a row of boxes below its top bar */
export function AskRow({ target }: { target: AskTarget }) {
  const notes = useAsks(target);
  if (!notes.length) return null;
  return (
    <div className="ask-row" aria-label="Questions you asked Claude">
      {notes.map((n) => (
        <AskBox key={n.id} note={n} target={target} side="row" />
      ))}
    </div>
  );
}

