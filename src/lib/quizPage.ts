/*
 * What the Quizzes page (pages/Quizzes.tsx) shows, pure and tested (tests/quizPage.test.ts):
 *   - the row on top: two recommendations, what is due next, what is unfinished (`quizRow`)
 *   - the Library folders that hold quizzes, for the wheel and the grid (`quizTree`)
 *   - the lecture shelf: folder by folder every document and quiz in lecture order (`shelfRows`)
 *   - right / wrong per question (`QuizResult.marks`) and a mix of several quizzes (`mixQuestions`)
 */
import type { Dataset, Folder, Item, QuizQuestion, QuizResult, QuizSet } from '../types';
import { lastAttempt, openAttempt, quizDue } from './quizzes';
import { startOfDay } from './ids';

/* ------------------------------------------------------------------ marks */

/** one letter per answered question of an attempt, in its order: 1 right, 0 wrong, - unknown (attempts from before marks were kept) */
export const attemptMarks = (r: QuizResult) => (r.marks ?? '').padEnd(r.answered, '-').slice(0, r.answered);

/** the same per question of the quiz, in the quiz's own order; '-' = not answered or unknown */
export function questionMarks(z: QuizSet, r?: QuizResult): string {
  if (!r) return '-'.repeat(z.questions.length);
  const m = attemptMarks(r);
  return z.questions.map((q) => m[r.cardIds.indexOf(q.id)] ?? '-').join('');
}

/** in percent; a practice exam counts by its points */
export const scoreOf = (r: { correct: number; total: number; points?: { got: number; of: number } }) => Math.round(((r.points ? r.points.got : r.correct) / Math.max(1, r.points ? r.points.of : r.total)) * 100);

/* ------------------------------------------------------------------ lecture order */

