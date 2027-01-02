/*
 * What to do on which day for the study projects (lib/projects.ts): every open step of a project (add the slides, read,
 * see the cards once, take the quiz, solve the sheet, a task) spread over the days that are left.
 *   catch-up mode   everything up to the chosen day, in equal portions
 *                   in one of four orders, or on an own timeline (CatchUpPlan.bars: when lectures, exercises and cards
 *                   are worked on, and who gets how much of a day on which they overlap)
 *                   What counts is the appointment: one that is over and has no files yet is planned like the others
 *                   Lectures still to come until then are in it, from their day on, with the cards and the quiz they will get
 *                   An exercise waits for the lectures before it (`waitsFor`), so no sheet comes before its content
 *                   Reading a lecture and solving a sheet are big steps (`isBig`): one a day as long as the days allow it
 *   otherwise       about 45 minutes a day per project, the oldest lecture first
 * Only what a lecture needs to be done is planned (Project.needs, its own needs), besides exercises and tasks: a review that isn't
 * needed has no step. Rules (Project.rules) give steps a day they are due: "read the slides 2 days after the lecture".
 * The plan is the same from the day the project is made to the day every file is there: a needed card set, quiz or text has its step before
 * it exists, and the days are filled by fixed sizes (`LOAD`), not by how long a file turns out to be.
 * Nothing of it is stored: it is worked out from what is open now, so a missed day spreads over the rest, unless the user put what it
 * left open on top of a day (Project.onTop, lib/projectLeft.ts): those steps stand there first and the rest is planned without them. What was done
 * today still counts towards today, so the list doesn't refill while you work. Pure (tests/projectPlan.test.ts).
 */
import type { CatchUpPlan, Dataset, DueRule, Exam, Item, PlanTrack, Project, ProjectNeed, ProjectSession, ProjectTask, QuizSet } from '../types';
import { studyDay, studyDayStart, todayKey } from './ids';
import { lectureOfDocs, setRead, textRole } from './lectures';
import { needNames, typeOf } from './projectTypes';
import { daysBetween, docsOf, needsOf, plusDays, projectOf, projectQuizzes, sessionStates, setRuled, setSessionDone, setTaskDone, unlinkedTasks, activeProjects, type SessionState } from './projects';
import { markReviewed, reviewDay, toReview } from './uniLinks';

export interface Step {
  key: string;
  projectId: string;
  /** upload: a held lecture has no slides yet; text: the review (or summary) written about it */
  kind: 'upload' | 'read' | 'text' | 'cards' | 'quiz' | 'exercise' | 'task';
  title: string;
  /** how long it takes, as far as its file says */
  minutes: number;
  /** how much of a day the plan gives it: the same before and after its file is there, so the days don't move (LOAD) */
  load: number;
  /** needed, but not made yet: the cards, quiz or text aren't there */
  missing?: boolean;
  s: ProjectSession;
  /** the document its lecture page opens with */
  itemId?: string;
  quiz?: QuizSet;
  task?: ProjectTask;
  /** upload: this many lectures in one line (shownSteps) */
  more?: number;
  /** not before this day */
  from?: string;
  /** done before this day begins, or on it */
  due?: string;
  /** exercise: its day is one to hand it in, not just the day it is talked about */
  handIn?: boolean;
  /** it was due on this day, which is over */
  late?: string;
  /** task: the rule it comes from */
  rule?: string;
  /** kind 'text': the note that is read */
  textId?: string;
  /** done (epoch ms) */
  done?: number;
}
export interface PlanDay {
  day: string;
  steps: Step[];
  minutes: number;
  rest: boolean;
}
export interface ProjectPlan {
  project: Project;
  days: PlanDay[];
  /** open steps in all, and their minutes */
  open: number;
  minutes: number;
  /** open steps that have no day yet (without a catch-up day, or when the own timeline has no room for them) */
  later: number;
  /** own timeline: minutes of each track that find no room */
  missing?: Partial<Record<PlanTrack, number>>;
}

/** minutes a day for a project without a catch-up day */
export const DAILY = 45;
/** what a step counts for when the days are filled; a lecture with its cards and quiz fits an ordinary day */
const LOAD = { read: 35, text: 15, cards: 10, quiz: 8 };
const HORIZON = 14;
const pagesOf = (x: SessionState) => x.docs.find((i) => i.kind === 'pdf')?.pages;
const wordsOf = (x: SessionState) => (x.lecture?.docs ?? x.docs).reduce((n, i) => n + (i.kind === 'note' ? (i.content ?? '').split(/\s+/).length : 0), 0);
const between = (n: number, a: number, b: number) => Math.round(Math.min(b, Math.max(a, n)));

