/* Demo data: study projects in the middle of a term (three courses, a literature review, a language), and the courses of the sample MyCalendar (demoData.ts, src/demo.ts). */
import type { Dataset, Item, Project, ProjectSession } from '../types';
import { todayKey } from './ids';
import { lectureNo } from './quizPage';
import { quizFromMarkdown } from './quizzes';
import { kindFor, plusDays, type CalendarCourse } from './projects';

/** weekday (0 = Sunday), first date `ago` weeks back, `n` weeks */
const COURSES: [name: string, weekday: number, time: string, ago: number, n: number][] = [
  ['Linear Algebra VO', 2, '10:15', 9, 14],
  ['Linear Algebra UE', 4, '14:15', 8, 13],
  ['Biology VO', 1, '08:30', 9, 14],
  ['Statistics VO', 3, '12:15', 7, 13],
  ['Statistics UE', 5, '10:15', 6, 12],
  ['Computer Networks VO', 3, '16:15', 9, 14],
];
export function demoCourses(now = Date.now()): CalendarCourse[] {
  const today = todayKey(new Date(now));
  return COURSES.map(([name, weekday, time, ago, n]) => {
    const first = plusDays(today, ((weekday - new Date(now).getDay() + 7) % 7) - 7 * ago);
    return { name, kind: kindFor(name), dates: Array.from({ length: n }, (_, i) => ({ id: `${name}@${i}`, date: plusDays(first, 7 * i), time })) };
  });
}

/** appointments in the made-up calendar that are no uni courses */
export const demoOthers = (now = Date.now()): CalendarCourse[] => {
  const day = (n: number) => plusDays(todayKey(new Date(now)), n);
  return [
    { name: 'Study group', kind: 'event', dates: [2, 9, 16, 23].map((n) => ({ id: `group@${n}`, date: day(n), time: '18:00' })) },
    { name: 'Chinese class', kind: 'event', dates: [1, 8, 15, 22, 29].map((n) => ({ id: `class@${n}`, date: day(n), time: '17:30' })) },
    { name: 'Meeting with supervisor', kind: 'event', dates: [{ id: 'sup@1', date: day(6), time: '11:00' }] },
  ];
};

export function demoProjects(d: Dataset, folders: { la: string; bio: string }, now: number): Dataset {
  const courses = demoCourses(now);
  const DAY = 864e5;
  const used = new Set<string>();
  const build = (id: string, title: string, color: string, folderId: string, names: string[], done: (s: ProjectSession, no: number) => boolean, more: Partial<Project> = {}): Project => ({
    id, title, color, folderId, courses: names.map((n) => ({ id: n, kind: kindFor(n) })), make: ['review', 'cards', 'quiz'], auto: true, createdAt: now, updatedAt: now,
    sessions: names.flatMap((n) =>
      courses.find((c) => c.name === n)!.dates.map((x, i): ProjectSession => {
        const s: ProjectSession = { id: x.id, kind: kindFor(n), date: x.date, time: x.time, course: n };
        const docs = d.items.filter((it) => !used.has(it.id) && it.space !== 'pages' && !it.made && inside(it, folderId) && it.kind !== 'image' && it.kind !== 'file' && kindFor(it.title) === s.kind && (lectureNo(it.title) ?? (/^Photosynthesis (slides|reading)/.test(it.title) ? 7 : 0)) === i + 1);
        docs.forEach((it) => used.add(it.id));
        // what lies there was written before the project, nothing is asked for again
        return { ...s, ...(docs.length ? { itemIds: docs.map((it) => it.id), asked: ['review', 'cards', 'quiz'] } : {}), ...(x.date < todayKey(new Date(now)) && done(s, i + 1) ? { done: now - 6 * DAY } : {}) };
      }),
    ),
    ...more,
  });
  const inside = (i: Item, root: string) => { for (let f = d.folders.find((x) => x.id === i.folderId); f; f = d.folders.find((x) => x.id === f!.parentId)) if (f.id === root) return true; return false; };
  const net = { id: 'demo-net', name: 'Computer Networks', parentId: d.folders.find((x) => x.name === 'Computer Science')?.id ?? null, color: '#f4ad55', createdAt: now };
  const exam = d.exams?.find((x) => x.folderIds.includes(folders.la));
  return otherKinds({
    ...d,
    folders: [...d.folders, net],
    projects: [
      build('demo-p-la', 'Linear Algebra', '#8fb8ff', folders.la, ['Linear Algebra VO', 'Linear Algebra UE'], (s, no) => (s.kind === 'lecture' ? no <= 5 : no <= 7)),
      build('demo-p-bio', 'Biology', '#7fd1a8', folders.bio, ['Biology VO'], (_, no) => no !== 8 && no !== 9),
      build('demo-p-net', 'Computer Networks', '#f4ad55', net.id, ['Computer Networks VO'], (_, no) => no < 9),
    ],
    exams: [
      ...(d.exams ?? []).map((x) => (x === exam ? { ...x, projectId: 'demo-p-la' } : x)),
      { id: 'demo-exam-bio', title: 'Biology exam', date: plusDays(todayKey(new Date(now)), 52), eventId: 'ex2', folderIds: [folders.bio], projectId: 'demo-p-bio', createdAt: now - 6 * DAY, updatedAt: now - 6 * DAY },
    ],
  }, folders.la, now);
}

