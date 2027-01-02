/*
 * Study projects: one per course, with its lectures and exercises (`ProjectSession`), the documents that belong to each,
 * and what Claude writes for every lecture. The dates come from MyCalendar's uni tab (followCourses), from weekly dates
 * typed in, or there are none and the project is just its lectures in a row.
 *   worked through  a lecture that was read and whose cards were all seen once, or ticked by hand; an exercise once ticked
 *   behind          lectures that were held and are not worked through
 * Writing goes through the queue the iPad uses too (Dataset.wishes), so it survives a restart and happens once, on the Mac.
 * What to do on which day: lib/projectPlan.ts. Pure (tests/projects.test.ts).
 */
import type { CatchUpPlan, ClaudeWish, Dataset, DocRole, Exam, Item, MadeKind, Naming, Project, ProjectMake, ProjectNeed, ProjectSession, ProjectTask, ProjectWhole, UniLink, UniTaskRef } from '../types';
import { startOfDay, todayKey, uid } from './ids';
import { isRead, lectureCards, lectureIds, lectureOfDocs, lectureQuizzes, type Lecture } from './lectures';
import { joinName, namingOf, topicOf, topicOfDocs } from './lectureNames';
import { lectureNo as numberOf } from './quizPage';
import { DEFAULT_REVIEW_PROMPT, makeForm, MADE_NAME, MAKES, promptOf, typeOf, wordsOf } from './projectTypes';
import { placeCards } from './projectCards';
import { isNew } from './srs';
import { lastAttempt } from './quizzes';
import { writable } from './writer';

export { DEFAULT_REVIEW_PROMPT, MAKES };

