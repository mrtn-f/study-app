/*
 * Quiz from a card set: up to 10 random cards, scored. Basic cards become multiple choice with the answers of other
 * cards of the set as distractors (when the set has enough of them); otherwise they are self-checked.
 * Progress is saved as a QuizResult, so an unfinished quiz shows in "Continue" on the start page.
 * `deckId` 'qz:<id>' runs a QuizSet instead (a quiz Claude made from documents): all its questions, shuffled;
 * 'mix:<id>,<id>' mixes questions of several (lib/quizPage.ts). Right / wrong is kept per question (`marks`): the strip at
 * the bottom shows it and leads back to an answered question. Answering never moves the card: the explanation comes out below.
 * A QuizSet with `exam` runs as a timed practice exam instead (MockExam.tsx).
 */
import { useEffect, useMemo, useState } from 'react';
import type { Card, CardSource, QuizResult } from '../types';
import { useStore } from '../store';
import { uid } from '../lib/ids';
import { dueLabel, quizDue } from '../lib/quizzes';
import { attemptMarks, mixIds, mixQuestions, scoreOf } from '../lib/quizPage';
import { newSrs } from '../lib/importers';
import { plainText } from '../lib/markdown';
import { CardView, type Outcome } from './CardView';
import { MockExam } from './MockExam';
import { AskAround, AskButton } from './AskClaude';
import type { AskTarget } from '../lib/asks';
import { Icon } from './Icon';
import '../styles/quizzes.css';

function toQuizCard(c: Card, pool: Card[]): Card {
  if (c.type !== 'basic' || !c.back) return c;
  const answer = c.back.trim();
  if (answer.length > 140) return c;
  const others = pool.filter((o) => o.id !== c.id && o.type === 'basic' && o.back && o.back.trim().length <= 140 && plainText(o.back) !== plainText(answer));
  if (others.length < 2) return c;
  const picks = [...others].sort(() => Math.random() - 0.5).slice(0, 3);
  return { ...c, type: 'mc', back: undefined, options: [{ text: answer, correct: true }, ...picks.map((o) => ({ text: o.back!.trim(), correct: false }))] };
}

interface QuizProps {
  deckId: string;
  onSource?: (s: CardSource) => void;
  onWiki?: (t: string) => void;
  onClose?: () => void;
  embedded?: boolean;
}

/** a practice exam runs as a whole (MockExam), everything else question by question */
export function Quiz(props: QuizProps) {
  const { data } = useStore();
  const set = props.deckId.startsWith('qz:') ? data.quizSets.find((z) => z.id === props.deckId.slice(3)) : undefined;
  return set?.exam && set.questions.length ? <MockExam key={set.id} set={set} {...props} /> : <StepQuiz {...props} />;
}

