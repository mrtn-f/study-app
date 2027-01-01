/*
 * The ☰ menu of the card in a review: out of rotation (⇧@), next review date, skip, start over, move, duplicate,
 * show in notes, delete. What leaves the review is reported with `onGone`, which offers Undo.
 */
import { useState } from 'react';
import type { Card } from '../types';
import { useStore } from '../store';
import { daysTo, resetCards, reviewIn } from '../lib/cardActions';
import { todayKey, uid } from '../lib/ids';
import { newSrs } from '../lib/importers';
import { plainText } from '../lib/markdown';
import { deletePictureCard } from '../lib/hideParts';
import { confirmDialog } from './Confirm';
import { Popover } from './FolderPicker';
import { Icon } from './Icon';
import { toast } from './Toast';

const WHEN = [
  ['Tomorrow', 1],
  ['In 3 days', 3],
  ['In 1 week', 7],
  ['In 2 weeks', 14],
  ['In 1 month', 30],
] as const;

export function CardMenu({
  card,
  at,
  onClose,
  onEdit,
  onOff,
  onSkip,
  onGone,
  onSource,
}: {
  card: Card;
  at: DOMRect;
  onClose: () => void;
  onEdit: () => void;
  onOff: () => void;
  onSkip: () => void;
  /** the card leaves this review; `keep` = it is asked again in it (start over, due today) */
  onGone: (message: string, keep?: boolean) => void;
  onSource?: () => void;
}) {
  const { data, update } = useStore();
  const [view, setView] = useState<'main' | 'when' | 'move'>('main');
  const others = data.decks.filter((k) => k.id !== card.deckId);
  const done = (run: () => void) => () => (onClose(), run());
  const when = (days: number) => {
    onClose();
    onGone(days ? `Next review in ${days} day${days === 1 ? '' : 's'}` : 'Due today', days === 0);
    update((d) => reviewIn(d, [card.id], days));
  };
  const remove = async () => {
    onClose();
    if (!(await confirmDialog({ title: 'Delete this card?', body: plainText(card.front).slice(0, 120), ok: 'Delete', danger: true }))) return;
    onGone('Card deleted');
    update((d) => ({ ...d, cards: deletePictureCard(d.cards, card) }));
  };
  const item = (icon: string, label: string, run: () => void, extra?: { keys?: string; danger?: boolean; more?: boolean }) => (
    <button role="menuitem" className={extra?.danger ? 'danger' : ''} onClick={run}>
      <Icon name={icon} size={14} /> {label}
      {extra?.keys && <kbd>{extra.keys}</kbd>}
      {extra?.more && <Icon name="chevronRight" size={13} />}
    </button>
  );
  return (
    <Popover at={at} onClose={onClose} width={250} sheet="Card options">
      <div className="ctx-menu card-menu" role="menu">
        {view === 'main' && (
          <>
            {item('edit', 'Edit card', done(onEdit))}
            {item('eye', 'Take out of rotation', done(onOff), { keys: '⇧@' })}
            {item('calendar', 'Next review…', () => setView('when'), { more: true })}
            {item('chevronRight', 'Skip for now', done(onSkip))}
            {item('undo', 'Start over as new', done(() => (onGone('The card starts over', true), update((d) => resetCards(d, [card.id])))))}
            {others.length > 0 && item('cards', 'Move to set…', () => setView('move'), { more: true })}
            {!card.hide &&
              item('copy', 'Duplicate', done(() => {
                update((d) => ({ ...d, cards: [...d.cards, { ...card, id: uid('c'), srs: newSrs(), createdAt: Date.now(), seenAt: undefined, keptAt: undefined, asks: undefined }] }));
                toast('Card duplicated');
              }))}
            {onSource && item('link', 'Show in notes', done(onSource))}
            {item('trash', 'Delete card', () => void remove(), { danger: true })}
          </>
        )}
        {view !== 'main' && item('chevronLeft', view === 'when' ? 'Next review' : 'Move to set', () => setView('main'))}
        {view === 'when' && (
          <>
            {WHEN.map(([label, days]) => (
              <button key={days} role="menuitem" onClick={() => when(days)}>
                {label}
              </button>
            ))}
            <label className="cm-date">
              On a date
              <input type="date" min={todayKey()} onChange={(e) => e.target.value && e.target.value >= todayKey() && when(daysTo(e.target.value))} />
            </label>
          </>
        )}
        {view === 'move' &&
          others.map((k) => (
            <button
              key={k.id}
              role="menuitem"
              onClick={done(() => {
                update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, deckId: k.id } : c)) }));
                toast(`Moved to “${k.title}”`, { label: 'Undo', run: () => update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, deckId: card.deckId } : c)) })) });
              })}
            >
              <span className="pl-dot" style={{ background: k.color }} /> {k.title}
            </button>
          ))}
      </div>
    </Popover>
  );
}