export const trackOf = (x: Pick<Step, 'kind' | 's'>): PlanTrack => (x.kind === 'cards' || x.kind === 'quiz' ? 'cards' : x.s.kind === 'exercise' ? 'second' : 'units');
/** the tracks a project's plan can have: those with something in them */
export function tracksOf(d: Dataset, p: Project, now = Date.now(), until = plusDays(todayKey(new Date(now)), 120)): PlanTrack[] {
  const have = new Set(stepsOf(d, { ...p, paused: undefined }, now, until).map(trackOf));
  return (['units', 'second', 'cards'] as const).filter((t) => have.has(t) || (t === 'cards' && (['cards', 'quiz'] as const).some((k) => (p.needs ?? typeOf(p).needs).includes(k))) || t === 'units');
}
/** the day a rule gives something of this session; before the rule was made nothing is due by it */
export const ruleDay = (r: DueRule, s: ProjectSession): string | undefined => {
  if (!s.date || s.off || r.on !== s.kind) return undefined;
  const day = plusDays(s.date, r.days);
  return r.from && day < r.from ? undefined : day;
};

/** every step of a project up to `until`: open ones, and those done since this morning */
export function stepsOf(d: Dataset, p: Project, now: number, until: string): Step[] {
  const today = todayKey(new Date(studyDay(now)));
  const since = studyDayStart(now);
  const t = typeOf(p);
  const out: Step[] = [];
  const add = (x: SessionState, st: Omit<Step, 'projectId' | 's' | 'itemId' | 'load'>) => {
    if (st.done !== undefined && st.done < since) return;
    // a day that has passed is no longer planned for, but it is still said
    const { due, ...rest } = st;
    out.push({ ...rest, ...(due ? (due >= today ? { due } : st.done === undefined ? { late: due } : {}) : {}), load: LOAD[st.kind as keyof typeof LOAD] ?? st.minutes, projectId: p.id, s: x.s, ...(x.docs[0] ? { itemId: x.docs[0].id } : {}) });
  };
  for (const x of sessionStates(d, p, now)) {
    if (x.look === 'off') continue;
    const s = x.s;
    const needs = needsOf(p, s);
    const want = (n: ProjectNeed) => needs.includes(n);
    const byRule = (what: DueRule['what']) => (p.rules ?? []).filter((r) => r.what === what).flatMap((r) => ruleDay(r, s) ?? []).sort()[0];
    // ticked as a whole: its steps are done with it
    const whole = s.done;
    for (const r of p.rules ?? []) {
      const due = r.what === 'task' ? ruleDay(r, s) : undefined;
      if (!due || (due > until && plusDays(due, -6) > until)) continue;
      const from = r.days > 0 && s.date! > today ? s.date : plusDays(due, -6) > today ? plusDays(due, -6) : undefined;
      if (from && from > until) continue;
      add(x, { key: `${s.id}:${r.id}`, kind: 'task', title: `${r.title}, ${x.name}`, rule: r.id, minutes: 15, from, due, done: s.ruled?.[r.id] ?? (s.kind === 'event' ? undefined : whole) });
    }
    if (s.date && s.date > until) continue;
    const from = s.date && s.date > today ? s.date : undefined;
    if (s.kind === 'exercise') {
      const due = s.due ?? byRule('exercise') ?? s.date;
      if (x.docs.length || due || whole || s.title)
        add(x, { key: `${s.id}:ex`, kind: 'exercise', title: t.single ? `Work on ${x.name}` : x.name, minutes: t.single ? 90 : 45, done: whole, ...(s.due || byRule('exercise') ? { handIn: true } : {}), ...(due && (due >= today || s.due || byRule('exercise')) ? { due, from: plusDays(due, -6) > today ? plusDays(due, -6) : undefined } : {}) });
    } else if (s.kind === 'lecture') {
      const due = byRule('read') ?? x.due;
      // at a pace, a chapter comes when its turn is there
      const start = x.due && p.pace ? [plusDays(x.due, 1 - Math.ceil(7 / p.pace.n))].find((y) => y > today) : from;
      if (t.id === 'course' && !x.docs.length && x.held && !whole) add(x, { key: `${s.id}:up`, kind: 'upload', title: `Add the slides of ${x.name}`, minutes: 0 });
      // everything it needs is there from the beginning, with or without a file: what isn't made yet has its place already
      const has = x.docs.length > 0;
      const text = needNames(p).find((n) => n.id === 'review')?.name.replace(/ read$/, '') ?? 'Text';
      if (want('read') || !needs.some((n) => n !== 'exercise')) add(x, { key: `${s.id}:read`, kind: 'read', title: has ? `Read ${x.name}` : x.name, minutes: has ? between((pagesOf(x) ?? wordsOf(x) / 250) * 1.5, 10, 60) : LOAD.read, from: start, due, done: x.read ? (x.readAt ?? 0) : whole });
      if (want('review')) add(x, { key: `${s.id}:text`, kind: 'text', from: start, due: byRule('review'), ...(x.text ? { title: `Read “${x.text.title}”`, minutes: between((x.text.content ?? '').split(/\s+/).length / 200, 5, 40), done: x.text.readAt || whole, textId: x.text.id } : { title: `${text} of ${x.name}`, minutes: LOAD.text, missing: true, done: whole }) });
      if (want('cards')) add(x, { key: `${s.id}:cards`, kind: 'cards', title: `Cards of ${x.name}`, from: start, due: byRule('cards'), ...(x.cards ? { minutes: between(x.cards * 0.5, 3, 40), done: x.seen === x.cards ? (x.seenAt ?? 0) : whole } : { minutes: LOAD.cards, missing: true, done: whole }) });
      if (want('quiz')) {
        const quiz = projectQuizzes(d, x)[0];
        add(x, { key: `${s.id}:quiz`, kind: 'quiz', title: `Quiz on ${x.name}`, from: start, due: byRule('quiz'), ...(quiz ? { quiz, minutes: between(quiz.questions.length * 0.75, 3, 30), done: x.quizAt ?? whole } : { minutes: LOAD.quiz, missing: true, done: whole }) });
      }
    }
    for (const k of s.tasks ?? []) add(x, { key: k.id, kind: 'task', title: k.title, task: k, minutes: 15, from: from ?? undefined, due: k.due, done: k.done ?? whole });
  }
  return out;
}

