/*
 * Study projects: one per course, with its lectures and exercises (`ProjectSession`), the documents that belong to each,
 * and what Claude writes for every lecture. The dates come from MyCalendar's uni tab (followCourses), from weekly dates
 * typed in, or there are none and the project is just its lectures in a row.
 *   worked through  a lecture that was read and whose cards were all seen once, or ticked by hand; an exercise once ticked
 *   behind          lectures that were held and are not worked through
 * Writing goes through the queue the iPad uses too (Dataset.wishes), so it survives a restart and happens once, on the Mac.
 * What to do on which day: lib/projectPlan.ts. Pure (tests/projects.test.ts).
 */
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from './studyStyle';
import type { ClaudeWish, Dataset, Exam, Item, Project, ProjectMake, ProjectSession, ProjectTask, UniLink, UniTaskRef } from '../types';
import { startOfDay, todayKey, uid } from './ids';
import { isRead, lectureCards, lectureOfDocs, lectureQuizzes, type Lecture } from './lectures';
import { lectureNo } from './quizPage';
import { isNew } from './srs';
import { writable } from './writer';

export const MAKES: { id: ProjectMake; name: string; desc: string }[] = [
  { id: 'review', name: 'Lecture review', desc: 'The whole lecture explained in simple words' },
  { id: 'cards', name: 'Flashcards', desc: 'A card set for each lecture' },
  { id: 'quiz', name: 'Quiz', desc: '10 questions for each lecture' },
  { id: 'exercises', name: 'Exercises', desc: '5 problems with worked solutions' },
  { id: 'summary', name: 'Summary', desc: 'The lecture on one page' },
];

/** used when a project has no prompt of its own; shown in the slide where it is written */
export const DEFAULT_REVIEW_PROMPT = `Go through the lecture section by section, in its order. For each section:
- Start with its main goal: what it wants to show, in one or two sentences.
- Explain what it is for, in simple words.
- Explain every concept so that someone who knows nothing about the topic understands it. Say what each new word means.
- Use an analogy where it helps.
- Add slides as pictures where they show something useful, like a visualization, a graph, a diagram or a photo. Not slides that are only text. Pictures that belong together go into a gallery.
- Draw a diagram (Mermaid) where a process, a structure or a relation is easier to see than to read.
- Use the other tools of the editor where they help: tables, code blocks, formulas and quotes.
Highlight what is important, sparingly: yellow = a key statement, green = the bigger goal of a section, pink = a typical trap. Explain the colours in one line at the top. Start a paragraph with *Background* when it goes beyond the slides.
Don't drop any information from the lecture: every definition, formula, example and detail has its place.
At the end, write a summary of the whole lecture, then exercises to apply what was learned, each with its solution.`;

const EXERCISE = /exercise|übung|uebung|tutorial|tutorium|sheet|blatt|assignment|homework|hausaufgabe|problem set|(^|[^a-z])(ue|ex)([^a-z]|$)/i;
/** "Linear Algebra UE", "Sheet 4.pdf" → an exercise */
export const kindFor = (name: string): ProjectSession['kind'] => (EXERCISE.test(name) ? 'exercise' : 'lecture');

/* ------------------------------------------------------------------ the row of lectures */

export const projectOf = (d: Dataset, id: string) => d.projects?.find((p) => p.id === id);
/** the project a document belongs to */
export const lectureProject = (d: Dataset, itemId: string) => d.projects?.find((p) => p.sessions.some((s) => s.itemIds?.includes(itemId)));
export const activeProjects = (d: Dataset) => (d.projects ?? []).filter((p) => !p.paused);
export const docsOf = (d: Dataset, s: ProjectSession): Item[] => (s.itemIds ?? []).flatMap((id) => d.items.find((i) => i.id === id) ?? []);

