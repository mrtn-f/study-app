/*
 * Earlier versions of a note. Which text is kept, what is thinned out, and the changes between two texts. Versions are
 * not part of the dataset: each device keeps its own (server/versions.ts on the Mac, native/versions.ts on the iPad /
 * iPhone), taken wherever the data file is written, by comparing the old and the new note. Pure (tests/versions.test.ts).
 */
import type { Item, NoteFloat } from '../types';
import { matches } from './mergeText';

/** whose change replaced the kept text: the app here, the connector, sync from another device, or a restore */
export type VersionBy = 'you' | 'claude' | 'sync' | 'restore';

export interface NoteState {
  title: string;
  autoTitle?: boolean;
  content: string;
  floats?: NoteFloat[];
  sketch?: Item['sketch'];
  /** when this text was last written */
  updatedAt: number;
  createdAt?: number;
}
export interface Version extends Omit<NoteState, 'updatedAt' | 'createdAt'> {
  id: string;
  /** when this text was written */
  at: number;
  /** when it was replaced and kept: thinning goes by this */
  kept: number;
  by: VersionBy;
}
export interface VersionInfo {
  id: string;
  at: number;
  kept: number;
  by: VersionBy;
  title: string;
  /** its first words */
  words: string;
  /** characters of its text */
  length: number;
}

export const EVERY = 10 * 60_000;
const DAY = 86_400_000;
/** characters kept for one note, and for all notes together */
export const NOTE_CAP = 4_000_000;
export const TOTAL_CAP = 150_000_000;
export const DEVICE_TOTAL_CAP = 40_000_000;

/** ids become file names */
export const safeVersionId = (id: string) => /^[A-Za-z0-9_-]{1,80}$/.test(id);

export const stateOf = (i: Item): NoteState => ({ title: i.title, autoTitle: i.autoTitle, content: i.content ?? '', floats: i.floats, sketch: i.sketch, updatedAt: i.updatedAt, createdAt: i.createdAt });

const extras = (s: Pick<NoteState, 'floats' | 'sketch'>) => JSON.stringify([s.floats?.length ? s.floats : 0, s.sketch?.length ? s.sketch : 0]);
export const sameState = (a: Omit<NoteState, 'updatedAt'>, b: Omit<NoteState, 'updatedAt'>) => a.title === b.title && a.content === b.content && extras(a) === extras(b);
const blank = (s: NoteState) => !s.content.trim() && !s.floats?.length && !s.sketch?.length;

type Doc = { items?: Item[]; bin?: { items?: Item[] }[] } | null | undefined;

/** notes whose text, title, pictures or drawing differ, with both states */
export function changedNotes(prev: Doc, next: Doc): { id: string; before: NoteState; after: NoteState }[] {
  if (!prev?.items || !next?.items) return [];
  const old = new Map(prev.items.filter((i) => i.kind === 'note').map((i) => [i.id, i]));
  const out: { id: string; before: NoteState; after: NoteState }[] = [];
  for (const n of next.items) {
    const o = n.kind === 'note' ? old.get(n.id) : undefined;
    // pictures and drawings can be big: only looked at when the note was touched
    if (!o || ((o.content ?? '') === (n.content ?? '') && o.title === n.title && (o.updatedAt === n.updatedAt || extras(o) === extras(n)))) continue;
    const before = stateOf(o);
    if (!blank(before)) out.push({ id: n.id, before, after: stateOf(n) });
  }
  return out;
}

/** notes deleted for good with this change: they were in the Bin (or never kept) and are nowhere now */
export function forgottenNotes(prev: Doc, next: Doc): string[] {
  if (!prev || !next) return [];
  const gone = [...(prev.bin ?? []).flatMap((e) => e.items ?? []), ...(prev.items ?? []).filter((i) => i.draft)].filter((i) => i.kind === 'note');
  if (!gone.length) return [];
  const here = new Set([...(next.items ?? []), ...(next.bin ?? []).flatMap((e) => e.items ?? [])].map((i) => i.id));
  return gone.filter((i) => !here.has(i.id)).map((i) => i.id);
}

/** much text removed at once (select all + delete, a paste over it, a rewrite) */
export function large(before: string, after: string) {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let end = 0;
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const removed = before.length - from - end;
  return removed >= 300 || (removed >= 40 && removed > before.length / 3);
}

/** can this change be skipped without reading the note's versions? (`lastKept`: when one was last kept, null = never) */
export function notDue(lastKept: number | null, before: NoteState, after: NoteState, by: VersionBy, now: number) {
  return by === 'you' && now - (lastKept ?? before.createdAt ?? 0) < EVERY && !large(before.content, after.content);
}

/** the versions (oldest first) with `before` added and thinned, or null when nothing is to be kept */
export function keep(list: Version[], before: NoteState, by: VersionBy, now: number, after?: NoteState): Version[] | null {
  const last = list[list.length - 1];
  if (blank(before)) return null;
  // the same text is not kept twice, but it says who replaced it last
  if (last && sameState(last, before)) return by === 'you' || by === last.by ? null : [...list.slice(0, -1), { ...last, by, kept: now }];
  // another device typing arrives every few seconds: one version per stretch of it
  if (by === 'sync' && last?.by === 'sync' && now - last.kept < EVERY && !(after && large(before.content, after.content))) return null;
  const { updatedAt, createdAt: _c, ...s } = before;
  return thin([...list, { ...s, id: now.toString(36) + Math.random().toString(36).slice(2, 7), at: updatedAt || now, kept: now, by }], now);
}