const learns = (x: Step) => x.s.kind === 'lecture' && (x.kind === 'read' || x.kind === 'text');
const moment = (s: ProjectSession) => `${s.date ?? ''} ${s.time ?? '24:00'}`;
/**
 * What an exercise waits for: reading the lectures held before it. `own` = only those since the exercise before it (or, when there
 * were none in between, the last ones before that): enough where new things come first, and for a sheet with a day to hand it in.
 */
export function waitsFor(x: Step, all: Step[], sessions: ProjectSession[], own: boolean): Step[] {
  if (x.kind !== 'exercise' || !x.s.date) return [];
  const before = all.filter((y) => learns(y) && y.s.date && moment(y.s) < moment(x.s));
  if (!own) return before;
  const live = sessions.filter((s) => s.date && !s.off && moment(s) < moment(x.s));
  const last = live.filter((s) => s.kind === 'lecture').map(moment).sort().pop();
  if (!last) return [];
  const since = live.filter((s) => s.kind === 'exercise' && moment(s) < last).map(moment).sort().pop() ?? '';
  return before.filter((y) => moment(y.s) > since);
}

/** what fills a day: reading a lecture or solving a sheet. Two of them share a day only when there are more of them than days */
export const isBig = (x: Pick<Step, 'kind'>) => x.kind === 'read' || x.kind === 'exercise';

/**
 * How many big steps a day takes at most, and how many it has to take so that the days after it can keep to that.
 * `days` = this day and the ones after it, `here` = big steps the day has already, `waits` = what an exercise waits for.
 * `first` = those that have to come first, because a day they are due needs it.
 */
function bigShare(left: Step[], days: string[], here: number, waits: (x: Step) => Step[]): { most: number; least: number; first: Step[] } {
  const day = days[0];
  const big = left.filter(isBig);
  const now = big.filter((x) => !x.from || x.from <= day);
  // lectures and sheets still to come take a day of their own, from theirs on
  const taken = new Set<string>();
  for (const x of big.filter((y) => y.from && y.from > day).sort((a, b) => a.from!.localeCompare(b.from!))) {
    const k = days.find((y) => y >= x.from! && !taken.has(y));
    if (k) taken.add(k);
  }
  const n = now.length + here;
  const free = Math.max(1, days.length - taken.size);
  let most = Math.ceil(n / free);
  // a sheet to hand in needs its lectures before it
  const until = new Map<Step, string>();
  for (const x of left) {
    if (!x.due) continue;
    const before = waits(x);
    if (before.length && !x.handIn) continue;
    for (const y of [...before, x]) if (now.includes(y) && (until.get(y) ?? '9') > x.due) until.set(y, x.due);
  }
  const first = [...until.keys()].sort((a, b) => until.get(a)!.localeCompare(until.get(b)!) || left.indexOf(a) - left.indexOf(b));
  const slots = (x: Step) => days.slice(1).filter((k) => k < until.get(x)!).length;
  first.forEach((x, i) => (most = Math.max(most, Math.ceil((i + 1 + here) / (slots(x) + 1)))));
  const soon = Math.max(0, ...first.map((x, i) => i + 1 + here - most * slots(x)));
  return { most, least: Math.max(n >= free ? 1 : 0, n - most * (free - 1), soon), first: soon > here ? first : [] };
}

