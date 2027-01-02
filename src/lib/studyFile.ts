/*
 * MyStudy's own file (.mystudy): a document with everything on it, to be opened again in MyStudy exactly as it was: the
 * PDF, highlights, ink, comments, saved questions and the whole workspace with its pictures, recordings, groups, links
 * and drawing, the other PDFs on that workspace and (if wanted) the documents its cards lead to.
 *
 * It can also be a bundle: several documents (and Library folders) together with the card sets and quizzes made from them,
 * still linked to each other after importing. Sets start fresh (no review dates), in the superset path they had.
 *
 * A zip: `mystudy.json` = { format, version, main, items } (version 2 adds folders, decks, cards, quizSets) and `files/<id>` = the stored files. On import everything gets
 * new ids, so a file can be opened several times and beside the original. Pure (jszip, loaded when first needed), tested in tests/studyFile.test.ts.
 *
 * A whole study project (version 3, `projectBundle`) is a bundle that also holds the project, its exams and, if wanted,
 * the progress. Links to MyCalendar never travel. Tested in tests/projectExport.test.ts.
 */
import type JSZip from 'jszip';
import type { Card, CardSource, CatchUpPlan, Dataset, Deck, DocRole, Exam, Folder, Item, ItemKind, Project, ProjectCompare, ProjectMap, ProjectSession, QuizResult, QuizSet, Srs } from '../types';
import { fileIdsOf } from './files';
import { validHide } from './hideParts';
import { uid } from './ids';
import { asUrl } from './pdfWorkspace';
import { folderTree, growId, inOrder, itemNames, numbers, sessionName } from './projects';
import { MADE_NAME, MAKES, TYPES, WHOLES } from './projectTypes';
import { ensureGroupPath, groupPath } from './supersets';

export const STUDY_EXT = '.mystudy';
const FORMAT = 'mystudy-document';
const VERSION = 2;
/** a file with a project inside: older versions of the app say that it is too new for them */
const PROJECT_VERSION = 3;
const KINDS: ItemKind[] = ['note', 'pdf', 'image', 'file', 'notebook'];

/** the document, the PDFs beside it and the documents its cards lead to */
export function itemsWith(main: Item, all: Item[], linked = true): Item[] {
  const ids = new Set([main.id, ...(main.wsDocs ?? [])]);
  for (const e of main.excerpts ?? []) {
    if (e.doc) ids.add(e.doc);
    if (linked && e.itemId) ids.add(e.itemId);
  }
  for (const l of main.wsLinks ?? []) for (const n of [l.a, l.b]) if (!('card' in n) && n.doc) ids.add(n.doc);
  return [main, ...all.filter((i) => i.id !== main.id && ids.has(i.id))];
}

/** the card sets and quizzes that lead to one of these documents (the set itself, or any of its cards / questions) */
export function connectedTo(d: Dataset, itemIds: Iterable<string>): { decks: Deck[]; quizzes: QuizSet[] } {
  const ids = new Set(itemIds);
  const viaCard = new Set(d.cards.filter((c) => c.source?.itemId && ids.has(c.source.itemId)).map((c) => c.deckId));
  return {
    decks: d.decks.filter((k) => (k.sourceItemId && ids.has(k.sourceItemId)) || viaCard.has(k.id)),
    quizzes: d.quizSets.filter((z) => z.sourceItemIds.some((id) => ids.has(id)) || z.questions.some((q) => q.source?.itemId && ids.has(q.source.itemId))),
  };
}

/** what travels beside the documents */
export interface StudyExtras {
  folders: Folder[];
  decks: (Omit<Deck, 'groupId'> & { superset?: string[] })[];
  cards: Card[];
  quizSets: QuizSet[];
  /** a whole study project (projectBundle), its exams and the results of its quizzes */
  project?: Project;
  exams?: Exam[];
  results?: QuizResult[];
  /** the file holds the progress: cards keep their review dates */
  progress?: boolean;
}

/** the chosen sets and quizzes ready to be packed with these documents: links to anything left behind keep only their name */
export function extrasFor(d: Dataset, items: Item[], pick: { deckIds?: string[]; quizIds?: string[]; folderIds?: string[] }): StudyExtras {
  const ids = new Set(items.map((i) => i.id));
  const folders = new Set(pick.folderIds ?? []);
  const src = (s?: CardSource): CardSource | undefined => (!s?.itemId || ids.has(s.itemId) ? s : { ...s, itemId: undefined, title: s.title ?? d.items.find((i) => i.id === s.itemId)?.title });
  const deckIds = new Set(pick.deckIds ?? []);
  const quizIds = new Set(pick.quizIds ?? []);
  return {
    folders: d.folders.filter((f) => folders.has(f.id)).map((f) => ({ ...f, parentId: f.parentId && folders.has(f.parentId) ? f.parentId : null })),
    decks: d.decks
      .filter((k) => deckIds.has(k.id))
      .map(({ groupId, studyToday: _t, ...k }) => ({
        ...k,
        folderId: k.folderId && folders.has(k.folderId) ? k.folderId : null,
        sourceItemId: k.sourceItemId && ids.has(k.sourceItemId) ? k.sourceItemId : undefined,
        superset: groupPath(d, groupId).map((g) => g.title),
      })),
    cards: d.cards.filter((c) => deckIds.has(c.deckId)).map(({ seenAt: _s, ...c }) => ({ ...c, source: src(c.source), srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } })),
    quizSets: d.quizSets
      .filter((z) => quizIds.has(z.id))
      .map((z) => ({ ...z, folderId: z.folderId && folders.has(z.folderId) ? z.folderId : null, sourceItemIds: z.sourceItemIds.filter((x) => ids.has(x)), questions: z.questions.map((q) => ({ ...q, source: src(q.source) })) })),
  };
}

