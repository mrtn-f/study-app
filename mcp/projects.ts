/** Connector: study projects (src/lib/projects.ts, src/lib/projectPlan.ts). Pure, tested in tests/projects.test.ts. */
import type { Dataset, DocRole, Naming, Project, ProjectMake, ProjectNeed, ProjectType, ProjectWhole } from '../src/types';
import { todayKey } from '../src/lib/ids';
import { DECK_COLORS } from '../src/lib/palette';
import { rolesOf, setRole, addDocs, addSection, askAgain, buckets, createProject, examOf, MAKES, moveDocs, needsOf, onDay, patchProject, patchSession, placeAll, OLD_EXAMS, projectOf, projectState, UNSORTED, sessionStates, setSessionDone, standing, type SessionState } from '../src/lib/projects';
import { dueList, projectPlan, weekPlan, type PlanDay } from '../src/lib/projectPlan';
import { answerLeft, leftOver, type LeftAnswer } from '../src/lib/projectLeft';
import { askWhole, compareTable, mapNote, wholeNote } from '../src/lib/projectAcross';
import { makeName, makeOf, needNames, promptOf, TYPES, typeOf, withPrompt } from '../src/lib/projectTypes';
import { finishProject, neededPercent, points, reopenProject } from '../src/lib/projectWeek';
export { TYPES };
import { libFolder, pick, type Out } from './tools';

const nameOf = (d: Dataset, ref: string) => pick(d.projects ?? [], ref, (p) => p.title, 'project');
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const dayText = (d: Dataset, days: PlanDay[], one: boolean) =>
  days.map((x) => `- ${x.day}: ${x.steps.length ? x.steps.map((s) => `${s.done !== undefined ? '[done] ' : ''}${s.title}${one ? '' : ` (${projectOf(d, s.projectId)?.title})`}`).join('; ') + (x.minutes ? ` · about ${x.minutes} min` : '') : x.rest ? 'day off' : 'free'}`);
const line = (x: SessionState) =>
  `- ${x.name}${x.sub ? `, ${x.sub}` : ''} (${x.s.id})${x.s.group ? ` · theme ${x.s.group}` : ''}${x.s.date ? ` · ${x.s.date}` : ''} · ${{ done: 'done', open: x.docs.length || x.s.kind === 'exercise' ? 'open' : 'nothing added yet', empty: 'nothing added', soon: 'to come', off: 'cancelled' }[x.look]}${x.docs.length ? ` · ${x.docs.map((i) => `${i.title} (${i.id}${x.s.as?.[i.id] ? `, used as ${x.s.as[i.id]}` : ''})`).join(', ')}` : ''}${x.cards ? ` · ${x.seen} of ${x.cards} cards seen` : ''}${x.look === 'open' && x.docs.length && x.needs.some((n) => !n.ok) ? ` · still needs: ${x.needs.filter((n) => !n.ok).map((n) => n.need).join(', ')}` : ''}${x.s.points ? ` · ${x.s.points.got} of ${x.s.points.of} points` : ''}${x.wishes.length ? ` · waiting for Claude in the app: ${x.wishes.map((w) => w.project!.make + (w.error ? ` (failed: ${w.error})` : '')).join(', ')}` : ''}${x.s.tasks?.length ? ` · tasks: ${x.s.tasks.map((t) => `${t.done ? '[done] ' : ''}${t.title}`).join(', ')}` : ''}`;

