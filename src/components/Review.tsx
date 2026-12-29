/*
 * A review session: today's queue of one set ('' = all sets). After answering, rate the card (Again / Hard / Good /
 * Easy, keys 1–4; for MC / gap / TF the matching rating is suggested). "Again" brings the card back in this session.
 * When the queue is empty and a MyCalendar habit is chosen in Settings, it gets ticked.
 * At the end: components/ReviewEnd.tsx. "Repeat the hard ones" is an extra round that changes no schedule.
 * Undo (⌘Z) takes back the ratings of this session one by one: the card is as it was before and shows its answer again.
 * The pencil edits the card in place. On iPhone / iPad a tap below an unturned basic card turns it too.
 * Touch: once answered, swipe the card left for Again or right for Good (it follows the finger and flies out).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, CardSource, ReviewLog, Srs } from '../types';
import { useStore } from '../store';
import { queueFor } from '../lib/derived';
import { isPlanScope, planTitle } from '../lib/examPlan';
import { scopeTitle } from '../lib/supersets';
import { type Grade } from '../lib/srs';
import { askedSide, cardLabel, scheduleCard } from '../lib/studyOptions';
import { api } from '../lib/api';
import { CardView, type Outcome } from './CardView';
import { AskAround, AskButton } from './AskClaude';
import { ReviewEnd } from './ReviewEnd';
import { Icon } from './Icon';
import { Liquid } from './Liquid';
import { CardForm } from './Workshop';
import { EDIT_CARD_EVENT, UNDO_RATING_EVENT } from '../lib/commands';
import { NATIVE } from '../native/platform';
import { openStudyOptions } from './StudyOptions';
import { useNav } from '../nav';

const GRADES: { g: Grade; label: string; cls: string }[] = [
  { g: 1, label: 'Again', cls: 'again' },
  { g: 2, label: 'Hard', cls: 'hard' },
  { g: 3, label: 'Good', cls: 'good' },
  { g: 4, label: 'Easy', cls: 'easy' },
];

/** one rating of this session with everything needed to take it back */
interface Rated {
  card: string;
  grade: Grade;
  srs: Srs;
  at: number;
  queue: string[];
  pos: number;
  stats: { done: number; right: number; again: number };
  outcome: Outcome;
}

/** what a session shows right now (design C's column beside the card) */
export interface ReviewStep {
  card?: Card;
  answered: boolean;
  /** the cards after this one */
  next: string[];
}

