import { describe, expect, it } from 'vitest';
import type { Dataset, Item, Project } from '../src/types';
import { topicOf, topicOfDocs, topicOfSlide } from '../src/lib/lectureNames';
import { newNames } from '../src/lib/fileNames';
import { bucketOf, OLD_EXAMS, sortByName, UNSORTED, projectOf, sessionNames, sessionStates, setNames, withoutTopic } from '../src/lib/projects';
import { projectLecture, projectSet } from '../mcp/projects';

const own = ['Linear Algebra', 'Linear Algebra VO'];
describe('the topic in a file name', () => {
  it.each([
    ['Lecture 4 – Eigenvalues.pdf', 'Eigenvalues'],
    ['LA_VL04_Eigenvalues_final.pdf', 'Eigenvalues'],
    ['LinAlg-04-Linear-maps.pdf', 'Linear maps'],
    ['04 Linear maps (2).pdf', 'Linear maps'],
    ['Eigenvalues, Lecture 4, handwritten.pdf', 'Eigenvalues'],
    ['VL_04.pdf', ''],
    ['Lecture 4 slides.pdf', ''],
    ['Linear Algebra Lecture 4 WS2026.pdf', ''],
    ['2026-11-24 VL 4 Bases and dimension.pdf', 'Bases and dimension'],
    ['Übungsblatt 3.pdf', ''],
    ['Exercise sheet 3: Gauss elimination', 'Gauss elimination'],
    ['Lecture 7 3D rotations.pdf', '3D rotations'],
    ['L05.pdf', ''],
    ['Folien Vorlesung 5 Graphen.pdf', 'Graphen'],
  ])('%s → %s', (name, topic) => expect(topicOf(name, own)).toBe(topic));
});

describe('the topic on a first slide', () => {
  it('is its largest line that is not the course, a date or a person', () => {
    expect(topicOfSlide([{ text: 'Linear Algebra', size: 40 }, { text: 'Lecture 4: Eigenvalues and', size: 32 }, { text: 'eigenvectors', size: 32 }, { text: 'Prof. Anna Muster', size: 20 }, { text: '24.11.2026', size: 14 }], own)).toBe('Eigenvalues and eigenvectors');
    expect(topicOfSlide([{ text: 'Linear Algebra', size: 40 }, { text: 'small print about the room', size: 9 }], own)).toBe('');
    expect(topicOfSlide([], own)).toBe('');
  });
});

const item = (id: string, title: string, more: Partial<Item> = {}) => ({ id, kind: 'pdf', title, fileId: `f${id}`, folderId: 'f', createdAt: 1, updatedAt: 1, ...more }) as Item;
const project = (more: Partial<Project> = {}): Project => ({
  id: 'p', title: 'Linear Algebra', color: '#fff', folderId: 'f', make: [], auto: false, createdAt: 1, updatedAt: 1,
  sessions: [
    { id: 's1', kind: 'lecture', date: '2026-11-03', itemIds: ['a', 'b'] },
    { id: 's2', kind: 'lecture', date: '2026-11-10', itemIds: ['c'] },
    { id: 's3', kind: 'lecture', date: '2026-11-17' },
    { id: 'e1', kind: 'event', title: 'Meeting' },
  ],
  ...more,
});
const data = (p: Project): Dataset => ({ items: [item('a', 'VL01 handwritten Vectors spaces.pdf', { kind: 'pdf' }), item('b', 'VL01_Vector spaces.pdf'), item('c', 'VL02.pdf')], folders: [{ id: 'f', name: 'LA', parentId: null, color: '', createdAt: 1 }], decks: [], cards: [], reviews: [], quizSets: [], quizAttempts: [], quizResults: [], uniTasks: [], deckGroups: [], projects: [p], wishes: [], exams: [], settings: { ui: {} } }) as unknown as Dataset;
const named = (d: Dataset) => [...sessionNames(d, projectOf(d, 'p')!).values()].map((x) => (x.sub ? `${x.name} | ${x.sub}` : x.name));