const noOf = (s: ProjectSession, names?: Map<string, string>) => lectureNo(s.title ?? '') ?? (s.itemIds ?? []).map((id) => lectureNo(names?.get(id) ?? '')).find((n) => n !== undefined);
/** in order: by day, then what has no day by its number */
export function inOrder(list: ProjectSession[], names?: Map<string, string>): ProjectSession[] {
  return [...list].sort((a, b) => {
    if (a.date && b.date) return a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '');
    if (a.date || b.date) return a.date ? -1 : 1;
    return (noOf(a, names) ?? 1e6) - (noOf(b, names) ?? 1e6);
  });
}
/** session → its number, counted per kind; cancelled ones have none */
export function numbers(p: Project, names?: Map<string, string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const kind of ['lecture', 'exercise'] as const) {
    let n = 0;
    for (const s of inOrder(p.sessions.filter((x) => x.kind === kind && !x.off), names)) {
      // without a day the number in the name counts ("Lecture 5.pdf" is lecture 5 also when 1 to 4 are missing)
      n = !s.date ? (noOf(s, names) ?? n + 1) : n + 1;
      out.set(s.id, n);
    }
  }
  return out;
}
export const sessionName = (s: ProjectSession, no?: number) => s.title ?? `${s.kind === 'exercise' ? 'Exercise' : 'Lecture'}${no ? ` ${no}` : ''}`;
export const itemNames = (d: Dataset) => new Map(d.items.map((i) => [i.id, i.title]));

/** it has begun: its day is over, or today after its time */
export function isHeld(s: ProjectSession, now = Date.now()): boolean {
  if (!s.date) return true;
  const today = todayKey(new Date(now));
  if (s.date !== today) return s.date < today;
  return !s.time || new Date(`${s.date}T${s.time}:00`).getTime() <= now;
}

export interface SessionState {
  s: ProjectSession;
  no?: number;
  name: string;
  docs: Item[];
  lecture?: Lecture;
  held: boolean;
  read: boolean;
  readAt?: number;
  cards: number;
  seen: number;
  /** when the last card was seen for the first time */
  seenAt?: number;
  done: boolean;
  /** done = worked through · open = held and not done · empty = held, nothing there to work with (exercises) · soon · off */
  look: 'done' | 'open' | 'empty' | 'soon' | 'off';
  /** what Claude is writing, or could not write */
  wishes: ClaudeWish[];
}

export function sessionStates(d: Dataset, p: Project, now = Date.now()): SessionState[] {
  const names = itemNames(d);
  const nos = numbers(p, names);
  return inOrder(p.sessions, names).map((s) => {
    const docs = docsOf(d, s);
    const lecture = docs.length ? lectureOfDocs(d, docs) : undefined;
    const cards = lecture && s.kind === 'lecture' ? lectureCards(d, lecture) : [];
    const seen = cards.filter((c) => !isNew(c));
    const read = !!lecture && isRead(lecture);
    const wishes = (d.wishes ?? []).filter((w) => w.project?.sessionId === s.id && w.project.id === p.id);
    const through = s.kind === 'lecture' && read && seen.length === cards.length && !wishes.some((w) => w.cards && !w.error);
    const done = !!s.done || through;
    const held = isHeld(s, now);
    const something = docs.length > 0 || !!s.tasks?.length;
    return {
      s, no: nos.get(s.id), name: sessionName(s, nos.get(s.id)), docs, lecture, held, read, cards: cards.length, seen: seen.length, done, wishes,
      ...(read ? { readAt: Math.max(0, ...docs.map((i) => i.readAt ?? 0)) } : {}),
      ...(seen.length ? { seenAt: Math.max(...seen.map((c) => c.seenAt ?? 0)) } : {}),
      look: s.off ? 'off' : done ? 'done' : !held ? 'soon' : s.kind === 'exercise' && !something ? 'empty' : 'open',
    };
  });
}

export const isBehind = (x: SessionState) => x.look === 'open' && x.s.kind === 'lecture';
export interface ProjectState {
  sessions: SessionState[];
  behind: number;
  done: number;
  lectures: number;
  /** the next lecture or exercise to come */
  next?: SessionState;
  /** waiting for Claude, and what failed */
  writing: number;
  failed: number;
}
export function projectState(d: Dataset, p: Project, now = Date.now()): ProjectState {
  const sessions = sessionStates(d, p, now);
  const lectures = sessions.filter((x) => x.s.kind === 'lecture' && x.look !== 'off');
  const w = sessions.flatMap((x) => x.wishes);
  return {
    sessions,
    behind: p.paused ? 0 : sessions.filter(isBehind).length,
    done: lectures.filter((x) => x.done).length,
    lectures: lectures.length,
    next: sessions.find((x) => x.look === 'soon'),
    writing: w.filter((x) => !x.error).length,
    failed: w.filter((x) => x.error).length,
  };
}
export const standing = (p: Project, s: ProjectState) =>
  p.paused ? 'Paused' : p.catchUp ? `Catching up until ${dayName(p.catchUp.until)}` : s.behind ? `${s.behind} behind` : s.sessions.some((x) => x.look !== 'off') ? 'Up to date' : 'Nothing in it yet';