function StepQuiz({ deckId, onSource, onWiki, onClose, embedded }: QuizProps) {
  const { data, update } = useStore();
  const quizId = deckId.startsWith('qz:') ? deckId.slice(3) : undefined;
  const set = quizId ? data.quizSets.find((z) => z.id === quizId) : undefined;
  const deck = quizId ? undefined : data.decks.find((d) => d.id === deckId);
  const mix = mixIds(deckId);
  const mixed = mix.length > 0;
  const pool = useMemo<Card[]>(
    () =>
      quizId || mixed
        ? (mixed ? data.quizSets.filter((z) => mix.includes(z.id)).flatMap((z) => z.questions) : (set?.questions ?? [])).map((q) => ({ ...q, deckId: '', srs: newSrs(), createdAt: 0 }) as Card)
        : data.cards.filter((c) => c.deckId === deckId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.cards, deckId, set?.updatedAt],
  );
  const mine = (q: QuizResult) => (quizId ? q.quizId === quizId : !q.quizId && q.deckId === deckId);

  // resume an unfinished quiz of this set, else start a new one
  const [quiz, setQuiz] = useState<QuizResult>(() => {
    const open = mixed ? undefined : data.quizzes.filter((q) => mine(q) && q.answered < q.total).sort((a, b) => b.at - a.at)[0];
    if (open && open.cardIds.every((id) => pool.some((c) => c.id === id))) return open;
    return fresh();
  });
  // a mix and "Repeat the wrong ones" are practice: no result is kept, so they don't move when a quiz comes back
  const [practice, setPractice] = useState(mixed);
  function attempt(ids: string[]): QuizResult {
    return { id: uid('q'), deckId: quizId || mixed ? '' : deckId, quizId, at: Date.now(), total: ids.length, correct: 0, answered: 0, cardIds: ids, marks: '' };
  }
  function fresh(): QuizResult {
    if (mixed) return attempt(mixQuestions(data, mix).map((q) => q.id));
    return attempt(
      [...pool]
        .sort(() => Math.random() - 0.5)
        .slice(0, quizId ? pool.length : 10)
        .map((c) => c.id),
    );
  }
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** an answered question looked at again */
  const [look, setLook] = useState<number | null>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);

  const quizCards = useMemo(() => {
    const m = new Map<string, Card>();
    for (const id of quiz.cardIds) {
      const c = pool.find((x) => x.id === id);
      if (c) m.set(id, quizId || mixed ? c : toQuizCard(c, pool));
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz.id]);

  const save = (q: QuizResult, kept = !practice) => {
    setQuiz(q);
    if (kept) update((d) => ({ ...d, quizzes: [...d.quizzes.filter((x) => x.id !== q.id), q].slice(-200) }));
  };

  const marks = attemptMarks(quiz);
  const wrong = quiz.cardIds.filter((_, i) => marks[i] === '0');
  const card = quizCards.get(quiz.cardIds[look ?? quiz.answered]);
  // a quiz Claude made keeps saved questions on its question, a quick quiz from a set on the card itself
  const askTarget = (id: string): AskTarget => {
    const from = quizId ?? (mixed ? data.quizSets.find((z) => mix.includes(z.id) && z.questions.some((q) => q.id === id))?.id : undefined);
    return from ? { kind: 'quiz', quizId: from, id } : { kind: 'card', id };
  };
  useEffect(() => setOutcome(null), [quiz.answered, quiz.id]);
  // no room below the card (a small window): slide up just far enough to read the explanation
  useEffect(() => {
    const stage = aside?.parentElement;
    if (!stage || !aside) return;
    if (!outcome) return void (stage.scrollTop = 0);
    const by = aside.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom + 12;
    if (by > 0) stage.scrollBy({ top: by, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [outcome, aside]);

  const next = (selfRight?: boolean) => {
    const right = outcome === 'right' || selfRight === true;
    save({ ...quiz, answered: quiz.answered + 1, correct: quiz.correct + (right ? 1 : 0), marks: marks + (right ? '1' : '0'), at: Date.now() });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]')) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (look !== null) {
        e.preventDefault();
        setLook(null);
      } else if (outcome && outcome !== 'revealed') {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!pool.length)
    return (
      <div className={`review empty ${embedded ? 'embedded' : ''}`}>
        <div className="review-done">
          <h2>{mixed ? 'These quizzes have no questions' : quizId ? (set ? 'This quiz has no questions' : 'This quiz was deleted') : 'This set has no cards yet'}</h2>
          {onClose && <button className="btn" onClick={onClose}>Back</button>}
        </div>
      </div>
    );

  const title = mixed
    ? `Mix of ${mix.map((id) => data.quizSets.find((z) => z.id === id)?.title).filter(Boolean).join(', ')}`
    : set
      ? set.title
      : `${deck?.title} · quiz`;

  if (quiz.answered >= quiz.total) {
    const pct = scoreOf(quiz);
    const back = set && !practice ? dueLabel(quizDue(data, set)) : '';
    const why = back ? (back === 'Due now' ? 'It is due again now.' : `Comes back ${back.startsWith('In') || back.startsWith('To') ? back.toLowerCase() : `on ${back}`}.`) : practice ? 'Practice, so no score was saved.' : '';
    return (
      <div className={`review quiz ${embedded ? 'embedded' : ''}`}>
        <div className="quiz-result">
          <div className="qr-top">
            <strong>{pct}%</strong>
            <p>
              <b>{title}</b>
              {quiz.correct} of {quiz.total} right. {why}
            </p>
          </div>
          <Marks marks={marks} n={quiz.total} className="big" />
          {wrong.length > 0 && (
            <div className="quiz-wrong">
              {wrong.map((id) => {
                const c = quizCards.get(id);
                return c ? <CardView key={id} card={c} showAnswer compact onSource={onSource} onWiki={onWiki} /> : null;
              })}
            </div>
          )}
          <div className="qr-acts">
            {wrong.length > 0 && (
              <button
                className="btn primary"
                onClick={() => {
                  setPractice(true);
                  save(attempt(wrong), false);
                }}
              >
                Repeat the {wrong.length === 1 ? 'wrong one' : `${wrong.length} wrong ones`}
              </button>
            )}
            <button
              className="btn"
              onClick={() => {
                setPractice(mixed);
                save(fresh(), !mixed);
              }}
            >
              {quizId ? 'Take it again' : mixed ? 'New mix' : 'New quiz'}
            </button>
            {onClose && (
              <button className={`btn ${wrong.length ? '' : 'primary'}`} onClick={onClose}>
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`review quiz ${embedded ? 'embedded' : ''}`}>
      <div className="review-top">
        <span className="review-deck">
          <Icon name="quiz" size={15} /> <span>{practice && !mixed ? `${title}, the wrong ones` : title}</span>
        </span>
        <span className="review-left">
          {(look ?? quiz.answered) + 1} of {quiz.total}
        </span>
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label={practice ? 'Close' : 'Close, continue later'} title={practice ? 'Close' : 'Close, continue later'}>
            <Icon name="x" size={16} />
          </button>
        )}
      </div>
      <div className="review-stage quiz-stage">
        {card && (
          <AskAround target={askTarget(card.id)}>
            <CardView
              key={card.id + quiz.id + (look !== null)}
              card={card}
              showAnswer={look !== null}
              onAnswered={look === null ? setOutcome : undefined}
              onSource={onSource}
              onWiki={onWiki}
              aside={aside}
              corner={<AskButton target={askTarget(card.id)} card={card} label="Ask Claude about this question" />}
            />
          </AskAround>
        )}
        <aside ref={setAside} className="quiz-why" aria-live="polite" />
      </div>
      <div className="quiz-dock">
        <div className="qz-strip">
          {quiz.cardIds.map((id, i) => {
            const m = i < quiz.answered ? marks[i] : i === quiz.answered && outcome && outcome !== 'revealed' ? (outcome === 'right' ? '1' : '0') : '-';
            return (
              <button
                key={id}
                className={`${MARK[m]} ${i === (look ?? quiz.answered) ? 'now' : ''}`}
                disabled={i > quiz.answered}
                aria-label={`Question ${i + 1}${m === '1' ? ', right' : m === '0' ? ', wrong' : ''}`}
                onClick={() => setLook(i < quiz.answered ? i : null)}
              >
                <i />
              </button>
            );
          })}
        </div>
        {look !== null ? (
          <button className="grade good suggested" onClick={() => setLook(null)}>
            <b>Back to question {quiz.answered + 1}</b>
          </button>
        ) : outcome === 'revealed' ? (
          <>
            <button className="grade again" onClick={() => next(false)}>
              <b>I didn't know</b>
            </button>
            <button className="grade good" onClick={() => next(true)}>
              <b>I knew it</b>
            </button>
          </>
        ) : (
          <button className="grade good suggested" disabled={!outcome} onClick={() => next()}>
            <b>{quiz.answered + 1 === quiz.total ? 'See result' : 'Next question'}</b>
          </button>
        )}
      </div>
    </div>
  );
}

const MARK: Record<string, string> = { '1': 'r', '0': 'w', '-': 'n' };

/** one box per question: filled = right, open with a stroke = wrong, faint = not answered (or not known, in older attempts) */
export function Marks({ marks, n = marks.length, className = '' }: { marks: string; n?: number; className?: string }) {
  return (
    <span className={`qz-marks ${className}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={MARK[marks[i] ?? '-']} />
      ))}
    </span>
  );
}
