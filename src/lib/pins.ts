/*
 * Comments on a spot (handwritten notebooks and picture files): a comment with `pin` (0..1 of the page / picture) and,
 * in a notebook, `sheet` = the page's id (pages get reordered and inserted, so never its number). Pure, shared by the
 * app (components/Pins.tsx) and the connector (mcp/tools.ts). `quote` only keeps the label it had when it was made;
 * `pinLabel` says what it is called now.
 */
import type { Item, NoteComment } from '../types';

type Pinned = Pick<Item, 'kind' | 'sheets'>;

/** documents whose comments are pins instead of words */
export const takesPins = (i: Pick<Item, 'kind'>) => i.kind === 'notebook' || i.kind === 'image';

export const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** "Page 3" (where its page is now), "Deleted page" (kept in the list, nothing to show it on) or "Picture" */
export function pinLabel(item: Pinned, c: Pick<NoteComment, 'sheet'>): string {
  if (item.kind === 'image') return 'Picture';
  const i = (item.sheets ?? []).findIndex((s) => s.id === c.sheet);
  return i < 0 ? 'Deleted page' : `Page ${i + 1}`;
}

/** "20% across, 40% down" */
export const pinWhere = (p: { x: number; y: number }) => `${Math.round(p.x * 100)}% across, ${Math.round(p.y * 100)}% down`;

/** the number on each pin: in the order they were made */
export function pinNumbers(list: NoteComment[]): Record<string, number> {
  const out: Record<string, number> = {};
  list
    .filter((c) => c.pin)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .forEach((c, i) => (out[c.id] = i + 1));
  return out;
}

export function newPin(item: Pinned, id: string, at: { x: number; y: number }, sheet?: string, text = '', now = Date.now()): NoteComment {
  const c: NoteComment = { id, quote: '', pin: { x: clamp01(at.x), y: clamp01(at.y) }, ...(item.kind === 'notebook' && sheet ? { sheet } : {}), text, createdAt: now };
  return { ...c, quote: pinLabel(item, c) };
}
