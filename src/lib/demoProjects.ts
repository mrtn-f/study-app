/* Demo data: three study projects in the middle of a term, and the courses of the sample MyCalendar (demoData.ts, src/demo.ts). */
import type { Dataset, Item, Project, ProjectSession } from '../types';
import { todayKey } from './ids';
import { lectureNo } from './quizPage';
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
  return {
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
  };
}