describe('names of lectures', () => {
  it('four ways, the slides before what was written by hand', () => {
    expect(topicOfDocs(data(project()).items.slice(0, 2), own)).toBe('Vector spaces');
    expect(named(data(project()))).toEqual(['Lecture 1: Vector spaces', 'Lecture 2', 'Lecture 3', 'Meeting']);
    expect(named(data(project({ naming: 'number' })))[0]).toBe('Lecture 1 | Vector spaces');
    expect(named(data(project({ naming: 'topic' }))).slice(0, 2)).toEqual(['Vector spaces | Lecture 1', 'Lecture 2']);
    expect(named(data(project({ naming: 'plain' })))[0]).toBe('Lecture 1');
  });
  it('a topic typed in wins, an empty one too, and two equal topics keep their numbers', () => {
    const d = setNames(data(project({ naming: 'topic' })), 'p', { topics: new Map([['s1', 'Bases'], ['s2', 'bases']]) });
    expect(named(d).slice(0, 2)).toEqual(['Lecture 1: Bases', 'Lecture 2: bases']);
    expect(named(setNames(d, 'p', { topics: new Map([['s1', ''], ['s2', undefined]]) })).slice(0, 2)).toEqual(['Lecture 1', 'Lecture 2']);
  });
  it('the first slide is asked for only when the name says nothing', () => {
    const d = data(project());
    expect(withoutTopic(d).map((x) => x.item.id)).toEqual(['c']);
    const e = { ...d, items: d.items.map((i) => (i.id === 'c' ? { ...i, heading: 'Matrices' } : i)) };
    expect(withoutTopic(e)).toEqual([]);
    expect(named(e)[1]).toBe('Lecture 2: Matrices');
  });
  it('papers keep their titles', () => {
    const d = data(project({ type: 'research', sessions: [{ id: 's', kind: 'lecture', title: 'Arlen 2021, Sleep', itemIds: ['b'] }] }));
    expect(named(d)).toEqual(['Arlen 2021, Sleep']);
  });
  it('renaming files keeps a topic that was only in the old name', () => {
    const d = data(project({ naming: 'plain' }));
    const files = newNames([{ id: 'b', title: 'VL01_Vector spaces.pdf', label: 'Lecture 1', topic: 'Vector spaces' }], { how: 'plain' });
    const r = setNames(d, 'p', { files: new Map([...files, ['a', 'Lecture 1, handwritten.pdf']]) });
    expect(r.items.find((i) => i.id === 'b')!.title).toBe('Lecture 1.pdf');
    expect(sessionNames(r, projectOf(r, 'p')!).get('s1')!.topic).toBe('Vector spaces');
  });
  it('sorts by name: number, topic, old exams; the rest stays', () => {
    const more = [item('n', 'VL 2 notes.pdf'), item('t', 'Vector spaces summary.pdf'), item('o', 'Old exam 2024.pdf'), item('z', 'Reading list.pdf'), item('y', 'Lecture 9 Norms.pdf')];
    const d0 = data(project({ auto: true, make: ['review'] as never, skip: more.map((i) => i.id) }));
    const d = { ...d0, items: [...d0.items, ...more.map((i) => (i.id === 't' ? { ...i, title: 'Vector spaces.pdf' } : i))] };
    const ids = more.map((i) => i.id);
    const r = sortByName(d, 'p', ids, new Map(), true);
    const at = (x: Dataset, i: string) => bucketOf(x, projectOf(x, 'p')!, i);
    expect([at(r, 'n'), at(r, 't'), at(r, 'o'), at(r, 'z')]).toEqual(['s2', 's1', OLD_EXAMS, UNSORTED]);
    expect(at(r, 'y')).toBe('se_y');
    expect(r.wishes!.length).toBeGreaterThan(0);
    expect(sortByName(d, 'p', ids).wishes).toEqual([]);
    const c = sortByName(d, 'p', ids, new Map([['z', 's3'], ['n', UNSORTED]]));
    expect([at(c, 'z'), at(c, 'n')]).toEqual(['s3', UNSORTED]);
  });
  it('exercise sheets have numbers too', () => {
    const d0 = data(project({ sessions: [{ id: 'l', kind: 'lecture', date: '2026-11-03' }, { id: 'x1', kind: 'exercise', date: '2026-11-04' }, { id: 'x2', kind: 'exercise', date: '2026-11-11' }] }));
    const d = { ...d0, items: [item('u', 'UE_2.pdf'), item('v', 'Übungsblatt 1.pdf')] };
    const r = projectOf(sortByName(d, 'p', ['u', 'v']), 'p')!;
    expect(r.sessions.map((s) => s.itemIds)).toEqual([undefined, ['v'], ['u']]);
  });
  it('the rows of the project and the connector say the same', () => {
    const d = data(project());
    expect(sessionStates(d, projectOf(d, 'p')!, 1)[0].name).toBe('Lecture 1: Vector spaces');
    const r = projectLecture(d, { project: 'p', lecture: 'Lecture 2', topic: 'Matrices' });
    expect(r.msg).toContain('Lecture 2: Matrices');
    expect(projectLecture(r.d, { project: 'p', lecture: 'matrices', topic: '' }).msg).toContain('Lecture 2 (');
    expect(projectOf(projectSet(r.d, { project: 'p', naming: 'topic' }).d, 'p')!.naming).toBe('topic');
  });
});