const PALE = { day: 'numeric', month: 'short' } as const;
export const dayName = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString('en-GB', PALE);
export const weekdayName = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', ...PALE });
export const plusDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return todayKey(d);
};
export const daysBetween = (a: string, b: string) => Math.round((startOfDay(new Date(`${b}T12:00:00`).getTime()) - startOfDay(new Date(`${a}T12:00:00`).getTime())) / 864e5);

/* ------------------------------------------------------------------ dates typed in */

export interface OwnDate {
  kind: ProjectSession['kind'];
  date: string;
  time?: string;
  /** every week until this day; unset = once */
  until?: string;
  /** what has to be done for each of them */
  tasks?: string[];
}
/** a typed date as sessions: one, or one a week (each with its own copy of the tasks) */
export function ownSessions(o: OwnDate): ProjectSession[] {
  const out: ProjectSession[] = [];
  for (let day = o.date, n = 0; n < 60 && (n === 0 || (o.until && day <= o.until)); day = plusDays(day, 7), n++)
    out.push({
      id: uid('se'), kind: o.kind, date: day, ...(o.time ? { time: o.time } : {}),
      ...(o.tasks?.length ? { tasks: o.tasks.map((title): ProjectTask => ({ id: uid('tk'), title })) } : {}),
    });
  return out;
}

/* ------------------------------------------------------------------ MyCalendar */

export interface CourseDate {
  id: string;
  date: string;
  time?: string;
}
export interface CalendarCourse {
  name: string;
  kind: ProjectSession['kind'];
  dates: CourseDate[];
}
const GAP = 60;
/** a course's dates of this term: the run around today, or the next one, or the last (terms are two months apart) */
export function thisTerm(dates: CourseDate[], now = Date.now()): CourseDate[] {
  const today = todayKey(new Date(now));
  const runs: CourseDate[][] = [];
  for (const x of [...dates].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))) {
    const run = runs[runs.length - 1];
    if (run && daysBetween(run[run.length - 1].date, x.date) <= GAP) run.push(x);
    else runs.push([x]);
  }
  // the term that ended a few weeks ago stays until the next one is near
  return runs.find((r) => plusDays(r[r.length - 1].date, 45) >= today) ?? runs[runs.length - 1] ?? [];
}

/** the project's sessions as MyCalendar has them now: moved ones move, new ones come in, cancelled ones without anything in
 *  them go. Everything the user did with a session stays. Gives the same list when nothing changed */
export function followDates(p: Project, courses: CalendarCourse[], now = Date.now()): ProjectSession[] {
  let sessions = p.sessions;
  for (const c of p.courses ?? []) {
    const course = courses.find((x) => x.name === c.id);
    if (!course) continue;
    const dates = thisTerm(course.dates, now);
    const mine = sessions.filter((s) => s.course === c.id);
    const left = new Set(mine);
    const next = new Map<string, ProjectSession>();
    const fresh: ProjectSession[] = [];
    const put = (s: ProjectSession, x: CourseDate) => {
      left.delete(s);
      if (s.date !== x.date || s.time !== x.time || s.kind !== c.kind) next.set(s.id, { ...s, date: x.date, time: x.time, kind: c.kind });
    };
    const open: CourseDate[] = [];
    for (const x of dates) {
      const same = [...left].find((s) => s.id === x.id) ?? [...left].find((s) => s.date === x.date && s.time === x.time);
      if (same) put(same, x);
      else open.push(x);
    }
    for (const x of open) {
      // a new date near one that is gone: it was moved
      const moved = [...left].filter((s) => s.date && Math.abs(daysBetween(s.date, x.date)) <= 6).sort((a, b) => Math.abs(daysBetween(a.date!, x.date)) - Math.abs(daysBetween(b.date!, x.date)))[0];
      if (moved) put(moved, x);
      else if (!sessions.some((s) => s.id === x.id)) fresh.push({ id: x.id, kind: c.kind, date: x.date, ...(x.time ? { time: x.time } : {}), course: c.id });
    }
    const gone = new Set([...left].filter((s) => !s.itemIds?.length && !s.tasks?.length && !s.done && !s.off).map((s) => s.id));
    // the calendar lost the course's dates (an import that went wrong): nothing is thrown away
    if (!dates.length) gone.clear();
    if (next.size || fresh.length || gone.size) sessions = [...sessions.filter((s) => !gone.has(s.id)).map((s) => next.get(s.id) ?? s), ...fresh];
  }
  return sessions;
}
export function followCourses(d: Dataset, courses: CalendarCourse[], now = Date.now()): Dataset {
  let changed = false;
  const projects = d.projects?.map((p) => {
    const sessions = followDates(p, courses, now);
    if (sessions === p.sessions) return p;
    changed = true;
    return { ...p, sessions, updatedAt: now };
  });
  return changed ? { ...d, projects } : d;
}

