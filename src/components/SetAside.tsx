/*
 * The cards the app has set aside (review option "Set aside hard cards"): both sides, how often each was forgotten,
 * edit it in place or bring it back into the reviews. Opened from the review options, the end of a review, Stats and ⌘K.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Card } from '../types';
import { useStore } from '../store';
import { cardFace } from '../lib/cardFormat';
import { setCardsOff } from '../lib/cardActions';
import { decksInScope } from '../lib/supersets';
import { bringBack, missed, setAside } from '../lib/reviewEnd';
import { ownerTitle } from '../lib/studyOptions';
import { stripSounds } from '../lib/sounds';
import { Md } from './CardView';
import { HiddenPicture } from './HiddenPicture';
import { Icon } from './Icon';
import { CardForm } from './Workshop';

const EVENT = 'mystudy:set-aside';
/** '' = every set, else a set id or 'g:<superset>' */
export const openSetAside = (scope = '') => window.dispatchEvent(new CustomEvent(EVENT, { detail: scope }));

export function SetAsideHost() {
  const [scope, setScope] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setScope((e as CustomEvent<string>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return scope === null ? null : createPortal(<SetAside scope={scope} onClose={() => setScope(null)} />, document.body);
}

function SetAside({ scope, onClose }: { scope: string; onClose: () => void }) {
  const { data, update } = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const cards = setAside(data, scope);
  const inScope = new Set((scope ? decksInScope(data, scope) : data.decks).map((k) => k.id));
  const off = data.cards.filter((c) => c.off && inScope.has(c.deckId));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (editing) setEditing(null);
      else onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, editing]);
  const back = (ids: string[]) => update((d) => bringBack(d, ids));
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sa-modal" role="dialog" aria-label="Cards set aside">
        <div className="so-head">
          <div>
            <h2>Cards set aside</h2>
            <p className="so-path muted">
              {cards.length ? `${scope ? `In “${ownerTitle(data, scope)}”. ` : ''}Forgotten so often that they are left out of reviews. Make them simpler, then bring them back.` : 'No card is set aside. Review options → Set aside hard cards decides when that happens.'}
            </p>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <SlipList cards={cards} editing={editing} onEdit={setEditing} onBack={(id) => back([id])} sets />
        {off.length > 0 && (
          <>
            <h3>Out of rotation</h3>
            <p className="muted">Not asked until you put them back.</p>
            <SlipList cards={off} editing={editing} onEdit={setEditing} onBack={(id) => update((d) => setCardsOff(d, [id], false))} backLabel="Put back" note={() => ''} sets />
          </>
        )}
        {cards.length > 1 && (
          <div className="modal-acts">
            <button className="btn ghost small" onClick={() => back(cards.map((c) => c.id))}>
              Bring back all {cards.length}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** cards with both sides, how often they were missed and an Edit button that opens the form in place */
export function SlipList({ cards, editing, onEdit, onBack, sets, backLabel = 'Bring back', note = missed }: { cards: Card[]; editing: string | null; onEdit: (id: string | null) => void; onBack?: (id: string) => void; sets?: boolean; backLabel?: string; note?: (c: Card) => string }) {
  const { data } = useStore();
  const answer = (c: Card) =>
    c.type === 'mc' ? (c.options ?? []).filter((o) => o.correct).map((o) => o.text).join(', ') : c.type === 'tf' ? (c.truth ? 'True' : 'False') : c.type === 'gap' ? '' : (c.back ?? '');
  return (
    <ul className="slip">
      {cards.map((c) => {
        const deck = data.decks.find((k) => k.id === c.deckId);
        return (
          <li key={c.id}>
            {editing === c.id && deck ? (
              <CardForm deck={deck} card={c} onDone={() => onEdit(null)} />
            ) : (
              <div className="slip-row">
                <span className="slip-q">
                  {c.hide && <HiddenPicture hide={c.hide} small />}
                  <Md inline src={cardFace(c)} />
                </span>
                <span className="slip-a">
                  <Md inline src={stripSounds(answer(c)).split('\n')[0]} />
                </span>
                <span className="slip-n">
                  {note(c)}
                  {sets && deck && <i>{deck.title}</i>}
                </span>
                <button className="btn small" onClick={() => onEdit(c.id)}>
                  Edit
                </button>
                {onBack && (
                  <button className="btn small" onClick={() => onBack(c.id)}>
                    {backLabel}
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
