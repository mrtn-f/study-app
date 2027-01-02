/*
 * Library files linked to uni tasks in MyCalendar. While a linked task is on MyCalendar's active list, the file is "to
 * review"; marking the file reviewed ticks the task there (a task with several files once all of them are reviewed), and
 * ticking or reopening the task in MyCalendar does the same to its files.
 *
 * `Item.uniTasks` holds the links. A change made here waits in `pending` until the Mac has written it to MyCalendar's
 * data file (pushUni, called by server/calendar.ts); the app then takes MyCalendar's state back in (pullUni). That way a
 * review on the iPad ticks the task as soon as it has synced to the Mac. `Dataset.uniTasks` is the list of open tasks,
 * kept in the dataset so the iPad can offer them too. Pure, tested in tests/uniLinks.test.ts.
 */
import type { Dataset, Item, UniLink, UniTaskRef } from '../types';
import { todayKey } from './ids';

/** MyCalendar's own task (its src/types.ts), only what is needed here */
export interface CalUniTask {
  id: string;
  title: string;
  done: boolean;
  doneAt?: number;
  type?: string;
  kind?: string;
  passive?: boolean;
  due?: string;
  sourceDate?: string;
  sourceStart?: number;
  [k: string]: unknown;
}
export interface CalUni {
  tasks?: CalUniTask[];
  history?: CalUniTask[];
  [k: string]: unknown;
}
export type UniState = UniTaskRef & { done?: number };

const refOf = (t: CalUniTask): UniTaskRef => ({
  id: t.id,
  title: t.title,
  ...(t.type ? { course: t.type } : {}),
  ...(t.kind ? { kind: t.kind } : {}),
  ...(t.sourceDate ? { date: t.sourceDate } : {}),
  ...(t.sourceStart !== undefined ? { start: t.sourceStart } : {}),
  ...(t.due ? { due: t.due } : {}),
  ...(t.passive ? { passive: true } : {}),
});
/** every task MyCalendar knows, the finished ones with the time they were done */
export const uniStates = (u: CalUni): UniState[] => [
  ...(u.tasks ?? []).map((t) => ({ ...refOf(t), ...(t.done ? { done: t.doneAt ?? 1 } : {}) })),
  ...(u.history ?? []).map((t) => ({ ...refOf(t), done: t.doneAt ?? 1 })),
];

/* ------------------------------------------------------------------------------------------------ status */

const waits = (l: UniLink) => !l.done && !l.passive && !l.gone;
/** "to review": marked by hand, or linked to a task that is active in MyCalendar */
export const toReview = (i: Item) => !!i.reviewDue || !!i.uniTasks?.some(waits);
/** the day it is due (a task's deadline, else the day of its lecture) */
export const reviewDay = (i: Item): string | undefined =>
  [i.reviewDue, ...(i.uniTasks ?? []).filter(waits).map((l) => l.due ?? l.date ?? todayKey())].filter((x): x is string => !!x).sort()[0];
export const linkLabel = (l: { title: string; course?: string }) => (l.course && !l.title.includes(l.course) ? `${l.title} (${l.course})` : l.title);

const patchItem = (d: Dataset, id: string, fn: (i: Item) => Item): Dataset => ({ ...d, items: d.items.map((i) => (i.id === id ? fn(i) : i)) });

/** the other files of a task that still have to be reviewed before it is ticked */
export const othersOpen = (d: Dataset, taskId: string, itemId: string) => d.items.filter((i) => i.id !== itemId && i.uniTasks?.some((l) => l.id === taskId && !l.done && !l.gone));

export function linkTask(d: Dataset, itemIds: string[], t: UniTaskRef): Dataset {
  const ids = new Set(itemIds);
  return { ...d, items: d.items.map((i) => (ids.has(i.id) && !i.uniTasks?.some((l) => l.id === t.id) ? { ...i, uniTasks: [...(i.uniTasks ?? []), { ...t }] } : i)) };
}
export function unlinkTask(d: Dataset, itemIds: string[], taskId: string): Dataset {
  const ids = new Set(itemIds);
  return {
    ...d,
    items: d.items.map((i) => {
      if (!ids.has(i.id) || !i.uniTasks) return i;
      const left = i.uniTasks.filter((l) => l.id !== taskId);
      return { ...i, uniTasks: left.length ? left : undefined };
    }),
  };
}

export const markForReview = (d: Dataset, id: string, day = todayKey()) => patchItem(d, id, (i) => ({ ...i, reviewDue: day, reviewedAt: undefined }));
/** reviewed: the mark goes and every open task it is linked to is done as far as this file is concerned */
export const markReviewed = (d: Dataset, id: string, now = Date.now()) =>
  patchItem(d, id, (i) => ({
    ...i,
    reviewDue: undefined,
    reviewedAt: now,
    ...(i.uniTasks ? { uniTasks: i.uniTasks.map((l): UniLink => (l.done || l.gone ? l : { ...l, done: now, pending: 'done' })) } : {}),
  }));
/** Undo of markReviewed: back to how `before` was. A task that was ticked meanwhile is reopened; its other files stay
 *  reviewed and wait for this one again */
export function undoReviewed(d: Dataset, before: Item): Dataset {
  const back = new Set((before.uniTasks ?? []).filter((l) => !l.done).map((l) => l.id));
  return {
    ...d,
    items: d.items.map((i) => {
      const mine = i.id === before.id;
      if (!mine && !i.uniTasks?.some((l) => l.done && back.has(l.id))) return i;
      const uniTasks = i.uniTasks?.map((l): UniLink => (!l.done || !back.has(l.id) ? l : mine ? { ...l, done: undefined, pending: 'open' } : { ...l, pending: 'done' }));
      return { ...i, ...(uniTasks ? { uniTasks } : {}), ...(mine ? { reviewDue: before.reviewDue, reviewedAt: before.reviewedAt } : {}) };
    }),
  };
}