/** MyCalendar's open uni tasks of a session: same course, same start */
export const tasksOfSession = (s: ProjectSession, tasks: UniTaskRef[]): UniTaskRef[] =>
  !s.course || !s.date ? [] : tasks.filter((t) => t.course === s.course && (t.start !== undefined && s.time ? new Date(`${s.date}T${s.time}:00`).getTime() === t.start : t.date === s.date));

/* ------------------------------------------------------------------ changes */

export const patchProject = (d: Dataset, id: string, patch: Partial<Project> | ((p: Project) => Partial<Project>), now = Date.now()): Dataset => ({
  ...d,
  projects: d.projects?.map((p) => (p.id === id ? { ...p, ...(typeof patch === 'function' ? patch(p) : patch), updatedAt: now } : p)),
});
export const patchSession = (d: Dataset, id: string, sessionId: string, patch: Partial<ProjectSession>, now = Date.now()): Dataset =>
  patchProject(d, id, (p) => ({ sessions: p.sessions.map((s) => (s.id === sessionId ? { ...s, ...patch } : s)) }), now);

/** ticked by hand, or taken back; its uni tasks in MyCalendar follow */
export const setSessionDone = (d: Dataset, id: string, s: ProjectSession, on: boolean, now = Date.now()): Dataset =>
  patchSession(d, id, s.id, { done: on ? now : undefined, ...(s.uniTasks ? { uniTasks: s.uniTasks.map((l) => (on ? doneLink(l, now) : openLink(l))) } : {}) }, now);
const doneLink = (l: UniLink, now: number): UniLink => (l.done || l.gone ? l : { ...l, done: now, pending: 'done' });
const openLink = (l: UniLink): UniLink => (!l.done || l.gone ? l : { ...l, done: undefined, pending: 'open' });

export const setTaskDone = (d: Dataset, id: string, s: ProjectSession, taskId: string, on: boolean, now = Date.now()): Dataset =>
  patchSession(d, id, s.id, { tasks: s.tasks?.map((t) => (t.id === taskId ? { ...t, done: on ? now : undefined } : t)) }, now);

export const wishId = (sessionId: string, make: ProjectMake) => `pj_${sessionId}_${make}`;