/** the lecture a name belongs to: "Lecture 5", "VL 3", "02 Matrices.pdf" */
export function lectureNo(title: string): number | undefined {
  const m =
    /(?:^|[^a-z])(?:lecture|lec|vl|vorlesung|week|woche|chapter|kapitel|ch|unit|lektion|lesson|part|teil|session|sheet|blatt)\s*[.:#_–-]?\s*0*(\d{1,3})(?!\d)/i.exec(title) ?? /^\s*0*(\d{1,3})(?![\d%.,]\d|\d|%)/.exec(title);
  return m ? Number(m[1]) : undefined;
}
type Placed = { no?: number; title: string; at: number };
const byLecture = (a: Placed, b: Placed) =>
  a.no !== undefined && b.no !== undefined ? a.no - b.no || a.at - b.at : a.no !== undefined ? -1 : b.no !== undefined ? 1 : a.at - b.at || a.title.localeCompare(b.title, undefined, { numeric: true });

function placeQuiz(d: Dataset, z: QuizSet): Placed {
  const docs = z.sourceItemIds.flatMap((id) => d.items.find((i) => i.id === id)?.title ?? []);
  const nos = docs.map(lectureNo).filter((n): n is number => n !== undefined);
  // a quiz over several lectures stands behind the last of them
  return { no: lectureNo(z.title) ?? (nos.length ? Math.max(...nos) + (new Set(nos).size > 1 ? 0.5 : 0) : undefined), title: z.title, at: z.createdAt };
}
const inLectureOrder = (d: Dataset, list: QuizSet[]) => {
  const at = new Map(list.map((z) => [z.id, placeQuiz(d, z)]));
  return [...list].sort((a, b) => byLecture(at.get(a.id)!, at.get(b.id)!));
};

/* ------------------------------------------------------------------ the row on top */

export interface QuizPick {
  quiz: QuizSet;
  why: string;
}
export interface QuizRow {
  picks: QuizPick[];
  /** taken before, the one that comes back first in front */
  due: { quiz: QuizSet; at: number }[];
  /** last opened first */
  open: { quiz: QuizSet; attempt: QuizResult }[];
}

const folderOf = (d: Dataset, z: QuizSet) => (z.folderId && d.folders.some((f) => f.id === z.folderId && f.space !== 'pages') ? z.folderId : null);

/** no quiz stands in front twice: the unfinished ones only on the right, the first due one is not recommended as well */
export function quizRow(d: Dataset, now = Date.now(), n = 2): QuizRow {
  const open = d.quizSets.flatMap((quiz) => openAttempt(d, quiz.id) ?? []).sort((a, b) => b.at - a.at).map((attempt) => ({ quiz: d.quizSets.find((z) => z.id === attempt.quizId)!, attempt }));
  const started = new Set(open.map((x) => x.quiz.id));
  const rest = d.quizSets.filter((z) => z.questions.length && !started.has(z.id));
  const last = new Map(rest.flatMap((z) => { const r = lastAttempt(d, z.id); return r ? [[z.id, r] as const] : []; }));
  const taken = rest.filter((z) => last.has(z.id));
  const due = taken.map((quiz) => ({ quiz, at: quizDue(d, quiz) })).sort((a, b) => a.at - b.at);

  // the quiz after the one finished last, folder by folder
  const next: QuizPick[] = [];
  const all = d.quizSets.flatMap((z) => { const r = lastAttempt(d, z.id); return r ? [{ z, at: r.at }] : []; }).sort((a, b) => b.at - a.at);
  const seen = new Set<string | null>();
  for (const { z } of all) {
    const f = folderOf(d, z);
    if (seen.has(f)) continue;
    seen.add(f);
    const line = inLectureOrder(d, d.quizSets.filter((x) => folderOf(d, x) === f));
    const quiz = line.slice(line.indexOf(z) + 1).find((x) => !last.has(x.id) && !started.has(x.id) && x.questions.length);
    if (quiz) next.push({ quiz, why: `Next after ${z.title}` });
  }
  const weak = taken
    .filter((z) => scoreOf(last.get(z.id)!) < 80 && last.get(z.id)!.at < startOfDay(now) && z !== due[0]?.quiz)
    .sort((a, b) => scoreOf(last.get(a.id)!) - scoreOf(last.get(b.id)!))
    .map((quiz) => ({ quiz, why: 'Your weakest score' }));
  const fresh = rest.filter((z) => !last.has(z.id)).sort((a, b) => b.createdAt - a.createdAt).map((quiz) => ({ quiz, why: 'Not taken yet' }));
  const picks: QuizPick[] = [];
  for (const p of [...next.slice(0, 1), ...weak.slice(0, 1), ...next.slice(1), ...fresh]) if (picks.length < n && !picks.some((x) => x.quiz === p.quiz)) picks.push(p);
  return { picks, due, open };
}

/* ------------------------------------------------------------------ folders */

export interface QuizFolder {
  folder: Folder;
  folders: QuizFolder[];
  quizzes: QuizSet[];
}

/** the Library folders with quizzes in them; a folder that only holds another folder is left out, the inner one stands there */
export function quizTree(d: Dataset): { folders: QuizFolder[]; quizzes: QuizSet[] } {
  const own = new Map<string | null, QuizSet[]>();
  for (const z of d.quizSets) {
    const f = folderOf(d, z);
    own.set(f, [...(own.get(f) ?? []), z]);
  }
  const seen = new Set<string>();
  const below = (parent: string | null): QuizFolder[] =>
    d.folders
      .filter((f) => f.space !== 'pages' && (parent === null ? !f.parentId || !d.folders.some((p) => p.id === f.parentId) : f.parentId === parent) && !seen.has(f.id) && seen.add(f.id))
      .map((folder) => ({ folder, folders: below(folder.id), quizzes: inLectureOrder(d, own.get(folder.id) ?? []) }))
      .filter((n) => n.folders.length || n.quizzes.length)
      .map((n) => (!n.quizzes.length && n.folders.length === 1 ? n.folders[0] : n))
      .sort((a, b) => a.folder.name.localeCompare(b.folder.name, undefined, { numeric: true }));
  return { folders: below(null), quizzes: inLectureOrder(d, own.get(null) ?? []) };
}

/** the way down to a folder of the tree, [] when it isn't in it */
export function wayToFolder(folders: QuizFolder[], id: string): QuizFolder[] {
  for (const f of folders) {
    if (f.folder.id === id) return [f];
    const way = wayToFolder(f.folders, id);
    if (way.length) return [f, ...way];
  }
  return [];
}
export const quizzesIn = (n: QuizFolder): QuizSet[] => [...n.quizzes, ...n.folders.flatMap(quizzesIn)];

/* ------------------------------------------------------------------ the lecture shelf */

export type ShelfTile = { id: string; quiz: QuizSet; doc?: undefined } | { id: string; doc: Item; quiz?: undefined };
export interface ShelfRow {
  folder: Folder | null;
  tiles: ShelfTile[];
  /** documents, and how many of them have a quiz of their own or are part of one */
  docs: number;
  covered: number;
}

/** folder by folder its quizzes and the notes / PDFs without one of their own, in lecture order */
export function shelfRows(d: Dataset): ShelfRow[] {
  const quizzes = new Map<string | null, QuizSet[]>();
  const single = new Set<string>();
  const part = new Set<string>();
  for (const z of d.quizSets) {
    z.sourceItemIds.forEach((id) => part.add(id));
    // the slides and the note of one lecture share their quiz
    const nos = new Set(z.sourceItemIds.map((id) => lectureNo(d.items.find((i) => i.id === id)?.title ?? '')));
    if (z.sourceItemIds.length === 1 || (nos.size === 1 && !nos.has(undefined))) z.sourceItemIds.forEach((id) => single.add(id));
    const f = folderOf(d, z);
    quizzes.set(f, [...(quizzes.get(f) ?? []), z]);
  }
  const lib = d.folders.filter((f) => f.space !== 'pages');
  const known = new Set(lib.map((f) => f.id));
  const row = (folder: Folder | null): ShelfRow => {
    const docs = d.items.filter((i) => i.space !== 'pages' && (i.kind === 'note' || i.kind === 'pdf') && (folder ? i.folderId === folder.id : !i.folderId || !known.has(i.folderId)));
    const tiles: (Placed & { t: ShelfTile })[] = [
      ...(quizzes.get(folder?.id ?? null) ?? []).map((quiz) => ({ ...placeQuiz(d, quiz), t: { id: quiz.id, quiz } })),
      ...docs.filter((i) => !single.has(i.id)).map((doc) => ({ no: lectureNo(doc.title), title: doc.title, at: doc.createdAt, t: { id: doc.id, doc } })),
    ];
    return { folder, tiles: tiles.sort(byLecture).map((x) => x.t), docs: docs.length, covered: docs.filter((i) => part.has(i.id)).length };
  };
  const rows = [...lib].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(row);
  return [...rows, row(null)].filter((r) => r.tiles.length);
}

/* ------------------------------------------------------------------ a mix */

/** how many questions a mix of these quizzes gets */
export function mixSize(d: Dataset, ids: string[]): number {
  const all = d.quizSets.filter((z) => ids.includes(z.id)).reduce((n, z) => n + z.questions.length, 0);
  return Math.min(all, 20, Math.max(10, ids.length * 3));
}

/** taken in turns from each quiz: first what was wrong last time, then what was never answered, then the rest */
export function mixQuestions(d: Dataset, ids: string[], random: () => number = Math.random): QuizQuestion[] {
  const shuffled = <T,>(l: T[]) => l.map((x) => ({ x, r: random() })).sort((a, b) => a.r - b.r).map((e) => e.x);
  const lists = ids.flatMap((id) => {
    const z = d.quizSets.find((x) => x.id === id);
    if (!z) return [];
    const m = questionMarks(z, lastAttempt(d, id));
    const rank = (q: QuizQuestion) => '0-1'.indexOf(m[z.questions.indexOf(q)]);
    return [shuffled(z.questions).sort((a, b) => rank(a) - rank(b))];
  });
  const n = mixSize(d, ids);
  const out: QuizQuestion[] = [];
  for (let k = 0; out.length < n && lists.some((l) => k < l.length); k++) for (const l of lists) if (l[k] && out.length < n) out.push(l[k]);
  return shuffled(out);
}

/** sessions: 'mix:<quiz id>,<quiz id>' */
export const MIX = 'mix:';
export const mixIds = (deckId: string) => (deckId.startsWith(MIX) ? deckId.slice(MIX.length).split(',') : []);