export function projectText(d: Dataset, ref?: string, now = Date.now()): string {
  const all = d.projects ?? [];
  if (!all.length) return 'No study project yet. project_set with a title makes one (a course, research, a language, a book, a talk).';
  if (!ref?.trim())
    return [
      `Projects (${all.length}):`,
      ...all.map((p) => { const s = projectState(d, p, now); const x = examOf(d, p, now); const t = typeOf(p); return `- ${p.title} (${p.id}) · ${t.name} · ${standing(p, s)} · ${s.done} of ${s.lectures} ${t.unit.many.toLowerCase()} ${t.done}${s.next ? ` · next ${s.next.name} ${s.next.s.date}` : ''}${x ? ` · exam ${x.date}` : ''}`; }),
      '', 'Today and the week:', ...dayText(d, weekPlan(d, now), false),
      '', 'Due:', ...(dueList(d, now).map((x) => `- ${x.date}${x.overdue ? ' (overdue)' : ''}: ${x.title}${x.of ? ` (${x.of})` : ''}`).join('\n') || '- nothing').split('\n'),
    ].join('\n');
  const { hit: p, err } = nameOf(d, ref);
  if (!p) return err!;
  const plan = projectPlan(d, p, now);
  const x = examOf(d, p, now);
  const t = typeOf(p);
  const pts = points(p);
  const need = neededPercent(p);
  const theirs = [...new Set([...p.make, ...t.make, ...t.whole])].filter((m) => p.make.includes(m as ProjectMake) || promptOf(p, m).own);
  const whole = t.whole.flatMap((w) => { const n = wholeNote(d, p, w); return n ? [`- ${makeName(t, w)}: ${n.title} (${n.id})`] : []; });
  return [
    `# ${p.title} (${p.id})`,
    `Kind: ${t.name} (${p.type ?? 'course'}), its parts are called ${t.unit.many.toLowerCase()} and ${t.second.many.toLowerCase()}${p.groups?.length ? ` · themes: ${p.groups.join(', ')}` : ''}${p.level ? ` · aims for ${p.level}` : ''}${p.words ? ` · ${p.words} new words a day` : ''}`,
    `${standing(p, projectState(d, p, now))}${p.catchUp ? ` · planned until ${p.catchUp.until}` : ''}${x ? ` · exam ${x.date}` : ''}${p.courses?.length ? ` · follows ${p.courses.map((c) => c.id).join(', ')} in MyCalendar` : ''}`,
    `Written for each of them${p.auto ? ' by itself' : ' (only on request)'}: ${p.make.join(', ') || 'nothing'}`,
    `Done when: ${needsOf(p, { id: '', kind: 'lecture' }).map((n) => needNames(p).find((x) => x.id === n)?.name ?? n).join(', ')}`,
    ...(p.goals?.length ? [`Goals: ${p.goals.map((g) => `${g.title} ${g.date}`).join(', ')}`] : []),
    ...(pts ? [`Exercise points: ${pts.got} of ${pts.of} (${Math.floor(pts.percent)} %)${p.admission ? `, ${p.admission} % needed for the exam${need === undefined ? '' : need === 0 ? ', reached whatever comes' : need > 100 ? ', out of reach with the sheets left' : `, the sheets left must bring about ${Math.ceil(need)} %`}` : ''}`] : []),
    ...theirs.map((m) => `Prompt “${makeOf(m).name}” (${m})${promptOf(p, m).own ? ', changed by the user' : ', the default'}:\n${promptOf(p, m).text}`),
    p.about ? `What Claude should know: ${p.about}` : '',
    '', `${t.unit.many} and ${t.second.many.toLowerCase()}:`, ...sessionStates(d, p, now).map(line),
    ...(p.oldExams?.length ? [`- Old exams, models for practice exams: ${p.oldExams.flatMap((i) => d.items.find((x) => x.id === i)?.title ?? []).join(', ')}`] : []),
    ...(whole.length ? ['', 'Over everything:', ...whole] : []),
    ...(p.compare ? ['', 'Comparison (tab-separated):', compareTable(d, p.compare), p.compare.agree ? `They agree:\n${p.compare.agree}` : '', p.compare.differ ? `They contradict each other:\n${p.compare.differ}` : ''] : []),
    ...(p.map ? ['', 'Topic map:', mapNote(d, p.map)] : []),
    ...leftOver(d, now, p.id).map((x) => `\nLeft open on ${x.from}, the user hasn't said yet what happens with it: ${x.steps.map((s) => s.title).join(', ')}`),
    '', 'Plan:', ...dayText(d, plan.days.slice(0, 7), true),
  ].filter((s, i, a) => s || a[i - 1]).join('\n');
}

