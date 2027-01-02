import { describe, expect, it } from 'vitest';
import { projectLecture, projectSet, projectText } from '../mcp/projects';
import { quizRead } from '../mcp/tools';
import { scoreOf } from '../src/lib/quizPage';
import { lectureOf, lectureQuizzes } from '../src/lib/lectures';
import { demoDataset } from '../src/lib/demoData';
import { termMarks } from '../src/lib/projectPlan';
import type { Dataset, Item } from '../src/types';

const NOW = new Date('2027-01-02T10:00:00').getTime();
const note = (id: string, title: string): Item => ({ id, kind: 'note', title, folderId: 'f', createdAt: 1, updatedAt: 1, content: `# ${title}\n\nText.` });
const base = (): Dataset => ({ rev: 1, folders: [{ id: 'f', name: 'Sleep', parentId: null, color: '#fff', createdAt: 1 }], items: [note('a', 'Arlen 2021'), note('b', 'Brandt 2022'), note('o', 'Exam 2024')], decks: [], cards: [], deckGroups: [], quizzes: [], quizSets: [], bin: [], settings: { ui: {} } }) as unknown as Dataset;
const make = (d: Dataset, a: Parameters<typeof projectSet>[1]) => projectSet(d, a, NOW);

describe('connector: kinds of projects', () => {
  it('a research project gets its own texts, words and themes', () => {
    const r = make(base(), { title: 'Sleep', folder: 'Sleep', type: 'research', themes: ['Naps'], goals: [{ title: 'Submission', date: '2027-03-01' }] });
    const p = r.d.projects![0];
    expect(p).toMatchObject({ type: 'research', make: ['paper', 'facts'], groups: ['Naps'], goals: [{ title: 'Submission', date: '2027-03-01' }] });
    const text = projectText(r.d, 'Sleep', NOW);
    expect(text).toContain('Kind: Research');
    expect(text).toContain('papers and own chapters');
    expect(text).toContain('Submission 2027-03-01');
    expect(text).toContain('(paper), the default');
    expect(text).not.toMatch(/Lecture/);
  });
  it('prompts, points for the exam, what counts as done and back to the default', () => {
    let d = make(base(), { title: 'LA', folder: 'Sleep' }).d;
    d = make(d, { project: 'LA', prompts: { review: 'Short.', summary: 'One page.' }, admission: 50, needs: ['read', 'review'], words_a_day: 0 }).d;
    expect(d.projects![0]).toMatchObject({ reviewPrompt: 'Short.', prompts: { summary: 'One page.' }, admission: 50, needs: ['read', 'review'] });
    // another prompt leaves these alone
    d = make(d, { project: 'LA', cards_prompt: 'Few cards.', prompts: { review: '' } }).d;
    expect(d.projects![0]).toMatchObject({ cardsPrompt: 'Few cards.', prompts: { summary: 'One page.' } });
    expect(d.projects![0].reviewPrompt).toBeUndefined();
    expect(make(d, { project: 'LA', prompts: { nope: 'x' } }).msg).toContain('no text called nope');
    expect(make(d, { project: 'LA', goals: [{ title: 'x', date: 'soon' }] }).d).toBe(d);
  });
  it('parts are added, files move, old exams are set apart, points are entered', () => {
    let d = make(base(), { title: 'LA', folder: 'Sleep' }).d;
    d = projectLecture(d, { project: 'LA', lecture: 'Vectors', add: 'lecture', documents: ['Arlen 2021'] }, NOW).d;
    d = projectLecture(d, { project: 'LA', lecture: 'Matrices', add: 'lecture' }, NOW).d;
    const at = (name: string) => d.projects![0].sessions.find((s) => s.title === name);
    expect(at('Vectors')?.itemIds).toEqual(['a']);
    d = projectLecture(d, { project: 'LA', lecture: 'Matrices', documents: ['Arlen 2021'] }, NOW).d;
    expect(at('Matrices')?.itemIds).toEqual(['a']);
    expect(d.projects![0].sessions.flatMap((s) => s.itemIds ?? []).filter((i) => i === 'a')).toHaveLength(1);
    d = projectLecture(d, { project: 'LA', documents: ['Exam 2024'], to: 'old exams' }, NOW).d;
    expect(d.projects![0].oldExams).toEqual(['o']);
    d = projectLecture(d, { project: 'LA', lecture: 'Sheet 1', add: 'exercise' }, NOW).d;
    d = projectLecture(d, { project: 'LA', lecture: 'Sheet 1', points: { got: 12, of: 20 }, title: 'Sheet one' }, NOW).d;
    expect(at('Sheet one')?.points).toEqual({ got: 12, of: 20 });
    expect(projectText(d, 'LA', NOW)).toContain('Exercise points: 12 of 20 (60 %)');
    d = projectLecture(d, { project: 'LA', lecture: 'Sheet one', points: { got: 0, of: 0 } }, NOW).d;
    expect(at('Sheet one')?.points).toBeUndefined();
  });
  it('asks the Mac for a text over everything, finishes and opens again', () => {
    // a note would be a chapter of the user's own, papers are PDFs
    const b = base();
    let d = make({ ...b, items: b.items.map((i) => ({ ...i, kind: 'pdf' as const, fileId: i.id })) }, { title: 'Sleep', folder: 'Sleep', type: 'research' }).d;
    d = projectLecture(d, { project: 'Sleep', documents: ['Arlen 2021', 'Brandt 2022'] }, NOW).d;
    d = make(d, { project: 'Sleep', write_over_all: 'compare', columns: ['Method', 'Result'] }).d;
    expect(d.wishes!.find((w) => w.across)?.across).toMatchObject({ make: 'compare', cols: [{ name: 'Method' }, { name: 'Result' }] });
    d = make(d, { project: 'Sleep', finished: true }).d;
    expect(d.projects![0].finished).toBe(NOW);
    expect(d.wishes).toHaveLength(0);
    expect(make(d, { project: 'Sleep', finished: false }).d.projects![0].finished).toBeUndefined();
  });
});

