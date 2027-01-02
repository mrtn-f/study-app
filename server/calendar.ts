/*
 * MyCalendar link: appointments, courses, exams and habits from MyCalendar's data file (same Mac), and ticking the habits
 * linked in Settings → MyCalendar when you have studied (src/lib/habit.ts). Only four things are ever written (rev
 * bumped like MyCalendar's own connector does, so the open MyCalendar app reloads): those habits, the uni tasks linked to
 * reviewed files and lectures (src/lib/uniLinks.ts), one appointment per finished focus round (syncFocus; added once,
 * never changed or brought back), and the study tasks of its Today page (`user.study`, syncStudy). What Settings → MyCalendar turns off is neither read nor written (`linkOn`).
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset, Settings } from '../src/types';
import { calendarTasks, takeTicks, type CalendarStudy } from '../src/lib/calendarTasks';
import { sameJson } from '../src/lib/patch';
import { kindFor, type CalendarCourse } from '../src/lib/projects';
import { pushUni, uniCarriers, uniStates, type CalUni, type UniState } from '../src/lib/uniLinks';
import { CALENDAR_FILE, DATA_DIR, DATA_FILE } from './paths';
import { currentRev, peekData, withLock, writeData } from './store';

interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  byWeekday?: number[];
  /** monthly: 'weekday' = the same weekday of the month ("the second Tuesday"), else the same date */
  monthlyMode?: 'date' | 'weekday';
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
  notes?: string;
  /** uni appointments: the course */
  uniType?: string;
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

type Part = 'calendarUni' | 'calendarToday' | 'calendarExams' | 'calendarCourses' | 'focusToCalendar' | 'calendarStudy';
/** the link is on, and this part of it (Settings → MyCalendar); without a data file yet everything is */
export function linkOn(part?: Part, s: Partial<Settings> | undefined = existsSync(DATA_FILE) ? peekData().settings : undefined): boolean {
  return s?.calendarLink !== false && (!part || s?.[part] !== false);
}

const DAY = 86_400_000;
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function readCalendar(): { raw: Record<string, unknown> & { rev?: number }; user: { events?: CalEvent[]; habits?: Habit[]; uni?: CalUni; study?: CalendarStudy } } | null {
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
  if (!repeatsOn(r, s0, day)) return null;
  // "3 times": skipped days (exdates) count too, like in MyCalendar
  if (r.count) {
    let n = 0;
    for (const d = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()); d < day; d.setDate(d.getDate() + 1)) if (repeatsOn(r, s0, d) && ++n >= r.count) return null;
  }
  return at;
}

/** does the rule hit this day (on or after the first one)? Same rules as MyCalendar's src/lib/recurrence.ts */
function repeatsOn(r: Recurrence, s0: Date, day: Date): boolean {
  const first = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()).getTime();
  const dayStart = day.getTime();
  const iv = Math.max(1, r.interval || 1);
  const days = Math.round((dayStart - first) / DAY);
  if (r.freq === 'daily') return days % iv === 0;
  if (r.freq === 'weekly') {
    const wd = r.byWeekday?.length ? r.byWeekday : [s0.getDay()];
    const monday = (t: number) => t - ((new Date(t).getDay() + 6) % 7) * DAY;
    const weeks = Math.round((monday(dayStart) - monday(first)) / (7 * DAY));
    return wd.includes(day.getDay()) && weeks % iv === 0;
  }
  if (r.freq === 'monthly') {
    const months = (day.getFullYear() - s0.getFullYear()) * 12 + day.getMonth() - s0.getMonth();
    if (months % iv) return false;
    if (r.monthlyMode !== 'weekday') return day.getDate() === s0.getDate();
    if (day.getDay() !== s0.getDay()) return false;
    const nth = Math.ceil(s0.getDate() / 7);
    return nth >= 5 ? new Date(day.getFullYear(), day.getMonth(), day.getDate() + 7).getMonth() !== day.getMonth() : Math.ceil(day.getDate() / 7) === nth;
  }
  return day.getDate() === s0.getDate() && day.getMonth() === s0.getMonth() && (day.getFullYear() - s0.getFullYear()) % iv === 0;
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

