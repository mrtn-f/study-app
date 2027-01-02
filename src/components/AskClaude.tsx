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
 * Requests go to POST /api/claude/ask and /api/claude/ask/summary (lib/claudeRoutes.ts); the demo build answers itself.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AskNote, Card, ClaudeWish, Dataset, Item, NoteComment, QuizQuestion } from '../types';
import { addComment, SHOW_KEY as COMMENTS_SHOW } from '../lib/comments';
import { useStore, useUi } from '../store';
import { api, type ClaudeStatus } from '../lib/api';
import { uid } from '../lib/ids';
import { imageSrc, renderMarkdown } from '../lib/markdown';
import { asksOf, cardText, historyFor, removeAsk, saveAsk, turnsOf, type AskTarget, type Turn } from '../lib/asks';
import { readDocs } from '../lib/quizJobs';
import { addWish, dropWish, failWish, savedTurns, saveTalk, wishesOn } from '../lib/wishes';
import { NATIVE } from '../native/platform';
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
  /** reopens a saved conversation (an AI comment, a saved question) to ask follow-ups: its turns so far and the id it
   *  is saved under, so each new answer is stored there at once */
  thread?: { saved: string; turns: Turn[]; short?: boolean };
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

/** reopens an AI comment (NoteComment.ai) as a conversation to ask follow-ups; each answer is stored in the comment */
export function askFollowUpOnComment(itemId: string, c: NoteComment, anchor: DOMRect) {
  if (!c.ai) return;
  const pic = c.pic && !c.pic.startsWith('h:') ? { src: imageSrc(c.pic), name: c.quote } : undefined;
  openAsk({
    target: { kind: 'item', id: itemId },
    anchor,
    ...(pic ? { image: pic } : { quote: c.quote }),
    page: c.page,
    cm: { quote: c.quote, prefix: c.prefix, pic: c.pic, picN: c.picN, page: c.page, rects: c.rects },
    thread: { saved: c.id, turns: turnsOf({ q: c.ai.q, a: c.text, more: c.ai.more }), short: c.ai.short },
  });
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

function contextOf(d: Dataset, o: Omit<AskOpen, 'anchor'>): Ctx {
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

/** the height an answer needs beside its card */
const ROOM = 240;
type Phase = { k: 'ask' } | { k: 'wait'; q: string } | { k: 'queued'; q: string; id: string; saveAs: string } | { k: 'done' } | { k: 'error'; q: string; msg: string };

const words = (c: Ctx, withExtra: boolean, summary: boolean, follow = false) =>
  summary
    ? ['Reading the answer', 'Keeping the key facts', 'Shortening', 'Tidying up', 'Saving']
    : [
        'Reading your question',
        ...(follow ? ['Rereading the conversation'] : []),
        c.about === 'card' ? 'Looking at the card' : c.about === 'quiz' ? 'Looking at the question' : c.about === 'selection' ? 'Reading the selection' : c.about === 'image' ? 'Looking at the picture' : 'Reading the document',
        ...(withExtra ? [c.about === 'selection' || c.about === 'image' ? 'Reading the document' : 'Reading the lecture'] : []),
        'Thinking',
        'Processing',
        'Connecting the ideas',
        'Writing the answer',
        'Replying',
        'Almost there',
      ];

/** what /api/claude/ask gets: the question with the card, selection, picture and documents it is about */
export async function askPayload(d: Dataset, o: Omit<AskOpen, 'anchor'>, question: string, withExtra: boolean, image: { mime: string; data: string; name: string } | undefined, history: Turn[]) {
  const ctx = contextOf(d, o);
  const docs = await readDocs([...(ctx.doc ? [ctx.doc] : []), ...(withExtra ? ctx.extra : [])], 150_000);
  return {
    question,
    about: ctx.about,
    card: ctx.card ? cardText(ctx.card) : undefined,
    selection: o.quote,
    page: o.page,
    image,
    docs: docs.filter((x) => x.text.trim()),
    ...(history.length ? { history } : {}),
  };
}

export function AskHost() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const [o, setO] = useState<AskOpen | null>(null);
  const [q, setQ] = useState('');
  const [withExtra, setWithExtra] = useState(false);
  const [phase, setPhase] = useState<Phase>({ k: 'ask' });
  // the conversation so far: the first question + answer, then the follow-ups (all answered)
  const [turns, setTurns] = useState<Turn[]>([]);
  // saved: the id of the comment / saved question that holds it (a follow-up is then stored there at once)
  const [saved, setSaved] = useState<string | undefined>(undefined);
  const [short, setShort] = useState(false);
  // the turn whose answer is typed in (the one that just arrived; -1 = none, e.g. a reopened conversation)
  const [typed, setTyped] = useState(-1);
  const [summarising, setSummarising] = useState(false);
  const [menu, setMenu] = useState(false);
  const run = useRef(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const live = useRef({ turns, saved, short });
  live.current = { turns, saved, short };

  useEffect(() => {
    show = (x) => {
      run.current++;
      setO(x);
      setQ('');
      setWithExtra(false);
      setTurns(x.thread?.turns ?? []);
      setSaved(x.thread?.saved);
      setShort(!!x.thread?.short);
      setTyped(-1);
      setPhase(x.thread?.turns.length ? { k: 'done' } : { k: 'ask' });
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
    if (o && (phase.k === 'ask' || phase.k === 'done')) taRef.current?.focus({ preventScroll: true });
  }, [o, phase.k]);
  // a reopened conversation / a new follow-up: the newest part (and the follow-up field) in view
  const followRef = useRef(false);
  followRef.current = turns.length > 0;
  useLayoutEffect(() => {
    const el = popRef.current?.querySelector<HTMLElement>('.ask-bubble');
    if (el && turns.length > 1) el.scrollTop = el.scrollHeight;
  }, [o, turns.length, phase.k]);
  // …and kept there while a follow-up's answer types itself in (the field sits below it)
  useEffect(() => {
    // the answer bubble is what scrolls (the pop itself never does)
    const el = popRef.current?.querySelector<HTMLElement>('.ask-bubble');
    const inner = el?.querySelector('.ask-bubble-in');
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => {
      if (followRef.current && live.current.turns.length > 1) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [o, phase.k === 'ask']);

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
  const asComment = !!o && o.target.kind === 'item' && !!o.cm;

  /** stores the conversation under `id`: a comment on the selected words (first answer = its text, follow-ups in
   *  ai.more), or a saved question on the card / question / document */
  const persist = (all: Turn[], id: string, isShort: boolean) => {
    if (!o || !all.length) return;
    const quote = o.quote ?? (o.image ? (o.image.name ? `Picture “${o.image.name}”` : 'A picture') : undefined);
    update((d) => saveTalk(d, { target: o.target, quote, page: o.page, cm: o.cm }, all, id, isShort));
    // comments hidden → show them, so the new one is seen
    if (asComment && ui[COMMENTS_SHOW] === '0') setUi(COMMENTS_SHOW, '1');
  };

  const send = async (again?: string) => {
    const question = (again ?? q).trim();
    if (!o || !ctx || !question || phase.k === 'wait' || phase.k === 'queued') return;
    const before = live.current.turns;
    const my = ++run.current;
    setPhase({ k: 'wait', q: question });
    // the first question stays in its locked field; a follow-up is shown above it
    setQ(before.length ? '' : question);
    setMenu(false);
    try {
      // iPad / iPhone: the question waits for the Mac, its answer is saved where it was asked
      if (NATIVE && (await api<ClaudeStatus>('/api/claude/status')).queue) {
        if (run.current !== my) return;
        if (o.image && (!o.cm?.pic || o.cm.pic.startsWith('h:'))) throw new Error('This picture is only on this device. Ask about it in MyStudy on your Mac.');
        const id = uid('wish');
        const saveAs = live.current.saved ?? uid(asComment ? 'cm' : 'ak');
        update((d) => addWish(d, { id, at: Date.now(), ask: { target: o.target, question, saveAs, ...(withExtra ? { withDocs: true } : {}), quote: o.quote, page: o.page, cm: o.cm, picture: o.image?.name } }));
        setQ('');
        return setPhase({ k: 'queued', q: question, id, saveAs });
      }
      const image = o.image ? { ...(await pictureData(o.image.src)), name: o.image.name ?? '' } : undefined;
      const r = await api<{ answer: string }>('/api/claude/ask', { method: 'POST', json: await askPayload(data, o, question, withExtra, image, historyFor(before)) });
      if (run.current !== my) return;
      const all = [...before, { q: question, a: r.answer }];
      setTurns(all);
      setTyped(all.length - 1);
      setQ('');
      setPhase({ k: 'done' });
      // already saved: the follow-up is stored with it right away
      const { saved: id, short: isShort } = live.current;
      if (id) persist(all, id, isShort);
    } catch (e) {
      if (run.current === my) {
        setPhase({ k: 'error', q: question, msg: (e as Error).message });
        setQ(question);
      }
    }
  };

  const save = (shorter?: Turn) => {
    if (!o || !turns.length) return;
    const all = shorter ? [shorter, ...turns.slice(1)] : turns;
    const id = saved ?? uid(asComment ? 'cm' : 'ak');
    const isShort = shorter ? true : short;
    persist(all, id, isShort);
    setSaved(id);
    if (shorter) {
      setTurns(all);
      setShort(true);
      setTyped(-1);
    }
    const more = all.length > 1 ? ` with ${all.length - 1} follow-up${all.length > 2 ? 's' : ''}` : '';
    toast(
      shorter
        ? 'Saved the shorter version' + (asComment ? ' as a comment' : '')
        : asComment
          ? (o.cm?.pic ? 'Saved as a comment beside the picture' : 'Saved as a comment on the selected words') + more
          : 'Saved to the ' + (o.target.kind === 'item' ? 'document' : o.target.kind === 'quiz' ? 'question' : 'card') + more,
    );
  };

  const summarise = async () => {
    if (!o || !turns.length) return;
    setMenu(false);
    setSummarising(true);
    const my = run.current;
    const [first] = turns;
    try {
      const r = await api<{ question: string; answer: string }>('/api/claude/ask/summary', { method: 'POST', json: { question: first.q, answer: first.a } });
      if (run.current === my) save({ q: r.question || first.q, a: r.answer });
    } catch (e) {
      if (run.current === my) toast(`Couldn’t shorten it: ${(e as Error).message}`);
    } finally {
      if (run.current === my) setSummarising(false);
    }
  };

  const unsave = () => {
    if (!o || !saved) return;
    const id = saved;
    const t = o.target;
    if (t.kind === 'item' && o.cm) {
      const c = dataRef.current.items.find((i) => i.id === t.id)?.comments?.find((x) => x.id === id);
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === t.id ? { ...i, comments: i.comments?.filter((x) => x.id !== id) } : i)) }));
      setSaved(undefined);
      toast('Removed the comment', c ? { label: 'Undo', run: () => (update((d) => addComment(d, t.id, c)), setSaved(id)) } : undefined);
      return;
    }
    const n = asksOf(dataRef.current, t).find((x) => x.id === id);
    update((d) => removeAsk(d, t, id));
    setSaved(undefined);
    toast('Removed from the saved questions', n ? { label: 'Undo', run: () => (update((d) => saveAsk(d, t, n)), setSaved(id)) } : undefined);
  };

  // removed elsewhere meanwhile (the box's Remove, the comment's bin)
  useEffect(() => {
    if (!o || !saved) return;
    const there = o.target.kind === 'item' && o.cm ? !!data.items.find((i) => i.id === o.target.id)?.comments?.some((c) => c.id === saved) : asksOf(data, o.target).some((n) => n.id === saved);
    if (!there) setSaved(undefined);
  }, [data, o, saved]);

  // a question that waits for the Mac: its answer (or why there is none) arrives with the sync
  useEffect(() => {
    if (!o || phase.k !== 'queued') return;
    const w = data.wishes?.find((x) => x.id === phase.id);
    if (w && !w.error) return;
    const all = savedTurns(data, o.target, phase.saveAs);
    if (all.some((t) => t.q === phase.q)) {
      setTurns(all);
      setSaved(phase.saveAs);
      setTyped(all.length - 1);
      setPhase({ k: 'done' });
    } else if (w) {
      update((d) => dropWish(d, w.id));
      setPhase({ k: 'error', q: phase.q, msg: w.error! });
      setQ(phase.q);
    } else setPhase({ k: turns.length ? 'done' : 'ask' });
  }, [data, o, phase, turns.length, update]);

  if (!o || !ctx) return null;

  // placement: below the anchor (above it when it sits low), aligned with the side it is on, inside the window
  const W = Math.min(420, window.innerWidth - 24);
  const a = o.anchor;
  const centre = !!o.quote && !o.thread;
  const left = Math.max(12, Math.min(window.innerWidth - W - 12, centre ? a.left + a.width / 2 - W / 2 : a.right > window.innerWidth / 2 ? a.right - W : a.left));
  const [up, down] = [a.top - 20, window.innerHeight - a.bottom - 20];
  const below = a.bottom < window.innerHeight * 0.62;
  // a tall card leaves no room for an answer on either side: then at the bottom of the window, over the card's lower end
  const tight = (below ? down : up) < ROOM;
  const pos: React.CSSProperties = tight
    ? { left, bottom: 16, width: W, maxHeight: window.innerHeight * 0.6 }
    : below
      ? { left, top: a.bottom + 8, width: W, maxHeight: down }
      : { left, bottom: window.innerHeight - a.top + 8, width: W, maxHeight: up };

  const busy = phase.k === 'wait' || phase.k === 'queued';
  // after the first answer the field asks a follow-up and moves below the conversation
  const follow = turns.length > 0;
  const askBox = (
    <>
      <form
        className={`ask-form ${follow ? 'follow' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={taRef}
          value={q}
          readOnly={busy}
          rows={Math.min(5, Math.max(1, q.split('\n').length))}
          placeholder={follow ? 'Ask a follow-up…' : ctx.about === 'document' ? 'Ask anything about this document…' : ctx.about === 'image' ? 'Ask anything about this picture…' : 'Ask a question…'}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
            e.stopPropagation();
          }}
        />
        <button className="ask-send" type="submit" disabled={!q.trim() || busy} aria-label={follow ? 'Ask the follow-up' : 'Ask'} title={follow ? 'Ask the follow-up  ↵' : 'Ask  ↵'}>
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
      ) : ctx.doc && !follow ? (
        <p className="ask-note">Claude reads this document to answer.</p>
      ) : null}
      {follow && saved && <p className="ask-note">Follow-ups are saved with {asComment ? 'the comment' : 'the question'}.</p>}
    </>
  );

  return createPortal(
    <div ref={popRef} className={`ask-pop ${below ? 'below' : 'above'}`} style={pos} role="dialog" aria-label="Ask Claude" onMouseDown={(e) => e.stopPropagation()}>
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
      {!follow && askBox}

      {(follow || phase.k !== 'ask') && (
        <Bubble>
          {follow && (
            <div className="ask-bm-wrap">
              <button
                className={`ask-bm ${saved ? 'on' : ''} ${menu ? 'open' : ''}`}
                onClick={() => (saved ? unsave() : setMenu(!menu))}
                title={saved ? 'Saved — click to remove it again' : turns.length > 1 ? 'Save the questions and answers' : 'Save the question and answer'}
                aria-label={saved ? 'Remove the saved question' : 'Save'}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.9} strokeLinejoin="round" aria-hidden>
                  <path d="M6 3h12v18l-6-4.5L6 21z" />
                </svg>
              </button>
              {menu && (
                <div className="ask-menu">
                  <button onClick={() => (setMenu(false), save())}>
                    <b>Save</b>
                    <span>
                      {o.cm?.pic ? 'As a comment beside the picture' : o.cm ? 'As a comment on the selected words' : 'The question and the whole answer'}
                      {turns.length > 1 ? `, with the ${turns.length - 1} follow-up${turns.length > 2 ? 's' : ''}` : ''}
                    </span>
                  </button>
                  {!NATIVE && <button onClick={() => void summarise()}>
                    <b>
                      <ClaudeMark size={13} /> Save a shorter version
                    </b>
                    <span>{turns.length > 1 ? 'Claude sums up the first answer; follow-ups stay as they are' : 'Claude sums both up first'}</span>
                  </button>}
                </div>
              )}
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className={`ask-turn ${i ? 'follow' : ''}`}>
              <p className="ask-asked">
                {i === 0 && short && <span className="ask-short">Shorter version</span>}
                {i > 0 && <span className="ask-follow-tag">Follow-up</span>}
                {t.q}
              </p>
              {i === typed ? <Typed key={t.a} text={t.a} /> : <div className="md ask-answer" dangerouslySetInnerHTML={{ __html: renderMarkdown(t.a) }} />}
            </div>
          ))}
          {summarising && <Waiting words={words(ctx, withExtra, true)} />}
          {phase.k === 'wait' && (
            <div className={`ask-turn ${follow ? 'follow' : ''}`}>
              {follow && (
                <p className="ask-asked">
                  <span className="ask-follow-tag">Follow-up</span>
                  {phase.q}
                </p>
              )}
              <Waiting words={words(ctx, withExtra, false, follow)} />
            </div>
          )}
          {phase.k === 'queued' && (
            <div className={`ask-turn ${follow ? 'follow' : ''}`}>
              <p className="ask-asked">
                {follow && <span className="ask-follow-tag">Follow-up</span>}
                {phase.q}
              </p>
              <p className="ask-queued">
                <b>Waits for your Mac.</b> It is answered as soon as MyStudy is open there, and the answer is saved {asComment ? 'as a comment here' : `with ${ctx.title}`}. You can go on.
              </p>
            </div>
          )}
          {phase.k === 'error' && (
            <div className="ask-failed" role="alert">
              <p className="ask-err">{phase.msg}</p>
              <button className="btn small" onClick={() => void send(q.trim() || phase.q)}>
                Try again
              </button>
            </div>
          )}
        </Bubble>
      )}
      {follow && askBox}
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
  /** how wide it may get in the space beside the card (0 = there is none: it opens over the card) */
  const [beside, setBeside] = useState(0);
  const measure = () => {
    const r = slot.current?.getBoundingClientRect();
    if (!r) return;
    setFlip(r.left + 340 > window.innerWidth - 8);
    const card = slot.current!.closest('.ask-around')?.querySelector('.ask-mid')?.getBoundingClientRect();
    const all = slot.current!.closest('.review, .session, .stage')?.getBoundingClientRect();
    if (side === 'row' || !card || !all) return setBeside(0);
    const room = side === 'right' ? all.right - 10 - r.left : r.right - all.left - 10;
    const next = side === 'right' ? r.left >= card.right : r.right <= card.left;
    setBeside(next && room >= r.width ? Math.min(340, Math.floor(room)) : 0);
  };
  return (
    <div ref={slot} className={`ask-slot side-${side}`} onMouseEnter={measure}>
      <div
        className={`ask-box ${open ? 'open' : ''} ${flip ? 'flip' : ''} ${beside ? 'beside' : ''}`}
        style={beside ? ({ '--room': `${beside}px` } as CSSProperties) : undefined}
        onFocus={measure}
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
          {!open && note.more?.length ? <span className="ask-box-n" title={`${note.more.length} follow-up question${note.more.length > 1 ? 's' : ''}`}>+{note.more.length}</span> : null}
        </span>
        {open && (
          <div className="ask-box-a">
            {note.quote && <p className="ask-box-quote">“{note.quote.length > 160 ? note.quote.slice(0, 160) + '…' : note.quote}”{note.page ? ` · p. ${note.page}` : ''}</p>}
            <Md src={note.a} />
            {(note.more ?? []).map((t, i) => (
              <div key={i} className="ask-box-follow">
                <p className="ask-box-fq">
                  <span className="ask-follow-tag">Follow-up</span>
                  {t.q}
                </p>
                <Md src={t.a} />
              </div>
            ))}
            <div className="ask-box-foot">
              <span>{note.short ? 'Shorter version · ' : ''}{new Date(note.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              <button
                title="Ask Claude a follow-up question; it is saved here too"
                onClick={(e) => {
                  const r = (e.currentTarget.closest('.ask-box') as HTMLElement | null)?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
                  openAsk({ target, anchor: r, ...(note.quote ? { quote: note.quote } : {}), page: note.page, thread: { saved: note.id, turns: turnsOf(note), short: note.short } });
                }}
              >
                Follow up
              </button>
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

/** a question that still waits for Claude on the Mac; a click shows what to do with it */
function WishBox({ wish, side }: { wish: ClaudeWish; side: 'left' | 'right' | 'row' }) {
  const { update } = useStore();
  const [open, setOpen] = useState(false);
  return (
    <div className={`ask-slot side-${side}`}>
      <div className={`ask-box waiting ${open ? 'open' : ''}`} role="button" tabIndex={0} aria-expanded={open} onClick={(e) => !(e.target as HTMLElement).closest('.ask-box-a') && setOpen(!open)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setOpen(!open)}>
        <span className="ask-box-q">
          <ClaudeMark size={12} />
          <span>{wish.ask!.question}</span>
        </span>
        {open ? (
          <div className="ask-box-a">
            <p>{wish.error ? `Claude couldn’t answer: ${wish.error}` : NATIVE ? 'Waits for your Mac. It is answered as soon as MyStudy is open there.' : 'Asked on another device. Claude is answering it.'}</p>
            <div className="ask-box-foot">
              <span>{new Date(wish.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              {wish.error && <button onClick={() => update((d) => failWish(d, wish.id, undefined))}>Try again</button>}
              <button onClick={() => update((d) => dropWish(d, wish.id))}>Take back</button>
            </div>
          </div>
        ) : (
          <small>{wish.error ? 'No answer' : NATIVE ? 'Waits for your Mac' : 'Claude is answering'}</small>
        )}
      </div>
    </div>
  );
}

/** a flashcard with its saved questions as small boxes on both sides (below it when there is no room) */
export function AskAround({ target, children }: { target: AskTarget; children: ReactNode }) {
  const notes = useAsks(target);
  const wishes = wishesOn(useStore().data, target);
  // the same elements with or without questions: the card must not start over when the first one is saved
  const none = !notes.length && !wishes.length;
  const right = notes.filter((_, i) => i % 2 === 0);
  const left = notes.filter((_, i) => i % 2 === 1);
  return (
    <div className={`ask-wrap ${none ? 'none' : ''}`}>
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
          {wishes.map((w) => (
            <WishBox key={w.id} wish={w} side="right" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** a document's saved questions: a row of boxes below its top bar */
export function AskRow({ target }: { target: AskTarget }) {
  const notes = useAsks(target);
  const wishes = wishesOn(useStore().data, target);
  if (!notes.length && !wishes.length) return null;
  return (
    <div className="ask-row" aria-label="Questions you asked Claude">
      {notes.map((n) => (
        <AskBox key={n.id} note={n} target={target} side="row" />
      ))}
      {wishes.map((w) => (
        <WishBox key={w.id} wish={w} side="row" />
      ))}
    </div>
  );
}

