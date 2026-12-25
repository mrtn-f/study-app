import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { linkTask, markReviewed, pullUni, pushUni, toReview, undoReviewed, uniStates, unlinkTask, type CalUni } from '../src/lib/uniLinks';
import { todoList } from '../src/lib/derived';

const item = (id: string): Item => ({ id, kind: 'note', title: id, folderId: null, createdAt: 0, updatedAt: 0, content: '' });
const cal = (): CalUni => ({
  tasks: [
    { id: 't1', title: 'Rework VL', done: false, type: 'Algebra', kind: 'VL', sourceDate: '2026-12-21', sourceStart: 5 },
    { id: 't2', title: 'Sheet', done: false, type: 'Algebra', passive: true },
  ],
  history: [{ id: 't0', title: 'Old', done: true, doneAt: 3 }],
  generated: ['x'],
});
const start = () => {
  let d: Dataset = { ...emptyDataset(), items: [item('a'), item('b')] };
  d = pullUni(d, uniStates(cal()));
  return linkTask(d, ['a'], d.uniTasks!.find((t) => t.id === 't1')!);
};
const get = (d: Dataset, id = 'a') => d.items.find((i) => i.id === id)!;

describe('files linked to uni tasks', () => {
  it('is to review while the task is active, and reviewing ticks it', () => {
    let d = start();
    let u = cal();
    expect(d.uniTasks!.map((t) => t.id)).toEqual(['t2', 't1']);
    expect(toReview(get(d))).toBe(true);
    expect(todoList(d)[0]).toMatchObject({ itemId: 'a', when: 'Overdue' });
    expect(pushUni(d.items, u)).toBeNull();
    d = markReviewed(d, 'a', 77);
    expect(toReview(get(d))).toBe(false);
    // not lost when MyCalendar is read before it was written
    expect(get(pullUni(d, uniStates(u))).uniTasks![0]).toMatchObject({ done: 77, pending: 'done' });
    const r = pushUni(d.items, u)!;
    expect(r.ticked).toEqual(['Rework VL']);
    expect(r.uni.tasks![0]).toMatchObject({ id: 't1', done: true, doneAt: 77, sourceStart: 5 });
    expect(r.uni.generated).toEqual(['x']);
    u = r.uni;
    d = pullUni(d, uniStates(u));
    expect(get(d).uniTasks![0]).toMatchObject({ done: 77 });
    expect(get(d).uniTasks![0].pending).toBeUndefined();
    expect(pushUni(d.items, u)).toBeNull();
    expect(pullUni(d, uniStates(u))).toBe(d);
    // reopened in MyCalendar → to review again
    u = { ...u, tasks: u.tasks!.map((t) => ({ ...t, done: false, doneAt: undefined })) };
    expect(toReview(get(pullUni(d, uniStates(u))))).toBe(true);
  });
  it('a task with several files waits for all of them', () => {
    let d = start();
    d = linkTask(d, ['b'], d.uniTasks!.find((t) => t.id === 't1')!);
    d = markReviewed(d, 'a', 5);
    expect(pushUni(d.items, cal())).toBeNull();
    d = pullUni(d, uniStates(cal()));
    expect([toReview(get(d)), toReview(get(d, 'b'))]).toEqual([false, true]);
    d = markReviewed(d, 'b', 9);
    expect(pushUni(d.items, cal())!.uni.tasks![0].doneAt).toBe(9);
    // undo of the last one: the task opens again, the first file stays reviewed
    const before = { ...get(d, 'b'), uniTasks: [{ ...get(d, 'b').uniTasks![0], done: undefined, pending: undefined }] };
    let u = pushUni(d.items, cal())!.uni;
    d = undoReviewed(pullUni(d, uniStates(u)), before);
    u = pushUni(d.items, u)!.uni;
    d = pullUni(d, uniStates(u));
    expect([toReview(get(d)), toReview(get(d, 'b'))]).toEqual([false, true]);
    expect(pushUni(markReviewed(d, 'b', 12).items, u)!.ticked).toEqual(['Rework VL']);
  });
  it('ticking it in MyCalendar reviews the file; undo here reopens it, also from the history', () => {
    let d = start();
    const before = get(d);
    let u: CalUni = { ...cal(), tasks: cal().tasks!.map((t) => (t.id === 't1' ? { ...t, done: true, doneAt: 4 } : t)) };
    expect(toReview(get(pullUni(d, uniStates(u))))).toBe(false);
    d = pullUni(markReviewed(d, 'a', 4), uniStates(u));
    d = undoReviewed(d, before);
    u = { ...u, tasks: [], history: [u.tasks![0]] };
    const r = pushUni(d.items, u)!;
    expect(r.reopened).toEqual(['Rework VL']);
    expect(r.uni.history).toEqual([]);
    d = pullUni(d, uniStates(r.uni));
    expect(get(d).uniTasks![0]).toMatchObject({ id: 't1' });
    expect(get(d).uniTasks![0].pending).toBeUndefined();
    expect(toReview(get(d))).toBe(true);
  });
  it('passive tasks don’t ask for a review; deleted ones let go; a replaced one is followed', () => {
    let d = start();
    d = unlinkTask(linkTask(d, ['b'], d.uniTasks!.find((t) => t.id === 't2')!), ['a'], 'nope');
    expect(toReview(get(d, 'b'))).toBe(false);
    const gone = pullUni(d, []);
    expect(get(gone).uniTasks![0].gone).toBe(true);
    expect(toReview(get(gone))).toBe(false);
    const swapped = pullUni(d, uniStates({ tasks: [{ ...cal().tasks![0], id: 'new' }] }));
    expect(get(swapped).uniTasks![0].id).toBe('new');
    expect(get(unlinkTask(d, ['a'], 't1')).uniTasks).toBeUndefined();
  });
});