const EXERCISE = /exercise|übung|uebung|tutorial|tutorium|sheet|blatt|assignment|homework|hausaufgabe|problem set|(^|[^a-z])(ue|ex)([^a-z]|$)/i;
/** "Linear Algebra UE", "Sheet 4.pdf" → an exercise */
export const kindFor = (name: string): 'lecture' | 'exercise' => (EXERCISE.test(name) ? 'exercise' : 'lecture');
/** its number: as for lectures, and "UE 9", "Übungsblatt 3", "Exercise 4", "HW_2" (only here: outside a project those are no lectures) */
const lectureNo = (title: string): number | undefined => {
  const n = numberOf(title) ?? /(?:^|[^a-zäöü])(?:ue|ex|hw|übung|uebung|exercises?|tutorial|assignment|homework|hausaufgabe|problem set|(?:übungs|uebungs|aufgaben|exercise ?)(?:blatt|sheet))\s*[.:#_–-]?\s*0*(\d{1,3})(?!\d)/i.exec(title)?.[1];
  return n === undefined ? undefined : Number(n);
};
/** the same in a project: where every paper is one, a note is the user's own chapter */
export const kindIn = (p: Pick<Project, 'type' | 'school'>, name: string, kind?: Item['kind']): 'lecture' | 'exercise' =>
  typeOf(p).single ? ((kind ? kind !== 'pdf' : /\.(md|txt)$/i.test(name)) ? 'exercise' : 'lecture') : kindFor(name);
const bareName = (title: string) => title.replace(/\.(pdf|md|txt)$/i, '');

/* ------------------------------------------------------------------ the row of lectures */

export const projectOf = (d: Dataset, id: string) => d.projects?.find((p) => p.id === id);
/** the project a document belongs to */
export const lectureProject = (d: Dataset, itemId: string) => d.projects?.find((p) => p.sessions.some((s) => s.itemIds?.includes(itemId)));
/** the project a document belongs to: as one of its files, as a text written from them, or because it was made for the whole */
export const projectOfItem = (d: Dataset, item: Item) =>
  d.projects?.find((p) => p.sessions.some((s) => s.itemIds?.some((i) => i === item.id || item.made?.from.includes(i))) || p.oldExams?.includes(item.id) || item.id === growId(p, 'sheet') || item.id === growId(p, 'glossary'));
export const activeProjects = (d: Dataset) => (d.projects ?? []).filter((p) => !p.paused);
/** scripts first, then the other documents, then the ones used as its review, summary … */
export const docsOf = (d: Dataset, s: ProjectSession): Item[] => {
  const docs = (s.itemIds ?? []).flatMap((id) => d.items.find((i) => i.id === id) ?? []);
  const rank = (i: Item) => (s.as?.[i.id] === 'script' ? 0 : s.as?.[i.id] ? 2 : 1);
  return s.as ? docs.sort((a, b) => rank(a) - rank(b)) : docs;
};
/** what Claude writes from: the scripts if some are marked, else every document that isn't a text about the lecture itself */
export function sourcesOf(d: Dataset, s: ProjectSession): Item[] {
  const docs = docsOf(d, s).filter(writable);
  const scripts = docs.filter((i) => s.as?.[i.id] === 'script');
  const plain = docs.filter((i) => !s.as?.[i.id]);
  return scripts.length ? scripts : plain.length ? plain : docs;
}
/** the user has an own one of this kind in it, so Claude needn't write it */
export const hasOwn = (d: Dataset, s: ProjectSession, make: ProjectMake | MadeKind) => !!s.as && docsOf(d, s).some((i) => s.as![i.id] === make);
/** the categories a document can have in a part of this project: the script, and every text of this kind of project */
export const rolesOf = (p: Project, s: ProjectSession | undefined): DocRole[] => (s?.kind !== 'lecture' ? [] : ['script', ...typeOf(p).make.filter((m): m is ProjectMake & MadeKind => makeForm(m) === 'note')]);
/** roles of documents that are still in it */
const keepRoles = (as: ProjectSession['as'], itemIds: string[] | undefined): Pick<ProjectSession, 'as'> => {
  if (!as) return {};
  const left = Object.entries(as).filter(([i]) => itemIds?.includes(i));
  return { as: left.length ? Object.fromEntries(left) : undefined };
};
/** a document of a lecture is used as its script, review, summary …, or as nothing special (undefined). Claude doesn't write
 *  what is there already, and a text it has not begun with is called off */
export function setRole(d: Dataset, id: string, itemId: string, role: DocRole | undefined, now = Date.now()): Dataset {
  const s = projectOf(d, id)?.sessions.find((x) => x.itemIds?.includes(itemId));
  if (!s || s.as?.[itemId] === role) return d;
  const { [itemId]: _, ...rest } = s.as ?? {};
  const as = role ? { ...rest, [itemId]: role } : rest;
  const w = role && role !== 'script' ? wishId(s.id, role as ProjectMake) : '';
  const off = !!w && !!d.wishes?.some((x) => x.id === w);
  const out = patchSession(d, id, s.id, { as: Object.keys(as).length ? as : undefined, ...(off ? { asked: s.asked?.filter((m) => m !== role) } : {}) }, now);
  return off ? { ...out, wishes: out.wishes?.filter((x) => x.id !== w) } : out;
}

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
export const sessionName = (s: ProjectSession, no?: number, p?: Pick<Project, 'type' | 'school'>) => s.title ?? `${wordsOf(typeOf(p), s.kind).one}${no ? ` ${no}` : ''}`;
/** what a lecture is called in its project */
export interface SessionNames {
  /** the whole name as the project shows it, and what goes on the line below it ('' = nothing) */
  name: string;
  sub: string;
  /** "Lecture 4", or the name it was given */
  label: string;
  topic: string;
}
/** a title that came from a file with a number and a topic ("Chapter 3 Memory.pdf") is no name of its own */
const ownTitle = (s: ProjectSession, docs: Item[], names: string[]) => (s.title && lectureNo(s.title) !== undefined && docs.some((i) => bareName(i.title) === s.title) && topicOf(s.title, names) ? undefined : s.title);
export const projectNames = (p: Pick<Project, 'title' | 'courses'>) => [p.title, ...(p.courses ?? []).map((c) => c.id)];
/** number, topic and name of every session, as the project shows them (Project.naming) */
export function sessionNames(d: Dataset, p: Project, nos = numbers(p, itemNames(d))): Map<string, SessionNames> {
  const t = typeOf(p);
  const how = namingOf(p);
  const own = projectNames(p);
  const rows = p.sessions.map((s) => {
    const docs = s.itemIds?.length ? docsOf(d, s) : [];
    const title = t.single || s.kind === 'event' ? s.title : ownTitle(s, docs, own);
    const plain = t.single || s.kind === 'event' || !!title;
    return { s, label: sessionName({ ...s, title }, nos.get(s.id), p), topic: plain ? '' : (s.topic ?? topicOfDocs(docs, own)) };
  });
  // two lectures about the same thing are told apart by their numbers
  const often = new Map<string, number>();
  for (const r of rows) if (r.topic) often.set(r.topic.toLowerCase(), (often.get(r.topic.toLowerCase()) ?? 0) + 1);
  return new Map(rows.map(({ s, label, topic }) => [s.id, { label, topic, ...joinName(how === 'topic' && often.get(topic.toLowerCase())! > 1 ? 'both' : how, label, topic) }]));
}
/** "Lecture 4, Trees": in the titles of cards and quizzes, where a colon comes before it */
const listName = (n: SessionNames, p: Project) => (n.topic && namingOf(p) !== 'plain' ? `${n.label}, ${n.topic}` : n.label);
/** how the lectures are called, their topics (undefined = the one found in the documents) and new names for files, in one go */
export function setNames(d: Dataset, id: string, x: { naming?: Naming; topics?: Map<string, string | undefined>; files?: Map<string, string> }, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  let out = patchProject(d, id, { naming: (x.naming ?? p.naming) === 'both' ? undefined : (x.naming ?? p.naming), sessions: p.sessions.map((s) => (x.topics?.has(s.id) ? { ...s, topic: x.topics.get(s.id)?.trim() } : s)) }, now);
  if (!x.files?.size) return out;
  const before = sessionNames(out, projectOf(out, id)!);
  out = { ...out, items: out.items.map((i) => (x.files!.has(i.id) ? { ...i, title: x.files!.get(i.id)!, autoTitle: undefined, updatedAt: now } : i)) };
  // a topic that was only in the old file name is kept
  const after = sessionNames(out, projectOf(out, id)!);
  return patchProject(out, id, (q) => ({ sessions: q.sessions.map((s) => (before.get(s.id)!.topic !== after.get(s.id)!.topic ? { ...s, topic: before.get(s.id)!.topic } : s)) }), now);
}
/** files get these names, and their lectures the topic in them (Claude read what they are about: components/ClaudeFiles.tsx) */
export const renameDocs = (d: Dataset, names: Map<string, string>, now = Date.now()): Dataset => ({ ...d, items: d.items.map((i) => (names.get(i.id)?.trim() && names.get(i.id) !== i.title ? { ...i, title: names.get(i.id)!.trim(), autoTitle: undefined, updatedAt: now } : i)) });
/** PDFs in a project whose names don't say what they are about: their first slide is looked at (ProjectHost.tsx) */
export const withoutTopic = (d: Dataset): { item: Item; names: string[] }[] =>
  (d.projects ?? []).flatMap((p) => {
    if (typeOf(p).single || p.finished) return [];
    const ids = new Set(p.sessions.flatMap((s) => (s.kind === 'event' || s.topic !== undefined ? [] : (s.itemIds ?? []))));
    const names = projectNames(p);
    return d.items.filter((i) => ids.has(i.id) && i.kind === 'pdf' && i.fileId && i.heading === undefined && !topicOf(i.title, names)).map((item) => ({ item, names }));
  });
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
  /** as the project shows it, and the line below it (`sessionNames`) */
  name: string;
  sub: string;
  label: string;
  topic: string;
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
  /** what it needs to be done, and what of it is */
  needs: { need: ProjectNeed; ok: boolean }[];
  /** Claude's text about it, when reading it is one of the needs */
  text?: Item;
  textRead: boolean;
  /** when its quiz was taken */
  quizAt?: number;
  /** it should be done by this day (a pace, or a rule about all of it) */
  due?: string;
  /** done = worked through · open = held and not done · empty = held, nothing there to work with (exercises) · soon · off */
  look: 'done' | 'open' | 'empty' | 'soon' | 'off';
  /** what Claude is writing, or could not write */
  wishes: ClaudeWish[];
}

/** the text a unit is learned from, when one was written */
const TEXTS = ['review', 'chapter', 'paper', 'grammar', 'summary'] as const;
const textOf = (l: Lecture | undefined) => {
  const ids = new Set(l && lectureIds(l));
  return TEXTS.flatMap((k) => l?.made.find((i) => i.made!.kind === k && i.made!.from.every((x) => ids.has(x))) ?? [])[0];
};
export const needsOf = (p: Project, s: ProjectSession): ProjectNeed[] => s.needs ?? p.needs ?? typeOf(p).needs;

/** chapters at a pace: session → the day it should be done by */
export function paceDays(p: Project, names?: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  if (!p.pace || p.pace.n <= 0) return out;
  const { n, from } = p.pace;
  inOrder(p.sessions.filter((s) => s.kind === 'lecture' && !s.off && !s.date), names).forEach((s, i) => out.set(s.id, plusDays(from, Math.ceil(((i + 1) * 7) / n) - 1)));
  return out;
}