/** asks Claude for everything of `makes` this lecture was not asked for yet */
export function askFor(d: Dataset, id: string, sessionId: string, makes?: ProjectMake[], now = Date.now()): Dataset {
  const p = projectOf(d, id);
  const s = p?.sessions.find((x) => x.id === sessionId);
  if (!p || !s || s.kind !== 'lecture') return d;
  const itemIds = docsOf(d, s).filter(writable).map((i) => i.id);
  const todo = (makes ?? p.make).filter((m) => !s.asked?.includes(m));
  if (!itemIds.length || !todo.length) return d;
  const name = sessionName(s, numbers(p, itemNames(d)).get(s.id));
  const extra = p.about?.trim() ? `About this course: ${p.about.trim()}` : '';
  const wish = (make: ProjectMake): ClaudeWish => {
    const base = { id: wishId(s.id, make), at: now, project: { id: p.id, sessionId: s.id, make } };
    if (make === 'cards') return { ...base, cards: { title: `${p.title}: ${name}`, itemIds, extra, style: p.cardsPrompt?.trim() || DEFAULT_CARDS_PROMPT, group: p.title.replace(/[/›>]/g, ' ') } };
    if (make === 'quiz') return { ...base, quiz: { title: `${p.title}: ${name}`, itemIds, count: 10, language: '', extra, style: p.quizPrompt?.trim() || DEFAULT_QUIZ_PROMPT, wanted: `${p.title}: ${name}` } };
    const prompt = make === 'review' ? [p.reviewPrompt?.trim() || DEFAULT_REVIEW_PROMPT, extra].filter(Boolean).join('\n\n') : extra;
    return { ...base, write: { kind: make, itemIds, title: `${make === 'review' ? 'Review' : make === 'exercises' ? 'Exercises' : 'Summary'}: ${name}`, language: '', extra: prompt, count: 5 } };
  };
  const fresh = todo.map(wish).filter((w) => !d.wishes?.some((x) => x.id === w.id));
  const next = patchSession(d, id, sessionId, { asked: [...(s.asked ?? []), ...todo] }, now);
  return { ...next, wishes: [...(d.wishes ?? []), ...fresh] };
}
/** one text again, also when it was asked for before and is gone (or failed) */
export function askAgain(d: Dataset, id: string, sessionId: string, make: ProjectMake, now = Date.now()): Dataset {
  const s = projectOf(d, id)?.sessions.find((x) => x.id === sessionId);
  if (!s) return d;
  const w = wishId(sessionId, make);
  const open = patchSession({ ...d, wishes: d.wishes?.filter((x) => x.id !== w) }, id, sessionId, { asked: s.asked?.filter((m) => m !== make) }, now);
  return askFor(open, id, sessionId, [make], now);
}
/** a lecture goes, its documents stay in the Library; a date from MyCalendar would be back at once, so it is cancelled instead */
export const removeSession = (d: Dataset, id: string, s: ProjectSession): Dataset =>
  patchProject(
    { ...d, wishes: d.wishes?.filter((w) => w.project?.sessionId !== s.id) },
    id,
    (p) => ({ sessions: s.course ? p.sessions.map((x) => (x.id === s.id ? { ...x, off: true, itemIds: undefined } : x)) : p.sessions.filter((x) => x.id !== s.id), ...(s.itemIds?.length ? { skip: [...new Set([...(p.skip ?? []), ...s.itemIds])] } : {}) }),
  );
/** what failed is tried once more */
export const tryAgain = (d: Dataset, id: string): Dataset => ({ ...d, wishes: d.wishes?.map((w) => (w.project?.id === id && w.error ? { ...w, error: undefined } : w)) });
/** everything a project's lectures still lack; returns how many texts that is */
export function askForAll(d: Dataset, id: string, now = Date.now()): { data: Dataset; n: number } {
  const before = d.wishes?.length ?? 0;
  let out = d;
  for (const s of inOrder(projectOf(d, id)?.sessions ?? [], itemNames(d))) if (!s.off) out = askFor(out, id, s.id, undefined, now);
  return { data: out, n: (out.wishes?.length ?? 0) - before };
}
/** what is missing for the lectures that have documents */
export const unasked = (d: Dataset, p: Project) => p.sessions.filter((s) => s.kind === 'lecture' && !s.off && docsOf(d, s).some(writable)).reduce((n, s) => n + p.make.filter((m) => !s.asked?.includes(m)).length, 0);

/** no longer waited for; asked for again only by hand */
export const stopWriting = (d: Dataset, id: string): Dataset => {
  const mine = (d.wishes ?? []).filter((w) => w.project?.id === id);
  const next = patchProject(d, id, (p) => ({ sessions: p.sessions.map((s) => {
    const off = mine.filter((w) => w.project!.sessionId === s.id).map((w) => w.project!.make);
    return off.length ? { ...s, asked: s.asked?.filter((m) => !off.includes(m)) } : s;
  }) }));
  return { ...next, wishes: d.wishes?.filter((w) => w.project?.id !== id) };
};

