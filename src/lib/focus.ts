/*
 * The focus timer's arithmetic (components/FocusTimer.tsx) and the focus minutes in the statistics. A running timer is a
 * few wall-clock times, so closing the lid, reloading or switching pages neither loses nor stretches it. Pure
 * (tests/focus.test.ts).
 */
import type { Dataset, FocusLog } from '../types';
import { startOfDay, studyDay } from './ids';

export interface FocusRun {
  id: string;
  title: string;
  itemId?: string;
  /** when it began */
  at: number;
  /** planned length, "+5 min" included */
  minutes: number;
  endsAt: number;
  pausedAt?: number;
  /** a break: nothing is logged */
  rest?: boolean;
}

export const LENGTHS = [15, 25, 45];
export const BREAK_MINUTES = 5;
/** a round stopped early counts from this many minutes */
export const MIN_LOG = 5;
const MIN = 60_000;

export const startRun = (id: string, minutes: number, what: { title: string; itemId?: string; rest?: boolean }, now = Date.now()): FocusRun => ({
  id,
  title: what.title,
  ...(what.itemId ? { itemId: what.itemId } : {}),
  ...(what.rest ? { rest: true } : {}),
  at: now,
  minutes,
  endsAt: now + minutes * MIN,
});
export const leftMs = (r: FocusRun, now = Date.now()) => Math.max(0, r.endsAt - (r.pausedAt ?? now));
export const isOver = (r: FocusRun, now = Date.now()) => leftMs(r, now) === 0;
export const pause = (r: FocusRun, now = Date.now()): FocusRun => (r.pausedAt || isOver(r, now) ? r : { ...r, pausedAt: now });
export const resume = (r: FocusRun, now = Date.now()): FocusRun => {
  if (!r.pausedAt) return r;
  const { pausedAt, ...rest } = r;
  return { ...rest, endsAt: r.endsAt + (now - pausedAt) };
};
export const addMinutes = (r: FocusRun, n: number): FocusRun => ({ ...r, minutes: r.minutes + n, endsAt: r.endsAt + n * MIN });
/** whole minutes studied so far (pauses don't count) */
export const spentMinutes = (r: FocusRun, now = Date.now()) => Math.floor((r.minutes * MIN - leftMs(r, now)) / MIN);

export const logOf = (r: FocusRun, minutes: number): FocusLog => ({ id: r.id, at: r.at, minutes, title: r.title || 'Focus', ...(r.itemId ? { itemId: r.itemId } : {}) });
/** once per round, however often it is asked (two windows of the same app) */
export const addLog = (d: Dataset, log: FocusLog): Dataset => (d.focus?.some((f) => f.id === log.id) ? d : { ...d, focus: [...(d.focus ?? []), log] });

export function fmtLeft(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
}
export const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
export const doneText = (r: FocusRun, minutes = r.minutes) => (r.rest ? 'Break over' : r.title ? `${minutes} minutes on ${r.title}` : `${minutes} minutes of focus`);

export interface FocusStats {
  today: number;
  week: number;
  total: number;
  /** this week, Monday first */
  days: { day: number; minutes: number }[];
  /** all time, most first */
  lectures: { key: string; itemId?: string; title: string; minutes: number; week: number }[];
}

export function focusStats(d: Dataset, now = Date.now()): FocusStats {
  const t0 = studyDay(now);
  const monday = new Date(t0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => {
    const x = new Date(monday);
    x.setDate(x.getDate() + i);
    return { day: startOfDay(x.getTime()), minutes: 0 };
  });
  const by = new Map<string, FocusStats['lectures'][number]>();
  let total = 0;
  let today = 0;
  for (const f of d.focus ?? []) {
    const day = studyDay(f.at);
    const slot = days.find((x) => x.day === day);
    if (slot) slot.minutes += f.minutes;
    if (day === t0) today += f.minutes;
    total += f.minutes;
    const key = f.itemId ?? `t:${f.title}`;
    // the document's name as it is now
    const l = by.get(key) ?? { key, ...(f.itemId ? { itemId: f.itemId } : {}), title: d.items.find((i) => i.id === f.itemId)?.title ?? f.title, minutes: 0, week: 0 };
    l.minutes += f.minutes;
    if (slot) l.week += f.minutes;
    by.set(key, l);
  }
  return { today, week: days.reduce((a, x) => a + x.minutes, 0), total, days, lectures: [...by.values()].sort((a, b) => b.minutes - a.minutes) };
}