export function sessionStates(d: Dataset, p: Project, now = Date.now()): SessionState[] {
  const names = itemNames(d);
  const nos = numbers(p, names);
  const pace = paceDays(p, names);
  const called = sessionNames(d, p, nos);
  return inOrder(p.sessions.filter((s) => !s.gone), names).map((s) => {
    const docs = docsOf(d, s);
    const unit = s.kind === 'lecture';
    const lecture = docs.length ? lectureOfDocs(d, docs, s.as) : undefined;
    const cards = lecture && unit ? lectureCards(d, lecture) : [];
    const seen = cards.filter((c) => !isNew(c));
    const read = !!lecture && isRead(lecture);
    const wishes = (d.wishes ?? []).filter((w) => w.project?.sessionId === s.id && w.project.id === p.id);
    const text = unit ? textOf(lecture) : undefined;
    const textRead = !!text?.readAt;
    const quizAt = unit && lecture ? lectureQuizzes(d, lecture).flatMap((z) => lastAttempt(d, z.id)?.at ?? [])[0] : undefined;
    const want = unit ? needsOf(p, s) : [];
    // the exercise of the same number belongs to it
    const sheet = want.includes('exercise') ? p.sessions.find((x) => x.kind === 'exercise' && !x.off && nos.get(x.id) === nos.get(s.id)) : undefined;
    const needs = want.flatMap((need): SessionState['needs'] => {
      if (need === 'read') return [{ need, ok: read }];
      if (need === 'cards') return cards.length ? [{ need, ok: seen.length === cards.length }] : wishes.some((w) => w.cards && !w.error) ? [{ need, ok: false }] : [];
      if (need === 'review') return text ? [{ need, ok: textRead }] : wishes.some((w) => w.write && !w.error) ? [{ need, ok: false }] : [];
      if (need === 'quiz') return lecture && lectureQuizzes(d, lecture).length ? [{ need, ok: !!quizAt }] : wishes.some((w) => w.quiz && !w.error) ? [{ need, ok: false }] : [];
      return sheet ? [{ need, ok: !!sheet.done }] : [];
    });
    const through = unit && !!lecture && needs.length > 0 && needs.every((x) => x.ok);
    const held = isHeld(s, now);
    // an appointment that is over and had nothing to do is done
    const over = s.kind === 'event' && held && !!s.date && (s.tasks ?? []).every((t) => t.done);
    const done = !!s.done || through || over;
    const something = docs.length > 0 || !!s.tasks?.length;
    const no = nos.get(s.id);
    return {
      s, no, ...called.get(s.id)!, docs, lecture, held, read, cards: cards.length, seen: seen.length, needs, text, textRead, done, wishes,
      ...(quizAt ? { quizAt } : {}),
      ...(pace.has(s.id) ? { due: pace.get(s.id) } : {}),
      ...(read ? { readAt: Math.max(0, ...(lecture!.docs.length ? lecture!.docs : docs).map((i) => i.readAt ?? 0)) } : {}),
      ...(seen.length ? { seenAt: Math.max(...seen.map((c) => c.seenAt ?? 0)) } : {}),
      look: s.off ? 'off' : done ? 'done' : !held ? 'soon' : s.kind === 'exercise' && !something && !s.title ? 'empty' : 'open',
    };
  });
}