export function Review({
  deckId,
  onSource,
  onWiki,
  onClose,
  onQuiz,
  embedded,
  onStep,
}: {
  deckId: string;
  onSource?: (s: CardSource) => void;
  onWiki?: (t: string) => void;
  onClose?: () => void;
  /** the end offers a quiz on the set */
  onQuiz?: () => void;
  embedded?: boolean;
  onStep?: (s: ReviewStep) => void;
}) {
  const nav = useNav();
  const { data, update, demo } = useStore(); // demo mode never ticks your real habit
  const [queue, setQueue] = useState<string[]>(() => queueFor(data, deckId).map((c) => c.id));
  const [pos, setPos] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [stats, setStats] = useState({ done: 0, right: 0, again: 0 });
  const [ticked, setTicked] = useState<string | null>(null);
  /** the ratings given here, newest last: what each one replaced */
  const [rated, setRated] = useState<Rated[]>([]);
  /** the card an undo brought back, and how it had been answered */
  const [back, setBack] = useState<{ pos: number; outcome: Outcome } | null>(null);
  /** an extra round of the hard cards: practice only, nothing is scheduled or logged */
  const [extra, setExtra] = useState(false);
  const began = useRef(Date.now());
  const firstSeen = useRef(new Map<string, boolean>());

  const card: Card | undefined = data.cards.find((c) => c.id === queue[pos]);
  const cardDeck = card && data.decks.find((d) => d.id === card.deckId);
  const [editing, setEditing] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  // deckId is a scope: one set, 'g:<superset>', 'sel' (quick selection) or '' (all active sets) — lib/supersets.ts
  const deck = deckId && !deckId.startsWith('g:') && deckId !== 'sel' ? data.decks.find((d) => d.id === deckId) : undefined;
  const scopeName = deckId.startsWith('g:') || deckId === 'sel' ? scopeTitle(data, deckId) : isPlanScope(deckId) ? planTitle(data, deckId) : deck?.title;

  // play the highlight animation only the very first time a card is shown
  const animate = useMemo(() => {
    if (!card) return false;
    if (!firstSeen.current.has(card.id)) firstSeen.current.set(card.id, !card.seenAt);
    return firstSeen.current.get(card.id)!;
  }, [card]);
  useEffect(() => {
    if (card && !card.seenAt) {
      const id = card.id;
      const t = window.setTimeout(() => update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === id ? { ...c, seenAt: Date.now() } : c)) })), 300);
      return () => window.clearTimeout(t);
    }
  }, [card, update]);

  // a card that went while being edited (its box deleted): on to the next
  useEffect(() => {
    if (!card && pos < queue.length) setQueue((q) => q.filter((id) => data.cards.some((c) => c.id === id)));
  }, [card, pos, queue, data.cards]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (setOutcome(back?.pos === pos ? back.outcome : null), setEditing(false)), [pos, queue]);

  const answered = !!outcome;
  useEffect(() => {
    onStep?.({ card, answered, next: queue.slice(pos + 1) });
    // the card's own fields change while it is shown (seen, answered): only a new card or its answer counts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, answered, queue, pos]);

  const rate = (g: Grade) => {
    if (!card || !outcome) return;
    const now = Date.now();
    const srs = scheduleCard(data, card, g, now);
    const log: ReviewLog = { cardId: card.id, deckId: card.deckId, at: now, grade: g };
    if (!extra) update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, srs } : c)), reviews: [...d.reviews, log] }));
    setRated((r) => [...r, { card: card.id, grade: g, srs: card.srs, at: now, queue, pos, stats, outcome }]);
    setBack(null);
    setStats((s) => ({ done: s.done + 1, right: s.right + (g >= 3 ? 1 : 0), again: s.again + (g === 1 ? 1 : 0) }));
    if (g === 1 || (!extra && srs.due - now < 15 * 60_000)) setQueue((q) => [...q, card.id]);
    setPos((p) => p + 1);
  };

  const undo = () => {
    const r = rated[rated.length - 1];
    if (!r) return;
    update((d) => ({
      ...d,
      // rated again on another device since then: that rating stays
      cards: d.cards.map((c) => (c.id === r.card && c.srs.last === r.at ? { ...c, srs: r.srs } : c)),
      reviews: d.reviews.filter((x) => !(x.cardId === r.card && x.at === r.at)),
    }));
    setRated(rated.slice(0, -1));
    setBack({ pos: r.pos, outcome: r.outcome });
    setQueue(r.queue);
    setPos(r.pos);
    setStats(r.stats);
  };

  const finished = pos >= queue.length;

  // all due cards done → tick the MyCalendar habit
  useEffect(() => {
    if (!finished || stats.done === 0 || ticked !== null) return;
    const habit = data.settings.reviewHabitId;
    if (!habit || demo || queueFor(data, '').length > 0) return setTicked('');
    api<{ ok: boolean }>('/api/calendar/tick', { method: 'POST', json: { habitId: habit } })
      .then((r) => setTicked(r.ok ? 'Ticked your habit in MyCalendar' : ''))
      .catch(() => setTicked(''));
  }, [finished, stats.done, ticked, data, demo]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (!rated.length) return;
        e.preventDefault();
        return undo();
      }
      if (e.metaKey || e.ctrlKey) return;
      if (outcome && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        rate(Number(e.key) as Grade);
      } else if (outcome && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        rate(outcome === 'wrong' ? 1 : 3);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const left = queue.length - pos;

  // the edited card is asked again from its front
  const toggleEdit = () => (setOutcome(null), setEditing((v) => !v));

  useEffect(() => {
    window.addEventListener(EDIT_CARD_EVENT, toggleEdit);
    return () => window.removeEventListener(EDIT_CARD_EVENT, toggleEdit);
  });

  useEffect(() => {
    window.addEventListener(UNDO_RATING_EVENT, undo);
    return () => window.removeEventListener(UNDO_RATING_EVENT, undo);
  });
  const undoButton = rated.length > 0 && !editing && (
    <button className="review-undo" onClick={undo} title="Take back the last rating (⌘Z)">
      <Icon name="undo" size={14} /> Undo “{GRADES[rated[rated.length - 1].grade - 1].label}”
    </button>
  );

  // iPhone / iPad: a tap anywhere below the card turns it
  const tapBelow = (e: React.MouseEvent) => {
    const el = stage.current;
    if (!NATIVE || outcome || editing || !el || (e.target as HTMLElement).closest('button,a,input,textarea,select,label')) return;
    const view = el.querySelector('.card-view');
    if (view && e.clientY > view.getBoundingClientRect().bottom) el.querySelector<HTMLButtonElement>('.cv-reveal')?.click();
  };

  // touch: swipe an answered card left (Again) or right (Good)
  const [swipe, setSwipe] = useState(0);
  const from = useRef<{ x: number; y: number; id: number } | null>(null);
  const SWIPE = 90;
  const swipeProps = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== 'touch' || !outcome) return;
      from.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const f = from.current;
      if (!f || f.id !== e.pointerId) return;
      const dx = e.clientX - f.x;
      if (Math.abs(e.clientY - f.y) > Math.abs(dx) * 1.2 && Math.abs(dx) < 20) return void (from.current = null); // a scroll
      setSwipe(dx);
    },
    onPointerUp: () => {
      const dx = swipe;
      from.current = null;
      if (Math.abs(dx) > SWIPE && outcome) {
        setSwipe(dx > 0 ? 600 : -600);
        window.setTimeout(() => {
          setSwipe(0);
          rate(dx > 0 ? 3 : 1);
        }, 160);
      } else setSwipe(0);
    },
    onPointerCancel: () => ((from.current = null), setSwipe(0)),
  };

  if (!queue.length)
    return (
      <div className={`review empty ${embedded ? 'embedded' : ''}`}>
        <div className="review-done">
          <span className="big-check">
            <Icon name="check" size={30} stroke={2.4} />
          </span>
          <h2>Nothing due{scopeName ? ` in “${scopeName}”` : ''}</h2>
          <p>All caught up. New cards come in each day (Flashcards → Review options → new cards per day).</p>
          {onClose && (
            <button className="btn" onClick={onClose}>
              Back
            </button>
          )}
        </div>
      </div>
    );

  const start = (ids: string[], again: boolean) => {
    setQueue(ids);
    setPos(0);
    setStats({ done: 0, right: 0, again: 0 });
    setRated([]);
    setBack(null);
    setExtra(again);
    began.current = Date.now();
  };
  if (finished || !card) {
    const rest = queueFor(data, deckId).map((c) => c.id);
    return (
      <div className={`review ${embedded ? 'embedded' : ''}`}>
        <ReviewEnd
          scope={deckId}
          answers={rated}
          began={began.current}
          extra={extra}
          more={rest.length}
          note={ticked}
          undo={undoButton}
          onMore={() => (setTicked(null), start(rest, false))}
          onRepeat={(ids) => start(ids, true)}
          onQuiz={onQuiz}
          onClose={onClose}
        />
      </div>
    );
  }

  const suggested: Grade | null = outcome === 'wrong' ? 1 : outcome === 'right' ? 3 : null;
  // design C: one header line and moving light in the progress bar
  const glass = data.settings.design === 'ribbed' && !embedded;
  // basic cards may be asked back → front (the set's review options)
  const asked = askedSide(data, card);

  return (
    <div className={`review ${embedded ? 'embedded' : ''}`} onClick={tapBelow}>
      {glass ? (
        <div className="review-top">
          <span className="review-deck">Reviewing {scopeName ? `“${scopeName}”` : 'all sets'}</span>
          <span className="review-left">
            {stats.done} done, {left} left
          </span>
          <span className="flex1" />
          {undoButton}
          <button className={`icon-btn ${editing ? 'on' : ''}`} onClick={toggleEdit} aria-label="Edit this card" title="Edit this card" aria-pressed={editing}>
            <Icon name="edit" size={16} />
          </button>
          <button className="icon-btn" onClick={() => openStudyOptions(deckId && deckId !== 'sel' ? deckId : 'root')} aria-label="Review options" title="Review options">
            <Icon name="sliders" size={17} />
          </button>
          <button className="icon-btn" onClick={() => nav.openWorkshop({ panel: 'sets', deckId: card.deckId })} aria-label="Edit this set" title="Edit this set">
            <Icon name="layers" size={16} />
          </button>
          {onClose && (
            <button className="icon-btn" onClick={onClose} aria-label="End the review" title="End the review">
              <Icon name="x" size={17} />
            </button>
          )}
        </div>
      ) : (
      <div className="review-top">
        <span className="review-deck">
          {scopeName && !deck ? `${scopeName} · ` : ''}
          {deck?.title ?? data.decks.find((d) => d.id === card.deckId)?.title}
        </span>
        {undoButton}
        <span className="review-left">{left} left</span>
        <button className={`icon-btn ${editing ? 'on' : ''}`} onClick={toggleEdit} aria-label="Edit this card" title="Edit this card" aria-pressed={editing}>
          <Icon name="edit" size={16} />
        </button>
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label="Close review">
            <Icon name="x" size={16} />
          </button>
        )}
      </div>
      )}
      <div className="review-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={pos}>
        <span style={{ width: `${(pos / queue.length) * 100}%` }}>{glass && <Liquid width={600} height={6} wide={7} />}</span>
      </div>
      {editing && cardDeck ? (
        <div className="review-edit">
          <CardForm key={card.id} deck={cardDeck} card={card} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <div
          ref={stage}
          className={`review-stage ${swipe ? 'swiping' : ''} ${swipe > SWIPE ? 'to-good' : swipe < -SWIPE ? 'to-again' : ''}`}
          style={swipe ? { transform: `translateX(${swipe}px) rotate(${swipe / 40}deg)` } : undefined}
          {...swipeProps}
        >
          <AskAround target={{ kind: 'card', id: card.id }}>
            <CardView
              key={card.id + pos}
              card={asked}
              animate={animate}
              large={!embedded}
              answered={back?.pos === pos ? back.outcome : undefined}
              onAnswered={setOutcome}
              onSource={onSource}
              onWiki={onWiki}
              kicker={glass && !deck ? data.decks.find((d) => d.id === card.deckId)?.title : undefined}
              corner={<AskButton target={{ kind: 'card', id: card.id }} card={asked} label="Ask Claude about this card" />}
            />
          </AskAround>
        </div>
      )}
      <div className={`grade-row flip-only ${outcome && !editing ? 'show' : ''}`}>
        {GRADES.map(({ g, label, cls }) => (
          <button key={g} className={`grade ${cls} ${suggested === g ? 'suggested' : ''}`} disabled={!outcome} onClick={() => rate(g)}>
            <b>{label}</b>
            <span>{extra ? (g === 1 ? 'once more' : 'practice') : cardLabel(data, card, g)}</span>
            <kbd>{g}</kbd>
          </button>
        ))}
      </div>
    </div>
  );
}
