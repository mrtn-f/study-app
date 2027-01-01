/** Connector: study projects (src/lib/projects.ts, src/lib/projectPlan.ts). Pure, tested in tests/projects.test.ts. */
import type { Dataset, ProjectMake } from '../src/types';
import { todayKey } from '../src/lib/ids';
import { DECK_COLORS } from '../src/lib/palette';
import { addDocs, askAgain, createProject, DEFAULT_REVIEW_PROMPT, examOf, MAKES, patchProject, patchSession, placeAll, projectOf, projectState, sessionStates, setSessionDone, standing, type SessionState } from '../src/lib/projects';
import { dueList, projectPlan, weekPlan, type PlanDay } from '../src/lib/projectPlan';
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from '../src/lib/studyStyle';
import { libFolder, pick, type Out } from './tools';

const nameOf = (d: Dataset, ref: string) => pick(d.projects ?? [], ref, (p) => p.title, 'project');
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const dayText = (d: Dataset, days: PlanDay[], one: boolean) =>
  days.map((x) => `- ${x.day}: ${x.steps.length ? x.steps.map((s) => `${s.done !== undefined ? '[done] ' : ''}${s.title}${one ? '' : ` (${projectOf(d, s.projectId)?.title})`}`).join('; ') + (x.minutes ? ` · about ${x.minutes} min` : '') : x.rest ? 'day off' : 'free'}`);
const line = (x: SessionState) =>
  `- ${x.name} (${x.s.id})${x.s.date ? ` · ${x.s.date}` : ''} · ${{ done: 'worked through', open: x.docs.length || x.s.kind === 'exercise' ? 'open' : 'held, slides missing', empty: 'nothing added', soon: 'to come', off: 'cancelled' }[x.look]}${x.docs.length ? ` · ${x.docs.map((i) => `${i.title} (${i.id})`).join(', ')}` : ''}${x.cards ? ` · ${x.seen} of ${x.cards} cards seen` : ''}${x.wishes.length ? ` · waiting for Claude in the app: ${x.wishes.map((w) => w.project!.make + (w.error ? ` (failed: ${w.error})` : '')).join(', ')}` : ''}${x.s.tasks?.length ? ` · tasks: ${x.s.tasks.map((t) => `${t.done ? '[done] ' : ''}${t.title}`).join(', ')}` : ''}`;

export function projectText(d: Dataset, ref?: string, now = Date.now()): string {
  const all = d.projects ?? [];
  if (!all.length) return 'No study project yet. project_set with a title makes one (one per course).';
  if (!ref?.trim())
    return [
      `Projects (${all.length}):`,
      ...all.map((p) => { const s = projectState(d, p, now); const x = examOf(d, p, now); return `- ${p.title} (${p.id}) · ${standing(p, s)} · ${s.done} of ${s.lectures} lectures worked through${s.next ? ` · next ${s.next.name} ${s.next.s.date}` : ''}${x ? ` · exam ${x.date}` : ''}`; }),
      '', 'Today and the week:', ...dayText(d, weekPlan(d, now), false),
      '', 'Due:', ...(dueList(d, now).map((x) => `- ${x.date}${x.overdue ? ' (overdue)' : ''}: ${x.title}${x.of ? ` (${x.of})` : ''}`).join('\n') || '- nothing').split('\n'),
    ].join('\n');
  const { hit: p, err } = nameOf(d, ref);
  if (!p) return err!;
  const plan = projectPlan(d, p, now);
  const x = examOf(d, p, now);
  return [
    `# ${p.title} (${p.id})`,
    `${standing(p, projectState(d, p, now))}${p.catchUp ? ` · catch-up mode until ${p.catchUp.until}` : ''}${x ? ` · exam ${x.date}` : ''}${p.courses?.length ? ` · follows ${p.courses.map((c) => c.id).join(', ')} in MyCalendar` : ''}`,
    `Written for each lecture${p.auto ? ' by itself' : ' (only on request)'}: ${p.make.join(', ') || 'nothing'}`,
    `Prompt for lecture reviews${p.reviewPrompt ? '' : ' (the default)'}:\n${p.reviewPrompt ?? DEFAULT_REVIEW_PROMPT}`,
    `Description of its flashcards${p.cardsPrompt ? '' : ' (the default)'}:\n${p.cardsPrompt ?? DEFAULT_CARDS_PROMPT}`,
    `Description of its quizzes${p.quizPrompt ? '' : ' (the default)'}:\n${p.quizPrompt ?? DEFAULT_QUIZ_PROMPT}`,
    p.about ? `About the course: ${p.about}` : '',
    '', 'Lectures and exercises:', ...sessionStates(d, p, now).map(line),
    '', 'Plan:', ...dayText(d, plan.days.slice(0, 7), true),
  ].filter((s, i, a) => s || a[i - 1]).join('\n');
}

