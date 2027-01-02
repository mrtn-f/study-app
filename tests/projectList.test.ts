import { describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { currentSession, neediest, projectRows, snake } from '../src/lib/projectList';
import { projectState } from '../src/lib/projects';
import { finishProject } from '../src/lib/projectWeek';
import { packStudyFile, projectBundle } from '../src/lib/studyFile';
import { NAV_KEYS, navPageFor } from '../src/lib/shortcuts';
import { ACTIONS } from '../src/lib/commands';
import { sectionOf } from '../src/nav';
import { importProjects } from '../src/lib/projectFiles';

const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const doc = (id: string): Item => ({ id, kind: 'pdf', title: id, folderId: 'f', pages: 20, createdAt: 0, updatedAt: 0 });
const proj = (id: string, x: Partial<Project> = {}): Project => ({ id, title: id, color: '#fff', folderId: 'f', sessions: [], make: [], auto: true, createdAt: 0, updatedAt: 0, ...x });
const base = (projects: Project[], x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), projects, ...x });

describe('all projects', () => {
  it('lists the active ones first, then paused, then finished, the last finished first', () => {
    const d = base([proj('old', { finished: 1, paused: true }), proj('b'), proj('rest', { paused: true }), proj('new', { finished: 2, paused: true }), proj('a')]);
    expect(projectRows(d, NOW).map((r) => `${r.p.id} ${r.group}`)).toEqual(['b active', 'a active', 'rest paused', 'new finished', 'old finished']);
  });
  it('says how far one is, what is open today and the days until its next goal', () => {
    const p = proj('p', {
      sessions: [
        { id: 's1', kind: 'lecture', date: '2026-12-01', itemIds: ['i1'], done: 1 },
        { id: 's2', kind: 'lecture', date: '2026-12-08', itemIds: ['i2'] },
        { id: 's3', kind: 'lecture', date: '2027-01-05' },
      ],
      oldExams: ['i3', 'gone'],
      goals: [{ id: 'g', title: 'Talk', date: '2027-03-01' }],
    });
    const d = base([p], { items: [doc('i1'), doc('i2'), doc('i3')], exams: [{ id: 'x', title: 'Final', date: '2027-01-08', folderIds: ['f'], projectId: 'p', createdAt: 0, updatedAt: 0 }] });
    const [r] = projectRows(d, NOW);
    expect([r.st.done, r.st.lectures, r.files]).toEqual([1, 3, 3]);
    expect(r.goal).toEqual({ title: 'Final', date: '2027-01-08', examId: 'x', days: 10 });
    expect(r.today.map((x) => x.key)).toContain('s2:read');
    expect(r.minutes).toBeGreaterThan(0);
    expect(r.ready).toBe(false);
  });
  it('plans nothing for paused and finished ones, and a finished one counts no days', () => {
    const p = proj('p', { sessions: [{ id: 's', kind: 'lecture', date: '2026-12-08', itemIds: ['i1'] }], goals: [{ id: 'g', title: 'Talk', date: '2027-03-01' }] });
    const d = base([p], { items: [doc('i1')] });
    expect(projectRows({ ...d, projects: [{ ...p, paused: true }] }, NOW)[0]).toMatchObject({ today: [], minutes: 0, goal: { days: 62 } });
    const [r] = projectRows(finishProject(d, 'p', NOW), NOW);
    expect([r.group, r.today, r.goal]).toEqual(['finished', [], undefined]);
  });
  it('is empty without projects', () => expect(projectRows(emptyDataset(), NOW)).toEqual([]));
});