/** documents go to a lecture or an exercise ('' = one of their own); with "by itself" on, Claude gets to work */
export function addDocs(d: Dataset, id: string, sessionId: string, itemIds: string[], now = Date.now(), write = true): Dataset {
  const p = projectOf(d, id);
  if (!p || !itemIds.length) return d;
  const take = new Set(itemIds);
  let sessions = p.sessions.map((s) => (s.id !== sessionId && s.itemIds?.some((i) => take.has(i)) ? { ...s, itemIds: s.itemIds.filter((i) => !take.has(i)) } : s));
  let to = sessionId;
  if (!sessions.some((s) => s.id === to)) {
    to = `se_${itemIds[0]}`;
    const title = d.items.find((i) => i.id === itemIds[0])?.title ?? '';
    sessions = [...sessions, { id: to, kind: kindFor(title), itemIds: [], ...(lectureNo(title) === undefined ? { title: title.replace(/\.(pdf|md)$/i, '') } : {}) }];
  }
  sessions = sessions.map((s) => (s.id === to ? { ...s, off: undefined, itemIds: [...new Set([...(s.itemIds ?? []), ...itemIds])] } : s));
  const out = patchProject(d, id, { sessions }, now);
  return write && p.auto && !p.paused ? askFor(out, id, to, undefined, now) : out;
}

/** which lecture each document belongs to: by the number in its name, else the empty ones that were held, in order; '' = none fits */
export function placeDocs(p: Project, docs: { id: string; title: string }[], names?: Map<string, string>, now = Date.now()): Map<string, string> {
  const nos = numbers(p, names);
  const out = new Map<string, string>();
  const used = new Set<string>();
  const list = (kind: ProjectSession['kind']) => inOrder(p.sessions.filter((s) => s.kind === kind && !s.off), names);
  const sorted = [...docs].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  for (const i of sorted) {
    const no = lectureNo(i.title);
    if (no === undefined) continue;
    const s = list(kindFor(i.title)).find((x) => nos.get(x.id) === no);
    out.set(i.id, s?.id ?? '');
    if (s) used.add(s.id);
  }
  for (const i of sorted) {
    if (out.has(i.id)) continue;
    const s = list(kindFor(i.title)).find((x) => x.date && isHeld(x, now) && !x.done && !x.itemIds?.length && !used.has(x.id));
    out.set(i.id, s?.id ?? '');
    if (s) used.add(s.id);
  }
  return out;
}

/** puts documents where they belong, one after the other: two parts of the same lecture end up in one */
export function placeAll(d0: Dataset, id: string, itemIds: string[], now = Date.now(), write = true): Dataset {
  let d = d0;
  const items = itemIds.flatMap((i) => d.items.find((x) => x.id === i) ?? []).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  const to = new Map<string, string>();
  for (const i of items) {
    const p = projectOf(d, id);
    if (!p) return d0;
    const session = placeDocs(p, [i], itemNames(d), now).get(i.id) ?? '';
    d = addDocs(d, id, session, [i.id], now, false);
    to.set(i.id, projectOf(d, id)!.sessions.find((s) => s.itemIds?.includes(i.id))!.id);
  }
  const p = projectOf(d, id);
  // asked for once all of a lecture's documents are there
  if (write && p?.auto && !p.paused) for (const s of new Set(to.values())) d = askFor(d, id, s, undefined, now);
  return d;
}
/** documents in the project's folder that no lecture has yet */
export function looseDocs(d: Dataset, folderId: string): Item[] {
  const inside = folderTree(d, folderId);
  const known = new Set((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s) => s.itemIds ?? [])));
  return d.items.filter((i) => i.folderId && inside.has(i.folderId) && i.space !== 'pages' && !i.made && !known.has(i.id) && ['pdf', 'note', 'notebook'].includes(i.kind));
}

/** keeps projects in step, on every device: documents put into a project's folder join their lecture, uni tasks are linked to
 *  their session and ticked once it is worked through. Gives the same dataset when there is nothing to do */
