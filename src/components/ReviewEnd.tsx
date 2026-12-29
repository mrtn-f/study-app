/*
 * The end of a review: how the cards went, how much is due tomorrow, the cards that keep slipping (with their editor)
 * and what to do next. Numbers: lib/reviewEnd.ts.
 */
import { useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { dueTomorrow, setAside, slipTitle, slipping, summary, type Answer } from '../lib/reviewEnd';
import { SlipList, openSetAside } from './SetAside';

const NAMES = ['Again', 'Hard', 'Good', 'Easy'];
const n = (k: number, w: string) => `${k.toLocaleString('en-US')} ${w}${k === 1 ? '' : 's'}`;

export function ReviewEnd({
  scope,
  answers,
  began,
  extra,
  more,
  note,
  undo,
  onMore,
  onRepeat,
  onQuiz,
  onClose,
}: {
  scope: string;
  answers: Answer[];
  began: number;
  /** an extra round of the hard cards: nothing was scheduled */
  extra: boolean;
  /** cards due again by now */
  more: number;
  /** the ticked MyCalendar habit */
  note?: string | null;
  undo?: ReactNode;
  onMore: () => void;
  onRepeat: (ids: string[]) => void;
  onQuiz?: () => void;
  onClose?: () => void;
}) {
  const { data } = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const s = summary(answers, began);
  const tomorrow = dueTomorrow(data, scope);
  const slips = slipping(data, s.hard);
  const aside = setAside(data, scope).length;
  const hard = s.hard.filter((id) => data.cards.some((c) => c.id === id));
  return (
    <div className="review-end">
      <h1>{n(s.cards, 'card')} done</h1>
      <p className="re-sub">
        {n(s.minutes, 'minute')}. {extra ? 'Extra practice, so the schedule stays as it is.' : tomorrow ? `Tomorrow ${n(tomorrow, 'card')} ${tomorrow === 1 ? 'is' : 'are'} due.` : 'Nothing is due tomorrow.'}
      </p>
      {note && <p className="ok-note">✓ {note}</p>}
      <div className="re-bar" role="img" aria-label={s.by.flatMap((k, i) => (k ? [`${k} ${NAMES[i]}`] : [])).join(', ')}>
        {s.by.map((k, i) =>
          k ? (
            <div key={i} className={NAMES[i].toLowerCase()} style={{ flexGrow: k }}>
              <i />
              <span>
                {k} {NAMES[i]}
              </span>
            </div>
          ) : null,
        )}
      </div>
      {slips.length > 0 && (
        <section>
          <h2>{slipTitle(slips.length)}</h2>
          <p>A picture, an example or a simpler question usually helps more than another repetition.</p>
          <SlipList cards={slips} editing={editing} onEdit={setEditing} />
        </section>
      )}
      <div className="re-acts">
        {more > 0 && (
          <button className="btn primary" onClick={onMore}>
            Review {more} more
          </button>
        )}
        {onClose && (
          <button className={`btn ${more ? '' : 'primary'}`} onClick={onClose}>
            Done
          </button>
        )}
        {hard.length > 0 && (
          <button className="btn" onClick={() => onRepeat(hard)} title="Practice only: the schedule stays as it is">
            Repeat the {hard.length === 1 ? 'hard one' : `${hard.length} hard ones`}
          </button>
        )}
        {onQuiz && (
          <button className="btn" onClick={onQuiz}>
            Quiz on this set
          </button>
        )}
        {undo}
        {aside > 0 && (
          <button className="link re-aside" onClick={() => openSetAside(scope === 'sel' ? '' : scope)}>
            {n(aside, 'card')} set aside
          </button>
        )}
      </div>
    </div>
  );
}