/** courses: held and not worked through; where a pace is set: its day has passed. A paper still to be read is not behind */
export const isBehind = (x: SessionState, p?: Pick<Project, 'type' | 'school'>, today = todayKey()) =>
  x.look === 'open' && x.s.kind === 'lecture' && (x.due ? x.due < today : typeOf(p).id === 'course' || !!x.s.date);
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
    behind: p.paused ? 0 : sessions.filter((x) => isBehind(x, p, todayKey(new Date(now)))).length,
    done: lectures.filter((x) => x.done).length,
    lectures: lectures.length,
    next: sessions.find((x) => x.look === 'soon'),
    writing: w.filter((x) => !x.error).length,
    failed: w.filter((x) => x.error).length,
  };
}
/** how it stands, in a few words: a course can be behind, papers and chapters are counted */
export const standing = (p: Project, s: ProjectState) => {
  const t = typeOf(p);
  if (p.finished) return 'Finished';
  if (p.paused) return 'Paused';
  if (p.catchUp) return `${t.id === 'course' ? 'Catching up' : 'Planned'} until ${dayName(p.catchUp.until)}`;
  if (s.behind) return `${s.behind} behind`;
  if (!s.sessions.some((x) => x.look !== 'off')) return 'Nothing in it yet';
  return t.id === 'course' || p.pace ? 'Up to date' : s.lectures ? `${s.done} of ${s.lectures} ${t.unit.many.toLowerCase()} ${t.done}` : 'Up to date';
};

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
  /** weeks between two of them (unset = every week) */
  every?: number;
  /** its name; unset = by its number */
  title?: string;
  /** what has to be done for each of them */
  tasks?: string[];
}
/** a typed date as sessions: one, or one a week (each with its own copy of the tasks) */
export function ownSessions(o: OwnDate): ProjectSession[] {
  const out: ProjectSession[] = [];
  for (let day = o.date, n = 0; n < 60 && (n === 0 || (o.until && day <= o.until)); day = plusDays(day, 7 * (o.every ?? 1)), n++)
    out.push({
      id: uid('se'), kind: o.kind, date: day, ...(o.time ? { time: o.time } : {}), ...(o.title ? { title: o.title } : {}),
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

/** the day MyCalendar has for it */
const calendarDay = (s: ProjectSession): { date?: string; time?: string } => s.moved ?? { date: s.date, time: s.time };
/** another day, chosen by the user. One that comes from MyCalendar stays there until MyCalendar itself moves it */
export function onDay(s: ProjectSession, date?: string, time?: string): Pick<ProjectSession, 'date' | 'time' | 'moved'> {
  const was = calendarDay(s);
  return { date: date || undefined, time: (date && time) || undefined, moved: s.course && (was.date !== (date || undefined) || was.time !== (time || undefined)) ? { ...(was.date ? { date: was.date } : {}), ...(was.time ? { time: was.time } : {}) } : undefined };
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
    const named = c.kind === 'event' ? { title: c.id } : {};
    const put = (s: ProjectSession, x: CourseDate) => {
      left.delete(s);
      const was = calendarDay(s);
      const same = was.date === x.date && was.time === x.time;
      // moved by the user: that day stays
      if (same && s.kind !== c.kind) next.set(s.id, { ...s, kind: c.kind, ...(c.kind === 'event' && !s.title ? { title: c.id } : {}) });
      else if (!same) next.set(s.id, { ...s, moved: undefined, date: x.date, time: x.time, kind: c.kind, ...(c.kind === 'event' && !s.title ? { title: c.id } : {}) });
    };
    const open: CourseDate[] = [];
    const ids = new Map(mine.map((s) => [s.id, s]));
    for (const x of dates) if (ids.has(x.id)) put(ids.get(x.id)!, x);
    for (const x of dates.filter((y) => !ids.has(y.id))) {
      const same = [...left].find((s) => calendarDay(s).date === x.date && calendarDay(s).time === x.time);
      if (same) put(same, x);
      else open.push(x);
    }
    for (const x of open) {
      // a new date near one that is gone: it was moved
      const moved = [...left].flatMap((s) => { const day = calendarDay(s).date; const far = day && !s.gone ? Math.abs(daysBetween(day, x.date)) : 7; return far <= 6 ? [{ s, far }] : []; }).sort((a, b) => a.far - b.far)[0]?.s;
      if (moved) put(moved, x);
      else if (!sessions.some((s) => s.id === x.id)) fresh.push({ id: x.id, kind: c.kind, date: x.date, ...(x.time ? { time: x.time } : {}), ...named, course: c.id });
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
  !s.course || !calendarDay(s).date ? [] : tasks.filter((t) => t.course === s.course && (t.start !== undefined && calendarDay(s).time ? new Date(`${calendarDay(s).date}T${calendarDay(s).time}:00`).getTime() === t.start : t.date === calendarDay(s).date));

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

/** a task that comes from a rule */
export const setRuled = (d: Dataset, id: string, s: ProjectSession, rule: string, on: boolean, now = Date.now()): Dataset => {
  const { [rule]: _, ...rest } = s.ruled ?? {};
  return patchSession(d, id, s.id, { ruled: on ? { ...rest, [rule]: now } : rest }, now);
};

export const wishId = (sessionId: string, make: ProjectMake | ProjectWhole) => `pj_${sessionId}_${make}`;

/** what Claude is told about the project with every text */
export const aboutOf = (p: Project) =>
  [p.level?.trim() && `My level or goal: ${p.level.trim()}`, p.about?.trim() && `About this ${typeOf(p).id === 'course' ? 'course' : 'project'}: ${p.about.trim()}`].filter(Boolean).join('\n\n');
/** the note that grows with every lecture (look-up sheet, glossary), the same on every device */
export const growId = (p: Project, kind: 'sheet' | 'glossary') => `${kind}_${p.id}`;

/** asks Claude for everything of `makes` this lecture was not asked for yet */
export function askFor(d: Dataset, id: string, sessionId: string, makes?: ProjectMake[], now = Date.now()): Dataset {
  const p = projectOf(d, id);
  const s = p?.sessions.find((x) => x.id === sessionId);
  if (!p || !s || s.kind !== 'lecture') return d;
  const itemIds = sourcesOf(d, s).map((i) => i.id);
  const todo = (makes ?? p.make.filter((m) => !hasOwn(d, s, m))).filter((m) => !s.asked?.includes(m));
  const grow = makes ? [] : (p.keep ?? []).filter((m) => !s.asked?.includes(m));
  if (!itemIds.length || (!todo.length && !grow.length)) return d;
  const name = listName(sessionNames(d, p).get(s.id)!, p);
  const extra = aboutOf(p);
  const title = `${p.title}: ${name}`;
  const wish = (make: ProjectMake): ClaudeWish => {
    const base = { id: wishId(s.id, make), at: now, project: { id: p.id, sessionId: s.id, make } };
    const style = promptOf(p, make).text;
    const form = makeForm(make);
    if (form === 'cards') return { ...base, cards: { title: make === 'vocab' && p.make.includes('cards') ? `${title}, words` : title, itemIds, extra, style, group: p.title.replace(/[/›>]/g, ' ') } };
    if (form === 'quiz') {
      const wanted = make === 'practice' ? `${title}, practice` : title;
      return { ...base, quiz: { title: wanted, itemIds, count: 10, language: '', extra, style, wanted } };
    }
    return { ...base, write: { kind: make as MadeKind, itemIds, title: `${MADE_NAME[make as MadeKind]}: ${name}`, language: '', extra: [style, extra].filter(Boolean).join('\n\n'), count: 5 } };
  };
  const growing = (kind: 'sheet' | 'glossary'): ClaudeWish => ({
    id: wishId(s.id, kind), at: now, project: { id: p.id, sessionId: s.id, make: kind },
    write: { kind, itemIds, title: `${MADE_NAME[kind]}: ${name}`, language: '', extra: [promptOf(p, kind).text, extra].filter(Boolean).join('\n\n'), replace: growId(p, kind), grow: true },
  });
  const fresh = [...todo.map(wish), ...grow.map(growing)].filter((w) => !d.wishes?.some((x) => x.id === w.id));
  const next = patchSession(d, id, sessionId, { asked: [...(s.asked ?? []), ...todo, ...grow] }, now);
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
/** a lecture goes, its documents stay in the Library; a date from MyCalendar would be back at once, so it is kept and shown nowhere */
export const removeSession = (d: Dataset, id: string, s: ProjectSession): Dataset =>
  patchProject(
    { ...d, wishes: d.wishes?.filter((w) => w.project?.sessionId !== s.id) },
    id,
    (p) => ({ sessions: s.course ? p.sessions.map((x) => (x.id === s.id ? { ...x, off: true, gone: true, itemIds: undefined, as: undefined } : x)) : p.sessions.filter((x) => x.id !== s.id), ...(s.itemIds?.length ? { skip: [...new Set([...(p.skip ?? []), ...s.itemIds])] } : {}) }),
  );
/** what was changed on a draft of a project that exists (moved, cancelled, deleted and new appointments), on the project as it is now */
export function carrySessions(d: Dataset, id: string, before: Project, after: Project, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  const was = new Map(before.sessions.map((s) => [s.id, s]));
  const is = new Map(after.sessions.map((s) => [s.id, s]));
  const sessions = p.sessions.flatMap((s) => {
    const a = is.get(s.id), b = was.get(s.id);
    // a linked course that goes takes its dates along by itself (editProject)
    if (!a) return b && !b.course ? [] : [s];
    if (a === b) return [s];
    const keys = new Set([...Object.keys(a), ...Object.keys(b ?? {})]) as Set<keyof ProjectSession>;
    return [{ ...s, ...Object.fromEntries([...keys].filter((k) => a[k] !== b?.[k]).map((k) => [k, a[k]])) }];
  });
  const have = new Set(sessions.map((s) => s.id));
  sessions.push(...after.sessions.filter((s) => !have.has(s.id) && !was.has(s.id)));
  const skip = after.skip?.filter((i) => !before.skip?.includes(i)) ?? [];
  const live = new Set(sessions.filter((s) => !s.gone).map((s) => s.id));
  const wishes = d.wishes?.filter((w) => !(w.project?.id === id && w.project.sessionId && was.has(w.project.sessionId) && !live.has(w.project.sessionId)));
  return patchProject(wishes?.length === d.wishes?.length ? d : { ...d, wishes }, id, { sessions, ...(skip.length ? { skip: [...new Set([...(p.skip ?? []), ...skip])] } : {}) }, now);
}
/** the dates of MyCalendar that were deleted here come back, without their documents */
export const bringBack = (d: Dataset, id: string, now = Date.now(), only?: string[]): Dataset => patchProject(d, id, (p) => ({ sessions: p.sessions.map((s) => (s.gone && (!only || only.includes(s.id)) ? { ...s, gone: undefined, off: undefined } : s)) }), now);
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
export const unasked = (d: Dataset, p: Project) => p.sessions.filter((s) => s.kind === 'lecture' && !s.off && docsOf(d, s).some(writable)).reduce((n, s) => n + p.make.filter((m) => !s.asked?.includes(m) && !hasOwn(d, s, m)).length, 0);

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
export function addDocs(d: Dataset, id: string, sessionId: string, itemIds: string[], now = Date.now(), write = true, group?: string): Dataset {
  const p = projectOf(d, id);
  if (!p || !itemIds.length) return d;
  const take = new Set(itemIds);
  let sessions = p.sessions.map((s) => (s.id !== sessionId && s.itemIds?.some((i) => take.has(i)) ? { ...s, itemIds: s.itemIds.filter((i) => !take.has(i)), ...keepRoles(s.as, s.itemIds.filter((i) => !take.has(i))) } : s));
  let to = sessionId;
  if (!sessions.some((s) => s.id === to)) {
    to = `se_${itemIds[0]}`;
    const title = d.items.find((i) => i.id === itemIds[0])?.title ?? '';
    const t = typeOf(p);
    // a lecture with a number is called by it; everything else keeps its own name
    sessions = [...sessions, { id: to, kind: kindIn(p, title, d.items.find((i) => i.id === itemIds[0])?.kind), itemIds: [], ...(t.single || lectureNo(title) === undefined ? { title: bareName(title) } : {}), ...(group && t.single ? { group } : {}) }];
  }
  sessions = sessions.map((s) => (s.id === to ? { ...s, off: undefined, gone: undefined, itemIds: [...new Set([...(s.itemIds ?? []), ...itemIds])] } : s));
  const exams = p.oldExams?.filter((i) => !take.has(i));
  const out = patchProject(d, id, { sessions, ...(p.oldExams ? { oldExams: exams!.length ? exams : undefined } : {}), ...(p.skip ? { skip: p.skip.filter((i) => !take.has(i)) } : {}) }, now);
  return write && p.auto && !p.paused ? askFor(out, id, to, undefined, now) : out;
}

const OLD_EXAM = /old exam|past exam|mock exam|altklausur|probeklausur|klausur|\bexam\s*(ws|ss|20\d\d)|(20\d\d|ws|ss)\s*exam\b/i;
/** "Exam1", "Exam 2_solutions": nothing else in the name */
const EXAM_FILE = /^((mid[\s_-]?term|final)[\s_-]*)?exam[\s_-]*\d*[\s_-]*((with|and|mit)[\s_-]*)?(solutions?|answers?|lösung(en)?|loesung(en)?)?(\.\w+)?$/i;
/** an exam of earlier years: a model for practice exams, no lecture */
export const isOldExam = (p: Pick<Project, 'type' | 'school'>, title: string) => typeOf(p).whole.includes('mock') && (OLD_EXAM.test(title) || EXAM_FILE.test(title.trim()));
/** files become old exams. They are in `skip` too: versions of the app that don't know old exams (an iPad not updated yet) would
 *  otherwise take them for files without a place and put them into lectures again */
export const asOldExams = (p: Project, ids: string[]): Pick<Project, 'oldExams' | 'skip'> => ({ oldExams: [...new Set([...(p.oldExams ?? []), ...ids])], skip: [...new Set([...(p.skip ?? []), ...(p.oldExams ?? []), ...ids])] });

/** which lecture each document belongs to: by the number in its name, else the empty ones that were held, in order; '' = none fits */
export function placeDocs(p: Project, docs: { id: string; title: string; kind?: Item['kind'] }[], names?: Map<string, string>, now = Date.now()): Map<string, string> {
  const nos = numbers(p, names);
  const out = new Map<string, string>();
  // every paper is one of its own
  if (typeOf(p).single) return new Map(docs.map((i) => [i.id, '']));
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
    if (isOldExam(p, i.title)) {
      d = patchProject(d, id, asOldExams(p, [i.id]), now);
      continue;
    }
    const session = placeDocs(p, [i], itemNames(d), now).get(i.id) ?? '';
    d = addDocs(d, id, session, [i.id], now, false);
    to.set(i.id, projectOf(d, id)!.sessions.find((s) => s.itemIds?.includes(i.id))!.id);
  }
  const p = projectOf(d, id);
  // asked for once all of a lecture's documents are there
  if (write && p?.auto && !p.paused) for (const s of new Set(to.values())) d = askFor(d, id, s, undefined, now);
  return d;
}
/** documents that a project has already, in a lecture or as an old exam */
const taken = (d: Dataset) => new Set((d.projects ?? []).flatMap((p) => [...p.sessions.flatMap((s) => s.itemIds ?? []), ...(p.oldExams ?? [])]));
/** documents in the project's folder that no lecture has yet */
export function looseDocs(d: Dataset, folderId: string): Item[] {
  const inside = folderTree(d, folderId);
  const known = taken(d);
  return d.items.filter((i) => i.folderId && inside.has(i.folderId) && i.space !== 'pages' && !i.made && !known.has(i.id) && ['pdf', 'note', 'notebook'].includes(i.kind));
}

/** keeps projects in step, on every device: their card sets are on the path of their folder (`placeCards`), uni tasks are linked to their session and ticked once it is worked through, and old
 *  exams stay out of the lectures. New documents in a project's folder are "Not sorted" until the user sorts them. Gives the same
 *  dataset when there is nothing to do */
export function settle(d0: Dataset, now = Date.now()): Dataset {
  let d = d0;
  for (const p00 of d0.projects ?? []) {
    d = examsApart(d, p00, now);
    d = placeCards(d, projectOf(d, p00.id)!, false, now).d;
    const p0 = projectOf(d, p00.id)!;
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

/** an old exam that an older version of the app put into a lecture as well (`asOldExams`) leaves it again; what Claude should
 *  have written about it is not */
function examsApart(d: Dataset, p: Project, now: number): Dataset {
  const exams = new Set(p.oldExams);
  const twice = p.sessions.filter((s) => s.itemIds?.some((i) => exams.has(i)));
  if (!twice.length && p.oldExams?.every((i) => p.skip?.includes(i)) !== false) return d;
  const out = patchProject(twice.length ? takeOut(d, p.id, exams, now).d : d, p.id, asOldExams(p, []), now);
  const empty = new Set(twice.filter((s) => s.itemIds!.every((i) => exams.has(i))).map((s) => s.id));
  return empty.size && out.wishes?.some((w) => empty.has(w.project?.sessionId ?? '')) ? { ...out, wishes: out.wishes.filter((w) => !empty.has(w.project?.sessionId ?? '')) } : out;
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

/** the parts of a project that are set as they are */
type Plain = Partial<Pick<Project, 'type' | 'school' | 'keep' | 'prompts' | 'needs' | 'rules' | 'admission' | 'goals' | 'level' | 'words' | 'pace' | 'groups' | 'oldExams' | 'skip'>>;
const PLAIN = ['type', 'school', 'keep', 'prompts', 'needs', 'rules', 'admission', 'goals', 'level', 'words', 'pace', 'groups'] as const;
const isEmpty = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length);
export interface NewProject extends Plain {
  title: string;
  color: string;
  /** an existing Library folder, else one is made: with the project's name or this one, in the Library or in a folder */
  folderId?: string;
  folder?: { name: string; parentId: string | null };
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
  /** all exams to come; `exam` = just one */
  exams?: { id?: string; title: string; date: string; eventId?: string }[];
  exam?: { title: string; date: string; eventId?: string };
  catchUp?: string;
  /** how it is spread: order, own timeline */
  plan?: Partial<CatchUpPlan>;
  /** the sessions as they were arranged by hand (else from `courses` and `own`) */
  sessions?: ProjectSession[];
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
    folders = [...folders, { id: folderId, name: (o.folder?.name.trim() || o.title).replace(/\//g, '-'), parentId: o.folder?.parentId && folders.some((f) => f.id === o.folder!.parentId) ? o.folder.parentId : null, color: o.color, createdAt: now }];
  }
  const p: Project = {
    id, title: o.title, color: o.color, folderId, make: o.make, auto: o.auto, createdAt: now, updatedAt: now,
    ...(o.courses?.length ? { courses: o.courses } : {}),
    sessions: o.sessions ?? startSessions(o, now),
    ...Object.fromEntries([...PLAIN, 'oldExams' as const, 'skip' as const].filter((k) => !isEmpty(o[k])).map((k) => [k, o[k]])),
    ...(o.reviewPrompt?.trim() ? { reviewPrompt: o.reviewPrompt.trim() } : {}),
    ...(o.cardsPrompt?.trim() ? { cardsPrompt: o.cardsPrompt.trim() } : {}),
    ...(o.quizPrompt?.trim() ? { quizPrompt: o.quizPrompt.trim() } : {}),
    ...(o.about?.trim() ? { about: o.about.trim() } : {}),
    ...(o.catchUp ? { catchUp: { ...o.plan, until: o.catchUp, from: todayKey(new Date(now)) } } : {}),
    ...(o.restDays?.length ? { restDays: o.restDays } : {}),
  };
  return { data: { ...d, folders, projects: [...(d.projects ?? []), p], ...(o.exam || o.exams?.length ? { exams: withExams(d, id, folderId, o, now) } : {}) }, id };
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
    // what isn't named stays as it was
    ...Object.fromEntries(PLAIN.filter((k) => k in o).map((k) => [k, isEmpty(o[k]) ? undefined : o[k]])),
    catchUp: o.catchUp ? (p.catchUp?.until === o.catchUp && !o.plan ? p.catchUp : { ...o.plan, until: o.catchUp, from: p.catchUp?.until === o.catchUp ? p.catchUp.from : todayKey(new Date(now)) }) : undefined,
    sessions: [...kept, ...(o.own ?? []).flatMap(ownSessions)], updatedAt: now,
  };
  next.sessions = followDates(next, o.calendar ?? [], now);
  return { ...d, projects: d.projects!.map((x) => (x.id === id ? next : x)), exams: withExams(d, id, next.folderId, o, now) };
}
/** the project's exams to come are exactly these; those that are over stay */
/** an exam of MyCalendar can be chosen for this project unless another one has it. One that only has an exam plan left (its
 *  project was deleted) can: the plan then belongs to the new project (`withExams`) */
export const examIsFree = (d: Dataset, projectId: string, eventId: string): boolean => !d.exams?.some((x) => x.eventId === eventId && x.projectId && x.projectId !== projectId && projectOf(d, x.projectId));
function withExams(d: Dataset, id: string, folderId: string, o: NewProject, now: number): Exam[] | undefined {
  const wanted = o.exams ?? (o.exam ? [o.exam] : []);
  const left = (d.exams ?? []).filter((x) => x.projectId === id && x.date >= todayKey(new Date(now)));
  if (!wanted.length && !left.length) return d.exams;
  const gone = new Set(left);
  const next = new Map<Exam, Exam>();
  const fresh: Exam[] = [];
  const free = () => left.filter((x) => gone.has(x));
  for (const w of wanted) {
    const wid = 'id' in w ? w.id : undefined;
    const old = free().find((x) => x.id === wid) ?? (wid ? undefined : (free().find((x) => w.eventId && x.eventId === w.eventId) ?? (wanted.length === 1 ? free()[0] : undefined)));
    if (old) gone.delete(old);
    // a plan without a project for the same appointment is taken over, with what it covers
    const lone = old || !w.eventId ? undefined : d.exams?.find((x) => x.eventId === w.eventId && !next.has(x) && !(x.projectId && projectOf(d, x.projectId)));
    if (lone) {
      next.set(lone, { ...lone, title: w.title, date: w.date, projectId: id, folderIds: [...new Set([...lone.folderIds, folderId])], restDays: o.restDays?.length ? o.restDays : lone.restDays, updatedAt: now });
      continue;
    }
    const x: Exam = { ...(old ?? { id: uid('x'), folderIds: [folderId], projectId: id, createdAt: now }), title: w.title, date: w.date, eventId: w.eventId, restDays: o.restDays?.length ? o.restDays : undefined, updatedAt: now };
    if (old) next.set(old, x);
    else fresh.push(x);
  }
  return [...(d.exams ?? []).filter((x) => !gone.has(x)).map((x) => next.get(x) ?? x), ...fresh];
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
/** the next day it all leads to: an exam, or a deadline */
export function goalOf(d: Dataset, p: Project, now = Date.now()): { title: string; date: string; examId?: string } | undefined {
  const today = todayKey(new Date(now));
  return [...(d.exams ?? []).filter((x) => x.projectId === p.id).map((x) => ({ title: x.title, date: x.date, examId: x.id })), ...(p.goals ?? [])].filter((x) => x.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
}
export const projectQuizzes = (d: Dataset, x: SessionState) => (x.lecture ? lectureQuizzes(d, x.lecture).filter((z) => z.questions.length) : []);

/** MyCalendar's open uni tasks that no session has taken */
export function unlinkedTasks(d: Dataset): UniTaskRef[] {
  if (d.settings.calendarLink === false || d.settings.calendarUni === false) return [];
  const taken = new Set((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s) => s.uniTasks?.map((l) => l.id) ?? [])));
  return (d.uniTasks ?? []).filter((t) => !taken.has(t.id));
}

/* ------------------------------------------------------------------ where the files belong */

/** a place for files: a lecture or exercise, a theme of papers, or one of the two below */
export interface Bucket {
  id: string;
  title: string;
  sub: string;
  /** a numbered lecture: what it is about, and if that was typed in */
  topic?: string;
  typed?: boolean;
  docs: Item[];
  /** it can get another name / go (its files are then not sorted) */
  own: boolean;
  /** cancelled; its files can still be moved away */
  off?: boolean;
}
export const UNSORTED = '#none';
export const OLD_EXAMS = '#exams';
const OWN_PARTS = '#own';
const THEME = '#g:';

/** in its folder, and in no lecture */
export const unsorted = (d: Dataset, p: Project): Item[] => {
  const known = taken(d);
  const inside = folderTree(d, p.folderId);
  return d.items.filter((i) => i.folderId && inside.has(i.folderId) && i.space !== 'pages' && !i.made && !known.has(i.id) && ['pdf', 'note', 'notebook'].includes(i.kind));
};
export const eventBucket = (d: Dataset, s: ProjectSession): Bucket => ({ id: s.id, title: s.title ?? 'Appointment', sub: [s.date && weekdayName(s.date), s.off && 'cancelled'].filter(Boolean).join(', '), docs: docsOf(d, s), own: false, ...(s.off ? { off: true } : {}) });
export function buckets(d: Dataset, p: Project): Bucket[] {
  const t = typeOf(p);
  const names = itemNames(d);
  const nos = numbers(p, names);
  const called = sessionNames(d, p, nos);
  const rows: Bucket[] = [];
  const list = inOrder(p.sessions.filter((s) => s.kind !== 'event' && !s.gone), names);
  if (t.single) {
    const units = list.filter((s) => s.kind === 'lecture');
    const themes = [...new Set([...(p.groups ?? []), ...units.flatMap((s) => s.group ?? [])])];
    for (const g of themes) rows.push({ id: THEME + g, title: g, sub: '', docs: units.filter((s) => s.group === g).flatMap((s) => docsOf(d, s)), own: true });
    const rest = units.filter((s) => !s.group).flatMap((s) => docsOf(d, s));
    if (rest.length || !themes.length) rows.unshift({ id: THEME, title: themes.length ? 'Without a theme' : t.unit.many, sub: '', docs: rest, own: false });
    rows.push({ id: OWN_PARTS, title: t.second.many, sub: '', docs: list.filter((s) => s.kind === 'exercise').flatMap((s) => docsOf(d, s)), own: false });
  } else
    for (const kind of ['lecture', 'exercise'] as const)
      for (const s of list.filter((x) => x.kind === kind)) rows.push({ id: s.id, title: called.get(s.id)!.label, ...(called.get(s.id)!.label === s.title ? {} : { topic: called.get(s.id)!.topic, typed: s.topic !== undefined }), sub: [s.date && weekdayName(s.date), s.off && 'cancelled'].filter(Boolean).join(', '), docs: docsOf(d, s), own: true, ...(s.off ? { off: true } : {}) });
  // other appointments only when something is in them
  for (const s of inOrder(p.sessions.filter((x) => x.kind === 'event' && !x.gone && docsOf(d, x).length), names)) rows.push(eventBucket(d, s));
  if (t.whole.includes('mock')) rows.push({ id: OLD_EXAMS, title: 'Old exams', sub: 'Models for practice exams', docs: (p.oldExams ?? []).flatMap((i) => d.items.find((x) => x.id === i) ?? []), own: false });
  return rows;
}
/** which place a file is in */
export const bucketOf = (d: Dataset, p: Project, itemId: string) => buckets(d, p).find((b) => b.docs.some((i) => i.id === itemId))?.id ?? UNSORTED;

/** a lecture that only existed for a file that left it again */
const hollow = (s: ProjectSession) => !s.itemIds?.length && !s.date && !s.course && !s.tasks?.length && !s.done && s.id.startsWith('se_');
/** takes files out of every lecture; what was written from them is theirs and moves with them */
function takeOut(d: Dataset, id: string, ids: Set<string>, now: number): { d: Dataset; asked: ProjectSession['asked'] } {
  const asked = new Set<ProjectMake | ProjectWhole>();
  const out = patchProject(d, id, (p) => ({
    oldExams: p.oldExams?.filter((i) => !ids.has(i)),
    sessions: p.sessions.flatMap((s) => {
      if (!s.itemIds?.some((i) => ids.has(i))) return [s];
      const itemIds = s.itemIds.filter((i) => !ids.has(i));
      if (!itemIds.length) s.asked?.forEach((m) => asked.add(m));
      const next = { ...s, itemIds, ...keepRoles(s.as, itemIds), ...(itemIds.length ? {} : { asked: undefined }) };
      return hollow(next) ? [] : [next];
    }),
  }), now);
  return { d: out, asked: [...asked] };
}
/** files go to another place. Nothing is written again: their cards, quizzes and texts come along */
export function moveDocs(d0: Dataset, id: string, itemIds: string[], to: string, now = Date.now()): Dataset {
  const p0 = projectOf(d0, id);
  const ids = itemIds.filter((i) => p0 && bucketOf(d0, p0, i) !== to);
  if (!p0 || !ids.length) return d0;
  if (to.startsWith(THEME) || to === OWN_PARTS) {
    // a paper stays the same unit, only its theme changes
    const group = to === OWN_PARTS ? undefined : to.slice(THEME.length) || undefined;
    const kind = to === OWN_PARTS ? 'exercise' : 'lecture';
    let d = d0;
    for (const i of ids) if (!projectOf(d, id)!.sessions.some((s) => s.itemIds?.includes(i))) d = addDocs(d, id, '', [i], now, false);
    return patchProject(d, id, (p) => ({ sessions: p.sessions.map((s) => (s.itemIds?.some((i) => ids.includes(i)) ? { ...s, kind, group } : s)), ...(group && !p.groups?.includes(group) ? { groups: [...(p.groups ?? []), group] } : {}) }), now);
  }
  const set = new Set(ids);
  const { d, asked } = takeOut(d0, id, set, now);
  if (to === UNSORTED) return patchProject(d, id, (p) => ({ skip: [...new Set([...(p.skip ?? []), ...ids])] }), now);
  if (to === OLD_EXAMS) return patchProject(d, id, (p) => asOldExams(p, ids), now);
  let out = addDocs(d, id, to, ids, now, false);
  // a cancelled one stays cancelled
  if (p0.sessions.some((x) => x.id === to && x.off)) out = patchSession(out, id, to, { off: true }, now);
  const s = projectOf(out, id)!.sessions.find((x) => x.itemIds?.includes(ids[0]))!;
  return asked?.length ? patchSession(out, id, s.id, { asked: [...new Set([...(s.asked ?? []), ...asked])] }, now) : out;
}
/** a file is dropped on a category of a part: it goes there first if it is somewhere else */
export function placeAs(d: Dataset, id: string, itemId: string, to: string, role: DocRole | undefined, now = Date.now()): Dataset {
  return setRole(moveDocs(d, id, [itemId], to, now), id, itemId, role, now);
}
/**
 * Files nobody has sorted yet, sorted by their names: a number leads to that lecture (a new one if there is none), a topic to the
 * lecture about it, "exam 2024" to the old exams. What says nothing stays where it is. `changes` = put somewhere else by the user.
 * With `write`, Claude gets to work on the lectures as if the files had just been added.
 */
export function sortByName(d0: Dataset, id: string, itemIds: string[], changes: Map<string, string> = new Map(), write = false, now = Date.now()): Dataset {
  const p0 = projectOf(d0, id);
  if (!p0) return d0;
  const own = projectNames(p0);
  const about = new Map([...sessionNames(d0, p0)].flatMap(([s, n]) => (n.topic ? [[n.topic.toLowerCase(), s] as const] : [])));
  let d = d0;
  const named: string[] = [];
  for (const i of itemIds) {
    const item = d0.items.find((x) => x.id === i);
    if (!item || changes.has(i)) continue;
    const at = about.get(topicOf(item.title, own).toLowerCase());
    if (typeOf(p0).single || isOldExam(p0, item.title) || lectureNo(item.title) !== undefined) named.push(i);
    else if (at) d = moveDocs(d, id, [i], at, now);
  }
  d = placeAll(patchProject(d, id, (p) => ({ skip: p.skip?.filter((i) => !named.includes(i)) }), now), id, named, now, false);
  for (const [i, to] of changes) if (itemIds.includes(i)) d = moveDocs(d, id, [i], to, now);
  const p = projectOf(d, id)!;
  if (write && p.auto && !p.paused) for (const s of p.sessions) if (s.itemIds?.some((i) => itemIds.includes(i))) d = askFor(d, id, s.id, undefined, now);
  return d;
}
/** a new place with a name; `itemId` = this file starts it */
export function addSection(d: Dataset, id: string, title: string, kind: 'lecture' | 'exercise' = 'lecture', now = Date.now(), newId = uid('sec')): { data: Dataset; id: string } {
  const p = projectOf(d, id);
  if (!p) return { data: d, id: '' };
  const name = title.trim() || `New ${typeOf(p).unit.one.toLowerCase()}`;
  if (typeOf(p).single) return { data: patchProject(d, id, { groups: [...new Set([...(p.groups ?? []), name])] }, now), id: THEME + name };
  return { data: patchProject(d, id, { sessions: [...p.sessions, { id: newId, kind, title: name }] }, now), id: newId };
}
export function renameSection(d: Dataset, id: string, bucket: string, title: string, now = Date.now()): Dataset {
  const name = title.trim();
  if (bucket.startsWith(THEME)) {
    const old = bucket.slice(THEME.length);
    return !name || !old ? d : patchProject(d, id, (p) => ({ groups: [...new Set((p.groups ?? [old]).map((g) => (g === old ? name : g)))], sessions: p.sessions.map((s) => (s.group === old ? { ...s, group: name } : s)) }), now);
  }
  // no name: called by its number again
  return patchSession(d, id, bucket, { title: name || undefined }, now);
}
/** the place goes, its files stay in the folder */
export function removeSection(d: Dataset, id: string, bucket: string, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  if (bucket.startsWith(THEME)) {
    const old = bucket.slice(THEME.length);
    return patchProject(d, id, { groups: p.groups?.filter((g) => g !== old), sessions: p.sessions.map((s) => (s.group === old ? { ...s, group: undefined } : s)) }, now);
  }
  const s = p.sessions.find((x) => x.id === bucket);
  return s ? removeSession(d, id, s) : d;
}

/** the appointments that belong together: one course of MyCalendar, else the same kind and name at the same weekday and time */
export function seriesOf(p: Project, s: ProjectSession): ProjectSession[] {
  const same = (x: ProjectSession) => (s.course ? x.course === s.course : !x.course && x.kind === s.kind && x.time === s.time && (s.kind !== 'event' || x.title === s.title) && weekday(x.date!) === weekday(s.date!));
  return s.date ? inOrder(p.sessions.filter((x) => x.date && !x.gone && same(x))) : [];
}
const weekday = (day: string) => new Date(`${day}T12:00:00`).getDay();
/** the dates of its series in the weeks between: gone when only every second week counts, seen from this one */
export const otherWeeks = (p: Project, s: ProjectSession): ProjectSession[] => seriesOf(p, s).filter((x) => Math.abs(Math.round(daysBetween(calendarDay(s).date ?? s.date!, calendarDay(x).date ?? x.date!) / 7)) % 2 === 1);
/** a weekly series that is really every second week: the weeks between go. Files that lay at a date by their number ("Sheet 3") go
 *  to the date that has this number now, the others of a deleted date are not sorted */
export function everySecondWeek(d0: Dataset, id: string, sessionId: string, now = Date.now()): Dataset {
  const p0 = projectOf(d0, id);
  const s0 = p0?.sessions.find((x) => x.id === sessionId);
  if (!p0 || !s0?.date) return d0;
  const names = itemNames(d0);
  const was = numbers(p0, names);
  const mine = seriesOf(p0, s0);
  const byNo = mine.flatMap((s) => (s.itemIds ?? []).flatMap((i) => { const no = lectureNo(names.get(i) ?? ''); return no !== undefined && no === was.get(s.id) ? [{ i, no }] : []; }));
  let d = d0;
  for (const s of otherWeeks(p0, s0)) d = removeSession(d, id, projectOf(d, id)!.sessions.find((x) => x.id === s.id)!);
  const nos = numbers(projectOf(d, id)!, names);
  const left = new Set(mine.map((s) => s.id));
  for (const { i, no } of byNo) {
    const to = projectOf(d, id)!.sessions.find((s) => left.has(s.id) && !s.off && nos.get(s.id) === no);
    d = moveDocs(d, id, [i], to?.id ?? UNSORTED, now);
  }
  return d;
}
