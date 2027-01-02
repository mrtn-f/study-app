/*
 * What a lecture is about and how it is called: its topic out of a file name ("LA_VL04_Eigenvalues_final.pdf") or out of the
 * first slide, and the four ways a project shows number and topic (Project.naming). `sessionNames` in lib/projects.ts puts
 * them together. Pure (tests/lectureNames.test.ts).
 */
import type { Item, Naming } from '../types';
import { tidy } from './fileNames';

export const NAMINGS: { id: Naming; label: string }[] = [
  { id: 'both', label: 'Number and topic' },
  { id: 'number', label: 'Number, topic below' },
  { id: 'topic', label: 'Topic, number below' },
  { id: 'plain', label: 'Only the number' },
];
export const namingOf = (p: { naming?: Naming }): Naming => p.naming ?? 'both';

/** how number and topic stand together: the name, and what is left for the line below it */
export function joinName(how: Naming, label: string, topic: string): { name: string; sub: string } {
  if (!topic || how === 'plain') return { name: label, sub: '' };
  return how === 'both' ? { name: `${label}: ${topic}`, sub: '' } : how === 'number' ? { name: label, sub: topic } : { name: topic, sub: label };
}

const PART = 'lectures?|lec|vl|vo|vorlesung|week|woche|chapter|chap|kapitel|kap|ch|unit|unidad|lektion|lesson|part|teil|session|class|exercise sheet|problem set|sheet|übungsblatt|uebungsblatt|blatt|exercises?|übung|uebung|ue|ex|homework|hw|assignment|topic|thema|l';
const NUMBERED = new RegExp(`(?:^|[^\\p{L}])((?:${PART})\\s*[.:#–-]?\\s*(?:no\\.?\\s*|nr\\.?\\s*)?0*\\d{1,3}(?!\\d))`, 'iu');
/** words that say what sort of file it is, not what it is about */
const SORT = /^(slides?|folien|foliensatz|handouts?|skript|script|notes?|notizen|mitschrift|handwritten|annotated|lectures?|vorlesung|vl|vo|presentation|präsentation|print|druck|version|final|neu|new|copy|kopie|sheet|blatt|exercises?|übung|ue|deck|solutions?|lösung(en)?|v\d+|\(\d+\))$/i;
const DATE = /^(\d{1,4}[./-]\d{1,2}([./-]\d{2,4})?\.?|(19|20)\d{2}([/-]\d{2,4})?|(ws|ss|sose|wise|wintersemester|sommersemester)\d{0,4}([/-]\d{2,4})?)$/i;
const SEPARATOR = /^[-–—_|:;,.·&/]+$/;

/** the names a topic must not be: the project and its courses */
const ownNames = (names: string[]) => names.flatMap((n) => [n, n.replace(/\s+(VO|UE|VL|VU|SE|PR)$/i, '')]).map((n) => n.trim().toLowerCase()).filter(Boolean);
/** "LA" or "LinAlg" for "Linear Algebra" */
function isShort(word: string, names: string[]): boolean {
  return names.some((n) => {
    const words = n.split(/\s+/);
    if (word.toLowerCase() === words.map((w) => w[0]).join('')) return word.length > 1;
    const bits = word.match(/\p{Lu}\p{Ll}+/gu);
    return !!bits && bits.length > 1 && bits.join('') === word && bits.length <= words.length && bits.every((b, i) => words[i].startsWith(b.toLowerCase()));
  });
}

/** what is left of a text without numbers, dates, the course and the sort of file around it ('' = nothing) */
function clean(text: string, names: string[]): string {
  let s = text.trim();
  for (const n of names) if (s.toLowerCase().startsWith(n) && !/^[\p{L}\d]/u.test(s.slice(n.length))) s = s.slice(n.length);
  const words = s.split(/\s+/).filter(Boolean);
  const idle = (w: string) => SEPARATOR.test(w) || SORT.test(w.replace(/[,;:.]$/, '')) || DATE.test(w.replace(/[,;:]$/, '')) || isShort(w, names);
  while (words.length && idle(words[0])) words.shift();
  while (words.length && idle(words[words.length - 1])) words.pop();
  const out = words.join(' ').replace(/^[\s\-–—:;,.|_]+|[\s\-–—:;,.|_]+$/g, '').trim();
  if ((out.match(/\p{L}/gu)?.length ?? 0) < 3 || names.includes(out.toLowerCase())) return '';
  return out[0].toUpperCase() + out.slice(1);
}

/** the topic in a name; `names` = the project and its courses */
export function topicOf(title: string, names: string[] = []): string {
  let s = tidy(title.replace(/\.(pdf|md|txt|pptx?|docx?)$/i, ''));
  // "lecture-04-graph-theory"
  if (!/\s/.test(s)) s = s.replace(/-+/g, ' ');
  const own = ownNames(names);
  const m = NUMBERED.exec(s);
  if (m) {
    const from = m.index + m[0].length - m[1].length;
    return clean(s.slice(m.index + m[0].length), own) || clean(s.slice(0, from), own);
  }
  // a number of its own, also after the course ("LinAlg 04 Linear maps")
  return clean(clean(s, own).replace(/^0*\d{1,3}(?![\d%])\s+[.:)–-]?\s*|^0*\d{1,3}[.:)–-]\s*/, ''), own);
}

export interface SlideLine {
  text: string;
  size: number;
}
const NOBODY = /@|www\.|https?:|\b(prof|dr|m\.?sc|b\.?sc|dozent|lecturer|tutor)\b\.?|universit|department|institut|fakultät|faculty|hochschule|school of/i;
/** the topic on a first slide: its largest line that isn't the course, a date or a person ('' = none) */
export function topicOfSlide(lines: SlideLine[], names: string[] = []): string {
  const groups: SlideLine[] = [];
  for (const l of lines) {
    const text = l.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const last = groups[groups.length - 1];
    // a title over two lines
    if (last && Math.abs(last.size - l.size) < 0.6) last.text += ` ${text}`;
    else groups.push({ text, size: l.size });
  }
  const top = Math.max(0, ...groups.map((g) => g.size));
  for (const g of [...groups].sort((a, b) => b.size - a.size)) {
    if (g.size < top * 0.6) break;
    if (NOBODY.test(g.text) || g.text.length > 110) continue;
    const topic = topicOf(g.text, names);
    if (topic) return topic;
  }
  return '';
}

/** the slides say what a lecture is about before notes do, what was written by hand comes last, files without a number (a formulary) after them */
const rank = (i: Pick<Item, 'kind' | 'title'>) => (NUMBERED.test(tidy(i.title)) || /^\s*\d/.test(i.title) ? 0 : 8) + (/handwritten|annotated|mitschrift|handschrift/i.test(i.title) ? 4 : 0) + ({ pdf: 0, note: 1, notebook: 2 }[i.kind as string] ?? 3);
const heading = (i: Item) => i.heading ?? (i.kind === 'note' ? /^#{1,2}\s+(.+)$/m.exec((i.content ?? '').slice(0, 600))?.[1].replace(/[*_`=]|\{[a-z]+\}/g, '') : undefined) ?? '';
/** what these documents are about: a name that says it, else the top of the first one */
export function topicOfDocs(docs: Item[], names: string[]): string {
  const list = docs.filter((i) => i.kind === 'pdf' || i.kind === 'note' || i.kind === 'notebook').sort((a, b) => rank(a) - rank(b));
  for (const i of list) {
    const t = topicOf(i.title, names);
    if (t) return t;
  }
  for (const i of list) {
    const h = heading(i);
    const t = h && (i.heading ? h : topicOf(h, names));
    if (t) return t;
  }
  return '';
}