describe('the sample projects', () => {
  const demo = () => { Object.assign(URL, { createObjectURL: () => 'blob:x' }); return demoDataset(); };
  it('a practice exam counts by its points and belongs to no lecture', () => {
    const d = demo();
    const z = d.quizSets.find((x) => x.exam)!;
    const item = d.items.find((i) => i.id === z.sourceItemIds[0])!;
    expect(lectureQuizzes(d, lectureOf(d, item.id)!).some((x) => x.id === z.id)).toBe(false);
    const attempt = { id: 'q', deckId: '', quizId: z.id, at: NOW, total: 2, correct: 1, answered: 2, cardIds: z.questions.map((q) => q.id), points: { got: 6, of: 8 } };
    expect(scoreOf(attempt)).toBe(75);
    expect(quizRead({ ...d, quizzes: [attempt] } as Dataset, z.id, NOW)).toMatch(/practice exam of 20 minutes[\s\S]*6 of 8 points/);
  });
  it('appointments have no number, so they are not in the view by sessions', () => {
    const all = [{ s: { id: '1', kind: 'event' as const, date: '2027-01-05' }, look: 'soon' }, { s: { id: '2', kind: 'lecture' as const }, look: 'open' }];
    expect(termMarks(all, true).shown.map((x) => x.s.id)).toEqual(['2']);
    expect(termMarks(all, false).shown.map((x) => x.s.id)).toEqual(['1']);
  });
});

describe('templates', () => {
  it('a new project is set up like one, and what is asked for wins', () => {
    const t = { id: 't', name: 'Lab', setup: { type: 'research' as const, make: ['quiz' as const], auto: false, quizPrompt: 'Hard ones', about: 'Lab' }, createdAt: 1, updatedAt: 1 };
    const d = { ...({ items: [], folders: [], cards: [], decks: [], quizSets: [], supersets: [], exams: [], projects: [] } as unknown as Dataset), projectTypes: [t] };
    const a = make(d, { title: 'X', template: 'lab' }).d.projects![0];
    expect([a.type, a.make, a.auto, a.quizPrompt, a.about]).toEqual(['research', ['quiz'], false, 'Hard ones', 'Lab']);
    const b = make(d, { title: 'X', template: 'Lab', auto: true, quiz_prompt: 'Easy' }).d.projects![0];
    expect([b.make, b.auto, b.quizPrompt]).toEqual([['quiz'], true, 'Easy']);
    expect(make(d, { title: 'X', template: 'none' }).msg).toContain('Known: Lab');
  });
});