/** the steps in the order the user chose */
export function inPlanOrder(steps: Step[], order: CatchUpPlan['order'], today: string): Step[] {
  if (!order || order === 'together') return steps;
  const rank = (x: Step) => {
    if (order === 'new') return x.s.date && x.s.date >= plusDays(today, -6) ? 0 : 1;
    const second = x.s.kind === 'exercise';
    return (order === 'seq' ? second : !second) ? 1 : 0;
  };
  return [...steps.filter((x) => rank(x) === 0), ...steps.filter((x) => rank(x) === 1)];
}

/** `far`: a project without a catch-up day goes on until this day, as far as its lectures have dates. The first two weeks stay as they
 *  are without it, and the numbers (open, minutes, later) too */
export function projectPlan(d: Dataset, p: Project, now = Date.now(), far?: string): ProjectPlan {
  const today = todayKey(new Date(studyDay(now)));
  const c = p.catchUp;
  const until = c ? (c.until < today ? today : c.until) : plusDays(today, HORIZON - 1);
  const every = p.paused ? [] : inPlanOrder(stepsOf(d, p, now, until), c?.bars ? undefined : c?.order, today);
  // left over from a day before: on top of its day, and no part of what is shared out
  const top = p.onTop && p.onTop.day >= today ? every.filter((x) => p.onTop!.steps.includes(x.key)) : [];
  const all = top.length ? every.filter((x) => !top.includes(x)) : every;
  const open = all.filter((x) => x.done === undefined);
  // without a day to be done by the next days count, and exercises first is the user's choice: then nothing waits
  const free = !c || (!c.bars && c.order === 'rev');
  const own = !!c && !c.bars && c.order === 'new';
  const needs = new Map<Step, Step[]>(free ? [] : open.filter((x) => x.kind === 'exercise').map((x) => [x, waitsFor(x, open, p.sessions, own || !!x.handIn)]));
  const n = Math.max(0, daysBetween(today, until)) + 1;
  const keys = Array.from({ length: n }, (_, i) => plusDays(today, i));
  const rest = (key: string) => !!p.restDays?.includes(new Date(`${key}T12:00:00`).getDay());
  // every day off: the choice makes no sense, so none is
  const study = keys.filter((k) => !rest(k));
  const days = study.length ? study : keys;
  const plan = new Map<string, Step[]>(keys.map((k) => [k, []]));
  const did = all.filter((x) => x.done !== undefined);
  plan.get(today)!.push(...did, ...top.filter((x) => x.done !== undefined));
  (plan.get(p.onTop?.day ?? '') ?? plan.get(today)!).push(...top.filter((x) => x.done === undefined));
  const extra = (x: Step) => top.includes(x);
  const sum = (list: Step[]) => list.reduce((m, x) => m + x.minutes, 0);
  const load = (list: Step[]) => list.reduce((m, x) => m + x.load, 0);
  let left = [...open];
  let missing: ProjectPlan['missing'];
  if (c?.bars) {
    const r = onBars(c, left, did, days, today, needs);
    for (const [day, steps] of r.plan) plan.get(day)!.push(...steps);
    left = r.left;
    missing = {};
    for (const x of left) missing[trackOf(x)] = (missing[trackOf(x)] ?? 0) + x.minutes;
  } else fill(days);
  const later = left.length;
  if (!c && far && far > until && every.length) {
    const have = new Set(every.map((x) => x.key));
    left.push(...inPlanOrder(stepsOf(d, p, now, far), undefined, today).filter((x) => x.done === undefined && !have.has(x.key)));
    const more = Array.from({ length: daysBetween(until, far) }, (_, i) => plusDays(until, i + 1));
    for (const k of more) plan.set(k, []);
    keys.push(...more);
    fill(study.length ? more.filter((k) => !rest(k)) : more);
  }
  function fill(days: string[]) {
    days.forEach((day, i) => {
      const next = days[i + 1];
      const last = i === days.length - 1;
      let used = day === today ? load(did) : 0;
      const quota = c ? (load(left) + used) / (days.length - i) : DAILY;
      const here = plan.get(day)!;
      const take = (x: Step) => (here.push(x), (used += x.load), (left = left.filter((y) => y !== x)));
      // what is due before the next day of studying comes first, and what is late already
      const waits = (x: Step) => (needs.get(x) ?? []).filter((y) => left.includes(y));
      for (const x of [...left]) {
        if (!left.includes(x) || !((x.late && !c) || (x.due && (!next || x.due <= next) && (!x.from || x.from <= day)))) continue;
        const wait = waits(x);
        // a sheet that is handed in brings its lectures along; one that only has its own day comes when they are done
        if (wait.length && !x.handIn && !x.late) continue;
        if (wait.some((y) => y.from && y.from > day)) continue;
        wait.forEach(take);
        take(x);
      }
      if (last && c) {
        [...left].forEach(take);
        return;
      }
      // the big steps the day needs, then the rest in order up to the day's portion
      const ready = (x: Step) => left.includes(x) && (!x.from || x.from <= day) && !waits(x).length;
      let big = here.filter((x) => isBig(x) && !extra(x)).length;
      const share = bigShare(left, days.slice(i), big, waits);
      const at = here.length;
      for (const x of [...share.first, ...left]) {
        // without a day to be done by nothing presses
        if (!c || big >= share.least) break;
        if (isBig(x) && ready(x)) big++, take(x);
      }
      const behind = new Set<ProjectSession>();
      for (const x of [...left]) {
        if (!left.includes(x) || (x.from && x.from > day)) continue;
        // the order of a lecture is kept: its cards don't come before it is read
        if (behind.has(x.s) || waits(x).length || (isBig(x) && big >= share.most)) {
          behind.add(x.s);
          continue;
        }
        // nothing jumps ahead of what didn't fit
        if (used > 0 && used + x.load > quota * 1.2) break;
        if (isBig(x)) big++;
        take(x);
      }
      here.push(...here.splice(at).sort((a, b) => open.indexOf(a) - open.indexOf(b)));
    });
  }
  return {
    project: p,
    days: keys.map((day) => ({ day, steps: plan.get(day)!, minutes: sum(plan.get(day)!.filter((x) => x.done === undefined)), rest: study.length > 0 && rest(day) })),
    open: every.filter((x) => x.done === undefined && x.kind !== 'upload').length,
    minutes: sum(every.filter((x) => x.done === undefined)),
    later,
    ...(missing ? { missing } : {}),
  };
}