/* ------------------------------------------------------------------ other kinds of projects */

/** made-up papers: title, theme, text, [question, method, people, result, limit], read */
const PAPERS: [title: string, group: string, text: string, cells: [string, string, string, string, string], read: boolean][] = [
  ['Arlen 2021, Sleep after learning', 'Sleep and recall', 'We asked whether a night of sleep helps students remember word pairs.\n\nSixty students learned 40 word pairs, half in the evening and half in the morning. Recall was tested twelve hours later. The sleep group remembered 31 pairs, the others 24.\n\nThe study took place in one lab, and nobody slept there before.', ['Does a night of sleep help with word pairs?', 'Lab, two groups, test after 12 hours', '60 students', '31 of 40 pairs with sleep, 24 without', 'One lab, first night in a strange bed'], true],
  ['Brandt 2022, Short naps at noon', 'Naps', 'Does a nap of 20 minutes help in the afternoon?\n\nForty students napped or read a magazine, then learned a text. After a nap they answered 12 % more questions.\n\nThe effect was gone the next day.', ['Does a 20 minute nap help in the afternoon?', 'Two groups, test after one hour', '40 students', '12 % more answers, gone the next day', 'Only one text'], true],
  ['Costa 2023, Naps in real courses', 'Naps', 'We followed two seminar groups for six weeks. One of them had a quiet room for naps.\n\nThere was no difference in the exam. Students who napped felt more awake.\n\nWho napped was not assigned, students chose for themselves.', ['Do naps help over a whole course?', 'Two seminar groups, six weeks', '85 students', 'No difference in the exam', 'Students chose themselves who napped'], false],
  ['Demir 2024, Caffeine and deep sleep', 'Caffeine', 'How does coffee in the afternoon change the night?\n\nThirty adults drank coffee at 4 pm or not at all. Deep sleep was 18 minutes shorter with coffee, and word pairs learned before were recalled slightly worse.', ['Does coffee at 4 pm change deep sleep?', 'Within each person, one week', '30 adults', '18 minutes less deep sleep', 'Habitual coffee drinkers only'], false],
];
const COLS = ['Question', 'Method', 'People', 'Result', 'Limits'].map((name, i) => ({ id: `c${i}`, name }));
/** two things in the exam's own style */
const MOCK = `---
deck: Practice exam: Linear Algebra
---

## Q: Show that the kernel of a linear map is a subspace. (6 points)
A: Zero is mapped to zero. For u and v in the kernel f(u + v) = f(u) + f(v) = 0, and f(au) = a f(u) = 0.

## MC: Which statement about a 3 × 3 matrix with determinant 0 is right? (2 points)
- [ ] It can be inverted
- [x] Its columns are linearly dependent
- [ ] Its kernel is only zero
`;

