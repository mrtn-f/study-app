/*
 * Earlier versions of notes on the Mac: <data dir>/versions/<itemId>.json (rules: src/lib/versions.ts). Called inside
 * the data file's lock by every writer (server/store.ts writeData, server/sync.ts), so the app and the connector never
 * write one file at once. Nothing here may fail or slow down a save: a note's file is only looked at when its text
 * changed, and errors are only logged.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset } from '../src/types';
import { changedNotes, forgottenNotes, keep, notDue, parseVersions, safeVersionId, TOTAL_CAP, versionsText, type NoteState, type Version, type VersionBy } from '../src/lib/versions';
import { VERSIONS_DIR } from './paths';

let writer: VersionBy = 'you';
/** who this process writes as (the connector: 'claude') */
export const setWriter = (by: VersionBy) => void (writer = by);

const fileOf = (id: string) => join(VERSIONS_DIR, `${id}.json`);

/** null when there is none. A file that can't be read is set aside, never overwritten */
export function versionList(id: string): Version[] {
  if (!safeVersionId(id) || !existsSync(fileOf(id))) return [];
  const raw = readFileSync(fileOf(id), 'utf8');
  try {
    return parseVersions(raw);
  } catch {
    renameSync(fileOf(id), fileOf(id) + '.damaged');
    return [];
  }
}

function write(id: string, list: Version[], now: number) {
  mkdirSync(VERSIONS_DIR, { recursive: true });
  const tmp = fileOf(id) + '.tmp';
  try {
    writeFileSync(tmp, versionsText(list));
    renameSync(tmp, fileOf(id));
  } catch (e) {
    rmSync(tmp, { force: true }); // e.g. a full disk: no half file left taking up room
    throw e;
  }
  utimesSync(fileOf(id), now / 1000, now / 1000); // the file's time = when a version was last kept
}

/** keep a note's state now (before a restore); true when it is kept, or was already */
export function keepState(id: string, state: NoteState, by: VersionBy, now = Date.now()) {
  if (!safeVersionId(id)) return false;
  const list = keep(versionList(id), state, by, now);
  if (list) write(id, list, now);
  return true;
}

/** the data file went from `prev` to `next`. Never throws */
export function recordVersions(prev: Partial<Dataset> | null | undefined, next: Partial<Dataset>, by: VersionBy = writer, now = Date.now()) {
  try {
    let wrote = false;
    for (const { id, before, after } of changedNotes(prev, next)) {
      if (!safeVersionId(id)) continue;
      try {
        const last = statSync(fileOf(id), { throwIfNoEntry: false })?.mtimeMs ?? null;
        if (notDue(last, before, after, by, now)) continue;
        const list = keep(versionList(id), before, by, now, after);
        if (list) (write(id, list, now), (wrote = true));
      } catch (e) {
        console.error('[versions]', (e as Error).message);
      }
    }
    for (const id of forgottenNotes(prev, next)) if (safeVersionId(id)) rmSync(fileOf(id), { force: true });
    if (wrote && now - lastCap > 3_600_000) (lastCap = now), capTotal();
  } catch (e) {
    console.error('[versions]', (e as Error).message);
  }
}

let lastCap = 0;
const files = () => (existsSync(VERSIONS_DIR) ? readdirSync(VERSIONS_DIR).filter((n) => n.endsWith('.json')) : []);

/** all versions together stay under the cap: the biggest histories lose their older half first */
export function capTotal(cap = TOTAL_CAP) {
  const all = files().map((n) => ({ id: n.slice(0, -5), ...statSync(join(VERSIONS_DIR, n)) }));
  let total = all.reduce((s, f) => s + f.size, 0);
  while (total > cap && all.length) {
    all.sort((a, b) => b.size - a.size);
    const f = all[0];
    const list = versionList(f.id);
    if (list.length > 1) {
      write(f.id, list.slice(Math.ceil(list.length / 2)), f.mtimeMs);
      const size = statSync(fileOf(f.id)).size;
      total -= f.size - size;
      f.size = size;
    } else {
      // only single versions left among the biggest: the note unchanged the longest goes
      all.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const old = all.shift()!;
      rmSync(fileOf(old.id), { force: true });
      total -= old.size;
    }
  }
}

/** pictures earlier versions show, so the file clean-up keeps them; throws when they can't be told */
export function versionFileIds(): string[] {
  return files().flatMap((n) => [...readFileSync(join(VERSIONS_DIR, n), 'utf8').matchAll(/file:([A-Za-z0-9_-]{4,64})/g)].map((m) => m[1]));
}