export function settle(d0: Dataset, now = Date.now()): Dataset {
  let d = d0;
  for (const p0 of d0.projects ?? []) {
    const inside = folderTree(d, p0.folderId);
    const known = new Set((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s) => s.itemIds ?? [])));
    // a PDF is taken as it is; a note or notebook only when its name says which lecture it is
    const fresh = d.items.filter((i) => i.folderId && inside.has(i.folderId) && i.space !== 'pages' && !i.made && !known.has(i.id) && !p0.skip?.includes(i.id) && i.createdAt > p0.createdAt && (i.kind === 'pdf' || ((i.kind === 'note' || i.kind === 'notebook') && lectureNo(i.title) !== undefined)));
    if (fresh.length) d = placeAll(d, p0.id, fresh.map((i) => i.id), now);
    if (d.settings.calendarUni === false || d.settings.calendarLink === false) continue;
    const p = projectOf(d, p0.id)!;
    if (p.sessions.some((s) => s.course)) {
      const tick = d.settings.calendarUniTick !== 'hand';
      const states = p.sessions.some((s) => s.uniTasks?.length) || d.uniTasks?.length ? sessionStates(d, p, now) : [];
      let changed = false;
      const next = new Map<string, ProjectSession>();
      for (const x of states) {
        const add = tasksOfSession(x.s, d.uniTasks ?? []).filter((t) => !x.s.uniTasks?.some((l) => l.id === t.id));
        let links: UniLink[] | undefined = add.length ? [...(x.s.uniTasks ?? []), ...add] : x.s.uniTasks;
        if (tick && x.done && links?.some((l) => !l.done && !l.gone)) links = links.map((l) => doneLink(l, now));
        if (links === x.s.uniTasks) continue;
        changed = true;
        next.set(x.s.id, { ...x.s, uniTasks: links });
      }
      if (changed) d = patchProject(d, p.id, { sessions: p.sessions.map((s) => next.get(s.id) ?? s) }, now);
    }
  }
  return d;
}

/** a folder with everything below it */
export function folderTree(d: Dataset, folderId: string): Set<string> {
  const out = new Set([folderId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of d.folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) (out.add(f.id), (grew = true));
  }
  return out;
}

/* ------------------------------------------------------------------ a new project */