function otherKinds(d: Dataset, laFolder: string, now: number): Dataset {
  const DAY = 864e5;
  const day = (n: number) => plusDays(todayKey(new Date(now)), n);
  const note = (id: string, title: string, folderId: string, content: string, more: Partial<Item> = {}): Item => ({ id, kind: 'note', title, folderId, createdAt: now - 9 * DAY, updatedAt: now - 9 * DAY, content: `# ${title}\n\n${content}\n`, ...more });
  const nap = { id: 'demo-sleep', name: 'Sleep and memory', parentId: null, color: '#b59cf5', createdAt: now };
  const spa = { id: 'demo-spa', name: 'Spanish B1', parentId: null, color: '#e9a05a', createdAt: now };
  const papers = PAPERS.map(([title, , text, , read], i) => note(`demo-pa${i}`, title, nap.id, text, read ? { readAt: now - (8 - i) * DAY } : {}));
  const sums = PAPERS.slice(0, 2).map(([title, , , [q, m, who, result, limit]], i) => note(`demo-ps${i}`, `Summary: ${title}`, nap.id, `**In one sentence:** =={green}${result}.==\n\n## What they asked\n\n${q}\n\n## How\n\n${m}, with ${who}.\n\n## What they found\n\n=={yellow}${result}.== ([[id:demo-pa${i}|${title}]])\n\n## Be careful\n\n${limit}.`, { made: { kind: 'paper', from: [`demo-pa${i}`], at: now - 8 * DAY }, readAt: now - 7 * DAY }));
  const units = ['Regular verbs', 'In the restaurant', 'The past'].map((t, i) => note(`demo-es${i}`, `Unidad ${i + 1}, ${t}`, spa.id, ['Verbs on -ar, -er and -ir follow one pattern each.\n\n- hablar: hablo, hablas, habla\n- comer: como, comes, come', '**La cuenta, por favor** means: the bill, please.\n\nYou order with *quisiera* or *me pone*.', 'The *pretérito indefinido* tells what happened once.\n\n- ayer hablé\n- el lunes comí'][i], i < 2 ? { readAt: now - 5 * DAY } : {}));
  const esGroup = d.deckGroups.find((g) => g.title === 'Spanish');
  const es = d.decks.filter((k) => k.groupId === esGroup?.id).slice(0, 2).map((k) => k.id);
  const cells = (i: number) => Object.fromEntries(COLS.map((c, n) => [c.id, { text: PAPERS[i][3][n] }]));
  const mock = quizFromMarkdown(d, MOCK, { sources: d.items.filter((i) => i.folderId === laFolder && !i.space && i.kind !== 'file').slice(0, 1), origin: 'Claude' }).quiz;
  const base = { auto: true, createdAt: now - 9 * DAY, updatedAt: now };
  const sleep: Project = {
    ...base, id: 'demo-p-sleep', title: 'Sleep and memory', color: '#b59cf5', type: 'research', folderId: nap.id, make: ['paper', 'facts'], groups: ['Sleep and recall', 'Naps', 'Caffeine'],
    goals: [{ id: 'demo-g1', title: 'First draft', date: day(24) }, { id: 'demo-g2', title: 'Submission', date: day(61) }],
    sessions: [
      ...PAPERS.map(([, group], i): ProjectSession => ({ id: `demo-pa-s${i}`, kind: 'lecture', title: papers[i].title, group, itemIds: [papers[i].id], asked: ['paper', 'facts'] })),
      { id: 'demo-ch1', kind: 'exercise', title: 'Introduction', date: day(9) },
      { id: 'demo-ch2', kind: 'exercise', title: 'Methods', date: day(17) },
      { id: 'demo-mt1', kind: 'event', title: 'Meeting with supervisor', date: day(6), time: '11:00' },
    ],
    compare: { cols: COLS, rows: [0, 1, 2].map((i) => ({ itemId: papers[i].id, cells: cells(i) })), agree: '- Sleep soon after learning helps in the lab\n- Small groups of students everywhere', differ: '- Brandt sees better answers after a nap, Costa sees no difference in the exam', at: now - DAY },
    map: {
      from: [0, 1, 2, 3].map((i) => papers[i].id), at: now - DAY,
      topics: [
        { id: 't1', name: 'Sleep and memory', text: 'How sleep helps to keep what was learned.', main: true, items: papers.map((i) => ({ itemId: i.id })) },
        { id: 't2', name: 'Night sleep', text: 'Recall after a night is better than after the same time awake.', items: [{ itemId: papers[0].id }, { itemId: papers[3].id }] },
        { id: 't3', name: 'Naps', text: 'Short sleep at noon. Helps the same day, less so later.', items: [{ itemId: papers[1].id }, { itemId: papers[2].id }] },
        { id: 't4', name: 'Deep sleep', text: 'The part of the night that seems to matter most for facts.', items: [{ itemId: papers[3].id }] },
        { id: 't5', name: 'Caffeine', text: 'Coffee in the afternoon shortens deep sleep.', items: [{ itemId: papers[3].id }] },
        { id: 't6', name: 'Exams in real courses', text: 'What is left of the effect outside the lab.', items: [{ itemId: papers[2].id }] },
        { id: 't7', name: 'Long term effects', text: 'None of the papers looks further than six weeks.', items: [] },
      ],
      links: [{ a: 't1', b: 't2', label: 'strongest effect' }, { a: 't1', b: 't3' }, { a: 't2', b: 't4', label: 'most of it in' }, { a: 't5', b: 't4', label: 'shortens' }, { a: 't3', b: 't6', label: 'no difference' }, { a: 't1', b: 't7', label: 'open' }],
    },
  };
  const spanish: Project = {
    ...base, id: 'demo-p-es', title: 'Spanish B1', color: '#e9a05a', type: 'language', folderId: spa.id, make: ['vocab', 'grammar', 'reading', 'practice'], level: 'B1', words: 10,
    sessions: [...units.map((i, n): ProjectSession => ({ id: `demo-es-s${n}`, kind: 'lecture', title: i.title, itemIds: [i.id], asked: ['vocab', 'grammar', 'reading', 'practice'] })), { id: 'demo-tandem', kind: 'event', title: 'Tandem', date: day(3), time: '18:00' }],
  };
  return {
    ...d,
    folders: [...d.folders, nap, spa],
    items: [...d.items, ...papers, ...sums, ...units],
    decks: d.decks.map((k) => (es.includes(k.id) && !k.sourceItemId ? { ...k, sourceItemId: units[es.indexOf(k.id)].id } : k)),
    quizSets: [...d.quizSets, { ...mock, id: 'demo-mock', exam: { minutes: 20 } }],
    projects: [
      ...d.projects!.map((p) => (p.id === 'demo-p-la' ? { ...p, admission: 50, sessions: p.sessions.map((s, i) => (s.kind === 'exercise' && s.done ? { ...s, points: { got: [14, 9, 17, 11, 16, 8, 13][i % 7], of: 20 } } : s)) } : p)),
      sleep,
      spanish,
    ],
  };
}
