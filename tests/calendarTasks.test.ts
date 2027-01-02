import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { calendarTasks, takeTicks } from '../src/lib/calendarTasks';
import { markForReview } from '../src/lib/uniLinks';
import { plusDays } from '../src/lib/projects';
import { todayKey } from '../src/lib/ids';

const NOW = new Date().setHours(12, 0, 0, 0);
const TODAY = todayKey(new Date(NOW));
const note = (id: string, title: string) => ({ id, kind: 'note', title, folderId: 'f', content: 'some words', createdAt: 1, updatedAt: 1 }) as unknown as Item;
const make = (): Dataset => ({
  ...emptyDataset(),
  items: [note('n1', 'Slides 1'), note('n2', 'Formulas')],
  projects: [{ id: 'p', title: 'Algebra', color: '#888', folderId: 'f', make: [], auto: false, needs: ['read', 'cards'], catchUp: { until: plusDays(TODAY, 3), from: TODAY }, createdAt: 1, updatedAt: 1,
    sessions: [{ id: 's1', kind: 'lecture', date: plusDays(TODAY, -9), itemIds: ['n1'] }, { id: 's2', kind: 'lecture', date: plusDays(TODAY, -2) }] } as unknown as Project],
});

describe('study tasks for MyCalendar', () => {
  it('lists the plan on its days; only what is done by hand can be ticked', () => {
    const list = calendarTasks(make(), NOW);
    expect(list.map((x) => x.id)).toEqual(expect.arrayContaining(['p|s1:read', 'p|s1:cards', 'p|s2:read', 'p|s2:cards']));
    expect(list.find((x) => x.id === 'p|s1:read')).toMatchObject({ day: TODAY, of: 'Algebra', tick: true });
    expect(list.find((x) => x.id === 'p|s1:cards')!.tick).toBeUndefined();
    expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    // asked twice it is the same, so nothing is written again
    expect(calendarTasks(make(), NOW + 60_000)).toEqual(list);
  });
  it('a marked file stands there once, and is finished from there', () => {
    const d = markForReview(markForReview(make(), 'n2', TODAY), 'n1', TODAY);
    const list = calendarTasks(d, NOW);
    expect(list.filter((x) => x.id.startsWith('file|')).map((x) => x.title).sort()).toEqual(['Formulas', 'Slides 1']);
    expect(list.some((x) => x.id === 'p|s1:read')).toBe(false);
    const after = takeTicks(d, [{ ...list.find((x) => x.id === 'file|n1')!, done: NOW, asked: 'done' }], NOW);
    expect(after.items[0].readAt).toBe(NOW);
    expect(calendarTasks(after, NOW).filter((x) => x.done).map((x) => x.id)).toEqual(['p|s1:read']);
  });
  it('carries out a tick and takes it back', () => {
    const d = make();
    const t = calendarTasks(d, NOW).find((x) => x.id === 'p|s1:read')!;
    const on = takeTicks(d, [{ ...t, done: NOW - 5000, asked: 'done' }], NOW);
    expect(on.items[0].readAt).toBe(NOW - 5000);
    expect(takeTicks(on, [{ ...t, done: NOW, asked: 'done' }], NOW)).toBe(on);
    const off = takeTicks(on, [{ ...t, asked: 'open' }], NOW);
    expect(calendarTasks(off, NOW).find((x) => x.id === t.id)!.done).toBeUndefined();
    // gone here, or nothing that is ticked by hand
    expect(takeTicks(d, [{ id: 'x|y', day: TODAY, title: 'old', asked: 'done' }, { id: 'p|s1:cards', day: TODAY, title: 'cards', asked: 'done' }], NOW)).toBe(d);
  });
});

describe('exchange with MyCalendar’s file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'study-cal-'));
  const calendar = join(dir, 'calendar-data.json');
  const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
  let cal: typeof import('../server/calendar');
  let store: typeof import('../server/store');
  beforeAll(async () => {
    process.env.MYSTUDY_DATA_DIR = join(dir, 'study');
    process.env.MYCALENDAR_DATA_FILE = calendar;
    vi.resetModules();
    cal = await import('../server/calendar');
    store = await import('../server/store');
    writeFileSync(calendar, JSON.stringify({ version: 3, rev: 7, user: { events: [{ id: 'e1', title: 'Dentist', start: 1, end: 2 }] } }));
    store.writeData(make());
  });
  it('writes once, takes a tick, and leaves everything else alone', () => {
    expect(cal.syncStudy(NOW)).toEqual({ ticked: false, written: true });
    const a = read(calendar);
    expect([a.rev, a.user.events.length, a.user.study.tasks.length > 2]).toEqual([8, 1, true]);
    expect(cal.syncStudy(NOW)).toEqual({ ticked: false, written: false });
    // ticked in MyCalendar
    a.user.study.tasks = a.user.study.tasks.map((t: { id: string }) => (t.id === 'p|s1:read' ? { ...t, done: NOW, asked: 'done' } : t));
    writeFileSync(calendar, JSON.stringify({ ...a, rev: 9, more: 1 }));
    expect(cal.syncStudy(NOW)).toEqual({ ticked: true, written: true });
    expect(store.peekData().items[0].readAt).toBe(NOW);
    const t = read(calendar).user.study.tasks.find((x: { id: string }) => x.id === 'p|s1:read');
    expect([t.done, t.asked]).toEqual([NOW, undefined]);
    expect(cal.syncStudy(NOW).written).toBe(false);
  });
  it('takes the list away when the part is turned off', () => {
    const d = store.peekData();
    store.writeData({ ...d, settings: { ...d.settings, calendarStudy: false } });
    expect(cal.syncStudy(NOW).written).toBe(true);
    expect('study' in read(calendar).user).toBe(false);
    expect(cal.syncStudy(NOW).written).toBe(false);
  });
});