/** single appointments of the next 13 months whose name says exam, soonest first (exam plan) */
export function calendarExams(now = new Date()): { connected: boolean; exams: { id: string; title: string; date: string }[] } {
  const cal = readCalendar();
  if (!cal) return { connected: false, exams: [] };
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return {
    connected: true,
    exams: (cal.user.events ?? [])
      .filter((e) => !e.sportSessionId && !e.recurrence && e.start >= from && e.start < from + 400 * DAY && EXAM.test(e.title))
      .sort((a, b) => a.start - b.start)
      .map((e) => ({ id: e.id, title: e.title, date: key(new Date(e.start)) })),
  };
}

/** the courses of the uni tab with every date from eight months ago to eight months ahead (study projects); `others` = the
 *  other appointments by their name, for dates of a project that are no lectures (no sport, holidays or focus rounds) */
export function calendarCourses(now = new Date()): { connected: boolean; courses: CalendarCourse[]; others?: CalendarCourse[]; semesterEnd?: string } {
  const cal = readCalendar();
  if (!cal) return { connected: false, courses: [] };
  const first = new Date(now.getFullYear(), now.getMonth() - 8, now.getDate());
  const last = new Date(now.getFullYear(), now.getMonth() + 8, now.getDate()).getTime();
  const kinds = new Map(((cal.user.uni?.templates as { type?: string; kind?: string }[] | undefined) ?? []).map((t) => [t.type, t.kind]));
  const courses = new Map<string, CalendarCourse>();
  const others = new Map<string, CalendarCourse>();
  for (const e of cal.user.events ?? []) {
    const uni = e.calendarId === 'uni';
    if (!uni && (e.sportSessionId || e.calendarId === 'holidays' || e.id.startsWith(FOCUS_EVENT) || !e.title?.trim())) continue;
    const name = (uni && e.uniType) || e.title;
    const kind = kinds.get(name);
    const by = uni ? courses : others;
    if (!by.has(name)) by.set(name, { name, kind: !uni ? 'event' : kind === 'Exercise' ? 'exercise' : kind === 'VL' ? 'lecture' : kindFor(name), dates: [] });
    const c = by.get(name)!;
    const add = (at: number) => {
      const t = new Date(at);
      const day = key(t);
      c.dates.push({ id: `${e.id}@${day}`, date: day, ...(e.allDay ? {} : { time: `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` }) });
    };
    if (!e.recurrence) {
      if (e.start >= first.getTime() && e.start < last) add(e.start);
      continue;
    }
    const s0 = new Date(e.start);
    const day = new Date(Math.max(first.getTime(), new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()).getTime()));
    for (; day.getTime() < last && !(e.recurrence.until && key(day) > e.recurrence.until); day.setDate(day.getDate() + 1)) {
      const at = occurrenceOn(e, day.getTime());
      if (at !== null) add(at);
    }
  }
  const semesterEnd = cal.user.uni?.semesterEnd as string | undefined;
  return { connected: true, courses: listed(courses), others: listed(others).filter((c) => !courses.has(c.name)), ...(semesterEnd ? { semesterEnd } : {}) };
}
const listed = (by: Map<string, CalendarCourse>) => [...by.values()].filter((c) => c.dates.length).sort((a, b) => a.name.localeCompare(b.name));
const EXAM = /exam|klausur|prüfung|pruefung|midterm|\bfinals?\b|\btest(at)?\b|e-test/i;

/** tick one habit for today in MyCalendar (only habits linked in Settings); returns false when not possible */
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
 *  null = MyCalendar isn't on this Mac, or the uni tasks are not linked */
