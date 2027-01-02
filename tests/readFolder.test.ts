import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Project } from '../src/types';
import { bringFiles } from '../src/lib/projectFiles';
import { settle, unsorted } from '../src/lib/projects';
import { documentsIn, pathOf, readEntries } from '../src/lib/readFolder';

type Tree = { [name: string]: Tree | string };
/** a folder as the browser hands it over: its content comes in portions */
const entry = (name: string, x: Tree | string): FileSystemEntry =>
  (typeof x === 'string'
    ? { name, isFile: true, isDirectory: false, file: (ok: (f: File) => void) => ok(new File([x], name)) }
    : { name, isFile: false, isDirectory: true, createReader: () => { const kids = Object.entries(x).map(([n, y]) => entry(n, y)); return { readEntries: (ok: (e: FileSystemEntry[]) => void) => ok(kids.splice(0, 2)) }; } }) as unknown as FileSystemEntry;
const TREE: Tree = { 'Lecture 1.md': 'a', 'Lecture 2.md': 'b', '.DS_Store': 'x', 'plot.png': 'x', Exercises: { 'Sheet 1.md': 'c', '2026': { deep: { 'Sheet 2.md': 'd' } } }, '.git': { 'readme.md': 'x' } };

describe('a whole folder', () => {
  it('is read with all its subfolders, hidden files stay out', async () => {
    const list = await readEntries([entry('Statistics', TREE)]);
    expect(list.map((s) => [...s.path, s.file.name].join('/')).sort()).toEqual(['Statistics/Exercises/2026/deep/Sheet 2.md', 'Statistics/Exercises/Sheet 1.md', 'Statistics/Lecture 1.md', 'Statistics/Lecture 2.md', 'Statistics/plot.png']);
    const { files, left } = documentsIn(list);
    expect([files.length, left]).toEqual([4, 1]);
    expect(pathOf(files.find((f) => f.name === 'Sheet 2.md')!)).toEqual(['Exercises', '2026', 'deep']);
  });
  it('two folders keep their names, a single file is always taken', async () => {
    const two = documentsIn(await readEntries([entry('A', { 'a.md': '' }), entry('B', { 'b.md': '' })]));
    expect(two.files.map(pathOf)).toEqual([['A'], ['B']]);
    expect(documentsIn(await readEntries([entry('x.png', 'x')]))).toMatchObject({ left: 0, files: [{ name: 'x.png' }] });
  });
  it('comes into the project’s folder with its subfolders, and nothing is sorted or written by itself', async () => {
    const p = { id: 'p', title: 'S', color: '', folderId: 'f', make: ['review'], auto: true, createdAt: 1, updatedAt: 1, sessions: [{ id: 'l1', kind: 'lecture', date: '2026-12-01' }] } as Project;
    let d: Dataset = { ...emptyDataset(), folders: [{ id: 'f', name: 'S', parentId: null, color: '', createdAt: 0 }, { id: 'ex', name: 'exercises', parentId: 'f', color: '', createdAt: 0 }], projects: [p] };
    const { files } = documentsIn(await readEntries([entry('Statistics', TREE)]));
    await bringFiles((fn) => (d = fn(d)), p, files);
    d = settle(d);
    const where = (id: string | null): string => { const f = d.folders.find((x) => x.id === id)!; return f.parentId ? `${where(f.parentId)}/${f.name}` : f.name; };
    expect(d.items.map((i) => `${where(i.folderId)}/${i.title}`).sort()).toEqual(['S/Lecture 1', 'S/Lecture 2', 'S/exercises/2026/deep/Sheet 2', 'S/exercises/Sheet 1']);
    expect(d.projects![0].sessions).toEqual(p.sessions);
    expect(unsorted(d, d.projects![0])).toHaveLength(4);
    expect(d.wishes ?? []).toEqual([]);
    // put at a lecture on purpose, it is there at once
    await bringFiles((fn) => (d = fn(d)), d.projects![0], [new File(['x'], 'Notes.md')], () => 'l1');
    expect(d.projects![0].sessions[0].itemIds).toHaveLength(1);
  });
});
