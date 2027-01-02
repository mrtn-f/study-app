/** Connector: the exam plan and the lecture page (src/lib/examPlan.ts, src/lib/lectures.ts). Pure, tested in tests/lectures.test.ts. */
import type { Dataset, Exam } from '../src/types';
import { daysUntil, examPlan, knownShare, type PlanLecture } from '../src/lib/examPlan';
import { lectureCards, lectureIds, lectureOf, lectureQuizzes, lecturesIn, lectureState, setRead } from '../src/lib/lectures';
import { lectureSteps } from '../src/lib/lectureSteps';
import { lastAttempt } from '../src/lib/quizzes';
import { scoreOf } from '../src/lib/quizPage';
import { queueFor } from '../src/lib/derived';
import { uid } from '../src/lib/ids';
import { libFolder, pick, type Out } from './tools';

const lectureLine = (l: PlanLecture) =>
  `- ${l.lecture.title} (${l.lecture.id}): ${l.read ? 'read' : 'not read yet'} · ${l.cards ? `${l.known} of ${l.cards} cards known` : 'no cards'} · ${l.quiz !== undefined ? `last quiz ${l.quiz} %` : l.quizzes.length ? 'quiz not taken yet' : 'no quiz'}`;

export function examText(d: Dataset, ref?: string, now = Date.now()): string {
  const all = [...(d.exams ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  if (!all.length) return 'No exam planned yet. exam_set makes a plan from a day and the Library folders it covers.';
  if (!ref?.trim() && all.length > 1)
    return [`Exams (${all.length}):`, ...all.map((x) => `- ${x.title} (${x.id}) · ${x.date}, ${daysUntil(x.date, now)} days left · ${knownShare(examPlan(d, x, now))} % of the cards known`), '', 'Pass "exam" for the whole plan of one.'].join('\n');
  const { hit: x, err } = ref?.trim() ? pick(all, ref, (e) => e.title, 'exam') : { hit: all[0], err: '' };
  if (!x) return err!.replace('Use study_overview', 'Leave "exam" out');
  const p = examPlan(d, x, now);
  const t = p.today;
  const todo = [
    t.due.length + t.fresh.length && `${t.due.length + t.fresh.length} cards (${t.fresh.length} new)`,
    t.quiz && !t.quiz.done && `quiz "${t.quiz.quiz.title}"`,
    t.read && !t.read.done && `read "${t.read.lecture.lecture.title}"`,
  ].filter(Boolean);
  return [
    `# ${x.title} (${x.id})`,
    `${x.date}, ${p.daysLeft} days left${x.eventId ? ', follows the appointment in MyCalendar' : ''}${x.restDays?.length ? ` · days off: ${x.restDays.map((n) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][n]).join(', ')}` : ''}`,
    `Today: ${t.rest ? 'day off' : todo.length ? `${todo.join(', ')} · about ${t.minutes} min` : 'done'}`,
    p.weakest ? `Weakest read lecture: ${p.weakest.lecture.title}` : '',
    '',
    `Lectures (${p.lectures.length}):`,
    ...p.lectures.map(lectureLine),
    '',
    `Cards a day from today: ${p.days.map((q) => (q.rest ? '–' : q.cards)).join(' ')}`,
  ].filter((s, i, a) => s || a[i - 1]).join('\n');
}

export interface ExamChange {
  exam?: string;
  title?: string;
  date?: string;
  folders?: string[];
  leave_out?: string[];
  days_off?: number[];
}
export function examSet(d: Dataset, a: ExamChange, now = Date.now()): Out {
  let old: Exam | undefined;
  if (a.exam?.trim()) {
    const { hit, err } = pick(d.exams ?? [], a.exam, (e) => e.title, 'exam');
    if (!hit) return { d, msg: err!.replace('Use study_overview', 'Use exam_plan') };
    old = hit;
  }
  if (a.date && (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || Number.isNaN(Date.parse(a.date)))) return { d, msg: 'Pass the date as YYYY-MM-DD.' };
  if (!old && (!a.title?.trim() || !a.date || !a.folders?.length)) return { d, msg: 'A new exam needs title, date and folders.' };
  const errs: string[] = [];
  const folderIds = a.folders?.map((ref) => { const { hit, err } = libFolder(d, ref); if (!hit) errs.push(err!); return hit?.id ?? ''; }) ?? old!.folderIds;
  const skip = a.leave_out?.flatMap((ref) => { const { hit, err } = pick(d.items, ref, (i) => i.title, 'document'); if (!hit) errs.push(err!); return hit ? (() => { const l = lectureOf(d, hit.id); return l ? lectureIds(l) : [hit.id]; })() : []; }) ?? old?.skip;
  if (errs.length) return { d, msg: `Nothing changed. ${errs.join(' ')}` };
  const x: Exam = {
    ...old,
    id: old?.id ?? uid('x'),
    title: a.title?.trim() || old!.title,
    date: a.date ?? old!.date,
    eventId: a.date && a.date !== old?.date ? undefined : old?.eventId,
    folderIds,
    skip: skip?.length ? skip : undefined,
    restDays: a.days_off?.length === 7 ? old?.restDays : (a.days_off ?? old?.restDays),
    createdAt: old?.createdAt ?? now,
    updatedAt: now,
  };
  const out = { ...d, exams: old ? d.exams!.map((e) => (e.id === x.id ? x : e)) : [...(d.exams ?? []), x] };
  return { d: out, msg: `${old ? 'Exam changed' : 'Exam planned'}, ${lecturesIn(d, folderIds, x.skip).length} lectures.\n\n${examText(out, x.id, now)}` };
}

export function lectureText(d: Dataset, ref: string, read?: boolean, now = Date.now()): Out {
  const { hit, err } = pick(d.items.filter((i) => i.space !== 'pages' && !i.draft), ref, (i) => i.title, 'document');
  const l = hit && lectureOf(d, hit.id);
  if (!l) return { d, msg: err ?? 'This document belongs to no lecture (only Library notes, PDFs and notebooks do).' };
  const out = read === undefined ? d : setRead(d, l, read, now);
  const s = lectureState(out, lectureOf(out, hit.id)!);
  const cards = lectureCards(d, l);
  const sets = d.decks.filter((k) => cards.some((c) => c.deckId === k.id));
  return {
    d: out,
    msg: [
      `# ${l.title}${s.read ? ' · read' : ' · not read yet'}`,
      `Documents: ${l.docs.map((i) => `${i.title} [${i.kind}] (${i.id})`).join(', ')}`,
      `Cards: ${cards.length ? `${cards.length}, ${s.known} known, ${queueFor(d, `l:${l.id}`, now).length} to review now · in ${sets.map((k) => `"${k.title}" (${k.id})`).join(', ')}` : 'none'}`,
      `Quizzes: ${lectureQuizzes(d, l).map((z) => { const r = lastAttempt(d, z.id); return `"${z.title}" (${z.id})${r ? `, last ${scoreOf(r)} %` : ', not taken yet'}`; }).join(', ') || 'none'}`,
      `Needs to be done: ${lectureSteps(out, lectureOf(out, hit.id)!, now).steps.map((x) => `${x.done ? '[done] ' : ''}${x.title}`).join(', ')}`,
      `Texts about it: ${l.made.map((i) => `${i.made!.kind} "${i.title}" (${i.id})${l.own.includes(i.id) ? ', the user\'s own' : ''}`).join(', ') || 'no summary or exercises'}`,
    ].join('\n'),
  };
}