/** own timeline: a track's steps only go on the days of its bar. With minutes a day, each track gets its share of them, and what
 *  finds no room is left over; without, a track is spread evenly over its bar. A missed day stays inside the bar */
function onBars(c: CatchUpPlan, open: Step[], did: Step[], days: string[], today: string, needs: Map<Step, Step[]>): { plan: Map<string, Step[]>; left: Step[] } {
  const plan = new Map<string, Step[]>(days.map((k) => [k, []]));
  const queue = new Map<PlanTrack, Step[]>();
  for (const x of open) queue.set(trackOf(x), [...(queue.get(trackOf(x)) ?? []), x]);
  // lectures before the exercises that wait for them
  const order: PlanTrack[] = ['units', 'second', 'cards'];
  for (const t of order) if (queue.has(t)) { const q = queue.get(t)!; queue.delete(t); queue.set(t, q); }
  const bar = (t: PlanTrack) => (c.bars ?? []).filter((b) => b.track === t);
  const on = (t: PlanTrack, day: string) => bar(t).some((b) => b.from <= day && day <= b.to);
  const credit = new Map<PlanTrack, number>();
  // a lecture that is only held after the last day of its bar
  const after = (t: PlanTrack, x: Step) => !!x.from && bar(t).length > 0 && bar(t).every((b) => b.to < x.from!);
  days.forEach((day, i) => {
    const next = days[i + 1];
    const here = plan.get(day)!;
    // what is due doesn't wait for its bar
    const waits = (x: Step) => {
      const q = queue.get('units') ?? [];
      // what finds no room any more doesn't hold anything up
      return (needs.get(x) ?? []).some((y) => q.includes(y) && days.slice(i).some((k) => on('units', k) || after('units', y)));
    };
    for (const [t, q] of queue) {
      const now = q.filter((x) => (!x.from || x.from <= day) && ((x.due && (!next || x.due <= next) && (!!x.handIn || !waits(x))) || after(t, x)));
      here.push(...now);
      queue.set(t, q.filter((x) => !now.includes(x)));
    }
    const ready = (t: PlanTrack) => (queue.get(t) ?? []).filter((x) => (!x.from || x.from <= day) && !waits(x));
    const active = [...queue.keys()].filter((t) => on(t, day) && ready(t).length);
    const share = (t: PlanTrack) => c.shares?.[day]?.[t] ?? 1;
    const whole = active.reduce((m, t) => m + share(t), 0) || 1;
    const at = here.length;
    let big = [...here, ...(day === today ? did : [])].filter(isBig).length;
    const bigOf = (t: PlanTrack, k = day) => (queue.get(t) ?? []).filter((x) => isBig(x) && (!x.from || x.from <= k)).length;
    // the track that has waited longer comes first, as only one big step goes on a day
    for (const t of active.sort((a, b) => (credit.get(b) ?? 0) - (credit.get(a) ?? 0))) {
      const ahead = days.slice(i).filter((k) => on(t, k)).length;
      const done = day === today ? did.filter((x) => trackOf(x) === t).reduce((m, x) => m + x.load, 0) : 0;
      const q = queue.get(t)!;
      const even = (q.reduce((m, x) => m + x.load, 0) + done) / ahead;
      let room = (credit.get(t) ?? 0) + (c.minutes ? (c.minutes * share(t)) / whole : even) - done;
      // days after this one that a big step of this track can go to, when the other track takes its own there
      const later = days.slice(i + 1).filter((k) => on(t, k));
      const others = order.filter((o) => o !== t && o !== 'cards' && later.some((k) => on(o, k))).reduce((m, o) => m + bigOf(o, later[later.length - 1]), 0);
      for (const x of ready(t)) {
        const mine = isBig(x) ? bigOf(t, later[later.length - 1]) : 0;
        if (isBig(x) && big && mine + others <= later.length) break;
        // every day is needed for one
        const must = isBig(x) && !big && !c.minutes && mine + others > later.length;
        // half a step over is fine, the next day then begins with less
        if (!must && x.load && room < x.load / 2 && !(ahead === 1 && !c.minutes)) break;
        here.push(x);
        if (isBig(x)) big++;
        room -= x.load;
        queue.set(t, queue.get(t)!.filter((y) => y !== x));
      }
      credit.set(t, queue.get(t)!.length ? room : 0);
    }
    here.push(...here.splice(at).sort((a, b) => order.indexOf(trackOf(a)) - order.indexOf(trackOf(b))));
    // the last lecture was read on the last day for exercises
    if (!c.minutes && on('second', day) && !days.slice(i + 1).some((k) => on('second', k))) {
      const now = ready('second');
      here.push(...now);
      queue.set('second', (queue.get('second') ?? []).filter((x) => !now.includes(x)));
    }
  });
  return { plan, left: open.filter((x) => [...queue.values()].some((q) => q.includes(x))) };
}

