/*
 * MyCalendar link: today's appointments and habits from MyCalendar's data file (same Mac), and ticking the habit the
 * user picked in Settings → MyCalendar when today's flashcard reviews are done. Only that habit and the
 * uni tasks linked to reviewed files (src/lib/uniLinks.ts) are ever written (rev bumped like MyCalendar's own connector does, so the open MyCalendar app reloads).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Item } from '../src/types';
import { pushUni, uniStates, type CalUni, type UniState } from '../src/lib/uniLinks';
import { CALENDAR_FILE } from './paths';

interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  byWeekday?: number[];
  until?: string;
  count?: number;
}
interface CalEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay?: boolean;
  location?: string;
  calendarId?: string;
  categoryId?: string;
  recurrence?: Recurrence;
  exdates?: string[];
  sportSessionId?: string;
}
interface Habit {
  id: string;
  name: string;
  emoji?: string;
  perDay: number;
  kind: 'build' | 'limit';
  archived?: boolean;
  pausedFrom?: string;
  log: Record<string, number>;
  sport?: string;
}

export interface TodayEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location?: string;
  uni: boolean;
}
export interface TodayHabit {
  id: string;
  name: string;
  emoji?: string;
  done: boolean;
}
export interface CalendarToday {
  connected: boolean;
  reason?: string;
  events: TodayEvent[];
  habits: TodayHabit[];
}

const DAY = 86_400_000;
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function readCalendar(): { raw: Record<string, unknown> & { rev?: number }; user: { events?: CalEvent[]; habits?: Habit[]; uni?: CalUni } } | null {
  if (!existsSync(CALENDAR_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(CALENDAR_FILE, 'utf8'));
    return { raw, user: raw.user ?? raw };
  } catch {
    return null;
  }
}

/** does a (possibly repeating) event happen on the day starting at dayStart? → that occurrence's start */
function occurrenceOn(e: CalEvent, dayStart: number): number | null {
  const len = e.end - e.start;
  const s0 = new Date(e.start);
  const day = new Date(dayStart);
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), s0.getHours(), s0.getMinutes()).getTime();
  if (!e.recurrence) return e.start < dayStart + DAY && e.start + Math.max(len, 1) > dayStart ? e.start : null;
  const r = e.recurrence;
  const first = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()).getTime();
  if (dayStart < first) return null;
  if (r.until && key(day) > r.until) return null;
  if (e.exdates?.includes(key(day))) return null;
  const iv = Math.max(1, r.interval || 1);
  const days = Math.round((dayStart - first) / DAY);
  let ok = false;
  if (r.freq === 'daily') ok = days % iv === 0;
  else if (r.freq === 'weekly') {
    const wd = r.byWeekday?.length ? r.byWeekday : [s0.getDay()];
    const monday = (t: number) => t - ((new Date(t).getDay() + 6) % 7) * DAY;
    const weeks = Math.round((monday(dayStart) - monday(first)) / (7 * DAY));
    ok = wd.includes(day.getDay()) && weeks % iv === 0;
  } else if (r.freq === 'monthly') {
    const months = (day.getFullYear() - s0.getFullYear()) * 12 + day.getMonth() - s0.getMonth();
    ok = day.getDate() === s0.getDate() && months % iv === 0;
  } else if (r.freq === 'yearly') ok = day.getDate() === s0.getDate() && day.getMonth() === s0.getMonth();
  return ok ? at : null;
}

export function calendarToday(now = new Date()): CalendarToday {
  const cal = readCalendar();
  if (!cal) return { connected: false, reason: 'MyCalendar data not found on this Mac', events: [], habits: [] };
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const events: TodayEvent[] = [];
  for (const e of cal.user.events ?? []) {
    if (e.sportSessionId) continue;
    const s = occurrenceOn(e, dayStart);
    if (s === null) continue;
    events.push({ id: e.id, title: e.title, start: s, end: s + (e.end - e.start), allDay: !!e.allDay, location: e.location, uni: e.calendarId === 'uni' });
  }
  events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
  const today = key(now);
  const habits: TodayHabit[] = (cal.user.habits ?? [])
    .filter((h) => !h.archived && !h.sport && !(h.pausedFrom && h.pausedFrom <= today) && h.kind === 'build')
    .map((h) => ({ id: h.id, name: h.name, emoji: h.emoji, done: (h.log?.[today] ?? 0) >= Math.max(1, h.perDay || 1) }));
  return { connected: true, events, habits };
}

/** tick one habit for today in MyCalendar (only the habit chosen in Settings); returns false when not possible */
export function tickHabit(habitId: string, now = new Date()): boolean {
  const cal = readCalendar();
  if (!cal) return false;
  const h = (cal.user.habits ?? []).find((x) => x.id === habitId);
  if (!h) return false;
  const today = key(now);
  const need = Math.max(1, h.perDay || 1);
  if ((h.log?.[today] ?? 0) >= need) return true;
  h.log = { ...(h.log ?? {}), [today]: need };
  writeCalendar(cal.raw);
  return true;
}

function writeCalendar(raw: { rev?: number }) {
  raw.rev = Number(raw.rev ?? 0) + 1;
  writeFileSync(CALENDAR_FILE + '.tmp', JSON.stringify(raw, null, 1));
  renameSync(CALENDAR_FILE + '.tmp', CALENDAR_FILE);
}

/** tick / reopen the uni tasks whose files were reviewed (or un-reviewed) here, then every uni task as it is now;
 *  null = MyCalendar isn't on this Mac */
export function syncUniTasks(items: Item[]): { tasks: UniState[]; ticked: string[] } | null {
  const cal = readCalendar();
  if (!cal) return null;
  const r = pushUni(items, cal.user.uni ?? {});
  if (r) {
    cal.user.uni = r.uni;
    writeCalendar(cal.raw);
  }
  return { tasks: uniStates(cal.user.uni ?? {}), ticked: r?.ticked ?? [] };
}