export interface ProjectChange {
  /** new project: set up like this template */
  template?: string;
  project?: string;
  title?: string;
  type?: ProjectType;
  school?: boolean;
  /** how its lectures are called */
  naming?: Naming;
  /** how any text is written, by its id; '' = the default */
  prompts?: Record<string, string>;
  needs?: ProjectNeed[];
  keep?: ('sheet' | 'glossary')[];
  themes?: string[];
  goals?: { title: string; date: string }[];
  /** percent; 0 = none */
  admission?: number;
  level?: string;
  words_a_day?: number;
  finished?: boolean;
  /** a text over everything, written by the open Mac app */
  write_over_all?: ProjectWhole;
  minutes?: number;
  columns?: string[];
  folder?: string;
  make?: ProjectMake[];
  auto?: boolean;
  review_prompt?: string;
  cards_prompt?: string;
  quiz_prompt?: string;
  about?: string;
  catch_up_until?: string;
  /** what happens with the tasks a day left open */
  unfinished?: LeftAnswer;
  paused?: boolean;
}
const ids = new Set<string>([...MAKES.map((m) => m.id), 'compare', 'map', 'mock', 'sheet', 'glossary', 'gaps', 'outline', 'notes', 'questions']);
/** the settings that are the same for a new project and one that is there */
function settings(p: Partial<Project>, a: ProjectChange, now: number): Partial<Project> {
  let out: Partial<Project> = {
    ...(a.type ? { type: a.type } : {}), ...(a.school !== undefined ? { school: a.school || undefined } : {}), ...(a.naming ? { naming: a.naming === 'both' ? undefined : a.naming } : {}), ...(a.needs?.length ? { needs: a.needs } : {}), ...(a.keep ? { keep: a.keep.length ? a.keep : undefined } : {}),
    ...(a.themes ? { groups: a.themes.map((t) => t.trim()).filter(Boolean) } : {}), ...(a.goals ? { goals: a.goals.map((g, i) => ({ id: p.goals?.find((x) => x.title === g.title)?.id ?? `g${now.toString(36)}${i}`, title: g.title, date: g.date })) } : {}),
    ...(a.admission !== undefined ? { admission: a.admission > 0 ? a.admission : undefined } : {}), ...(a.level !== undefined ? { level: a.level.trim() || undefined } : {}), ...(a.words_a_day !== undefined ? { words: a.words_a_day > 0 ? Math.round(a.words_a_day) : undefined } : {}),
  };
  if (a.prompts) {
    const q = Object.entries(a.prompts).reduce((x, [id, text]) => withPrompt(x, id as ProjectMake, text), { reviewPrompt: p.reviewPrompt, cardsPrompt: p.cardsPrompt, quizPrompt: p.quizPrompt, prompts: p.prompts } as Partial<Project>);
    out = { ...out, reviewPrompt: q.reviewPrompt, cardsPrompt: q.cardsPrompt, quizPrompt: q.quizPrompt, prompts: q.prompts };
  }
  return out;
}
export function projectSet(d: Dataset, a: ProjectChange, now = Date.now()): Out {
  if (a.catch_up_until && !DAY.test(a.catch_up_until)) return { d, msg: 'Pass catch_up_until as YYYY-MM-DD, or "" to turn it off.' };
  if (a.goals?.some((g) => !DAY.test(g.date))) return { d, msg: 'Nothing changed. Each goal needs a date as YYYY-MM-DD.' };
  const odd = Object.keys(a.prompts ?? {}).filter((k) => !ids.has(k));
  if (odd.length) return { d, msg: `Nothing changed. There is no text called ${odd.join(', ')}. Known: ${[...ids].join(', ')}.` };
  const make = a.make && MAKES.filter((m) => a.make!.includes(m.id)).map((m) => m.id);
  if (!a.project?.trim()) {
    if (!a.title?.trim()) return { d, msg: 'A new project needs a title.' };
    if (d.projects?.some((p) => p.title.toLowerCase() === a.title!.trim().toLowerCase())) return { d, msg: `There is a project "${a.title}" already. Pass it as "project" to change it.` };
    const f = a.folder ? libFolder(d, a.folder) : undefined;
    if (f && !f.hit) return { d, msg: `Nothing changed. ${f.err}` };
    const like = a.template?.trim() ? d.projectTypes?.find((x) => x.name.toLowerCase() === a.template!.trim().toLowerCase()) : undefined;
    if (a.template?.trim() && !like) return { d, msg: `Nothing changed. There is no template "${a.template}". Known: ${d.projectTypes?.map((x) => x.name).join(', ') || 'none'}.` };
    const r = createProject(d, { title: a.title.trim(), color: DECK_COLORS[(d.projects?.length ?? 0) % DECK_COLORS.length], folderId: f?.hit?.id, make: make ?? like?.setup.make ?? typeOf({ type: a.type, school: a.school }).on, auto: a.auto ?? like?.setup.auto ?? true, reviewPrompt: a.review_prompt, cardsPrompt: a.cards_prompt, quizPrompt: a.quiz_prompt, about: a.about, catchUp: a.catch_up_until || undefined }, now);
    if (like) r.data = patchProject(r.data, r.id, (p) => ({ ...like.setup, make: p.make, auto: p.auto, reviewPrompt: p.reviewPrompt ?? like.setup.reviewPrompt, cardsPrompt: p.cardsPrompt ?? like.setup.cardsPrompt, quizPrompt: p.quizPrompt ?? like.setup.quizPrompt, about: p.about ?? like.setup.about }), now);
    r.data = patchProject(r.data, r.id, settings(like?.setup ?? {}, a, now), now);
    return { d: r.data, msg: `Project made. Its dates (own ones, a calendar file or MyCalendar) are added in the app: Edit project.\n\n${projectText(r.data, r.id, now)}` };
  }
  const { hit: p, err } = nameOf(d, a.project);
  if (!p) return { d, msg: err! };
  let out = patchProject(d, p.id, {
    ...(a.title?.trim() ? { title: a.title.trim() } : {}), ...(make ? { make } : {}), ...(a.auto !== undefined ? { auto: a.auto } : {}),
    ...(a.review_prompt !== undefined ? { reviewPrompt: a.review_prompt.trim() || undefined } : {}), ...(a.cards_prompt !== undefined ? { cardsPrompt: a.cards_prompt.trim() || undefined } : {}),
    ...(a.quiz_prompt !== undefined ? { quizPrompt: a.quiz_prompt.trim() || undefined } : {}), ...(a.about !== undefined ? { about: a.about.trim() || undefined } : {}),
    ...(a.catch_up_until !== undefined ? { catchUp: a.catch_up_until ? { ...p.catchUp, until: a.catch_up_until, from: p.catchUp?.from ?? todayKey(new Date(now)) } : undefined } : {}),
    ...(a.paused !== undefined ? { paused: a.paused || undefined } : {}),
    ...settings({ ...p, ...(a.review_prompt !== undefined ? { reviewPrompt: a.review_prompt.trim() || undefined } : {}), ...(a.cards_prompt !== undefined ? { cardsPrompt: a.cards_prompt.trim() || undefined } : {}), ...(a.quiz_prompt !== undefined ? { quizPrompt: a.quiz_prompt.trim() || undefined } : {}) }, a, now),
  }, now);
  if (a.unfinished) {
    if (!leftOver(d, now, p.id).length) return { d, msg: `Nothing changed. No day left tasks open in ${p.title} that still need an answer.` };
    out = answerLeft(out, a.unfinished, now, p.id);
  }
  if (a.finished !== undefined && a.finished !== !!p.finished) out = a.finished ? finishProject(out, p.id, now) : reopenProject(out, p.id, now);
  if (a.write_over_all) out = askWhole(out, p.id, a.write_over_all, { minutes: a.minutes, like: a.write_over_all === 'mock' ? p.oldExams : undefined, ...(a.columns?.length ? { cols: a.columns.map((name, i) => ({ id: p.compare?.cols.find((c) => c.name === name)?.id ?? `c${now.toString(36)}${i}`, name })) } : {}) }, now);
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
  /** what the documents are used as in it; 'document' = nothing special */
  as?: DocRole | 'document';
  /** makes a new part with this name */
  add?: 'lecture' | 'exercise';
  title?: string;
  /** what it is about; '' = none */
  topic?: string;
  theme?: string;
  points?: { got: number; of: number };
  /** what this one needs to be done; [] = like the others */
  needs?: ProjectNeed[];
  /** the documents go to the old exams, or out of the project */
  to?: 'old exams' | 'nowhere';
  cancelled?: boolean;
  /** another day for it, only in MyStudy */
  day?: string;
  time?: string;
}
export function projectLecture(d: Dataset, a: SessionChange, now = Date.now()): Out {
  const { hit: p, err } = nameOf(d, a.project);
  if (!p) return { d, msg: err! };
  const errs: string[] = [];
  const docs = (a.documents ?? []).flatMap((ref) => { const r = pick(d.items.filter((i) => i.space !== 'pages'), ref, (i) => i.title, 'document'); if (!r.hit) errs.push(r.err!); return r.hit?.id ?? []; });
  if (a.to) {
    if (errs.length || !docs.length) return { d, msg: `Nothing changed. ${errs.join(' ') || 'Pass the documents.'}` };
    return { d: moveDocs(d, p.id, docs, a.to === 'old exams' ? OLD_EXAMS : UNSORTED, now), msg: a.to === 'old exams' ? `${docs.length} document(s) are now models for the practice exams of "${p.title}".` : `${docs.length} document(s) taken out of "${p.title}". They stay in the Library.` };
  }
  if (a.add && a.lecture?.trim()) {
    if (errs.length) return { d, msg: `Nothing changed. ${errs.join(' ')}` };
    // a theme for papers, a section of its own otherwise
    const r = addSection(d, p.id, a.lecture, a.add, now);
    const filled = docs.length ? moveDocs(r.data, p.id, docs, r.id, now) : r.data;
    return { d: filled, msg: `"${a.lecture.trim()}" is added.\n${buckets(filled, projectOf(filled, p.id)!).map((b) => `- ${b.title}: ${b.docs.map((i) => i.title).join(', ') || 'no files'}`).join('\n')}` };
  }
  const states = sessionStates(d, p, now);
  // by its number, its topic or both
  const said = a.lecture?.trim().toLowerCase();
  const known = [(x: (typeof states)[number]) => x.label, (x: (typeof states)[number]) => x.topic].map((f) => states.filter((x) => f(x).toLowerCase() === said)).find((l) => l.length === 1)?.[0];
  const at = !said ? undefined : known ? { hit: { id: known.s.id } } : pick(states.map((x) => ({ id: x.s.id, title: x.name })), a.lecture!, (x) => x.title, 'lecture');
  if (at && 'err' in at && at.err) errs.push(at.err);
  if (errs.length) return { d, msg: `Nothing changed. ${errs.join(' ')}` };
  if (!at) return docs.length ? { d: placeAll(d, p.id, docs, now), msg: `${docs.length} document(s) added to "${p.title}", each to the lecture its name says.${p.auto && p.make.length ? ' The open Mac app now writes what the project asks for.' : ''}` } : { d, msg: 'Pass documents, or a lecture to change.' };
  const id = at.hit!.id;
  const inside = new Set(p.sessions.flatMap((x) => x.itemIds ?? []));
  const moved = docs.filter((i) => inside.has(i));
  const fresh = docs.filter((i) => !inside.has(i));
  let out = fresh.length ? addDocs(d, p.id, id, fresh, now) : d;
  // what is in the project already moves, and its cards, quizzes and texts come along
  if (moved.length) out = moveDocs(out, p.id, moved, id, now);
  if (a.as) {
    const role = a.as === 'document' ? undefined : a.as;
    const can = rolesOf(p, p.sessions.find((x) => x.id === id));
    if (!docs.length) return { d, msg: 'Nothing changed. Pass the documents.' };
    if (role && !can.includes(role)) return { d, msg: `Nothing changed. Here a document can be used as: ${can.join(', ') || 'nothing special'}.` };
    for (const i of docs) out = setRole(out, p.id, i, role, now);
  }
  const s = () => projectOf(out, p.id)!.sessions.find((x) => x.id === id)!;
  if (a.cancelled !== undefined) out = patchSession(out, p.id, id, { off: a.cancelled || undefined }, now);
  if (a.day || a.time) out = patchSession(out, p.id, id, onDay(s(), a.day ?? s().date, a.time ?? s().time), now);
  if (a.done !== undefined) out = setSessionDone(out, p.id, s(), a.done, now);
  if (a.tasks) out = patchSession(out, p.id, id, { tasks: a.tasks.map((title, i) => s().tasks?.find((t) => t.title === title) ?? { id: `tk${now.toString(36)}${i}`, title }) }, now);
  const patch = {
    ...(a.title !== undefined ? { title: a.title.trim() || undefined } : {}), ...(a.topic !== undefined ? { topic: a.topic.trim() } : {}), ...(a.theme !== undefined ? { group: a.theme.trim() || undefined } : {}), ...(a.needs ? { needs: a.needs.length ? a.needs : undefined } : {}),
    ...(a.points ? { points: a.points.of > 0 ? a.points : undefined } : {}),
  };
  if (Object.keys(patch).length) out = patchSession(out, p.id, id, patch, now);
  const theme = a.theme?.trim();
  if (theme) out = patchProject(out, p.id, (q) => ({ groups: [...new Set([...(q.groups ?? []), theme])] }), now);
  for (const m of a.write ?? []) out = askAgain(out, p.id, id, m, now);
  return { d: out, msg: out === d ? 'Nothing to change.' : `Changed.\n${line(sessionStates(out, projectOf(out, p.id)!, now).find((x) => x.s.id === id)!)}` };
}
