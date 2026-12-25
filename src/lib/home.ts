/*
 * Home (pages/Home.tsx): three pages, each made for one design but usable in all of them (Settings → Design → Home).
 * Until one is picked, Home follows the design. Per device, like the design itself. Pure (tests/home.test.ts).
 */
import type { Dataset, Design, Item, Settings } from '../types';
import type { CalendarToday } from './api';
import { isNote, sortPinned } from './notes';

export type HomeStyle = 'panels' | 'number' | 'timeline';

/** ui key; '' or unset = the design's own page */
export const HOME_STYLE = 'home.style';

export const HOMES: { id: HomeStyle; letter: string; name: string; desc: string; design: Design }[] = [
  { id: 'panels', letter: 'A', name: 'Panels', desc: 'Your last pages, big. Below: cards due, pinned notes, up next.', design: 'dusk' },
  { id: 'number', letter: 'B', name: 'Big number', desc: 'How many cards are due, printed large, beside your day.', design: 'bold' },
  { id: 'timeline', letter: 'C', name: 'Day line', desc: 'Your day as a line across the page, then your last pages.', design: 'ribbed' },
];

export const ownHome = (design: Design): HomeStyle => HOMES.find((h) => h.design === design)?.id ?? 'panels';
export function homeStyle(s: Pick<Settings, 'design' | 'ui'>): HomeStyle {
  return HOMES.find((h) => h.id === s.ui[HOME_STYLE])?.id ?? ownHome(s.design);
}
/** pick a Home; the design's own one goes back to following the design */
export const withHome = (s: Settings, id: HomeStyle): Settings => ({ ...s, ui: { ...s.ui, [HOME_STYLE]: id === ownHome(s.design) ? '' : id } });

/** the notes on Home: the pinned ones, or the latest when nothing is pinned */
export function homeNotes(d: Dataset, max: number): { pinned: boolean; notes: Item[] } {
  const all = d.items.filter((i) => isNote(i) && !i.draft);
  const pinned = sortPinned(all);
  if (pinned.length) return { pinned: true, notes: pinned.slice(0, max) };
  return { pinned: false, notes: all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, max) };
}

export interface DayMark {
  key: string;
  title: string;
  start: number;
  /** place on the line in per cent */
  left: number;
  width: number;
  /** room for the words, up to the next mark */
  room: number;
}
const HOUR = 3600_000;

/** today's timed appointments on a line that runs from 8 to 20, or longer when the day is; what starts together shares one mark */
export function dayLine(events: CalendarToday['events'], now: number): { marks: DayMark[]; now: number | null; label: boolean } {
  const at = (h: number) => new Date(now).setHours(h, 0, 0, 0);
  const midnight = at(0);
  const timed = events
    .filter((e) => !e.allDay)
    .map((e) => ({ ...e, start: Math.max(midnight, e.start), end: Math.min(at(24), Math.max(e.end, e.start)) }))
    .filter((e) => e.end >= midnight && e.start < at(24))
    .sort((a, b) => a.start - b.start);
  const from = Math.min(at(8), ...timed.map((e) => Math.floor(e.start / HOUR) * HOUR));
  const to = Math.max(at(20), ...timed.map((e) => e.end));
  const pos = (t: number) => ((t - from) / (to - from)) * 100;
  const marks: DayMark[] = [];
  for (const e of timed) {
    const last = marks[marks.length - 1];
    if (last && pos(e.start) - last.left < 5) {
      last.title += `, ${e.title}`;
      last.width = Math.max(last.width, pos(e.end) - last.left);
    } else marks.push({ key: e.id, title: e.title, start: e.start, left: pos(e.start), width: Math.max(0.6, pos(e.end) - pos(e.start)), room: 0 });
  }
  marks.forEach((m, i) => (m.room = (marks[i + 1]?.left ?? 100) - m.left));
  const n = now >= from && now <= to ? pos(now) : null;
  // the word "Now" only where no appointment's words stand
  const label = n !== null && !marks.some((m) => n > m.left - 3 && n < m.left + Math.min(m.room, 16) + 3);
  return { marks, now: n, label };
}