/** a first timeline to change: lectures first, exercises from the middle on, cards along with both */
export function firstBars(tracks: PlanTrack[], from: string, until: string): NonNullable<CatchUpPlan['bars']> {
  const n = Math.max(1, daysBetween(from, until));
  const at = (f: number) => plusDays(from, Math.round(n * f));
  const span: Record<PlanTrack, [number, number]> = { units: [0, tracks.includes('second') ? 0.6 : 0.8], second: [0.45, 1], cards: [0.15, 1] };
  return tracks.map((track) => ({ track, from: at(span[track][0]), to: at(span[track][1]) }));
}

/** the steps as they are shown: what only waits for slides is one line per project */
export function shownSteps(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const x of steps) {
    const same = x.kind === 'upload' ? out.find((y) => y.kind === 'upload' && y.projectId === x.projectId) : undefined;
    if (!same) out.push({ ...x });
    else {
      const n = (same.more ?? 1) + 1;
      Object.assign(same, { more: n, title: `Add the slides of ${n} lectures` });
    }
  }
  return [...out.filter((x) => x.kind !== 'upload'), ...out.filter((x) => x.kind === 'upload')];
}

/** all projects together, day by day (today and the six days after it) */
export function weekPlan(d: Dataset, now = Date.now()): PlanDay[] {
  const today = todayKey(new Date(studyDay(now)));
  const plans = activeProjects(d).map((p) => projectPlan(d, p, now));
  return Array.from({ length: 7 }, (_, i) => {
    const day = plusDays(today, i);
    const mine = plans.flatMap((x) => x.days.find((y) => y.day === day) ?? []);
    return { day, steps: mine.flatMap((x) => x.steps), minutes: mine.reduce((m, x) => m + x.minutes, 0), rest: mine.length > 0 && mine.every((x) => x.rest) };
  });
}

