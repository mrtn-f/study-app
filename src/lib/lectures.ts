/*
 * Lectures: the documents of a Library folder that belong together ("Lecture 4.pdf", "VL 4 notes"), with the cards and
 * quizzes made from them. Nothing is stored: it follows from names, sources and folders. Used by the lecture page and the
 * exam plan. Pure (tests/lectures.test.ts).
 */
import type { Card, Dataset, Item, MadeKind, ProjectSession, QuizResult, QuizSet } from '../types';
import { lectureNo, scoreOf } from './quizPage';
import { docsInFolder, lastAttempt } from './quizzes';

export interface Lecture {
  /** the document it is named after: the slides (PDF) before notes, the oldest first. Any other document in `docs` finds it too */
  id: string;
  title: string;
  no?: number;
  folderId: string | null;
  docs: Item[];
  /** summaries, exercises and the like: the user's own ones first (`own`, they look like Claude's: `made` without sources), then Claude's */
  made: Item[];
  /** the documents of a project's lecture that are used as one of its texts (ProjectSession.as); they are not in `docs` */
  own: string[];
}

const RANK: Record<string, number> = { pdf: 0, note: 1, notebook: 2 };
const isDoc = (i: Item) => i.space !== 'pages' && i.kind in RANK;

/** document → the lecture or exercise of a study project it was put into: that decides, not its name */
const inProjects = (d: Dataset) => new Map((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s): [string, ProjectSession][] => (s.itemIds ?? []).map((id) => [id, s]))));

/** the text a document is used as; a script is a document like the others */
export const textRole = (as: ProjectSession['as'], itemId: string): MadeKind | undefined => {
  const r = as?.[itemId];
  return r === 'script' ? undefined : r;
};

function build(given: Item[], all: Item[], as?: ProjectSession['as']): Lecture {
  const own = given.filter((i) => textRole(as, i.id)).map((i): Item => ({ ...i, made: { kind: textRole(as, i.id)!, from: [], at: i.createdAt } }));
  const docs = own.length ? given.filter((i) => !textRole(as, i.id)) : given;
  const sorted = [...docs].sort((a, b) => Number(as?.[b.id] === 'script') - Number(as?.[a.id] === 'script') || (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9) || a.createdAt - b.createdAt);
  const main = sorted[0] ?? own[0];
  const ids = new Set(given.map((i) => i.id));
  return { id: main.id, title: main.title.replace(/\.(pdf|md)$/i, ''), no: lectureNo(main.title), folderId: main.folderId, docs: sorted, made: [...own, ...all.filter((i) => i.made?.from.some((x) => ids.has(x)))], own: own.map((i) => i.id) };
}
/** these documents as one lecture (a study project's) */
export const lectureOfDocs = (d: Dataset, docs: Item[], as?: ProjectSession['as']): Lecture => build(docs, d.items, as);
/** every document of it, also the ones used as its texts */
export const lectureIds = (l: Lecture) => [...l.docs.map((i) => i.id), ...l.own];

function group(docs: Item[], d: Dataset): Lecture[] {
  const by = new Map<string, Item[]>();
  const placed = inProjects(d);
  for (const i of docs.filter((x) => !x.made)) {
    const no = lectureNo(i.title);
    const s = placed.get(i.id);
    const k = s ? `s:${s.id}` : no === undefined ? i.id : `${i.folderId}#${no}`;
    by.set(k, [...(by.get(k) ?? []), i]);
  }
  return [...by.values()]
    .map((list) => build(list, d.items, placed.get(list[0].id)?.as))
    .sort((a, b) => (a.no ?? 1e6) - (b.no ?? 1e6) || a.title.localeCompare(b.title, undefined, { numeric: true }));
}

