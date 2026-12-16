/*
 * The Library and Pages are separate: a page made in Pages (Item.space = 'pages') and its folders (Folder.space =
 * 'pages') never show up in the Library and the other way round. "Copy to Library" makes an independent copy.
 * Temporary pages (expiresAt) go to the Bin when their time is up (expirePages, run on load and every minute).
 */
import type { Dataset, Folder, Item } from '../types';
import { binOf } from './bin';
import { uid } from './ids';

export const inLibrary = (x: Item | Folder) => x.space !== 'pages';
export const inPages = (x: Item | Folder) => x.space === 'pages';

export const HOUR = 3600_000;
/** choices for temporary pages */
export const TEMP_CHOICES: { label: string; ms: number }[] = [
  { label: '1 hour', ms: HOUR },
  { label: '3 hours', ms: 3 * HOUR },
  { label: '24 hours', ms: 24 * HOUR },
  { label: '3 days', ms: 72 * HOUR },
  { label: '1 week', ms: 168 * HOUR },
];

/** "in 2 h 10 min", "in 3 days" */
export function leftLabel(expiresAt: number, now = Date.now()): string {
  const ms = expiresAt - now;
  if (ms <= 60_000) return 'in a moment';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `in ${h} h${min % 60 && h < 10 ? ` ${min % 60} min` : ''}`;
  const days = Math.round(h / 24);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}

/** pure: temporary pages whose time is up go to the Bin (without their timer, so restoring keeps them) */
export function expirePages(d: Dataset, now = Date.now()): Dataset {
  const due = d.items.filter((i) => i.expiresAt && i.expiresAt <= now);
  let out = d;
  for (const i of due) {
    out = { ...out, items: out.items.map((x) => (x.id === i.id ? { ...x, expiresAt: undefined } : x)) };
    out = binOf(out, 'item', i.id, now).data;
  }
  return out;
}

/** pure: copy a page into the Library (independent copy, no link back) */
export function copyToLibrary(d: Dataset, itemId: string, folderId: string | null): { data: Dataset; id: string } {
  const src = d.items.find((i) => i.id === itemId);
  if (!src) return { data: d, id: '' };
  const now = Date.now();
  const id = uid('i');
  const copy: Item = { ...src, id, folderId, space: undefined, pinned: undefined, expiresAt: undefined, createdAt: now, updatedAt: now, lastOpenedAt: now };
  return { data: { ...d, items: [...d.items, copy] }, id };
}