const day = (t: number) => new Date(t).toDateString();
const week = (t: number) => {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toDateString();
};
/** everything from the last 24 hours, one per day for 30 days, one per week for a year, within the note's size cap */
export function thin(list: Version[], now: number, cap = NOTE_CAP): Version[] {
  const seen = new Set<string>();
  const out: Version[] = [];
  let size = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    const age = now - v.kept;
    const slot = age <= DAY ? '' : age <= 30 * DAY ? 'd' + day(v.kept) : age <= 365 * DAY ? 'w' + week(v.kept) : null;
    if (out.length && (slot === null || (slot && seen.has(slot)))) continue;
    size += sizeOf(v);
    if (out.length && size > cap) break;
    if (slot) seen.add(slot);
    out.push(v);
  }
  return out.reverse();
}
const sizeOf = (v: Version) => v.content.length + v.title.length + (v.floats || v.sketch ? extras(v).length : 0) + 120;

export function parseVersions(raw: string | null): Version[] {
  if (!raw) return [];
  const list = (JSON.parse(raw) as { list?: Version[] }).list;
  if (!Array.isArray(list)) throw new Error('not a version file');
  return list.filter((v) => v && typeof v.content === 'string' && typeof v.id === 'string');
}
export const versionsText = (list: Version[]) => JSON.stringify({ v: 1, list });

/** the start of the text without Markdown signs */
const firstWords = (md: string) =>
  md
    .slice(0, 600)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/==(\{\w+\})?|[#>*_`$\\]|\[[ xX]\]|^\s*[-+]\s/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 70);

/** newest first */
export const infos = (list: Version[]): VersionInfo[] => list.map((v) => ({ id: v.id, at: v.at, kept: v.kept, by: v.by, title: v.title, words: firstWords(v.content), length: v.content.length })).reverse();

/** a state sent by the app to be kept before a restore: only the known fields, or null */
export function readState(x: unknown): NoteState | null {
  const s = x as Partial<NoteState> | null;
  if (!s || typeof s.content !== 'string' || typeof s.title !== 'string') return null;
  return { title: s.title, autoTitle: s.autoTitle, content: s.content, floats: Array.isArray(s.floats) ? s.floats : undefined, sketch: Array.isArray(s.sketch) ? s.sketch : undefined, updatedAt: Number(s.updatedAt) || Date.now() };
}

/** the note put back to a kept text */
export const applyState = (i: Item, s: Omit<NoteState, 'updatedAt' | 'createdAt'>, now = Date.now()): Item => ({ ...i, title: s.title, autoTitle: s.autoTitle, content: s.content, floats: s.floats, sketch: s.sketch, updatedAt: now });

export const BY_LABEL: Record<VersionBy, string> = { you: '', claude: 'before Claude’s change', sync: 'before a change on another device', restore: 'before restoring' };

/* ------------------------------------------------------------------ what changed */
export interface DiffPart {
  text: string;
  changed?: boolean;
}
export interface DiffLine {
  type: 'same' | 'add' | 'del';
  parts: DiffPart[];
}

const words = (line: string) => line.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
function parts(tokens: string[], match: number[]): DiffPart[] {
  const out: DiffPart[] = [];
  tokens.forEach((t, i) => {
    const changed = match[i] < 0;
    const last = out[out.length - 1];
    if (last && !!last.changed === changed) last.text += t;
    else out.push(changed ? { text: t, changed } : { text: t });
  });
  return out;
}

/** `a` → `b` line by line; a removed and an added line that share words get the changed words marked */
export function diffLines(a: string, b: string): DiffLine[] {
  const [A, B] = [a, b].map((t) => (t === '' ? [] : t.replace(/\n+$/, '').split('\n')));
  const m = matches(A, B);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  const block = (ai: number, bj: number) => {
    const del = A.slice(i, ai).map((t): DiffLine => ({ type: 'del', parts: [{ text: t }] }));
    const add = B.slice(j, bj).map((t): DiffLine => ({ type: 'add', parts: [{ text: t }] }));
    for (let k = 0; k < Math.min(del.length, add.length); k++) {
      const x = words(del[k].parts[0].text);
      const y = words(add[k].parts[0].text);
      const xy = matches(x, y);
      // lines with little in common are shown whole
      if (x.filter((t, n) => xy[n] >= 0 && t.trim()).length * 3 < x.filter((t) => t.trim()).length) continue;
      const yx = y.map(() => -1);
      xy.forEach((to, from) => to >= 0 && (yx[to] = from));
      del[k] = { type: 'del', parts: parts(x, xy) };
      add[k] = { type: 'add', parts: parts(y, yx) };
    }
    out.push(...del, ...add);
  };
  for (let k = 0; k < A.length; k++) {
    if (m[k] < 0) continue;
    block(k, m[k]);
    out.push({ type: 'same', parts: [{ text: A[k] }] });
    i = k + 1;
    j = m[k] + 1;
  }
  block(A.length, B.length);
  return out;
}

/** "Today 14:05", "Yesterday 18:30", "Mon 21 Dec" (with the time when `time`), older years with the year */
export function whenLabel(t: number, now = Date.now(), time = false) {
  const d = new Date(t);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (day(t) === day(now)) return `Today ${clock}`;
  if (day(t) === day(new Date(now).setHours(-12))) return `Yesterday ${clock}`;
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}${year}${time ? ` ${clock}` : ''}`;
}
