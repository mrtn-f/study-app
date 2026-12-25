/*
 * Quiz from a card set: up to 10 random cards, scored. Basic cards become multiple choice with the answers of other
 * cards of the set as distractors (when the set has enough of them); otherwise they are self-checked.
 * Progress is saved as a QuizResult, so an unfinished quiz shows in "Continue" on the start page.
 * `deckId` 'qz:<id>' runs a QuizSet instead (a quiz Claude made from documents): all its questions, shuffled.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Card, CardSource, QuizResult } from '../types';
import { useStore } from '../store';
import { uid } from '../lib/ids';
import { newSrs } from '../lib/importers';
import { plainText } from '../lib/markdown';
import { CardView, type Outcome } from './CardView';
import { AskAround, AskButton } from './AskClaude';
import type { AskTarget } from '../lib/asks';
import { Icon } from './Icon';

function toQuizCard(c: Card, pool: Card[]): Card {
  if (c.type !== 'basic' || !c.back) return c;
  const answer = c.back.trim();
  if (answer.length > 140) return c;
  const others = pool.filter((o) => o.id !== c.id && o.type === 'basic' && o.back && o.back.trim().length <= 140 && plainText(o.back) !== plainText(answer));
  if (others.length < 2) return c;
  const picks = [...others].sort(() => Math.random() - 0.5).slice(0, 3);
  return { ...c, type: 'mc', back: undefined, options: [{ text: answer, correct: true }, ...picks.map((o) => ({ text: o.back!.trim(), correct: false }))] };
}

export function Quiz({
  deckId,
  onSource,
  onWiki,
  onClose,
  embedded,
}: {
  deckId: string;
  onSource?: (s: CardSource) => void;
  onWiki?: (t: string) => void;
  onClose?: () => void;
  embedded?: boolean;
}) {
  const { data, update } = useStore();
  const quizId = deckId.startsWith('qz:') ? deckId.slice(3) : undefined;
  const set = quizId ? data.quizSets.find((z) => z.id === quizId) : undefined;
  const deck = quizId ? undefined : data.decks.find((d) => d.id === deckId);
  const pool = useMemo<Card[]>(
    () => (quizId ? (set?.questions ?? []).map((q) => ({ ...q, deckId: '', srs: newSrs(), createdAt: 0 }) as Card) : data.cards.filter((c) => c.deckId === deckId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.cards, deckId, set?.updatedAt],
  );
  const mine = (q: QuizResult) => (quizId ? q.quizId === quizId : !q.quizId && q.deckId === deckId);

  // resume an unfinished quiz of this set, else start a new one
  const [quiz, setQuiz] = useState<QuizResult>(() => {
    const open = data.quizzes.filter((q) => mine(q) && q.answered < q.total).sort((a, b) => b.at - a.at)[0];
    if (open && open.cardIds.every((id) => pool.some((c) => c.id === id))) return open;
    return fresh();
  });
  function fresh(): QuizResult {
    const ids = [...pool]
      .sort(() => Math.random() - 0.5)
      .slice(0, quizId ? pool.length : 10)
      .map((c) => c.id);
    return { id: uid('q'), deckId: quizId ? '' : deckId, quizId, at: Date.now(), total: ids.length, correct: 0, answered: 0, cardIds: ids };
  }
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [wrong, setWrong] = useState<string[]>([]);

  const quizCards = useMemo(() => {
    const m = new Map<string, Card>();
    for (const id of quiz.cardIds) {
      const c = pool.find((x) => x.id === id);
      if (c) m.set(id, quizId ? c : toQuizCard(c, pool));
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz.id]);

  const save = (q: QuizResult) => {
    setQuiz(q);
    update((d) => ({ ...d, quizzes: [...d.quizzes.filter((x) => x.id !== q.id), q].slice(-200) }));
  };

  const card = quizCards.get(quiz.cardIds[quiz.answered]);
  // a quiz Claude made keeps saved questions on its question, a quick quiz from a set on the card itself
  const askTarget = (id: string): AskTarget => (quizId ? { kind: 'quiz', quizId, id } : { kind: 'card', id });
  useEffect(() => setOutcome(null), [quiz.answered, quiz.id]);

  const next = (selfRight?: boolean) => {
    const right = outcome === 'right' || selfRight === true;
    if (!right && card) setWrong((w) => [...w, card.id]);
    save({ ...quiz, answered: quiz.answered + 1, correct: quiz.correct + (right ? 1 : 0), at: Date.now() });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]')) return;
      if (outcome && outcome !== 'revealed' && (e.key === 'Enter' || e.key === ' ')) {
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
          <h2>{quizId ? (set ? 'This quiz has no questions' : 'This quiz was deleted') : 'This set has no cards yet'}</h2>
          {onClose && <button className="btn" onClick={onClose}>Back</button>}
        </div>
      </div>
    );

  if (quiz.answered >= quiz.total) {
    const pct = Math.round((quiz.correct / Math.max(1, quiz.total)) * 100);
    return (
      <div className={`review ${embedded ? 'embedded' : ''}`}>
        <div className="review-done">
          <div className="score-ring" style={{ ['--p' as string]: pct }}>
            <b>{pct}%</b>
          </div>
          <h2>
            {quiz.correct} of {quiz.total} right
          </h2>
          <p>{pct >= 90 ? 'Excellent!' : pct >= 70 ? 'Good work.' : pct >= 50 ? 'Getting there.' : 'Worth another round.'}</p>
          {wrong.length > 0 && (
            <div className="quiz-wrong">
              <p className="eyebrow">TO LOOK AT AGAIN</p>
              {wrong.map((id) => {
                const c = quizCards.get(id);
                return c ? <CardView key={id} card={c} showAnswer compact onSource={onSource} onWiki={onWiki} /> : null;
              })}
            </div>
          )}
          <div className="cv-row">
            <button
              className="btn primary"
              onClick={() => {
                setWrong([]);
                save(fresh());
              }}
            >
              {quizId ? 'Take it again' : 'New quiz'}
            </button>
            {onClose && (
              <button className="btn" onClick={onClose}>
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
          <Icon name="quiz" size={15} /> {set ? set.title : `${deck?.title} · quiz`}
        </span>
        <span className="review-left">
          {quiz.answered + 1} / {quiz.total}
        </span>
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label="Close quiz">
            <Icon name="x" size={16} />
          </button>
        )}
      </div>
      <div className="review-bar">
        <span style={{ width: `${(quiz.answered / quiz.total) * 100}%` }} />
      </div>
      <div className="review-stage">
        {card && (
          <AskAround target={askTarget(card.id)}>
            <CardView
              key={card.id + quiz.id}
              card={card}
              onAnswered={setOutcome}
              onSource={onSource}
              onWiki={onWiki}
              corner={<AskButton target={askTarget(card.id)} card={card} label="Ask Claude about this question" />}
            />
          </AskAround>
        )}
      </div>
      <div className={`grade-row ${outcome ? 'show' : ''}`}>
        {outcome === 'revealed' ? (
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
            <kbd>↵</kbd>
          </button>
        )}
      </div>
    </div>
  );
}