describe('the Projects section', () => {
  it('stands between Home and the Library and holds the page of a project', () => {
    expect(NAV_KEYS.map((k) => k.page).slice(0, 3)).toEqual(['start', 'projects', 'library']);
    expect(navPageFor({ metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, code: 'KeyP' } as KeyboardEvent)).toBe('projects');
    expect([sectionOf('project'), sectionOf('exam'), sectionOf('lecture')]).toEqual(['projects', 'start', 'library']);
    expect(ACTIONS.filter((a) => ['go-projects', 'project-import'].includes(a.id))).toHaveLength(2);
  });
  it('imports an exported project and opens it; several stay in the list; other files change nothing', async () => {
    const from = base([proj('p', { title: 'Algebra' })], { folders: [{ id: 'f', name: 'Algebra', parentId: null, color: '#fff', createdAt: 0 }] });
    const all = { comments: true, cards: true, progress: true };
    const b = projectBundle(from, 'p', all);
    const { bytes } = await packStudyFile(b.items, async () => null, b.extras);
    const file = (n: string) => new File([bytes as BlobPart], n);
    let d = emptyDataset();
    const update = (fn: (x: Dataset) => Dataset) => void (d = fn(d));
    const openStudy = vi.fn();
    await importProjects(update, { openStudy }, [file('Algebra.mystudy')]);
    expect(d.projects!.map((p) => p.title)).toEqual(['Algebra']);
    expect(openStudy).toHaveBeenCalledExactlyOnceWith('project', d.projects![0].id);
    await importProjects(update, { openStudy }, [file('a.mystudy'), file('b.mystudy')]);
    expect(d.projects).toHaveLength(3);
    const before = d;
    await importProjects(update, { openStudy }, [new File(['x'], 'slides.pdf')]);
    expect(d).toBe(before);
    expect(openStudy).toHaveBeenCalledTimes(1);
  });
});

describe('the two looks', () => {
  const held = (id: string, x = {}) => ({ id, kind: 'lecture' as const, date: '2026-12-01', ...x });
  it('puts the project in front that needs work the most, never a paused one', () => {
    const d = base([proj('calm', { sessions: [held('a', { done: 1 })] }), proj('late', { sessions: [held('b', { itemIds: ['i1'] }), held('c', { itemIds: ['i2'] })] }), proj('off', { paused: true, sessions: [held('d'), held('e'), held('f')] })], { items: [doc('i1'), doc('i2')] });
    expect(neediest(projectRows(d, NOW))?.p.id).toBe('late');
    expect(neediest(projectRows(base([proj('off', { paused: true })]), NOW))).toBeUndefined();
  });
  it('the nearer goal wins when nothing is behind', () => {
    const p = (id: string, date: string) => proj(id, { sessions: [{ id: `${id}1`, kind: 'lecture', date: '2027-01-05' }], goals: [{ id: 'g', title: 'G', date }] });
    expect(neediest(projectRows(base([p('far', '2027-06-01'), p('near', '2027-01-20')]), NOW))?.p.id).toBe('near');
  });
  it('is at the first open lecture that has documents, and at the last one when all is done', () => {
    const at = (sessions: Project['sessions']) => { const p = proj('p', { sessions }); return currentSession(projectState(base([p], { items: [doc('i1'), doc('i2')] }), p, NOW).sessions)?.s.id; };
    expect(at([held('a', { done: 1 }), held('b'), held('c', { itemIds: ['i1'] }), held('x', { kind: 'exercise' })] as never)).toBe('c');
    expect(at([held('a', { done: 1 }), held('b')])).toBe('b');
    expect(at([held('a', { done: 1 }), { id: 's', kind: 'lecture', date: '2027-01-05' }])).toBe('s');
    expect(at([held('a', { done: 1 }), held('b', { done: 1 })])).toBe('b');
    expect(at([])).toBeUndefined();
  });
  it('the path turns at the edge and comes back', () => {
    const { at, line } = snake(5, 3, 300, 100, 0, 20);
    expect(at.map((q) => [q.x, q.y])).toEqual([[50, 20], [150, 20], [250, 20], [250, 120], [150, 120]]);
    expect(line(0)).toBe('M50 20');
    expect(line(2)).toBe('M50 20 H150 H250');
    expect(line(4)).toMatch(/^M50 20 H150 H250 C\S+ 20 \S+ 120 250 120 H150$/);
  });
});