/* ------------------------------------------------------------------------------------------------ MyCalendar */

/** everything that holds links: documents, and the lectures of study projects */
export const uniCarriers = (d: Pick<Dataset, 'items' | 'projects'>): Pick<Item, 'uniTasks'>[] => [...d.items, ...(d.projects ?? []).flatMap((p) => p.sessions)];

/** ticks that MyCalendar doesn't have yet, as a key that changes with them (UniSync writes them soon after) */
export const waitingLinks = (d: Pick<Dataset, 'items' | 'projects'>) => uniCarriers(d).flatMap((c) => (c.uniTasks ?? []).filter((l) => l.pending).map((l) => `${l.id}${l.pending}${l.done ?? ''}`)).join();

/** write what waits here into MyCalendar's uni data; null = nothing to write */
export function pushUni(items: Pick<Item, 'uniTasks'>[], u: CalUni): { uni: CalUni; ticked: string[]; reopened: string[] } | null {
  const byTask = new Map<string, UniLink[]>();
  for (const i of items) for (const l of i.uniTasks ?? []) byTask.set(l.id, [...(byTask.get(l.id) ?? []), l]);
  let tasks = u.tasks ?? [];
  let history = u.history;
  const ticked: string[] = [];
  const reopened: string[] = [];
  for (const [id, links] of byTask) {
    if (links.some((l) => l.pending === 'open')) {
      const t = tasks.find((x) => x.id === id && x.done);
      const old = history?.find((x) => x.id === id);
      if (!t && !old) continue;
      const open = { ...(t ?? old!), done: false, doneAt: undefined };
      tasks = t ? tasks.map((x) => (x.id === id ? open : x)) : [open, ...tasks];
      if (old) history = history!.filter((x) => x.id !== id);
      reopened.push(open.title);
    } else if (links.some((l) => l.pending === 'done') && links.every((l) => l.done)) {
      const t = tasks.find((x) => x.id === id && !x.done);
      if (!t) continue;
      const doneAt = Math.max(...links.map((l) => l.done!));
      tasks = tasks.map((x) => (x.id === id ? { ...x, done: true, doneAt } : x));
      ticked.push(t.title);
    }
  }
  return ticked.length || reopened.length ? { uni: { ...u, tasks, ...(history ? { history } : {}) }, ticked, reopened } : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** take MyCalendar's state in: the list of open tasks and the state of every link. The same dataset when nothing changed */
export function pullUni(d: Dataset, states: UniState[]): Dataset {
  const byId = new Map(states.map((s) => [s.id, s]));
  const open = states.filter((s) => !s.done);
  // MyCalendar may replace a task by the same one of a newer rule: same appointment, same course and kind (or title)
  const twin = (l: UniLink) => (l.start === undefined ? undefined : open.find((s) => s.start === l.start && s.course === l.course && (l.kind ? s.kind === l.kind : s.title === l.title)));
  /** the links as MyCalendar has them now; `finished` = one was ticked there */
  const pull = (list: UniLink[]): { links: UniLink[]; finished: boolean } => {
    let finished = false;
    const links = list.map((l): UniLink => {
      const s = byId.get(l.id) ?? (l.done ? undefined : twin(l));
      if (!s) return l.done || l.gone ? l : { ...l, gone: true };
      const { done, ...ref } = s;
      const next: UniLink = { ...ref };
      if (l.pending === 'open' ? !!done : l.pending === 'done' ? !done : false) {
        // not written to MyCalendar yet (or other files of the task are still open)
        next.pending = l.pending;
        if (l.done) next.done = l.done;
      } else if (done) {
        next.done = l.done ?? done;
        if (!l.done) finished = true;
      }
      return next;
    });
    return { links, finished };
  };
  const items = d.items.map((i) => {
    if (!i.uniTasks?.length) return i;
    const { links, finished } = pull(i.uniTasks);
    if (same(links, i.uniTasks)) return i;
    // ticked in MyCalendar: the file is reviewed too, unless another task still waits
    return { ...i, uniTasks: links, ...(finished && !links.some(waits) ? { reviewDue: undefined } : {}) };
  });
  // a project's lecture: ticked there = worked through here
  let moved = false;
  const projects = d.projects?.map((p) => {
    let hit = false;
    const sessions = p.sessions.map((s) => {
      if (!s.uniTasks?.length) return s;
      const { links, finished } = pull(s.uniTasks);
      if (same(links, s.uniTasks)) return s;
      hit = true;
      return { ...s, uniTasks: links, ...(finished && !s.done && !links.some(waits) ? { done: Math.max(...links.map((l) => l.done ?? 0)) } : {}) };
    });
    if (!hit) return p;
    moved = true;
    return { ...p, sessions };
  });
  const refs = open.map(({ done: _d, ...r }) => r).sort((a, b) => (a.start ?? 0) - (b.start ?? 0) || a.id.localeCompare(b.id));
  const changed = items.some((x, n) => x !== d.items[n]);
  const listChanged = !same(refs, d.uniTasks ?? []);
  return changed || listChanged || moved ? { ...d, ...(moved ? { projects } : {}), ...(changed ? { items } : {}), ...(listChanged ? { uniTasks: refs } : {}) } : d;
}