export interface ProjectExportOptions {
  /** your comments and pins */
  comments: boolean;
  /** questions to Claude and the answers (unset = like `comments`) */
  asks?: boolean;
  /** highlights, handwriting and the workspace of PDFs (unset = yes) */
  marks?: boolean;
  /** days, exams, goals and the plan (unset = yes) */
  dates?: boolean;
  /** your own prompts and what Claude should know (unset = yes) */
  prompts?: boolean;
  /** ids of documents, sets and quizzes that stay here, and '#compare' / '#map' */
  without?: string[];
  /** flashcard sets and quizzes */
  cards: boolean;
  /** what was read, reviewed, ticked and answered */
  progress: boolean;
}

/** everything of a study project, ready for packStudyFile */
export function projectBundle(d: Dataset, projectId: string, o: ProjectExportOptions): { items: Item[]; extras: StudyExtras } {
  const p = d.projects?.find((x) => x.id === projectId);
  if (!p) throw new Error('this project is gone');
  const tree = folderTree(d, p.folderId);
  const own = new Set([...p.sessions.flatMap((s) => s.itemIds ?? []), ...(p.oldExams ?? []), growId(p, 'sheet'), growId(p, 'glossary')]);
  const ids = new Set(d.items.filter((i) => own.has(i.id) || i.id.startsWith(`made_pj_${p.id}_`) || (i.folderId && tree.has(i.folderId) && i.space !== 'pages')).map((i) => i.id));
  // what was written from them, and from that
  for (let grew = true; grew; ) {
    grew = false;
    for (const i of d.items) if (!ids.has(i.id) && i.made?.from.some((x) => ids.has(x))) (ids.add(i.id), (grew = true));
  }
  // documents on the workspace of a PDF, or behind its cards
  for (const i of d.items.filter((x) => ids.has(x.id))) for (const x of itemsWith(i, d.items)) ids.add(x.id);
  // the sets are looked for before something is left out: each one is a choice of its own
  const found = o.cards ? connectedTo(d, ids) : { decks: [], quizzes: [] };
  const without = new Set(o.without);
  for (const x of without) ids.delete(x);
  const asks = o.asks ?? o.comments;
  const items = d.items.filter((i) => ids.has(i.id)).map((i) => exported(i, ids, o));

  const inTree = (f: string | null) => o.cards && !!f && tree.has(f);
  const deckIds = d.decks.filter((k) => !without.has(k.id) && (found.decks.includes(k) || inTree(k.folderId))).map((k) => k.id);
  const quizIds = d.quizSets.filter((z) => !without.has(z.id) && (found.quizzes.includes(z) || inTree(z.folderId))).map((z) => z.id);
  const extras = extrasFor(d, items, { folderIds: [...tree], deckIds, quizIds });
  if (!extras.folders.some((f) => f.id === p.folderId)) extras.folders.push({ id: p.folderId, name: p.title.replace(/\//g, '-'), parentId: null, color: p.color, createdAt: p.createdAt });
  const real = new Map(d.cards.map((c) => [c.id, c]));
  extras.cards = extras.cards.map((c) => {
    const was = real.get(c.id)!;
    const out = o.progress ? { ...c, srs: was.srs, ...(was.seenAt ? { seenAt: was.seenAt } : {}) } : (({ keptAt: _k, ...x }) => x)(c);
    return asks ? out : (({ asks: _a, ...x }) => x)(out);
  });
  if (!asks) extras.quizSets = extras.quizSets.map((z) => ({ ...z, questions: z.questions.map(({ asks: _a, ...q }) => q) }));

  // a text still waiting for Claude is not written on the other side, so it doesn't count as asked for
  const waiting = new Set((d.wishes ?? []).map((w) => w.id));
  const left = (s: ProjectSession, docs?: string[]) =>
    // without its documents, or without the text itself, it can be written there
    s.itemIds?.length && !docs?.length ? undefined : s.asked?.filter((m) => !waiting.has(`pj_${s.id}_${m}`) && !without.has(`made_pj_${s.id}_${m}`) && (o.cards || !['cards', 'vocab', 'quiz', 'practice'].includes(m)));
  const dates = o.dates !== false;
  const { courses: _c, finished, lookedBack, paused, ...all } = p;
  const plain: Project = { ...all };
  if (o.prompts === false) for (const k of ['reviewPrompt', 'cardsPrompt', 'quizPrompt', 'prompts', 'about'] as const) delete plain[k];
  if (!dates) for (const k of ['goals', 'catchUp', 'rules', 'pace', 'restDays'] as const) delete plain[k];
  const c = without.has('#compare') ? undefined : p.compare;
  const m = without.has('#map') ? undefined : p.map;
  const nos = numbers(p, itemNames(d));
  extras.project = {
    ...plain,
    cardsAt: undefined,
    dayPlan: undefined,
    leftOver: undefined,
    onTop: undefined,
    compare: c && { ...c, rows: c.rows.filter((r) => ids.has(r.itemId)) },
    map: m && { ...m, from: m.from.filter((x) => ids.has(x)), topics: m.topics.map((t) => ({ ...t, items: t.items.filter((x) => ids.has(x.itemId)) })) },
    ...(o.progress ? { finished, lookedBack, paused } : { paused: finished ? undefined : paused }),
    skip: p.skip?.filter((x) => ids.has(x)),
    oldExams: p.oldExams?.filter((x) => ids.has(x)),
    sessions: (dates ? p.sessions.filter((x) => !x.gone) : inOrder(p.sessions.filter((x) => x.kind !== 'event' && !x.gone), itemNames(d))).flatMap((s) => {
      const { course: _course, moved: _m, uniTasks: _u, done, ruled, points, tasks, ...rest } = s;
      const itemIds = s.itemIds?.filter((x) => ids.has(x));
      // it was only there for the documents that stay here
      if (without.size && s.itemIds?.length && !itemIds?.length && !(dates && s.date) && !tasks?.length) return [];
      const as = rest.as && Object.fromEntries(Object.entries(rest.as).filter(([x]) => ids.has(x)));
      const out: ProjectSession = { ...rest, itemIds, as, asked: left(s, itemIds), ...(o.progress ? { done, ruled, points, tasks } : { tasks: tasks?.map(({ done: _d, ...t }) => t) }) };
      if (!dates) {
        // its number came from its day
        if (!out.title && !s.off) out.title = sessionName(s, nos.get(s.id), p);
        for (const k of ['date', 'time', 'due', 'ruled'] as const) delete out[k];
        if (out.tasks) out.tasks = out.tasks.map(({ due: _due, ...t }) => t);
      }
      return [out];
    }),
  };
  extras.exams = !dates ? [] : (d.exams ?? []).filter((x) => x.projectId === p.id).map(({ eventId: _e, ...x }) => ({ ...x, folderIds: x.folderIds.filter((f) => tree.has(f)), skip: x.skip?.filter((i) => ids.has(i)) }));
  if (o.progress) {
    const quizzes = new Set(quizIds);
    extras.results = d.quizzes.filter((r) => r.quizId && quizzes.has(r.quizId));
    extras.progress = true;
  }
  return { items, extras };
}

/** a document as it goes into a project's file: without what was switched off, and without links that would lead nowhere */
function exported(item: Item, ids: Set<string>, o: ProjectExportOptions): Item {
  const i: Item = { ...item };
  // a read mark that only MyCalendar knows about stays a read mark
  const ticked = i.uniTasks?.find((u) => u.done)?.done;
  if (o.progress && ticked && i.readAt === undefined) i.readAt = ticked;
  if (!o.progress) for (const k of ['readAt', 'reviewedAt', 'leftOff', 'lastOpenedAt', 'page'] as const) delete i[k];
  // a comment may hold a question to Claude
  const asks = o.asks ?? o.comments;
  if (!asks) delete i.asks;
  for (const k of ['comments', 'deletedComments'] as const) {
    const list = i[k]?.filter((c) => (c.ai ? asks : o.comments));
    if (list?.length) i[k] = list;
    else delete i[k];
  }
  if (o.marks === false) for (const k of ['marks', 'ink', 'excerpts', 'wsGroups', 'wsLinks', 'wsInk', 'wsDocs'] as const) delete i[k];
  if (i.made) i.made = { ...i.made, from: i.made.from.filter((x) => ids.has(x)) };
  if (i.wsDocs) i.wsDocs = i.wsDocs.filter((x) => ids.has(x));
  if (i.excerpts)
    i.excerpts = i.excerpts.map((e) => {
      let out = e;
      if (out.itemId && !ids.has(out.itemId)) out = (({ itemId: _i, ...x }) => x)(out);
      if (out.doc && !ids.has(out.doc)) out = (({ doc: _d, page: _p, rects: _r, markId: _m, ...x }) => x)(out);
      return out;
    });
  if (i.wsLinks) i.wsLinks = i.wsLinks.filter((l) => [l.a, l.b].every((n) => 'card' in n || !n.doc || ids.has(n.doc)));
  return i;
}

export async function packStudyFile(items: Item[], file: (id: string) => Promise<Uint8Array | null>, extras?: StudyExtras): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const Zip = (await import('jszip')).default; // on demand: not part of the app's start
  const zip = new Zip();
  const problems: string[] = [];
  const inside = new Set(extras?.folders.map((f) => f.id));
  const more = extras && (extras.project || extras.folders.length || extras.decks.length || extras.quizSets.length) ? extras : undefined;
  zip.file(
    'mystudy.json',
    JSON.stringify({
      format: FORMAT,
      // a document alone stays readable for older versions of the app
      version: more?.project ? PROJECT_VERSION : more ? VERSION : 1,
      main: items[0]?.id ?? '',
      items: items.map(({ folderId, pinned: _p, pinOrder: _o, expiresAt: _e, reviewDue: _r, uniTasks: _u, ...i }) => (folderId && inside.has(folderId) ? { ...i, folderId } : i)),
      ...more,
    }),
  );
  // quiz questions are written like cards, so their pictures and sounds are found the same way
  for (const id of fileIdsOf({ items, cards: [...(more?.cards ?? []), ...(more?.quizSets ?? []).flatMap((z) => z.questions)] })) {
    const b = await file(id).catch(() => null);
    if (b) zip.file(`files/${id}`, b, { compression: 'STORE' });
    else problems.push('a file is missing');
  }
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/zip' }), problems };
}

/** every id that is replaced: alone in a field, or as "file:<id>" / "[[id:<id>" inside a text */
function renamed<T>(v: T, ids: Map<string, string>): T {
  if (typeof v === 'string') return (ids.get(v) ?? v.replace(/file:([A-Za-z0-9_-]{4,64})/g, (m, id: string) => (ids.has(id) ? `file:${ids.get(id)}` : m)).replace(/\[\[id:([\w-]+)/g, (m, id: string) => (ids.has(id) ? `[[id:${ids.get(id)}` : m))) as T;
  if (Array.isArray(v)) return v.map((x) => renamed(x, ids)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, TEXTS.has(k) && typeof x === 'string' && ids.has(x) ? x : renamed(x, ids)])) as T;
  return v;
}
/** fields with the person's words: never an id, even when they read like one */
const TEXTS = new Set(['title', 'text', 'note', 'label', 'quote', 'q', 'color', 'name', 'front', 'back', 'explanation', 'hint', 'description']);

export interface StudyFile {
  /** the first is the document itself */
  items: Item[];
  files: { id: string; bytes: () => Promise<Uint8Array> }[];
  extras: StudyExtras;
}
const CARD_TYPES = ['basic', 'mc', 'gap', 'tf'];
/* ------------------------------------------------------------------ a project from a file: nothing in it is trusted */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const objects = (v: unknown, max: number): Obj[] => (Array.isArray(v) ? v.slice(0, max).filter(isObj) : []);
const str = (v: unknown, max = 500) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => all.find((x) => x === v);
const someOf = <T extends string>(v: unknown, all: readonly T[]): T[] | undefined => (Array.isArray(v) ? all.filter((x) => v.includes(x)) : undefined);
const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).flatMap((x) => str(x) ?? []) : undefined);
const weekdays = (v: unknown) => (Array.isArray(v) ? [0, 1, 2, 3, 4, 5, 6].filter((n) => v.includes(n)) : undefined);
const shortId = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && v !== '__proto__' ? v : undefined);
/** without the fields that are not there */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as T;

