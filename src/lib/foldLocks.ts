/*
 * Locked folds (HeadingFolds.tsx): a folded section can be locked with the padlock beside it. A locked section is
 * folded every time its note / page opens, even if it was opened in the meantime, until it is unlocked. Unlocked
 * sections open expanded. Kept on the item (`Item.foldLocks`) as heading keys `H<level>:<text>:<n>`, so they sync.
 * Pure, tested in tests/notes.test.ts.
 */
import type { Dataset } from '../types';

/** the folds a page starts with: what this run remembers (switching Edit / Split), else only the locked sections */
export function startFolds(remembered: Set<string> | undefined, locks: readonly string[] | undefined): Set<string> {
  const out = new Set(remembered ?? []);
  for (const k of locks ?? []) out.add(k);
  return out;
}

/**
 * lock / unlock sections of one item. `present` = the keys of the headings the page has now: locks of headings that
 * no longer exist (renamed, deleted) are dropped on the way. Leaves `updatedAt` alone (a lock is not an edit).
 */
export function setFoldLocks(d: Dataset, id: string, keys: readonly string[], on: boolean, present?: readonly string[]): Dataset {
  const item = d.items.find((i) => i.id === id);
  if (!item) return d;
  const set = new Set(item.foldLocks ?? []);
  if (present) for (const k of Array.from(set)) if (!present.includes(k)) set.delete(k);
  for (const k of keys) {
    if (on) set.add(k);
    else set.delete(k);
  }
  const next = Array.from(set);
  const before = item.foldLocks ?? [];
  if (next.length === before.length && next.every((k) => before.includes(k))) return d;
  return { ...d, items: d.items.map((i) => (i.id === id ? { ...i, foldLocks: next.length ? next : undefined } : i)) };
}
