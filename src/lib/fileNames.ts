/*
 * Names for the files of a project: called like the lecture they belong to (its number and topic, lib/lectureNames.ts), or
 * only tidied up. Every change is shown before it happens (components/NamesWindow.tsx). Pure (tests/ics.test.ts).
 */
import type { Naming } from '../types';

export interface NamedFile {
  id: string;
  title: string;
  /** "Lecture 4" or "Sheet 2", the lecture it belongs to; unset = it belongs to none and is only tidied up */
  label?: string;
  topic?: string;
}

const EXT = /\.[a-z0-9]{1,5}$/i;
/** "VL_03-Trees_final (2)" → "VL 03-Trees" */
export function tidy(name: string): string {
  const out = name
    .replace(/_+/g, ' ')
    .replace(/%20/g, ' ')
    .replace(/\s*\((\d+)\)\s*$/, '')
    .replace(/[\s-]+(final|copy|kopie|neu|new|v\d+)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return out || name.trim();
}
const SORT = /\b(slides|folien|handwritten|annotated|notes|notizen|mitschrift|handout|script|skript|solutions?|lösung(?:en)?|reading|exercises)\b/i;
/** "slides" or "handwritten" in a file's name, so two files of one lecture can be told apart */
const sortOf = (title: string) => SORT.exec(title.replace(/[_-]/g, ' '))?.[1].toLowerCase() ?? '';
/** what a file name must not have */
const safe = (s: string) => s.replace(/[:/\\]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

/** file → its new name (with its ending); files that keep their name are left out */
export function newNames(files: NamedFile[], o: { how: Naming; pad?: boolean; tidy?: boolean; /** names that are there already */ used?: string[] }): Map<string, string> {
  const all = files.map((f) => {
    const ext = EXT.exec(f.title)?.[0] ?? '';
    const old = ext ? f.title.slice(0, -ext.length) : f.title;
    if (!f.label || o.tidy) return { f, ext, old, name: tidy(old) };
    const label = o.pad ? f.label.replace(/\b(\d)$/, '0$1') : f.label;
    // the number always stays in the name: it says which lecture the file belongs to
    return { f, ext, old, name: safe(!f.topic || o.how === 'plain' ? label : o.how === 'topic' ? `${f.topic}, ${label}` : `${label} ${f.topic}`) };
  });
  const key = (x: { name: string; ext: string }) => `${x.name}${x.ext}`.toLowerCase();
  const often = new Map<string, number>();
  for (const x of all) often.set(key(x), (often.get(key(x)) ?? 0) + 1);
  const taken = new Map<string, number>((o.used ?? []).map((t) => [t.toLowerCase(), 1]));
  const out = new Map<string, string>();
  for (const x of all) {
    const sort = often.get(key(x))! > 1 && x.f.label ? sortOf(x.old) : '';
    const name = sort ? `${x.name}, ${sort}` : x.name;
    const n = (taken.get(key({ name, ext: x.ext })) ?? 0) + 1;
    taken.set(key({ name, ext: x.ext }), n);
    const title = `${name}${n > 1 ? `, part ${n}` : ''}${x.ext}`;
    if (title !== x.f.title) out.set(x.f.id, title);
  }
  return out;
}