/** the lectures of these folders and their sub-folders, in order */
export function lecturesIn(d: Dataset, folderIds: string[], skip: string[] = []): Lecture[] {
  const seen = new Set(skip);
  // a project's exercise sheets are no lectures
  const placed = inProjects(d);
  const docs = folderIds.flatMap((f) => [...docsInFolder(d, f), ...notebooksIn(d, f)]).filter((i) => !seen.has(i.id) && placed.get(i.id)?.kind !== 'exercise' && seen.add(i.id));
  return group(docs, d);
}
/** docsInFolder has notes and PDFs only */
function notebooksIn(d: Dataset, folderId: string): Item[] {
  const inside = (f: string | null): boolean => {
    for (let k = f, n = 0; k && n < 50; n++) {
      if (k === folderId) return true;
      k = d.folders.find((x) => x.id === k)?.parentId ?? null;
    }
    return false;
  };
  return d.items.filter((i) => i.kind === 'notebook' && isDoc(i) && inside(i.folderId));
}

/** the lecture a document (or a summary made from it) belongs to */
export function lectureOf(d: Dataset, itemId: string): Lecture | undefined {
  const item = d.items.find((i) => i.id === itemId);
  if (!item) return undefined;
  if (item.made) return item.made.from[0] && item.made.from[0] !== itemId ? lectureOf(d, item.made.from[0]) : undefined;
  if (!isDoc(item)) return undefined;
  const mates = inProjects(d).get(itemId)?.itemIds;
  return group(d.items.filter((i) => isDoc(i) && (i.folderId === item.folderId || !!mates?.includes(i.id))), d).find((l) => lectureIds(l).includes(itemId));
}

/** its documents and what was written from them alone (review, summary): cards and quizzes made from those are the lecture's too */
const idsOf = (l: Lecture) => {
  const ids = new Set(lectureIds(l));
  return new Set([...ids, ...l.made.filter((i) => i.made!.from.every((x) => ids.has(x))).map((i) => i.id)]);
};

/** cards with their source in one of the documents, or in a set that belongs to one */
export function lectureCards(d: Dataset, l: Lecture): Card[] {
  const ids = idsOf(l);
  const decks = new Set(d.decks.filter((k) => k.sourceItemId && ids.has(k.sourceItemId)).map((k) => k.id));
  return d.cards.filter((c) => (c.source?.itemId ? ids.has(c.source.itemId) : decks.has(c.deckId)));
}

/** quizzes about this lecture only; one over several lectures counts for none of them, nor does a practice exam */
export function lectureQuizzes(d: Dataset, l: Lecture): QuizSet[] {
  const ids = idsOf(l);
  return d.quizSets.filter((z) => !z.exam && z.sourceItemIds.length > 0 && z.sourceItemIds.every((id) => ids.has(id) || !d.items.some((i) => i.id === id)) && z.sourceItemIds.some((id) => ids.has(id)));
}

export interface LectureState {
  read: boolean;
  cards: number;
  /** cards remembered: the last interval reached a week */
  known: number;
  /** 0..100 of the last finished quiz */
  quiz?: number;
  lastQuiz?: QuizResult;
}
/** days a card must be able to rest to count as known */
export const KNOWN_DAYS = 7;
export const isKnown = (c: Card) => c.srs.interval >= KNOWN_DAYS;

/** marked here (0 = taken back), else its uni task in MyCalendar was done */
export const isRead = (l: Lecture) => {
  // with nothing but own texts, those are what there is to read
  const docs = l.docs.length ? l.docs : l.made.filter((i) => l.own.includes(i.id));
  return docs.some((i) => !!i.readAt) || (!docs.some((i) => i.readAt === 0) && docs.some((i) => i.uniTasks?.some((u) => u.done)));
};

export function lectureState(d: Dataset, l: Lecture): LectureState {
  const cards = lectureCards(d, l);
  const last = lectureQuizzes(d, l).flatMap((z) => lastAttempt(d, z.id) ?? []).sort((a, b) => b.at - a.at)[0];
  return { read: isRead(l), cards: cards.length, known: cards.filter(isKnown).length, ...(last ? { quiz: scoreOf(last), lastQuiz: last } : {}) };
}

/** mark the lecture as read (its main document), or take that back from all of them */
export function setRead(d: Dataset, l: Lecture, on: boolean, now = Date.now()): Dataset {
  const ids = new Set(l.docs.length ? l.docs.map((i) => i.id) : l.own);
  return { ...d, items: d.items.map((i) => (!ids.has(i.id) ? i : on ? (i.id === l.id ? { ...i, readAt: now } : i) : { ...i, readAt: 0 })) };
}
