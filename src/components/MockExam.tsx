/*
 * A timed practice exam (a QuizSet with `exam`): a start page, all questions on one page with a clock, then the result.
 * Nothing shows right or wrong before it is handed in. A running exam is kept in localStorage (per device) with its start
 * time, so closing or reloading only pauses the window, not the clock. Handing in saves a normal QuizResult with points;
 * open questions get their points from the person, beside the solution. Pure part: lib/mockExam.ts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Card, CardSource, ExamAnswer, QuizQuestion, QuizResult, QuizSet } from '../types';
import { useStore } from '../store';
import { uid } from '../lib/ids';
import { lastAttempt } from '../lib/quizzes';
import { newSrs } from '../lib/importers';
import { renderMarkdown } from '../lib/markdown';
import { stripSounds } from '../lib/sounds';
import { soundClick } from '../lib/audio';
import { videoClick } from '../lib/videoPlayer';
import { attemptPercent, autoPoints, clockText, gapsOf, gradeLine, isAnswered, isOpenQuestion, percentOf, pointsOf, pointsText, scoreExam, stripPoints, timeLeft, totalPoints } from '../lib/mockExam';
import { CardView, Md } from './CardView';
import { HiddenPicture } from './HiddenPicture';
import { AutoArea } from './AutoArea';
import { confirmDialog } from './Confirm';
import { Icon } from './Icon';
import '../styles/mockExam.css';

interface Run {
  start: number;
  noClock: boolean;
  answers: Record<string, ExamAnswer>;
}

const runKey = (quizId: string) => `mystudy:exam:${quizId}`;

function loadRun(quizId: string): Run | null {
  try {
    const r = JSON.parse(localStorage.getItem(runKey(quizId)) ?? 'null') as Run | null;
    return r && typeof r.start === 'number' && r.answers ? r : null;
  } catch {
    return null;
  }
}
function keepRun(quizId: string, r: Run | null) {
  try {
    if (r) localStorage.setItem(runKey(quizId), JSON.stringify(r));
    else localStorage.removeItem(runKey(quizId));
  } catch {
    // full or blocked storage: the exam goes on, it just doesn't survive a reload
  }
}

interface Props {
  set: QuizSet;
  onSource?: (s: CardSource) => void;
  onWiki?: (t: string) => void;
  onClose?: () => void;
  embedded?: boolean;
}

export function MockExam({ set, onSource, onWiki, onClose, embedded }: Props) {
  const { data, update } = useStore();
  const minutes = set.exam!.minutes;
  const [run, setRunState] = useState<Run | null>(() => loadRun(set.id));
  /** the finished attempt being looked at */
  const [shown, setShown] = useState<string | null>(null);
  const [noClock, setNoClock] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const setRun = (r: Run | null) => {
    keepRun(set.id, r);
    setRunState(r);
  };

  const result = shown ? data.quizzes.find((q) => q.id === shown) : undefined;
  const view = run ? 'running' : result?.exam ? 'result' : 'start';
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [view]);

  // the clock: only the display ticks, the time itself comes from the start
  const timed = !!run && !run.noClock;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!timed) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [timed]);
  const left = run ? timeLeft(run.start, minutes, Math.max(now, run.start)) : 0;
  const over = timed && left === 0;

  const answered = run ? set.questions.filter((q) => isAnswered(run.answers[q.id])).length : 0;

  /** the answers as they are when the confirm window closes */
  const latest = useRef(run);
  latest.current = run;

  const handIn = async () => {
    const open = set.questions.length - answered;
    if (open && !(await confirmDialog({ title: 'Hand in the exam?', body: open === 1 ? 'One question is not answered yet.' : `${open} questions are not answered yet.`, ok: 'Hand in' }))) return;
    const r = latest.current;
    if (!r) return;
    const answers = set.questions.map((q) => (isAnswered(r.answers[q.id]) ? r.answers[q.id] : null));
    const got = autoPoints(set.questions, answers);
    const { points, marks, correct } = scoreExam(set.questions, got);
    const total = set.questions.length;
    const q: QuizResult = { id: uid('q'), deckId: '', quizId: set.id, at: Date.now(), total, correct, answered: total, cardIds: set.questions.map((x) => x.id), marks, points, exam: { answers, got } };
    // only the latest attempt keeps its answers, so the data file stays small
    update((d) => ({ ...d, quizzes: [...d.quizzes.map((x) => (x.quizId === set.id && x.exam ? { ...x, exam: undefined } : x)), q].slice(-200) }));
    setRun(null);
    setShown(q.id);
  };

  const start = () => {
    setShown(null);
    setNow(Date.now());
    setRun({ start: Date.now(), noClock, answers: {} });
  };

  const closeTitle = view === 'running' ? (timed ? 'Close and continue later. The clock goes on.' : 'Close and continue later.') : 'Close';
  const close = onClose && (
    <button className="icon-btn" onClick={onClose} aria-label={closeTitle} title={closeTitle}>
      <Icon name="x" size={16} />
    </button>
  );
  const facts = `${set.questions.length} ${set.questions.length === 1 ? 'question' : 'questions'}, ${pointsText(totalPoints(set.questions))}, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const last = lastAttempt(data, set.id);

  return (
    <div className={`review quiz mock ${embedded ? 'embedded' : ''}`}>
      <div className="review-top">
        <span className="review-deck">
          <Icon name="quiz" size={15} /> <span>{view === 'start' ? 'Practice exam' : set.title}</span>
        </span>
        {run && (
          <>
            {timed && (
              <span className={`mock-time ${left <= 5 * 60_000 ? 'low' : ''}`} role="timer">
                {over ? 'Time is over' : `${clockText(left)} left`}
              </span>
            )}
            <span className="review-left">
              {answered} of {set.questions.length} answered
            </span>
            <button className="btn primary small" onClick={handIn}>
              Hand in
            </button>
          </>
        )}
        {close}
      </div>
      {over && run && (
        <div className="mock-over" role="alert">
          <p>
            <b>Time is over.</b> Your answers are kept.
          </p>
          <button className="btn primary" onClick={handIn}>
            Hand in
          </button>
          <button className="btn" onClick={() => setRun({ ...run, noClock: true })}>
            Go on without the clock
          </button>
        </div>
      )}

      <div className="mock-scroll" ref={scroller}>
        {view === 'start' && (
          <div className="mock-start">
            <h2>{set.title}</h2>
            <p className="mock-facts">{facts}</p>
            <p className="muted">You see the solutions after you hand it in.</p>
            {last && <p className="mock-last">Last time: {attemptPercent(last)} %</p>}
            <div className="mock-clockless">
              <button type="button" role="switch" aria-checked={noClock} aria-label="Without a clock" className={`switch ${noClock ? 'on' : ''}`} onClick={() => setNoClock(!noClock)} />
              <span aria-hidden="true" onClick={() => setNoClock(!noClock)}>
                Without a clock
              </span>
            </div>
            <div className="qr-acts">
              <button className="btn primary" onClick={start}>
                {last ? 'Take it again' : 'Start the exam'}
              </button>
              {last?.exam && (
                <button className="btn" onClick={() => setShown(last.id)}>
                  Look at it
                </button>
              )}
            </div>
          </div>
        )}

        {view === 'running' && run && (
          <ol className="mock-list">
            {set.questions.map((q, i) => (
              <li key={q.id}>
                <Question q={q} n={i + 1} answer={run.answers[q.id]} disabled={over} onWiki={onWiki} onChange={(a) => setRun({ ...run, answers: { ...run.answers, [q.id]: a } })} />
              </li>
            ))}
            <li className="mock-end">
              <button className="btn primary" onClick={handIn}>
                Hand in
              </button>
            </li>
          </ol>
        )}

        {view === 'result' && result && <Result set={set} result={result} onSource={onSource} onWiki={onWiki} onAgain={() => setShown(null)} onClose={onClose} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ one question of the running exam */

function Head({ q, n }: { q: QuizQuestion; n: number }) {
  return (
    <div className="mock-head">
      <span>Question {n}</span>
      <span>{pointsText(pointsOf(q))}</span>
    </div>
  );
}

function Question({ q, n, answer, disabled, onChange, onWiki }: { q: QuizQuestion; n: number; answer?: ExamAnswer; disabled: boolean; onChange: (a: ExamAnswer) => void; onWiki?: (t: string) => void }) {
  const picked = q.type === 'mc' && Array.isArray(answer) ? (answer as number[]) : [];
  const multi = (q.options?.filter((o) => o.correct).length ?? 0) > 1;
  const front = stripPoints(q.front);
  return (
    <fieldset className="mock-q" disabled={disabled}>
      <legend className="mock-sr">Question {n}</legend>
      <Head q={q} n={n} />
      {q.type === 'gap' ? (
        <Gaps front={front} values={Array.isArray(answer) ? (answer as string[]) : []} onChange={onChange} onWiki={onWiki} />
      ) : (
        !!front && <Md className="mock-front" src={front} onWiki={onWiki} />
      )}
      {q.hide && <HiddenPicture hide={q.hide} turned={false} />}
      {q.type === 'mc' && (
        <div className="cv-options">
          {multi && <span className="mock-note">Choose all that apply.</span>}
          {(q.options ?? []).map((o, i) => {
            const sel = picked.includes(i);
            return (
              <button key={i} type="button" className={`cv-option ${sel ? 'sel' : ''}`} aria-pressed={sel} onClick={() => onChange(sel ? picked.filter((x) => x !== i) : multi ? [...picked, i] : [i])}>
                <span className="cv-key">{sel ? '✓' : String.fromCharCode(65 + i)}</span>
                {/* highlights would give the answer away */}
                <Md inline src={stripSounds(o.text.replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1'))} onWiki={onWiki} />
              </button>
            );
          })}
        </div>
      )}
      {q.type === 'tf' && (
        <div className="cv-tf">
          {[true, false].map((v) => (
            <button key={String(v)} type="button" className={`cv-option ${answer === v ? 'sel' : ''}`} aria-pressed={answer === v} onClick={() => onChange(answer === v ? null : v)}>
              {v ? 'True' : 'False'}
            </button>
          ))}
        </div>
      )}
      {isOpenQuestion(q) && <AutoArea className="mock-text" rows={3} aria-label={`Your answer to question ${n}`} placeholder="Your answer" value={typeof answer === 'string' ? answer : ''} onChange={(e) => onChange(e.target.value)} />}
    </fieldset>
  );
}

/** a gap text with a field in every gap */
function Gaps({ front, values, onChange, onWiki }: { front: string; values: string[]; onChange: (v: string[]) => void; onWiki?: (t: string) => void }) {
  const gaps = useMemo(() => gapsOf({ front }), [front]);
  const html = useMemo(() => {
    let n = 0;
    const src = front.replace(/\{\{([^}]+)\}\}/g, () => `GAPSLOT${n++}X`);
    return renderMarkdown(src).replace(/GAPSLOT(\d+)X/g, '<span class="gap-slot" data-gap="$1"></span>');
  }, [front]);
  const ref = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  useLayoutEffect(() => {
    setSlots(Array.from(ref.current?.querySelectorAll<HTMLElement>('.gap-slot') ?? []));
  }, [html]);
  return (
    <>
      <div
        ref={ref}
        className="md mock-front"
        onClick={(e) => {
          if (soundClick(e) || videoClick(e)) return;
          const a = (e.target as HTMLElement).closest('a.wiki') as HTMLAnchorElement | null;
          if (!a) return;
          e.preventDefault();
          onWiki?.((a.dataset.wiki ?? '').split('|')[0]);
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {slots.map((el) => {
        const i = Number(el.dataset.gap);
        const g = gaps[i];
        if (!g) return null;
        const w = Math.max(8, ...g.answers.map((a) => a.length), (g.hint ?? '').length) + 1;
        return createPortal(
          <input
            className="gap-input"
            style={{ width: `${w}ch` }}
            aria-label={`Gap ${i + 1}`}
            autoComplete="off"
            placeholder={g.hint ?? ''}
            value={values[i] ?? ''}
            onChange={(e) => onChange(gaps.map((_, j) => (j === i ? e.target.value : (values[j] ?? ''))))}
          />,
          el,
          `g${i}`,
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ the result */

const asCard = (q: QuizQuestion): Card => ({ ...q, front: stripPoints(q.front), deckId: '', srs: newSrs(), createdAt: 0 }) as Card;

function yourAnswer(q: QuizQuestion, a: ExamAnswer): string {
  if (a === null || !isAnswered(a)) return '';
  if (typeof a === 'boolean') return a ? 'True' : 'False';
  if (typeof a === 'string') return a;
  if (q.type === 'mc') return (a as number[]).map((i) => stripSounds(q.options?.[i]?.text ?? '').replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1')).join('\n\n');
  return (a as string[]).map((x) => x.trim() || '(empty)').join(', ');
}

function Result({ set, result, onSource, onWiki, onAgain, onClose }: { set: QuizSet; result: QuizResult; onSource?: (s: CardSource) => void; onWiki?: (t: string) => void; onAgain: () => void; onClose?: () => void }) {
  const { update } = useStore();
  const exam = result.exam!;
  // the questions as they were asked; one that was removed since is left out
  const rows = result.cardIds.flatMap((id, i) => {
    const q = set.questions.find((x) => x.id === id);
    return q ? [{ q, i, answer: exam.answers[i] ?? null, got: exam.got[i] ?? null }] : [];
  });
  const cards = useMemo(() => new Map(set.questions.map((q) => [q.id, asCard(q)])), [set.questions]);
  const points = result.points ?? { got: 0, of: 0 };
  const unmarked = rows.filter((r) => r.got === null).length;

  const give = (i: number, n: number) =>
    update((d) => ({
      ...d,
      quizzes: d.quizzes.map((x) => {
        if (x.id !== result.id || !x.exam) return x;
        const got = x.exam.got.map((g, j) => (j === i ? n : g));
        // scored over the questions that still exist
        const here = x.cardIds.flatMap((id, j) => {
          const q = set.questions.find((z) => z.id === id);
          return q ? [{ q, j }] : [];
        });
        const s = scoreExam(here.map((h) => h.q), here.map((h) => got[h.j]));
        const marks = x.cardIds.map((_, j) => s.marks[here.findIndex((h) => h.j === j)] ?? x.marks?.[j] ?? '-').join('');
        return { ...x, exam: { ...x.exam, got }, points: s.points, marks, correct: marks.split('1').length - 1 };
      }),
    }));

  return (
    <div className="quiz-result mock-result">
      <div className="qr-top">
        <strong>{percentOf(points.got, points.of)}%</strong>
        <p aria-live="polite">
          <b>{gradeLine(points.got, points.of)}</b>
          {unmarked > 0 ? (unmarked === 1 ? 'One open question still needs your points.' : `${unmarked} open questions still need your points.`) : 'Your result is saved.'}
        </p>
      </div>
      <ol className="mock-list">
        {rows.map(({ q, i, answer, got }) => {
          const max = pointsOf(q);
          const open = isOpenQuestion(q);
          const mine = yourAnswer(q, answer);
          const step = max >= 3 ? 1 : 0.5;
          return (
            <li key={q.id} className="mock-q">
              <Head q={q} n={i + 1} />
              <CardView card={cards.get(q.id)!} showAnswer compact onSource={onSource} onWiki={onWiki} />
              <div className="mock-yours">
                <div className="mock-said">
                  <b>Your answer</b>
                  {!mine ? <span className="mock-none">You did not answer this question.</span> : open ? <p className="mock-written">{mine}</p> : <Md src={mine} />}
                </div>
                {open ? (
                  <div className="mock-points" role="group" aria-label={`Your points for question ${i + 1}`}>
                    <b>Your points</b>
                    <div>
                      <button className="btn small" aria-label="Fewer points" disabled={got === 0} onClick={() => give(i, Math.max(0, (got ?? 0) - step))}>
                        −
                      </button>
                      <output>
                        {got ?? '?'} of {max}
                      </output>
                      <button className="btn small" aria-label="More points" disabled={got !== null && got >= max} onClick={() => give(i, Math.min(max, (got ?? 0) + step))}>
                        +
                      </button>
                    </div>
                  </div>
                ) : (
                  <span className={`mock-mark ${got ? 'right' : 'wrong'}`}>
                    {got ? 'Right' : 'Wrong'}, {got ?? 0} of {max}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="qr-acts">
        <button className="btn" onClick={onAgain}>
          Take it again
        </button>
        {onClose && (
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