export interface ProjectChange {
  project?: string;
  title?: string;
  folder?: string;
  make?: ProjectMake[];
  auto?: boolean;
  review_prompt?: string;
  cards_prompt?: string;
  quiz_prompt?: string;
  about?: string;
  catch_up_until?: string;
  paused?: boolean;
}
export function projectSet(d: Dataset, a: ProjectChange, now = Date.now()): Out {
  if (a.catch_up_until && !DAY.test(a.catch_up_until)) return { d, msg: 'Pass catch_up_until as YYYY-MM-DD, or "" to turn it off.' };
  const make = a.make && MAKES.filter((m) => a.make!.includes(m.id)).map((m) => m.id);
  if (!a.project?.trim()) {
    if (!a.title?.trim()) return { d, msg: 'A new project needs a title.' };
    if (d.projects?.some((p) => p.title.toLowerCase() === a.title!.trim().toLowerCase())) return { d, msg: `There is a project "${a.title}" already. Pass it as "project" to change it.` };
    const f = a.folder ? libFolder(d, a.folder) : undefined;
    if (f && !f.hit) return { d, msg: `Nothing changed. ${f.err}` };
    const r = createProject(d, { title: a.title.trim(), color: DECK_COLORS[(d.projects?.length ?? 0) % DECK_COLORS.length], folderId: f?.hit?.id, make: make ?? ['review', 'cards', 'quiz'], auto: a.auto ?? true, reviewPrompt: a.review_prompt, cardsPrompt: a.cards_prompt, quizPrompt: a.quiz_prompt, about: a.about, catchUp: a.catch_up_until || undefined }, now);
    return { d: r.data, msg: `Project made. Its dates (MyCalendar courses or weekly ones) are added in the app: Edit project.\n\n${projectText(r.data, r.id, now)}` };
  }
  const { hit: p, err } = nameOf(d, a.project);
  if (!p) return { d, msg: err! };
  const out = patchProject(d, p.id, {
    ...(a.title?.trim() ? { title: a.title.trim() } : {}), ...(make ? { make } : {}), ...(a.auto !== undefined ? { auto: a.auto } : {}),
    ...(a.review_prompt !== undefined ? { reviewPrompt: a.review_prompt.trim() || undefined } : {}), ...(a.cards_prompt !== undefined ? { cardsPrompt: a.cards_prompt.trim() || undefined } : {}),
    ...(a.quiz_prompt !== undefined ? { quizPrompt: a.quiz_prompt.trim() || undefined } : {}), ...(a.about !== undefined ? { about: a.about.trim() || undefined } : {}),
    ...(a.catch_up_until !== undefined ? { catchUp: a.catch_up_until ? { until: a.catch_up_until, from: p.catchUp?.from ?? todayKey(new Date(now)) } : undefined } : {}),
    ...(a.paused !== undefined ? { paused: a.paused || undefined } : {}),
  }, now);
  return { d: out, msg: `Project changed.\n\n${projectText(out, p.id, now)}` };
}

export interface SessionChange {
  project: string;
  /** name or id; left out = the documents' names decide */
  lecture?: string;
  documents?: string[];
  done?: boolean;
  tasks?: string[];
  write?: ProjectMake[];
}
export function projectLecture(d: Dataset, a: SessionChange, now = Date.now()): Out {
  const { hit: p, err } = nameOf(d, a.project);
  if (!p) return { d, msg: err! };
  const errs: string[] = [];
  const docs = (a.documents ?? []).flatMap((ref) => { const r = pick(d.items.filter((i) => i.space !== 'pages'), ref, (i) => i.title, 'document'); if (!r.hit) errs.push(r.err!); return r.hit?.id ?? []; });
  const states = sessionStates(d, p, now);
  const at = a.lecture?.trim() ? pick(states.map((x) => ({ id: x.s.id, title: x.name })), a.lecture, (x) => x.title, 'lecture') : undefined;
  if (at && !at.hit) errs.push(at.err!);
  if (errs.length) return { d, msg: `Nothing changed. ${errs.join(' ')}` };
  if (!at) return docs.length ? { d: placeAll(d, p.id, docs, now), msg: `${docs.length} document(s) added to "${p.title}", each to the lecture its name says.${p.auto && p.make.length ? ' The open Mac app now writes what the project asks for.' : ''}` } : { d, msg: 'Pass documents, or a lecture to change.' };
  const id = at.hit!.id;
  let out = docs.length ? addDocs(d, p.id, id, docs, now) : d;
  const s = () => projectOf(out, p.id)!.sessions.find((x) => x.id === id)!;
  if (a.done !== undefined) out = setSessionDone(out, p.id, s(), a.done, now);
  if (a.tasks) out = patchSession(out, p.id, id, { tasks: a.tasks.map((title, i) => s().tasks?.find((t) => t.title === title) ?? { id: `tk${now.toString(36)}${i}`, title }) }, now);
  for (const m of a.write ?? []) out = askAgain(out, p.id, id, m, now);
  return { d: out, msg: out === d ? 'Nothing to change.' : `Changed.\n${line(sessionStates(out, projectOf(out, p.id)!, now).find((x) => x.s.id === id)!)}` };
}