export interface NewProject {
  title: string;
  color: string;
  /** an existing Library folder, else one with the project's name is made */
  folderId?: string;
  courses?: { id: string; kind: ProjectSession['kind'] }[];
  /** the dates of those courses, as MyCalendar gave them */
  calendar?: CalendarCourse[];
  own?: OwnDate[];
  make: ProjectMake[];
  auto: boolean;
  reviewPrompt?: string;
  cardsPrompt?: string;
  quizPrompt?: string;
  about?: string;
  exam?: { title: string; date: string; eventId?: string };
  catchUp?: string;
  restDays?: number[];
}
/** the sessions a new project begins with (the wizard shows them before it exists) */
export function startSessions(o: Pick<NewProject, 'courses' | 'calendar' | 'own'>, now = Date.now()): ProjectSession[] {
  const p = { courses: o.courses, sessions: [] as ProjectSession[] } as unknown as Project;
  return [...followDates(p, o.calendar ?? [], now), ...(o.own ?? []).flatMap(ownSessions)];
}
export function createProject(d: Dataset, o: NewProject, now = Date.now(), id = uid('p')): { data: Dataset; id: string } {
  let folders = d.folders;
  let folderId = o.folderId && folders.some((f) => f.id === o.folderId) ? o.folderId : '';
  if (!folderId) {
    folderId = uid('f');
    folders = [...folders, { id: folderId, name: o.title.replace(/\//g, '-'), parentId: null, color: o.color, createdAt: now }];
  }
  const p: Project = {
    id, title: o.title, color: o.color, folderId, make: o.make, auto: o.auto, createdAt: now, updatedAt: now,
    ...(o.courses?.length ? { courses: o.courses } : {}),
    sessions: startSessions(o, now),
    ...(o.reviewPrompt?.trim() ? { reviewPrompt: o.reviewPrompt.trim() } : {}),
    ...(o.cardsPrompt?.trim() ? { cardsPrompt: o.cardsPrompt.trim() } : {}),
    ...(o.quizPrompt?.trim() ? { quizPrompt: o.quizPrompt.trim() } : {}),
    ...(o.about?.trim() ? { about: o.about.trim() } : {}),
    ...(o.catchUp ? { catchUp: { until: o.catchUp, from: todayKey(new Date(now)) } } : {}),
    ...(o.restDays?.length ? { restDays: o.restDays } : {}),
  };
  return { data: { ...d, folders, projects: [...(d.projects ?? []), p], ...(o.exam ? { exams: withExam(d, id, folderId, o, now) } : {}) }, id };
}
/** changes from the slides ("Edit project"): dates of a course that was taken off go, unless something is in them */
export function editProject(d: Dataset, id: string, o: NewProject, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  const courses = o.courses ?? [];
  const kept = p.sessions.filter((s) => !s.course || courses.some((c) => c.id === s.course) || s.itemIds?.length || s.tasks?.length || s.done);
  const next: Project = {
    ...p, title: o.title, color: o.color, make: o.make, auto: o.auto, courses: courses.length ? courses : undefined,
    reviewPrompt: o.reviewPrompt?.trim() || undefined, cardsPrompt: o.cardsPrompt?.trim() || undefined, quizPrompt: o.quizPrompt?.trim() || undefined, about: o.about?.trim() || undefined, restDays: o.restDays?.length ? o.restDays : undefined,
    catchUp: o.catchUp ? (p.catchUp?.until === o.catchUp ? p.catchUp : { until: o.catchUp, from: todayKey(new Date(now)) }) : undefined,
    sessions: [...kept, ...(o.own ?? []).flatMap(ownSessions)], updatedAt: now,
  };
  next.sessions = followDates(next, o.calendar ?? [], now);
  return { ...d, projects: d.projects!.map((x) => (x.id === id ? next : x)), exams: withExam(d, id, next.folderId, o, now) };
}
function withExam(d: Dataset, id: string, folderId: string, o: NewProject, now: number): Exam[] | undefined {
  const old = d.exams?.find((x) => x.projectId === id && x.date >= todayKey(new Date(now)));
  if (!o.exam) return old ? d.exams!.filter((x) => x !== old) : d.exams;
  const x: Exam = { ...(old ?? { id: uid('x'), folderIds: [folderId], projectId: id, createdAt: now }), title: o.exam.title, date: o.exam.date, eventId: o.exam.eventId, restDays: o.restDays?.length ? o.restDays : undefined, updatedAt: now };
  return old ? d.exams!.map((e) => (e === old ? x : e)) : [...(d.exams ?? []), x];
}

/** the project goes, its documents, cards and quizzes stay; so does its exam plan, on its own */
export const removeProject = (d: Dataset, id: string): Dataset => ({
  ...d,
  projects: d.projects?.filter((p) => p.id !== id),
  wishes: d.wishes?.filter((w) => w.project?.id !== id),
  exams: d.exams?.map((x) => (x.projectId === id ? { ...x, projectId: undefined } : x)),
});

/** where exercise sheets go: a folder "Exercises" in the project's, made when it is needed */
export function exerciseFolder(d: Dataset, p: Project, now = Date.now()): { data: Dataset; id: string } {
  const have = d.folders.find((f) => f.parentId === p.folderId && EXERCISE.test(f.name));
  if (have) return { data: d, id: have.id };
  // the same id on every device
  const id = `f_ex_${p.id}`;
  return { data: { ...d, folders: [...d.folders, { id, name: 'Exercises', parentId: p.folderId, color: p.color, createdAt: now }] }, id };
}
export const examOf = (d: Dataset, p: Project, now = Date.now()): Exam | undefined =>
  (d.exams ?? []).filter((x) => x.projectId === p.id && x.date >= todayKey(new Date(now))).sort((a, b) => a.date.localeCompare(b.date))[0];
export const projectQuizzes = (d: Dataset, x: SessionState) => (x.lecture ? lectureQuizzes(d, x.lecture).filter((z) => z.questions.length) : []);

/** MyCalendar's open uni tasks that no session has taken */
export function unlinkedTasks(d: Dataset): UniTaskRef[] {
  if (d.settings.calendarLink === false || d.settings.calendarUni === false) return [];
  const taken = new Set((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s) => s.uniTasks?.map((l) => l.id) ?? [])));
  return (d.uniTasks ?? []).filter((t) => !taken.has(t.id));
}
