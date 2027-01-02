import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { lectureSteps } from '../src/lib/lectureSteps';
import { lectureOf } from '../src/lib/lectures';

const doc = (id: string, x: Partial<Item> = {}): Item => ({ id, kind: 'pdf', title: id, folderId: 'f', createdAt: 0, updatedAt: 0, ...x });
const base = (p?: Partial<Project>): Dataset => ({
  ...emptyDataset(),
  folders: [{ id: 'f', name: 'F', parentId: null, color: '', createdAt: 0 }],
  items: [doc('a', { title: 'Lecture 1.pdf' }), doc('r', { kind: 'note', title: 'Review', made: { kind: 'review', from: ['a'], at: 1 } }), doc('x', { title: 'Sheet 1.pdf' })],
  decks: [{ id: 'k', title: 'K', sourceItemId: 'a', createdAt: 0, updatedAt: 0 }] as never,
  cards: [{ id: 'c1', deckId: 'k', srs: { reps: 0, interval: 0 } }] as never,
  quizSets: [{ id: 'q', title: 'Q', questions: [{}], sourceItemIds: ['a'], createdAt: 0 }] as never,
  projects: p ? [{ id: 'p', title: 'P', color: '', folderId: 'f', make: [], auto: false, createdAt: 0, updatedAt: 0, sessions: [], ...p } as Project] : [],
});
const names = (d: Dataset, done: boolean) => lectureSteps(d, lectureOf(d, 'a')!).steps.filter((x) => x.done === done).map((x) => x.title);

describe('what a lecture needs', () => {
  it('without a project: all there is', () => {
    const d = base();
    expect(names(d, false)).toEqual(['Read the lecture', 'Read the lecture review', 'Go through its card', 'Take the quiz']);
  });
  it('in a project: its conditions and tasks, ticked ones are crossed off', () => {
    let d = base({ needs: ['read', 'review', 'exercise'], sessions: [{ id: 's', kind: 'lecture', date: '2026-10-01', itemIds: ['a'], tasks: [{ id: 't', title: 'Print it' }] }, { id: 'e', kind: 'exercise', date: '2026-10-02', itemIds: ['x'] }], rules: [{ id: 'r1', on: 'lecture', what: 'task', title: 'Summarise', days: 1 }] });
    expect(names(d, false)).toEqual(['Read the lecture', 'Read the lecture review', 'Do Exercise 1', 'Print it', 'Summarise']);
    for (const k of lectureSteps(d, lectureOf(d, 'a')!).steps) d = lectureSteps(d, lectureOf(d, 'a')!).steps.find((y) => y.key === k.key)!.tick!(d, true, 5);
    expect(names(d, false)).toEqual([]);
    expect(names(d, true)).toHaveLength(5);
    expect(lectureSteps(d, lectureOf(d, 'a')!).done).toBe(true);
    d = lectureSteps(d, lectureOf(d, 'a')!).steps[0].tick!(d, false);
    expect(names(d, false)).toEqual(['Read the lecture']);
  });
});