/* ------------------------------------------------------------------ has today been earned (habits) */

/** something was studied today and nothing planned for today is open; `only` = one project. Slides that aren't out yet and
 *  cards that aren't made yet don't stand in the way */
export function todayFinished(d: Dataset, now = Date.now(), only?: string): boolean {
  const steps = activeProjects(d).filter((p) => !only || p.id === only).flatMap((p) => projectPlan(d, p, now).days[0].steps.filter((x) => x.kind !== 'upload' && !x.missing));
  return steps.some((x) => x.done !== undefined) && steps.every((x) => x.done !== undefined);
}

/* ------------------------------------------------------------------ what is due */

export interface DueEntry {
  key: string;
  date: string;
  title: string;
  /** the project's name, or the course */
  of: string;
  projectId?: string;
  /** step: what a project's plan has on that day · file: a document marked for review */
  kind: 'exam' | 'uni' | 'file' | 'step' | 'goal';
  item?: Item;
  step?: Step;
  /** step: the day it has to be finished, when that is another one than its day in the plan */
  by?: string;
  exam?: Exam;
  overdue: boolean;
}
/** the plans of all projects together, each step on its day there, and files marked for review; also MyCalendar's uni tasks, exams and deadlines.
 *  The most urgent first. Slides that are missing stay in the plan only */
export function dueList(d: Dataset, now = Date.now(), days = 21): DueEntry[] {
  const today = todayKey(new Date(now));
  const end = plusDays(today, days);
  const out: DueEntry[] = [];
  const projects = activeProjects(d);
  const marked = new Set(d.items.filter(toReview).map((i) => i.id));
  for (const p of projects) {
    for (const { day, steps } of projectPlan(d, p, now).days) {
      if (day > end) break;
      for (const x of steps) {
        if (x.done !== undefined || x.kind === 'upload') continue;
        // marked by hand as well: it stands there once, as that
        if (x.textId ? marked.has(x.textId) : (x.kind === 'read' || x.kind === 'exercise') && x.s.itemIds?.some((i) => marked.has(i))) continue;
        out.push({ key: `${p.id}:${x.key}`, date: x.late ?? day, title: x.title, of: p.title, projectId: p.id, kind: 'step', step: x, overdue: !!x.late, ...(x.due && x.due !== day && (x.kind !== 'exercise' || x.handIn) ? { by: x.due } : {}) });
      }
    }
    for (const g of p.goals ?? []) if (g.date >= today && g.date <= plusDays(today, 120)) out.push({ key: g.id, date: g.date, title: g.title, of: '', projectId: p.id, kind: 'goal', overdue: false });
  }
  for (const i of d.items) {
    if (!marked.has(i.id)) continue;
    const day = reviewDay(i) ?? today;
    // marked by hand: it stands there as today's until it is finished
    if (day <= end) out.push({ key: `f${i.id}`, date: i.reviewDue && day < today ? today : day, title: i.title, of: 'Marked for review', kind: 'file', item: i, overdue: false });
  }
  const shown = new Set(out.flatMap((x) => x.item?.uniTasks?.map((l) => l.id) ?? []));
  for (const t of unlinkedTasks(d)) if (t.due && !t.passive && t.due <= end && !shown.has(t.id)) out.push({ key: `u${t.id}`, date: t.due, title: t.title, of: t.course ?? 'MyCalendar', kind: 'uni', overdue: t.due < today });
  for (const x of d.exams ?? []) if (x.date >= today && x.date <= plusDays(today, 60)) out.push({ key: x.id, date: x.date, title: x.title, of: '', ...(x.projectId ? { projectId: x.projectId } : {}), kind: 'exam', exam: x, overdue: false });
  // on a day: what is marked, then the plans in their own order (a lecture before its cards), then the rest
  const rank = (x: DueEntry) => (x.kind === 'file' ? 0 : x.kind === 'step' ? 1 : 2);
  return out.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || (a.kind === 'step' ? 0 : a.title.localeCompare(b.title)));
}

/* ------------------------------------------------------------------ one document: marked for review, or finished */

