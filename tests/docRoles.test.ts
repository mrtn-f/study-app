/* What a document of a lecture is used as: script, or the user's own review, summary, exercises (lib/projects.ts setRole). */
import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project, type ProjectSession } from '../src/types';
import { addStudyFile, packStudyFile, projectBundle, readStudyFile } from '../src/lib/studyFile';
import { askFor, hasOwn, moveDocs, placeAs, projectOf, rolesOf, sessionStates, setRole, sourcesOf, unasked, wishId } from '../src/lib/projects';
import { lectureIds, lectureOf } from '../src/lib/lectures';
import { lectureSteps } from '../src/lib/lectureSteps';
import { finishFile } from '../src/lib/projectPlan';
import { projectLecture } from '../mcp/projects';

const NOW = new Date('2027-01-10T12:00:00').getTime();
const doc = (id: string, title: string): Item => ({ id, title, kind: 'pdf', folderId: 'f', createdAt: NOW - 1000, updatedAt: 1 }) as Item;
const world = (s: Partial<ProjectSession> = {}, p: Partial<Project> = {}): Dataset => ({
  ...emptyDataset(),
  folders: [{ id: 'f', name: 'F', parentId: null, color: '#fff', createdAt: 1 }],
  items: [doc('a', 'Lecture 1.pdf'), doc('b', 'My notes.pdf'), doc('c', 'Tasks.pdf')],
  projects: [{ id: 'p', title: 'DP', color: '#fff', folderId: 'f', make: ['review', 'cards', 'exercises'], auto: true, createdAt: 1, updatedAt: 1, sessions: [{ id: 'l1', kind: 'lecture', date: '2027-01-08', itemIds: ['a', 'b', 'c'], ...s }, { id: 'l2', kind: 'lecture', date: '2027-01-09' }, { id: 'x1', kind: 'exercise' }], ...p }],
});
const P = (d: Dataset) => projectOf(d, 'p')!;
const S = (d: Dataset) => P(d).sessions[0];

describe('what a document is used as', () => {
  it('leaves the documents and becomes the lecture’s text, and comes back', () => {
    const d = setRole(world({}, { needs: ['read', 'review'] }), 'p', 'b', 'review', NOW);
    for (const id of ['a', 'b', 'c']) {
      const l = lectureOf(d, id)!;
      expect(l.docs.map((i) => i.id)).toEqual(['a', 'c']);
      expect(l.made.map((i) => [i.id, i.made!.kind])).toEqual([['b', 'review']]);
      expect(lectureIds(l)).toEqual(['a', 'c', 'b']);
    }
    expect(d.items.every((i) => !i.made)).toBe(true);
    expect(sessionStates(d, P(d), NOW)[0].text?.id).toBe('b');
    expect(lectureSteps(d, lectureOf(d, 'a')!, NOW).steps.map((x) => x.title)).toContain('Read the lecture review');
    const back = setRole(d, 'p', 'b', undefined, NOW);
    expect(S(back).as).toBeUndefined();
    expect(lectureOf(back, 'a')!.docs).toHaveLength(3);
  });
  it('is not written by Claude, nor read by it', () => {
    const d = askFor(setRole(world(), 'p', 'b', 'review', NOW), 'p', 'l1', undefined, NOW);
    expect(d.wishes!.map((w) => w.project!.make)).toEqual(['cards', 'exercises']);
    expect(d.wishes![0].cards!.itemIds).toEqual(['a', 'c']);
    expect(unasked(setRole(world(), 'p', 'b', 'review', NOW), P(setRole(world(), 'p', 'b', 'review', NOW)))).toBe(2);
    const late = setRole(askFor(world(), 'p', 'l1', undefined, NOW), 'p', 'c', 'exercises', NOW);
    expect(late.wishes!.map((w) => w.id)).toEqual([wishId('l1', 'review'), wishId('l1', 'cards')]);
    expect(S(late).asked).toEqual(['review', 'cards']);
    expect(hasOwn(late, S(late), 'exercises')).toBe(true);
  });
  it('writes only from the script when there is one, and opens it first', () => {
    const d = setRole(world(), 'p', 'c', 'script', NOW);
    expect(sourcesOf(d, S(d)).map((i) => i.id)).toEqual(['c']);
    expect(lectureOf(d, 'a')!.id).toBe('c');
    expect(lectureOf(d, 'a')!.docs.map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });
  it('works with nothing but own texts', () => {
    const d = setRole(world({ itemIds: ['b'] }), 'p', 'b', 'review', NOW);
    const l = lectureOf(d, 'b')!;
    expect([l.id, l.docs.length]).toEqual(['b', 0]);
    expect(lectureSteps(d, l, NOW).steps.length).toBeGreaterThan(0);
    expect(sourcesOf(d, S(d)).map((i) => i.id)).toEqual(['b']);
  });
  it('goes with the document when it moves', () => {
    const d = setRole(world(), 'p', 'b', 'review', NOW);
    const m = moveDocs(d, 'p', ['b'], 'l2', NOW);
    expect(P(m).sessions.map((s) => s.as)).toEqual([undefined, undefined, undefined]);
    const at = placeAs(d, 'p', 'b', 'l2', 'summary', NOW);
    expect(P(at).sessions[1]).toMatchObject({ itemIds: ['b'], as: { b: 'summary' } });
    expect(rolesOf(P(d), P(d).sessions[2])).toEqual([]);
  });
  it('finished: only the text is read, not the lecture', () => {
    const d = finishFile(setRole(world(), 'p', 'b', 'review', NOW), 'b', NOW);
    const x = sessionStates(d, P(d), NOW)[0];
    expect([x.textRead, x.read]).toEqual([true, false]);
  });
  it('is set by the connector', () => {
    const r = projectLecture(world(), { project: 'DP', lecture: 'l1', documents: ['b'], as: 'review' }, NOW);
    expect(S(r.d).as).toEqual({ b: 'review' });
    expect(r.msg).toContain('used as review');
    expect(projectLecture(world(), { project: 'DP', lecture: 'l1', documents: ['b'], as: 'grammar' }, NOW).msg).toContain('Nothing changed');
  });
});

it('is kept by export and import, for the new ids', async () => {
  const b = projectBundle(setRole(world(), 'p', 'b', 'review', NOW), 'p', { comments: true, progress: true, cards: true, marks: true });
  const bytes = (await packStudyFile(b.items, async (x) => new TextEncoder().encode(x), b.extras)).bytes;
  let n = 0;
  const out = addStudyFile(emptyDataset(), await readStudyFile(bytes, (k) => `${k}-new-${n++}`, null, 100));
  const own = out.items.find((i) => i.title === 'My notes.pdf')!.id;
  expect(own).not.toBe('b');
  expect(out.projects![0].sessions[0].as).toEqual({ [own]: 'review' });
});
