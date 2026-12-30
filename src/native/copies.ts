/*
 * Automatic copies of the data file on the iPad / iPhone, like data/daily/ on the Mac (server/store.ts): the first save
 * of a day keeps the library as it was before, compressed. Seven slots (daily-0.json … daily-6.json) and an index (daily.json);
 * `before-restore` is what a restore replaced. Settings → Backups and Bin → Restore… lists them (api.ts).
 */
import { pack, unpack } from './dataFiles';
import { deviceStore } from './storage';
import { todayKey } from '../lib/ids';
import { fileIdsOf } from '../lib/files';

type Doc = Record<string, unknown> & { items?: unknown[]; decks?: unknown[]; cards?: unknown[] };
export interface Copy {
  path: string;
  name: string;
  day: string;
  at: number;
  where: string;
  pages: number;
  sets: number;
  cards: number;
  files: number;
}
const KEEP = 7;
let index: Copy[] = [];

export async function loadCopies() {
  try {
    index = JSON.parse((await deviceStore().readText('daily.json')) ?? '[]') as Copy[];
  } catch {
    index = [];
  }
}
export const copies = () => [...index].sort((a, b) => b.at - a.at);

async function put(slot: string, where: string, doc: Doc, now: number) {
  const n = (v?: unknown[]) => v?.length ?? 0;
  // written first: an index entry always has its file
  await deviceStore().writeText(`${slot}.json`, await pack(JSON.stringify(doc)));
  index = [...index.filter((c) => c.path !== slot), { path: slot, name: slot, day: todayKey(new Date(now)), at: now, where, pages: n(doc.items), sets: n(doc.decks), cards: n(doc.cards), files: fileIdsOf(doc as never).size }];
  await deviceStore().writeText('daily.json', JSON.stringify(index));
}

export async function keepDaily(doc: Doc | null, now = Date.now()) {
  if (!doc || !(doc.items?.length || doc.decks?.length || doc.cards?.length)) return;
  const daily = index.filter((c) => c.path.startsWith('daily-'));
  const day = todayKey(new Date(now));
  if (daily.some((c) => c.day === day)) return;
  const free = Array.from({ length: KEEP }, (_, i) => `daily-${i}`).find((s) => !daily.some((c) => c.path === s));
  await put(free ?? daily.sort((a, b) => a.at - b.at)[0].path, 'Automatic copy', doc, now);
}
export const keepBeforeRestore = (doc: Doc) => put('before-restore', 'Before the last restore', doc, Date.now());

export async function readCopy(path: string): Promise<Doc | null> {
  if (!index.some((c) => c.path === path)) return null;
  try {
    const d = JSON.parse(await unpack((await deviceStore().readText(`${path}.json`)) ?? 'null')) as Doc | null;
    return d && Array.isArray(d.items) ? d : null;
  } catch {
    return null;
  }
}