export function syncUniTasks(d: Pick<Dataset, 'items' | 'projects'> & { settings?: Partial<Settings> }): { tasks: UniState[]; ticked: string[] } | null {
  if (!linkOn('calendarUni', d.settings ?? {})) return null;
  const cal = readCalendar();
  if (!cal) return null;
  const r = pushUni(uniCarriers(d), cal.user.uni ?? {});
  if (r) {
    cal.user.uni = r.uni;
    writeCalendar(cal.raw);
  }
  return { tasks: uniStates(cal.user.uni ?? {}), ticked: r?.ticked ?? [] };
}

/** focus rounds older than this are never written */
const FOCUS_DAYS = 14;
const FOCUS_EVENT = 'study-focus-';
export const focusEventId = (logId: string) => `${FOCUS_EVENT}${logId}`;

/** finished focus rounds (also those synced from the iPad / iPhone) become appointments; returns how many were new */
export function syncFocus(now = Date.now()): number {
  if (!existsSync(DATA_FILE)) return 0;
  return withLock(() => {
    const d = peekData();
    const due = (d.focus ?? []).filter((f) => !f.eventId && f.at >= now - FOCUS_DAYS * DAY);
    if (!due.length || !linkOn('focusToCalendar', d.settings)) return 0;
    const cal = readCalendar();
    if (!cal) return 0;
    // written once on this Mac, even if a restored copy or a merge has lost the eventId: deleted there stays deleted
    const ledger = join(DATA_DIR, 'focus-written.json');
    let written: string[] = [];
    try {
      written = JSON.parse(readFileSync(ledger, 'utf8'));
    } catch {
      /* none yet */
    }
    const events = (cal.user.events ??= []);
    const fresh = due.filter((f) => !written.includes(f.id) && !events.some((e) => e.id === focusEventId(f.id)));
    for (const f of fresh)
      events.push({ id: focusEventId(f.id), title: f.title, start: f.at, end: f.at + f.minutes * 60_000, categoryId: 'uni', calendarId: 'main', notes: 'Focus time in MyStudy' } as CalEvent);
    if (fresh.length) writeCalendar(cal.raw);
    writeFileSync(ledger, JSON.stringify([...new Set([...written, ...due.map((f) => f.id)])].slice(-500)));
    const ids = new Set(due.map((f) => f.id));
    writeData({ ...d, focus: d.focus!.map((f) => (ids.has(f.id) ? { ...f, eventId: focusEventId(f.id) } : f)) });
    return fresh.length;
  });
}

/** what both files and the day looked like the last time */
let studied = '';
const look = (now: number) => `${currentRev()} ${existsSync(CALENDAR_FILE) ? statSync(CALENDAR_FILE).mtimeMs : 0} ${Math.floor(now / 3_600_000)}`;
/** the tasks of the plans for MyCalendar's Today page; first what was ticked there is carried out here. Called every few seconds: looks at
 *  nothing but the two files' state unless one of them (or the hour) has changed. Returns what it wrote */
export function syncStudy(now = Date.now()): { ticked: boolean; written: boolean } {
  const none = { ticked: false, written: false };
  if (!existsSync(DATA_FILE) || look(now) === studied) return none;
  const on = linkOn('calendarStudy');
  const before = readCalendar();
  if (!before || (!on && !before.user.study)) {
    studied = look(now);
    return none;
  }
  if (on && before.user.study?.tasks?.some((t) => t.asked))
    none.ticked = withLock(() => {
      const d = peekData();
      const next = takeTicks(d, before.user.study!.tasks, now);
      if (next !== d) writeData(next);
      return next !== d;
    });
  // read again right before writing, as MyCalendar saves the same file
  const tasks = on ? calendarTasks(peekData(), now) : undefined;
  const cal = readCalendar();
  if (!cal) return none;
  // ticked while this was worked out: that comes first
  const late = on && !sameJson(cal.user.study, before.user.study);
  if (!late && !sameJson(cal.user.study, tasks && { tasks })) {
    if (tasks) cal.user.study = { tasks };
    else delete cal.user.study;
    writeCalendar(cal.raw);
    none.written = true;
  }
  if (!late) studied = look(now);
  return none;
}
