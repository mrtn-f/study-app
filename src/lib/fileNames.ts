/*
 * Names for imported files: numbered by the lecture they belong to, either as a new name or in front of the old one, or
 * only tidied up. Every change is shown before it happens (components/NameFiles.tsx). Pure (tests/fileNames.test.ts).
 */
export type NameMode = 'front' | 'new' | 'tidy';
export interface NamedFile {
  id: string;
  title: string;
  /** the number of its lecture or sheet; unset = it belongs to none */
  no?: number;
  /** "Lecture", "Sheet" … */
  word: string;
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
const NUMBER = /^(?:(?:lecture|lec|vl|vorlesung|week|woche|chapter|kapitel|ch|unit|lektion|lesson|part|teil|session|sheet|blatt|exercise|übung|ue|l|ex)\s*[.:#–-]?\s*)?0*\d{1,3}(?!\d)\s*[.:)–-]?\s*/i;
/** the old name without its number: what the file is about ('' = it was only a number) */
export const about = (name: string) => tidy(name).replace(NUMBER, '').replace(/^[\s.:,–-]+/, '').trim();

/** file → its new name (with its ending); files that keep their name are left out */
export function newNames(files: NamedFile[], o: { mode: NameMode; pad?: boolean }): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Map<string, number>();
  for (const f of files) {
    const ext = EXT.exec(f.title)?.[0] ?? '';
    const old = ext ? f.title.slice(0, -ext.length) : f.title;
    let name = tidy(old);
    if (o.mode !== 'tidy' && f.no !== undefined) {
      const head = `${f.word} ${o.pad ? String(f.no).padStart(2, '0') : f.no}`.trim();
      const rest = about(old);
      name = o.mode === 'front' && rest ? `${head} ${rest}` : head;
    }
    // two files of the same lecture can't have the same name
    const n = (taken.get(name.toLowerCase()) ?? 0) + 1;
    taken.set(name.toLowerCase(), n);
    const title = `${name}${n > 1 ? `, part ${n}` : ''}${ext}`;
    if (title !== f.title) out.set(f.id, title);
  }
  return out;
}
