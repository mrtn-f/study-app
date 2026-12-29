import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { emptyDataset, type FocusLog } from '../src/types';
import { addLog, addMinutes, fmtLeft, focusStats, isOver, leftMs, logOf, pause, resume, spentMinutes, startRun } from '../src/lib/focus';

const MIN = 60_000;

describe('focus timer', () => {
  const t = new Date(2026, 11, 29, 10, 0).getTime();
  const r = startRun('fo1', 25, { title: 'Lecture 4', itemId: 'i1' }, t);

  it('runs on wall-clock time: pauses stretch it, a closed lid does not', () => {
    expect(leftMs(r, t + 10 * MIN)).toBe(15 * MIN);
    const p = pause(r, t + 10 * MIN);
    expect(leftMs(p, t + 90 * MIN)).toBe(15 * MIN);
    const go = resume(p, t + 40 * MIN);
    expect(leftMs(go, t + 50 * MIN)).toBe(5 * MIN);
    expect(isOver(go, t + 500 * MIN)).toBe(true);
    expect(spentMinutes(go, t + 50 * MIN)).toBe(20);
    expect(logOf(go, go.minutes)).toEqual({ id: 'fo1', at: t, minutes: 25, title: 'Lecture 4', itemId: 'i1' });
    expect(leftMs(addMinutes(go, 5), t + 50 * MIN)).toBe(10 * MIN);
    expect(fmtLeft(25 * MIN)).toBe('25:00');
    expect(fmtLeft(61 * MIN + 500)).toBe('1:01:01');
  });

  it('logs a round once and counts it per day and lecture', () => {
    let d = emptyDataset();
    d = addLog(d, logOf(r, 25));
    expect(addLog(d, logOf(r, 25))).toBe(d);
    d = addLog(d, { id: 'fo2', at: t - 9 * 864e5, minutes: 15, title: 'Lecture 4', itemId: 'i1' });
    const s = focusStats(d, t + 60 * MIN);
    expect([s.today, s.week, s.total]).toEqual([25, 25, 40]);
    expect(s.days.map((x) => x.minutes)).toEqual([0, 25, 0, 0, 0, 0, 0]); // the 29th is a Tuesday
    expect(s.lectures).toEqual([{ key: 'i1', itemId: 'i1', title: 'Lecture 4', minutes: 40, week: 25 }]);
  });
});

describe('focus rounds in MyCalendar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'focus-'));
  const calFile = join(dir, 'calendar.json');
  const data = join(dir, 'study-data.json');
  let syncFocus: (now?: number) => number;
  const now = Date.now();
  const log = (id: string, ago = 0): FocusLog => ({ id, at: now - ago, minutes: 25, title: 'Lecture 4 – Eigenvalues' });
  const put = (focus: FocusLog[], settings = {}) => writeFileSync(data, JSON.stringify({ ...emptyDataset(), rev: 1, focus, settings: { ...emptyDataset().settings, ...settings } }));
  const cal = () => JSON.parse(readFileSync(calFile, 'utf8'));
  const study = () => JSON.parse(readFileSync(data, 'utf8'));

  beforeAll(async () => {
    vi.stubEnv('MYSTUDY_DATA_DIR', dir);
    vi.stubEnv('MYCALENDAR_DATA_FILE', calFile);
    vi.resetModules();
    ({ syncFocus } = await import('../server/calendar'));
    writeFileSync(calFile, JSON.stringify({ rev: 7, user: { events: [] } }));
  });

  it('writes nothing when switched off', () => {
    put([log('fo1')], { focusToCalendar: false });
    expect(syncFocus(now)).toBe(0);
    expect(cal().rev).toBe(7);
  });

  it('writes each recent round once, and never brings back a deleted one', () => {
    put([log('fo1'), log('old', 15 * 864e5)]);
    expect(syncFocus(now)).toBe(1);
    expect(cal().rev).toBe(8);
    expect(cal().user.events).toEqual([{ id: 'study-focus-fo1', title: 'Lecture 4 – Eigenvalues', start: now, end: now + 25 * MIN, categoryId: 'uni', calendarId: 'main', notes: 'Focus time in MyStudy' }]);
    expect(study().focus.map((f: FocusLog) => f.eventId)).toEqual(['study-focus-fo1', undefined]);
    expect(syncFocus(now)).toBe(0);
    // deleted in MyCalendar, and even the eventId lost here
    writeFileSync(calFile, JSON.stringify({ rev: 20, user: { events: [] } }));
    put([log('fo1')]);
    expect(syncFocus(now)).toBe(0);
    expect(cal().user.events).toEqual([]);
    expect(study().focus[0].eventId).toBe('study-focus-fo1');
  });
});
