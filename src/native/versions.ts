/*
 * Earlier versions of notes on the iPad / iPhone: MyStudy/versions/<itemId>.json in the app's own storage, the same
 * rules as on the Mac (src/lib/versions.ts). index.json remembers when each note last kept one and how big its file is,
 * so a save doesn't read files it doesn't have to. One job after another, never awaited by a save.
 */
import type { Dataset } from '../types';
import { changedNotes, DEVICE_TOTAL_CAP, forgottenNotes, keep, notDue, parseVersions, safeVersionId, versionsText, type NoteState, type Version, type VersionBy } from '../lib/versions';
import { deviceStore } from './storage';

type Index = Record<string, { kept: number; size: number }>;
const nameOf = (id: string) => `versions/${id}.json`;
let index: Index | null = null;
let queue: Promise<unknown> = Promise.resolve();
const next = <T>(job: () => Promise<T>): Promise<T> => {
  const run = queue.then(job);
  queue = run.catch((e) => console.error('[versions]', e));
  return run;
};

async function loadIndex(): Promise<Index> {
  if (!index) {
    try {
      index = JSON.parse((await deviceStore().readText('versions/index.json')) ?? '{}') as Index;
    } catch {
      index = {};
    }
  }
  return index;
}

async function read(id: string): Promise<Version[]> {
  const raw = await deviceStore().readText(nameOf(id));
  try {
    return parseVersions(raw);
  } catch {
    await deviceStore().writeText(nameOf(id) + '.damaged', raw ?? '');
    return [];
  }
}

async function write(id: string, list: Version[], now: number) {
  const text = versionsText(list);
  await deviceStore().writeText(nameOf(id), text);
  (await loadIndex())[id] = { kept: now, size: text.length };
}

/** all notes together stay under the cap: the histories changed longest ago lose their older half, then go */
async function capTotal(ix: Index) {
  let total = Object.values(ix).reduce((s, f) => s + f.size, 0);
  for (const [id, f] of Object.entries(ix).sort((a, b) => a[1].kept - b[1].kept)) {
    if (total <= DEVICE_TOTAL_CAP) return;
    total -= f.size;
    const list = await read(id);
    if (list.length > 1) {
      await write(id, list.slice(Math.ceil(list.length / 2)), f.kept);
      total += ix[id].size;
    } else {
      await deviceStore().removeText(nameOf(id));
      delete ix[id];
    }
  }
}

const saveIndex = () => deviceStore().writeText('versions/index.json', JSON.stringify(index));

export const versionList = (id: string) => next(() => (safeVersionId(id) ? read(id) : Promise.resolve([])));

export const keepState = (id: string, state: NoteState, by: VersionBy) =>
  next(async () => {
    if (!safeVersionId(id)) return;
    const now = Date.now();
    const list = keep(await read(id), state, by, now);
    if (list) await write(id, list, now), await saveIndex();
  });

/** the device's data went from `prev` to `doc` */
export function recordVersions(prev: unknown, doc: unknown, by: VersionBy): Promise<void> {
  return next(async () => {
    const changed = changedNotes(prev as Dataset | null, doc as Dataset);
    const gone = forgottenNotes(prev as Dataset | null, doc as Dataset);
    if (!changed.length && !gone.length) return;
    const ix = await loadIndex();
    const now = Date.now();
    let wrote = false;
    for (const { id, before, after } of changed) {
      if (!safeVersionId(id) || notDue(ix[id]?.kept ?? null, before, after, by, now)) continue;
      const list = keep(await read(id), before, by, now, after);
      if (list) await write(id, list, now), (wrote = true);
    }
    for (const id of gone)
      if (ix[id]) {
        await deviceStore().removeText(nameOf(id));
        delete ix[id];
        wrote = true;
      }
    if (wrote) await capTotal(ix), await saveIndex();
  }).catch(() => undefined); // saving the notes themselves never depends on this
}
