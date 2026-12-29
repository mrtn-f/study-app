import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset } from '../src/types';
import { DAYS, widgetData } from '../src/lib/widget';

const DAY = 864e5;
const NOW = new Date(2026, 2, 25, 22, 30).getTime(); // four days before the clocks change
const colors = { bg: '#000000', ink: '#ffffff' };
const at = (day: number, h: number) => new Date(2026, 2, day, h).getTime();
const card = (id: string, due: number, x: Partial<Card['srs']> = {}): Card => ({ id, deckId: 'k', type: 'basic', front: id, back: id, createdAt: 0, srs: { due, interval: 5, ease: 2.5, reps: 3, lapses: 0, last: NOW - 5 * DAY, ...x } });
const base = (cards: Card[], x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), decks: [{ id: 'k', title: 'k', folderId: null, color: '', createdAt: 0, updatedAt: 0 }], cards, ...x });

describe('widget and reminder (iPhone)', () => {
  it('has the cards of every day, adding up while nothing is reviewed', () => {
    const w = widgetData(base([card('a', at(20, 9)), card('b', at(26, 9)), card('c', at(30, 9)), card('d', at(30, 9))]), {}, colors, NOW);
    expect(w.days).toHaveLength(DAYS);
    expect(w.days.slice(0, 7).map((d) => [d.day, d.due])).toEqual([['2026-03-25', 1], ['2026-03-26', 2], ['2026-03-27', 2], ['2026-03-28', 2], ['2026-03-29', 2], ['2026-03-30', 4], ['2026-03-31', 4]]);
    // every day starts at 3 am, also after the clocks changed
    expect(w.days.map((d) => new Date(d.from).getHours())).toEqual(Array(DAYS).fill(3));
    expect(w.days[0].from).toBeLessThanOrEqual(NOW);
  });
  it('knows the next exam and the time of the reminder', () => {
    const exams = [{ id: 'x', title: 'LA', date: '2026-04-02', folderIds: [], createdAt: 0, updatedAt: 0 }, { id: 'y', title: 'Old', date: '2026-03-01', folderIds: [], createdAt: 0, updatedAt: 0 }];
    const w = widgetData(base([], { exams }), { 'reminder.on': '1', 'reminder.at': '07:45' }, colors, NOW);
    expect(w.exam).toEqual({ title: 'LA', date: '2026-04-02' });
    expect(w.reminder).toEqual({ on: true, hour: 7, minute: 45 });
    expect(widgetData(base([]), { 'reminder.at': 'soon' }, colors, NOW).reminder).toEqual({ on: false, hour: 18, minute: 0 });
  });
});