const DOC_ROLES = ['script', ...Object.keys(MADE_NAME)] as DocRole[];
const MAKE_IDS = MAKES.map((m) => m.id);
const WHOLE_IDS = WHOLES.map((m) => m.id);
const NEEDS = ['read', 'review', 'cards', 'quiz', 'exercise'] as const;
const SESSION_KINDS = ['lecture', 'exercise', 'event'] as const;
const TRACKS = ['units', 'second', 'cards'] as const;

function readSrs(v: unknown): Srs | undefined {
  if (!isObj(v)) return;
  const [due, interval, ease, reps, lapses, last] = ['due', 'interval', 'ease', 'reps', 'lapses', 'last'].map((k) => num(v[k]));
  if (due === undefined || interval === undefined || ease === undefined || reps === undefined || lapses === undefined) return;
  return { due, interval, ease, reps, lapses, ...(last === undefined ? {} : { last }) };
}

interface ProjectRefs {
  /** the project's new id */
  id: string;
  folderId: string;
  /** a document's new id; undefined when it is not in the file */
  item: (v: unknown) => string | undefined;
  /** session id in the file → its new one */
  sessions: Map<string, string>;
  text: (s: string) => string;
  now: number;
}

function readProject(raw: Obj, r: ProjectRefs): Project {
  const items = (v: unknown) => (Array.isArray(v) ? [...new Set(v.slice(0, 5000).flatMap((x) => r.item(x) ?? []))] : undefined);
  const roles = (v: unknown) => {
    const list = isObj(v) ? Object.entries(v).slice(0, 5000).flatMap(([i, k]): [string, DocRole][] => { const id = r.item(i); const as = oneOf(k, DOC_ROLES); return id && as ? [[id, as]] : []; }) : [];
    return list.length ? Object.fromEntries(list) : undefined;
  };
  const page = (v: unknown) => (num(v) === undefined ? {} : { page: num(v) });
  const ruleIds = new Map<string, string>();
  const rules = objects(raw.rules, 100).flatMap((x) => {
    const on = oneOf(x.on, SESSION_KINDS);
    const what = oneOf(x.what, [...NEEDS, 'task'] as const);
    const days = num(x.days);
    if (typeof x.id !== 'string' || !on || !what || days === undefined || Math.abs(days) > 1000) return [];
    ruleIds.set(x.id, uid('r_'));
    return [defined({ id: ruleIds.get(x.id)!, on, what, days: Math.round(days), title: str(x.title), from: day(x.from) })];
  });
  const seen = new Set<string>();
  const sessions = objects(raw.sessions, 2000).flatMap((x): ProjectSession[] => {
    const kind = oneOf(x.kind, SESSION_KINDS);
    const id = typeof x.id === 'string' ? r.sessions.get(x.id) : undefined;
    if (!kind || !id || seen.has(id)) return [];
    seen.add(id);
    const points = isObj(x.points) ? { got: num(x.points.got), of: num(x.points.of) } : undefined;
    const ruled = isObj(x.ruled) ? Object.fromEntries(Object.entries(x.ruled).flatMap(([k, v]) => (ruleIds.has(k) && num(v) !== undefined ? [[ruleIds.get(k)!, num(v)!]] : []))) : {};
    return [defined({
      id,
      kind,
      date: day(x.date),
      time: typeof x.time === 'string' && /^\d{1,2}:\d\d$/.test(x.time) ? x.time : undefined,
      title: str(x.title),
      topic: typeof x.topic === 'string' ? x.topic.slice(0, 300) : undefined,
      group: str(x.group),
      itemIds: items(x.itemIds),
      as: roles(x.as),
      tasks: objects(x.tasks, 200).flatMap((t) => (str(t.title) ? [defined({ id: uid('t_'), title: str(t.title)!, due: day(t.due), done: num(t.done) })] : [])),
      due: day(x.due),
      points: points?.got !== undefined && points.of !== undefined ? { got: points.got, of: points.of } : undefined,
      off: x.off === true ? true : undefined,
      done: num(x.done),
      needs: someOf(x.needs, NEEDS),
      ruled: Object.keys(ruled).length ? ruled : undefined,
      asked: someOf(x.asked, [...MAKE_IDS, ...WHOLE_IDS]),
    })];
  });

  let catchUp: CatchUpPlan | undefined;
  const c = raw.catchUp;
  if (isObj(c) && day(c.until) && day(c.from)) {
    const bars = Array.isArray(c.bars) ? objects(c.bars, 100).flatMap((b) => (oneOf(b.track, TRACKS) && day(b.from) && day(b.to) ? [{ track: oneOf(b.track, TRACKS)!, from: day(b.from)!, to: day(b.to)! }] : [])) : undefined;
    const shares = isObj(c.shares)
      ? Object.fromEntries(Object.entries(c.shares).slice(0, 1000).flatMap(([k, v]) => (day(k) && isObj(v) ? [[k, Object.fromEntries(TRACKS.flatMap((t) => (num(v[t]) === undefined ? [] : [[t, num(v[t])!]])))]] : [])))
      : undefined;
    catchUp = { until: day(c.until)!, from: day(c.from)!, ...defined({ order: oneOf(c.order, ['seq', 'rev', 'together', 'new'] as const), minutes: num(c.minutes) }), ...(bars ? { bars } : {}), ...(shares ? { shares } : {}) };
  }

  let compare: ProjectCompare | undefined;
  if (isObj(raw.compare)) {
    const cols = objects(raw.compare.cols, 30).flatMap((x) => (shortId(x.id) && str(x.name) ? [{ id: shortId(x.id)!, name: str(x.name)! }] : []));
    const rows = objects(raw.compare.rows, 500).flatMap((x) => {
      const itemId = r.item(x.itemId);
      const cells = isObj(x.cells) ? x.cells : {};
      return itemId ? [{ itemId, cells: Object.fromEntries(cols.flatMap((col) => { const v = cells[col.id]; return isObj(v) && str(v.text, 2000) ? [[col.id, { text: str(v.text, 2000)!, ...page(v.page) }]] : []; })) }] : [];
    });
    const words = (v: unknown) => (str(v, 20_000) ? r.text(str(v, 20_000)!) : undefined);
    if (cols.length && rows.length) compare = { cols, rows, ...defined({ agree: words(raw.compare.agree), differ: words(raw.compare.differ) }), at: num(raw.compare.at) ?? r.now };
  }

  let map: ProjectMap | undefined;
  if (isObj(raw.map)) {
    const topics = objects(raw.map.topics, 100).flatMap((x) =>
      shortId(x.id) && str(x.name)
        ? [{ id: shortId(x.id)!, name: str(x.name)!, text: str(x.text, 2000) ?? '', ...(x.main === true ? { main: true } : {}), items: objects(x.items, 500).flatMap((i) => (r.item(i.itemId) ? [{ itemId: r.item(i.itemId)!, ...page(i.page) }] : [])) }]
        : [],
    );
    const has = new Set(topics.map((t) => t.id));
    const links = objects(raw.map.links, 500).flatMap((l) => (has.has(l.a as string) && has.has(l.b as string) ? [defined({ a: l.a as string, b: l.b as string, label: str(l.label) })] : []));
    if (topics.length) map = { topics, links, from: items(raw.map.from) ?? [], at: num(raw.map.at) ?? r.now };
  }

  const prompts = isObj(raw.prompts) ? Object.fromEntries([...MAKE_IDS, ...WHOLE_IDS].flatMap((k) => { const v = str((raw.prompts as Obj)[k], 20_000); return v ? [[k, v]] : []; })) : {};
  const color = typeof raw.color === 'string' && /^(#[0-9a-f]{3,8}|[a-z]+|var\(--[\w-]+\))$/i.test(raw.color) ? raw.color : '#a896f5';
  const pace = isObj(raw.pace) && (num(raw.pace.n) ?? 0) > 0 && day(raw.pace.from) ? { n: num(raw.pace.n)!, from: day(raw.pace.from)! } : undefined;
  return {
    id: r.id,
    title: str(raw.title)!,
    color,
    folderId: r.folderId,
    sessions,
    make: someOf(raw.make, MAKE_IDS) ?? [],
    auto: raw.auto === true,
    ...defined({
      type: oneOf(raw.type, TYPES.map((t) => t.id)),
      school: raw.school === true ? true : undefined,
      naming: oneOf(raw.naming, ['both', 'number', 'topic', 'plain'] as const),
      groups: strings(raw.groups, 500),
      oldExams: items(raw.oldExams),
      keep: someOf(raw.keep, ['sheet', 'glossary'] as const),
      reviewPrompt: str(raw.reviewPrompt, 20_000),
      cardsPrompt: str(raw.cardsPrompt, 20_000),
      quizPrompt: str(raw.quizPrompt, 20_000),
      prompts: Object.keys(prompts).length ? prompts : undefined,
      about: str(raw.about, 20_000),
      skip: items(raw.skip),
      rules,
      admission: num(raw.admission),
      goals: objects(raw.goals, 200).flatMap((g) => (str(g.title) && day(g.date) ? [{ id: uid('g_'), title: str(g.title)!, date: day(g.date)! }] : [])),
      level: str(raw.level),
      words: num(raw.words),
      pace,
      compare,
      map,
      catchUp,
      restDays: weekdays(raw.restDays),
      paused: raw.paused === true ? true : undefined,
      finished: num(raw.finished),
      lookedBack: day(raw.lookedBack),
    }),
    // an empty choice is a choice: nothing has to be done
    ...(Array.isArray(raw.needs) ? { needs: someOf(raw.needs, NEEDS) } : {}),
    // new today: documents that were loose in its folder are not placed by themselves now
    createdAt: r.now,
    updatedAt: r.now,
  };
}

/** a list from the file with only the entries that have these text fields */
const listOf = <T extends { id: string }>(v: unknown, ...texts: string[]): T[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && ['id', ...texts].every((k) => typeof x[k] === 'string')) : [];

/** read a .mystudy file; everything in it has new ids. Throws with a sentence for the person when it isn't one */
export async function readStudyFile(bytes: ArrayBuffer | Uint8Array, newId: (kind: 'item' | 'file' | 'folder' | 'deck' | 'card' | 'quiz') => string, folderId: string | null, now = Date.now()): Promise<StudyFile> {
  let doc: { format?: string; version?: number; main?: string; items?: Item[] } & { [K in keyof StudyExtras]?: unknown };
  let zip: JSZip;
  try {
    zip = await (await import('jszip')).default.loadAsync(bytes);
    doc = JSON.parse(await zip.file('mystudy.json')!.async('string'));
  } catch {
    throw new Error('this isn’t a MyStudy file, or it is damaged');
  }
  if (doc.format !== FORMAT || !Array.isArray(doc.items)) throw new Error('this isn’t a MyStudy file');
  if ((doc.version ?? 1) > PROJECT_VERSION) throw new Error('it was made with a newer version of MyStudy');
  const items = doc.items.filter((i) => i && typeof i.id === 'string' && typeof i.title === 'string' && KINDS.includes(i.kind));
  items.sort((a, b) => Number(b.id === doc.main) - Number(a.id === doc.main));
  const project = isObj(doc.project) && typeof doc.project.id === 'string' && str(doc.project.title) ? doc.project : undefined;
  // a project may hold no document yet
  if (!project && (!items.length || items[0].id !== doc.main)) throw new Error('the document in it is missing');
  const stored = Object.keys(zip.files).filter((n) => /^files\/[A-Za-z0-9_-]{4,64}$/.test(n)).map((n) => n.slice(6));
  const folders = listOf<Folder>(doc.folders, 'name');
  const decks = listOf<StudyExtras['decks'][number]>(doc.decks, 'title');
  const inDecks = new Set(decks.map((k) => k.id));
  // picture data that isn't well-formed would break the review
  const checked = ({ hide, ...c }: Card): Card => (validHide(hide) ? { ...c, hide } : c);
  const cards = listOf<Card>(doc.cards, 'front', 'deckId').filter((c) => CARD_TYPES.includes(c.type) && inDecks.has(c.deckId)).map(checked);
  const quizSets = listOf<QuizSet>(doc.quizSets, 'title').filter((z) => Array.isArray(z.sourceItemIds) && Array.isArray(z.questions));
  const questions = quizSets.flatMap((z) => listOf<Card>(z.questions, 'front').filter((q) => CARD_TYPES.includes(q.type)));
  const ids = new Map<string, string>([
    ...items.map((i) => [i.id, newId('item')] as const),
    ...stored.map((id) => [id, newId('file')] as const),
    ...folders.map((f) => [f.id, newId('folder')] as const),
    ...decks.map((k) => [k.id, newId('deck')] as const),
    ...[...cards, ...questions].map((c) => [c.id, newId('card')] as const),
    ...quizSets.map((z) => [z.id, newId('quiz')] as const),
  ]);
  const place = (id: string | null | undefined) => (folders.some((f) => f.id === id) ? ids.get(id!)! : folderId);
  // folders that are inside each other would never end
  const loops = (f: Folder) => {
    const seen = new Set([f.id]);
    for (let p = folders.find((x) => x.id === f.parentId); p; p = folders.find((x) => x.id === p!.parentId)) {
      if (p.id === f.id) return true;
      if (seen.has(p.id)) return false;
      seen.add(p.id);
    }
    return f.parentId === f.id;
  };

  // the project: its sessions and the notes named after it get ids that follow from its new one
  const projectId = project ? uid('p') : '';
  const sessions = new Map<string, string>();
  const itemIds = new Set(items.map((i) => i.id));
  let projectFolder = '';
  let missing: Folder | undefined;
  if (project) {
    for (const s of objects(project.sessions, 2000)) if (typeof s.id === 'string') sessions.set(s.id, uid('se_'));
    const old = project.id as string;
    const follows = (from: string, to: string) => {
      for (const id of itemIds) {
        const rest = id.startsWith(from) ? id.slice(from.length) : '';
        if (/^[a-z]+$/.test(rest)) ids.set(id, `${to}${rest}`);
      }
    };
    follows(`made_pj_${old}_`, `made_pj_${projectId}_`);
    for (const [from, to] of sessions) follows(`made_pj_${from}_`, `made_pj_${to}_`);
    for (const kind of ['sheet', 'glossary'] as const) if (itemIds.has(`${kind}_${old}`)) ids.set(`${kind}_${old}`, `${kind}_${projectId}`);
    if (ids.has(`f_ex_${old}`)) ids.set(`f_ex_${old}`, `f_ex_${projectId}`);
    const own = project.folderId;
    if (folders.some((f) => f.id === own)) projectFolder = ids.get(own as string)!;
    else {
      projectFolder = newId('folder');
      missing = { id: projectFolder, name: str(project.title)!.replace(/\//g, '-'), parentId: folderId, color: '#a896f5', createdAt: now };
    }
  }
  const item = (v: unknown) => (typeof v === 'string' && itemIds.has(v) ? ids.get(v) : undefined);
  const progress = !!project && doc.progress === true;
  const noSrs: Srs = { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 };

  const fresh = { createdAt: now, updatedAt: now };
  const outQuizzes = quizSets.map((z) => ({ ...renamed({ ...z, questions: z.questions.filter((q) => questions.includes(q as Card)) }, ids), ...fresh, folderId: place(z.folderId) }));
  const whole: Partial<StudyExtras> = {};
  if (project) {
    whole.project = readProject(project, { id: projectId, folderId: projectFolder, item, sessions, text: (s) => renamed(s, ids), now });
    whole.exams = objects(doc.exams, 100).flatMap((x): Exam[] => {
      if (x.projectId !== project.id || !str(x.title) || !day(x.date)) return [];
      const inside = (Array.isArray(x.folderIds) ? x.folderIds : []).flatMap((f) => (folders.some((y) => y.id === f) ? ids.get(f as string)! : []));
      const skip = (Array.isArray(x.skip) ? x.skip : []).flatMap((i) => item(i) ?? []);
      return [{ id: uid('x'), title: str(x.title)!, date: day(x.date)!, folderIds: inside.length ? inside : [projectFolder], ...defined({ skip, restDays: weekdays(x.restDays) }), projectId, ...fresh }];
    });
    if (progress) {
      const known = new Set(quizSets.map((z) => z.id));
      whole.results = objects(doc.results, 5000).flatMap((x): QuizResult[] => {
        const [at, total, correct, answered] = ['at', 'total', 'correct', 'answered'].map((k) => num(x[k]));
        if (!known.has(x.quizId as string) || at === undefined || total === undefined || correct === undefined || answered === undefined) return [];
        const cardIds = (strings(x.cardIds, 2000) ?? []).map((c) => ids.get(c) ?? '');
        const marks = typeof x.marks === 'string' && /^[01-]*$/.test(x.marks) ? x.marks : undefined;
        return [{ id: uid('q'), deckId: '', quizId: ids.get(x.quizId as string)!, at, total, correct, answered, cardIds, ...(marks === undefined ? {} : { marks }) }];
      });
    }
  }

  return {
    extras: {
      ...whole,
      folders: [...folders.map((f) => ({ ...renamed(f, ids), parentId: loops(f) ? folderId : place(f.parentId), space: undefined, createdAt: now })), ...(missing ? [missing] : [])],
      decks: decks.map((k) => ({ ...renamed(k, ids), ...fresh, folderId: place(k.folderId), superset: Array.isArray(k.superset) ? k.superset.filter((s) => typeof s === 'string') : [] })),
      cards: cards.map((c) => {
        const { seenAt, ...rest } = renamed(c, ids);
        return { ...rest, createdAt: now, srs: (progress && readSrs(c.srs)) || noSrs, ...(progress && num(seenAt) !== undefined ? { seenAt } : {}) };
      }),
      quizSets: outQuizzes,
    },
    items: items.map((raw) => {
      const i = renamed(raw, ids);
      // a web address from a stranger's file is only ever a web address
      if (Array.isArray(i.excerpts)) i.excerpts = i.excerpts.filter((e) => /^[\w-]+$/.test(e.id)).map((e) => (e.url ? { ...e, url: asUrl(e.url) } : e));
      if (!project) return { ...i, folderId: i.space ? null : place(raw.folderId), updatedAt: now };
      // the project's pages walk through these
      if (i.made && !(typeof i.made.kind === 'string' && Array.isArray(i.made.from))) delete i.made;
      const inside = folders.some((f) => f.id === raw.folderId) ? ids.get(raw.folderId!)! : projectFolder;
      return { ...i, folderId: i.space ? null : inside, createdAt: Math.min(num(i.createdAt) ?? now, now - 1), updatedAt: now };
    }),
    files: stored.map((id) => ({ id: ids.get(id)!, bytes: () => zip.file(`files/${id}`)!.async('uint8array') })),
  };
}

/** put an opened .mystudy file into the dataset (its stored files are saved before) */
export function addStudyFile(d: Dataset, s: StudyFile): Dataset {
  let { project, folders, decks } = s.extras;
  if (project) {
    const taken = new Set(d.projects?.map((p) => p.title));
    const was = project.title;
    let title = was;
    for (let n = 2; taken.has(title); n++) title = `${was} (${n})`;
    if (title !== was) {
      const folder = project.folderId;
      // its folder and its superset are named after it, and stay apart from the other one's
      const set = (t: string) => t.replace(/[/›>]/g, ' ');
      project = { ...project, title };
      folders = folders.map((f) => (f.id === folder && f.name === was.replace(/\//g, '-') ? { ...f, name: title.replace(/\//g, '-') } : f));
      decks = decks.map((k) => ({ ...k, superset: k.superset?.map((t) => (t === set(was) ? set(title) : t)) }));
    }
  }
  let out: Dataset = { ...d, items: [...d.items, ...s.items], folders: [...d.folders, ...folders], cards: [...d.cards, ...s.extras.cards], quizSets: [...d.quizSets, ...s.extras.quizSets] };
  if (project) out = { ...out, projects: [...(d.projects ?? []), project], exams: [...(d.exams ?? []), ...(s.extras.exams ?? [])], quizzes: [...d.quizzes, ...(s.extras.results ?? [])] };
  for (const { superset, ...k } of decks) {
    // one title per level; a "/" inside a title would split it
    const g = ensureGroupPath(out, (superset ?? []).map((t) => t.replace(/[/›>]/g, '-')).join(' / '));
    out = { ...g.d, decks: [...g.d.decks, { ...k, groupId: g.id }] };
  }
  return out;
}
