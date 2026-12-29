/*
 * The dataset on the iPad / iPhone's disk, like server/store.ts on the Mac: study-data.json and sync-base.json name the big
 * drawings, which have files of their own in parts/ (src/lib/parts.ts), so a pen stroke writes one page. Copies that are
 * only kept (automatic daily copies, what a merge or restore replaced) are one compressed text each (pack / unpack).
 */
import { join, partNames, split } from '../lib/parts';
import { deviceStore } from './storage';

type Doc = Record<string, unknown>;
const partFile = (name: string) => `parts/${name}.json`;
/** parts on the disk */
let there: Set<string> | null = null;
const list = async () => (there ??= new Set((await deviceStore().listTexts('parts')).map((n) => n.replace(/\.json$/, ''))));
/** parts each data file names, as it was written last */
const named = new Map<string, Set<string>>();

/** throws when it can't be written; the parts are there before the file that names them */
export async function writeDoc(file: string, doc: Doc): Promise<void> {
  const have = await list();
  const { main, parts } = split(doc);
  for (const [name, text] of parts) {
    if (have.has(name)) continue;
    await deviceStore().writeText(partFile(name), text());
    have.add(name);
  }
  // both files' parts stay until the new one is written
  named.set(file, new Set([...(named.get(file) ?? []), ...parts.keys()]));
  await deviceStore().writeText(file, JSON.stringify(main));
  named.set(file, new Set(parts.keys()));
}

/** a data file's text as the whole dataset; throws when it or one of its parts can't be read */
export async function readDoc(file: string, raw: string): Promise<Doc | null> {
  const main = JSON.parse(raw) as Doc | null;
  const names = [...new Set(partNames(raw))];
  named.set(file, new Set(names));
  if (!main || !names.length) return main;
  const parts = new Map<string, unknown>();
  await Promise.all(names.map(async (n) => parts.set(n, JSON.parse((await deviceStore().readText(partFile(n))) ?? '!'))));
  return join(main, (n) => parts.get(n));
}

/** a damaged data file that was set aside may still be repaired: its parts stay */
export const keepParts = (text: string) => void named.set('damaged', new Set(partNames(text)));

let lastSweep = 0;
/** parts no data file names any more, at most once a minute. Called where nothing is being written */
export async function sweepParts(now = Date.now()) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  const have = await list();
  const used = new Set([...named.values()].flatMap((s) => [...s]));
  for (const n of [...have]) {
    if (used.has(n)) continue;
    have.delete(n);
    await deviceStore().removeText(partFile(n));
  }
}

const MARK = 'gz64:';
export const canPack = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
export async function gzip(text: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}
/** a text for keeping: compressed where the system can (iOS 16.4+) */
export async function pack(text: string): Promise<string> {
  if (!canPack()) return text;
  const bytes = await gzip(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x6000) s += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return MARK + s;
}
export async function unpack(text: string): Promise<string> {
  if (!text.startsWith(MARK)) return text;
  const bytes = Uint8Array.from(atob(text.slice(MARK.length)), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
