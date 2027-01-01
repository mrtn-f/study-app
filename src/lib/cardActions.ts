/* What the ☰ menu of a card does (components/CardMenu.tsx, connector flashcards_card). Pure functions. */
import type { Card, Dataset } from '../types';
import { DAY, studyDay, studyDayStart } from './ids';
import { newSrs } from './importers';

const change = (d: Dataset, ids: string[], fn: (c: Card) => Card): Dataset => ({ ...d, cards: d.cards.map((c) => (ids.includes(c.id) ? fn(c) : c)) });

/** out of rotation: the card stays in its set, but no review asks it until it is put back */
export const setCardsOff = (d: Dataset, ids: string[], off: boolean) => change(d, ids, (c) => ({ ...c, off: off || undefined }));

/** the card comes up again in `days` flashcard days (0 = today), keeping its ease and history */
export const reviewIn = (d: Dataset, ids: string[], days: number, now = Date.now()) =>
  change(d, ids, (c) => {
    const n = Math.max(0, Math.round(days));
    return { ...c, srs: { ...c.srs, due: studyDayStart(now, n), interval: Math.max(1, n), reps: Math.max(1, c.srs.reps), last: c.srs.last ?? now } };
  });

/** flashcard days from today to a picked date ('2027-01-31'); the past counts as today */
export const daysTo = (date: string, now = Date.now()) => Math.max(0, Math.round((studyDay(new Date(`${date}T12:00:00`).getTime()) - studyDay(now)) / DAY));

/** as if never studied (the answers given stay in the statistics) */
export const resetCards = (d: Dataset, ids: string[]) => change(d, ids, (c) => ({ ...c, srs: newSrs(), keptAt: undefined }));

/** ⇧@ on any layout: the @ character (⌥L on a German Mac), the US key for it, or ⇧⌥L */
export const isOffKey = (e: { key: string; code: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  !e.metaKey && (!e.ctrlKey || e.altKey) && (e.key === '@' || (e.shiftKey && (e.code === 'Digit2' || (e.altKey && e.code === 'KeyL'))));