/** what its project has planned with this document for today (or what is late) */
export function stepOfFile(d: Dataset, item: Item, now = Date.now()): Step | undefined {
  const made = item.made?.from[0];
  const p = activeProjects(d).find((x) => x.sessions.some((s) => s.itemIds?.includes(made ?? item.id)));
  const text = made || p?.sessions.some((s) => textRole(s.as, item.id));
  if (!p) return undefined;
  return projectPlan(d, p, now).days[0].steps.find((x) => x.done === undefined && (text ? x.kind === 'text' && x.title === `Read “${item.title}”` : (x.kind === 'read' || x.kind === 'exercise') && !!x.s.itemIds?.includes(item.id)));
}
/** marked by hand, by a uni task, or because its project has it planned for today */
export const fileDue = (d: Dataset, item: Item, now = Date.now()) => toReview(item) || !!stepOfFile(d, item, now);
/** finished: the mark goes, its uni tasks are ticked, and in a project the lecture is read or the sheet done */
export function finishFile(d: Dataset, itemId: string, now = Date.now()): Dataset {
  const out = markReviewed(d, itemId, now);
  const item = out.items.find((i) => i.id === itemId);
  if (item?.made) return { ...out, items: out.items.map((i) => (i.id === itemId ? { ...i, readAt: now } : i)) };
  const p = out.projects?.find((x) => x.sessions.some((s) => s.itemIds?.includes(itemId)));
  const s = p?.sessions.find((x) => x.itemIds?.includes(itemId));
  if (!p || !s) return out;
  if (textRole(s.as, itemId)) return { ...out, items: out.items.map((i) => (i.id === itemId ? { ...i, readAt: now } : i)) };
  if (s.kind === 'exercise') return setSessionDone(out, p.id, s, true, now);
  return setRead(out, lectureOfDocs(out, docsOf(out, projectOf(out, p.id)!.sessions.find((x) => x.id === s.id)!), s.as), true, now);
}

/** the kinds of step the app can't see by itself, ticked by hand */
export const byHand = (x: Step) => x.kind === 'read' || (x.kind === 'text' && !x.missing) || x.kind === 'exercise' || x.kind === 'task';
/** done or open again, for what the user ticks */
export function tickStep(d: Dataset, x: Step, on: boolean, now = Date.now()): Dataset {
  const s = projectOf(d, x.projectId)?.sessions.find((y) => y.id === x.s.id);
  if (!s) return d;
  if (x.rule) return setRuled(d, x.projectId, s, x.rule, on, now);
  if (x.textId) return { ...d, items: d.items.map((i) => (i.id === x.textId ? { ...i, readAt: on ? now : undefined } : i)) };
  if (x.task) return setTaskDone(d, x.projectId, s, x.task.id, on, now);
  const docs = docsOf(d, s);
  if (x.kind === 'read' && docs.length) return setRead(d, lectureOfDocs(d, docs, s.as), on, now);
  return setSessionDone(d, x.projectId, s, on, now);
}

/* ------------------------------------------------------------------ the term as a picture (Home) */

export interface TermLine {
  from: string;
  to: string;
  months: { label: string; left: number }[];
  today: number | null;
  at: (day: string) => number;
}
/** the days the lines on Home run over: from the first lecture to the last one; the exams have a column of their own */
export function termLine(projects: Project[], now = Date.now()): TermLine | null {
  const today = todayKey(new Date(now));
  const days = [...projects.flatMap((p) => p.sessions.flatMap((s) => (s.date && !s.off ? [s.date] : []))), ...projects.flatMap((p) => p.catchUp?.until ?? [])].sort();
  if (!days.length) return null;
  const from = plusDays(days[0] < today ? days[0] : today, -3);
  const to = plusDays(days[days.length - 1] > today ? days[days.length - 1] : today, 3);
  const whole = Math.max(1, daysBetween(from, to));
  const at = (day: string) => (daysBetween(from, day) / whole) * 100;
  const months: TermLine['months'] = [];
  const m = new Date(`${from.slice(0, 7)}-01T12:00:00`);
  for (; todayKey(m) <= to; m.setMonth(m.getMonth() + 1)) {
    const left = Math.max(0, at(todayKey(m)));
    // a month that only just begins or ends gets no word
    if (months.length && left - months[months.length - 1].left < 6) months.pop();
    if (left < 97) months.push({ label: m.toLocaleDateString('en-GB', { month: 'short' }), left });
  }
  return { from, to, months, today: at(today), at };
}

/** the marks on a project's line; `two` = exercises stand on a second line of their own, which only makes sense when some are shown */
export function termMarks<T extends { s: ProjectSession; look: string }>(all: T[], byNumber: boolean): { shown: T[]; two: boolean } {
  const shown = all.filter((x) => x.look !== 'off' && (byNumber ? x.s.kind !== 'event' : x.s.date));
  return { shown, two: shown.some((x) => x.s.kind === 'exercise') };
}
