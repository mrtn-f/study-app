/*
 * What one lecture needs to be done, as a list: everything still open and everything finished, for the lecture page. In a
 * study project that is what its project asks for (Project.needs, its own needs, its tasks and the project's task rules);
 * without one: read, every card seen, each quiz taken, a review or summary read. Pure (tests/lectureSteps.test.ts).
 */
import type { ClaudeWish, Dataset, Item, MadeKind, Project, ProjectSession } from '../types';
import { isRead, lectureCards, lectureQuizzes, setRead, type Lecture } from './lectures';
import { ruleDay } from './projectPlan';
import { lectureProject, sessionStates, setRuled, setSessionDone, setTaskDone } from './projects';
import { makeName, typeOf } from './projectTypes';
import { lastAttempt, openAttempt } from './quizzes';
import { isNew } from './srs';

export interface LectureStep {
  key: string;
  kind: 'read' | 'text' | 'cards' | 'quiz' | 'exercise' | 'task';
  title: string;
  sub?: string;
  /** open and due on this day */
  due?: string;
  done: boolean;
  /** opened by a click: a document, a quiz */
  itemId?: string;
  quizId?: string;
  /** ticked by hand, or taken back; without it the step follows from cards and quizzes */
  tick?: (d: Dataset, on: boolean, now?: number) => Dataset;
}

const setItemRead = (id: string) => (d: Dataset, on: boolean, now = Date.now()): Dataset => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, readAt: on ? now : undefined } : i)) });

export function lectureSteps(d: Dataset, l: Lecture, now = Date.now()): { steps: LectureStep[]; /** the whole lecture counts as done; `byHand` = ticked as a whole */ done: boolean; byHand?: boolean; project?: Project; session?: ProjectSession } {
  const p = lectureProject(d, l.id);
  const t = typeOf(p);
  const x = p && sessionStates(d, p, now).find((y) => y.docs.some((i) => i.id === l.id));
  const s = x?.s;
  const unit = (s?.kind === 'exercise' ? t.second : t.unit).one.toLowerCase();
  const cards = lectureCards(d, l);
  const seen = cards.filter((c) => !isNew(c)).length;
  const quizzes = lectureQuizzes(d, l);
  const made = (i: Item): LectureStep => ({ key: `text:${i.id}`, kind: 'text', title: `Read the ${makeName(t, i.made!.kind as never).toLowerCase()}`, done: !!i.readAt, itemId: i.id, tick: setItemRead(i.id) });
  const read: LectureStep = { key: 'read', kind: 'read', title: `Read the ${unit}`, done: isRead(l), itemId: l.id, tick: (y, on, at) => setRead(y, l, on, at) };
  const card: LectureStep = { key: 'cards', kind: 'cards', title: cards.length ? cards.length === 1 ? 'Go through its card' : `Go through all ${cards.length} cards` : 'Go through the cards', sub: cards.length ? (seen < cards.length ? `${seen} seen` : undefined) : 'Claude is writing them', done: cards.length > 0 && seen === cards.length };
  const quiz = (id: string, name: string): LectureStep => {
    const o = openAttempt(d, id);
    const last = lastAttempt(d, id);
    return { key: `quiz:${id}`, kind: 'quiz', title: name, ...(!last && o ? { sub: `Stopped at question ${o.answered + 1}` } : {}), done: !!last, quizId: id };
  };
  const steps: LectureStep[] = [];
  if (!p || !x || !s) {
    steps.push(read);
    for (const k of ['review', 'summary'] as MadeKind[]) steps.push(...l.made.filter((i) => i.made!.kind === k).slice(0, 1).map(made));
    if (cards.length) steps.push(card);
    for (const z of quizzes) steps.push(quiz(z.id, quizzes.length > 1 ? `Take the quiz “${z.title}”` : 'Take the quiz'));
    return { steps, done: steps.every((y) => y.done) };
  }
  if (s.kind === 'exercise') steps.push({ key: 'exercise', kind: 'exercise', title: t.single ? `Write the ${unit}` : 'Do the exercises', done: !!s.done, itemId: l.id, tick: (y, on, at) => setSessionDone(y, p.id, s, on, at) });
  const coming = (is: (w: ClaudeWish) => boolean) => (x.wishes.some((w) => is(w) && !w.error) ? 'Claude is writing it' : 'Not made yet');
  for (const n of x.needs) {
    if (n.need === 'read') steps.push(read);
    else if (n.need === 'cards') steps.push({ ...card, done: n.ok, ...(cards.length ? {} : { sub: coming((w) => !!w.cards) }) });
    else if (n.need === 'review') steps.push(x.text ? made(x.text) : { key: 'text', kind: 'text', title: 'Read the text about it', sub: coming((w) => !!w.write), done: false });
    else if (n.need === 'quiz') {
      // one finished quiz is enough, so the one that was taken stands for it
      const z = quizzes.find((y) => lastAttempt(d, y.id)) ?? quizzes[0];
      steps.push(z ? { ...quiz(z.id, quizzes.length > 1 ? 'Take one of its quizzes' : 'Take the quiz'), done: n.ok } : { key: 'quiz', kind: 'quiz', title: 'Take the quiz', sub: coming((w) => !!w.quiz), done: false });
    } else {
      const sheet = sessionStates(d, p, now).find((y) => y.s.kind === 'exercise' && y.look !== 'off' && y.no === x.no);
      if (sheet) steps.push({ key: 'exercise', kind: 'exercise', title: `Do ${sheet.name}`, done: n.ok, ...(sheet.docs[0] ? { itemId: sheet.docs[0].id } : {}), tick: (y, on, at) => setSessionDone(y, p.id, sheet.s, on, at) });
    }
  }
  for (const k of s.tasks ?? []) steps.push({ key: `task:${k.id}`, kind: 'task', title: k.title, ...(k.due && !k.done ? { due: k.due } : {}), done: !!k.done, tick: (y, on, at) => setTaskDone(y, p.id, s, k.id, on, at) });
  for (const r of p.rules ?? []) {
    const due = r.what === 'task' ? ruleDay(r, s) : undefined;
    const ok = !!s.ruled?.[r.id];
    if (due) steps.push({ key: `rule:${r.id}`, kind: 'task', title: r.title ?? 'Task', ...(ok ? {} : { due }), done: ok, tick: (y, on, at) => setRuled(y, p.id, s, r.id, on, at) });
  }
  return { steps, done: x.done, byHand: !!s.done && s.kind !== 'exercise', project: p, session: s };
}
