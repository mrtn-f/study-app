/*
 * A calendar file (.ics) read into dates a study project can use: one entry per appointment with the same name, every
 * repetition written out (daily, weekly, monthly, with exceptions). Read once; nothing follows the file later.
 * Pure (tests/ics.test.ts).
 */
import { todayKey } from './ids';

export interface IcsEntry {
  name: string;
  dates: { date: string; time?: string }[];
}

interface Raw {
  uid: string;
  name: string;
  start: Date;
  allDay: boolean;
  rule?: Record<string, string>;
  except: Set<string>;
  extra: Date[];
  /** it replaces this repetition of `uid` */
  instead?: string;
  off: boolean;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const unescape = (t: string) => t.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();

/** "20261012T101500" (as written on the wall there), "…Z" (UTC) or "20261012" */
function moment(v: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(m[i] ?? 0));
  const at = m[7] ? new Date(Date.UTC(y, mo - 1, d, h, mi)) : new Date(y, mo - 1, d, h, mi);
  return Number.isNaN(at.getTime()) ? null : at;
}
const stamp = (at: Date, allDay: boolean) => (allDay ? todayKey(at) : `${todayKey(at)} ${at.getHours()}:${at.getMinutes()}`);

function events(text: string): Raw[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out: Raw[] = [];
  let now: (Partial<Raw> & { except: Set<string>; extra: Date[] }) | null = null;
  let deep = 0;
  for (const line of lines) {
    const at = line.search(/[:;]/);
    if (at < 0) continue;
    const key = line.slice(0, at).toUpperCase();
    // a ":" inside a quoted parameter doesn't end the name
    const colon = /^(?:[^":]|"[^"]*")*:/.exec(line)?.[0].length ?? 0;
    const params = line.slice(at, Math.max(at, colon - 1)).toUpperCase();
    const value = line.slice(colon);
    if (key === 'BEGIN') {
      if (value.trim().toUpperCase() === 'VEVENT') now = { except: new Set(), extra: [], off: false };
      else if (now) deep++;
      continue;
    }
    if (key === 'END') {
      if (value.trim().toUpperCase() === 'VEVENT') {
        if (now?.start && now.name) out.push({ uid: now.uid ?? '', name: now.name, start: now.start, allDay: !!now.allDay, rule: now.rule, except: now.except, extra: now.extra, instead: now.instead, off: !!now.off });
        now = null;
        deep = 0;
      } else if (now) deep--;
      continue;
    }
    // an alarm inside an appointment has words and times of its own
    if (!now || deep > 0) continue;
    if (key === 'SUMMARY') now.name = unescape(value).slice(0, 200);
    else if (key === 'UID') now.uid = value.trim();
    else if (key === 'DTSTART') {
      now.start = moment(value) ?? undefined;
      now.allDay = params.includes('VALUE=DATE') && !params.includes('DATE-TIME') ? true : !value.includes('T');
    } else if (key === 'RRULE') now.rule = Object.fromEntries(value.trim().toUpperCase().split(';').map((x) => x.split('=') as [string, string]));
    else if (key === 'EXDATE') for (const v of value.split(',')) { const t = moment(v); if (t) now.except.add(stamp(t, !v.includes('T'))); }
    else if (key === 'RDATE') for (const v of value.split(',')) { const t = moment(v); if (t) now.extra.push(t); }
    else if (key === 'RECURRENCE-ID') { const t = moment(value); if (t) now.instead = stamp(t, !value.includes('T')); }
    else if (key === 'STATUS') now.off = value.trim().toUpperCase() === 'CANCELLED';
  }
  return out;
}

const MOST = 400;
/** every time it takes place, at most `until` */
function times(e: Raw, until: Date): Date[] {
  if (!e.rule) return [e.start, ...e.extra];
  const { FREQ, INTERVAL, COUNT, UNTIL, BYDAY } = e.rule;
  const step = Math.max(1, Number(INTERVAL) || 1);
  const count = Number(COUNT) || Infinity;
  const end = UNTIL ? moment(UNTIL) : null;
  // a last day without a time includes that day
  if (end && !UNTIL.includes('T')) end.setHours(23, 59);
  const last = end && end < until ? end : until;
  const out: Date[] = [];
  const at = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), e.start.getHours(), e.start.getMinutes());
  let n = 0;
  const add = (t: Date) => {
    if (t < e.start || t > last || n >= count) return;
    n++;
    out.push(t);
  };
  for (let i = 0; i < MOST * 2 && n < count && out.length < MOST; i++) {
    const day = new Date(e.start);
    if (FREQ === 'DAILY') day.setDate(day.getDate() + i * step);
    else if (FREQ === 'WEEKLY') day.setDate(day.getDate() + i * step * 7);
    else if (FREQ === 'MONTHLY') day.setMonth(day.getMonth() + i * step, e.start.getDate());
    else if (FREQ === 'YEARLY') day.setFullYear(day.getFullYear() + i * step);
    else return [e.start];
    if (FREQ === 'WEEKLY' && BYDAY) {
      const monday = new Date(day);
      monday.setDate(day.getDate() - ((day.getDay() + 6) % 7));
      if (monday > last) break;
      const days = BYDAY.split(',').map((x) => (DAYS.indexOf(x.slice(-2)) + 6) % 7).sort((a, b) => a - b);
      for (const k of days) add(at(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + k)));
    } else {
      if (day > last) break;
      // the 31st doesn't exist in every month
      if (FREQ === 'MONTHLY' && day.getDate() !== e.start.getDate()) continue;
      add(at(day));
    }
  }
  return [...out, ...e.extra];
}

/** the appointments of a file by their name, from eight months ago to a year ahead; [] = none in it */
export function readIcs(text: string, now = Date.now()): IcsEntry[] {
  const from = new Date(now - 243 * 864e5);
  const until = new Date(now + 365 * 864e5);
  const all = events(text);
  const moved = new Map<string, Set<string>>();
  for (const e of all) if (e.instead) moved.set(e.uid, (moved.get(e.uid) ?? new Set()).add(e.instead));
  const by = new Map<string, Map<string, { date: string; time?: string }>>();
  for (const e of all) {
    if (e.off) continue;
    for (const t of e.instead ? [e.start] : times(e, until)) {
      const key = stamp(t, e.allDay);
      if (t < from || t > until || (!e.instead && (e.except.has(key) || e.except.has(todayKey(t)) || moved.get(e.uid)?.has(key)))) continue;
      const time = e.allDay ? undefined : `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      const list = by.get(e.name) ?? new Map();
      list.set(key, { date: todayKey(t), ...(time ? { time } : {}) });
      by.set(e.name, list);
    }
  }
  return [...by]
    .map(([name, dates]) => ({ name, dates: [...dates.values()].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '')) }))
    .sort((a, b) => b.dates.length - a.dates.length || a.name.localeCompare(b.name));
}
