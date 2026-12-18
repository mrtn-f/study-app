import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { binEntries, copyEntries, isUntouchedNew, moveEntries, renameEntry, trail, uniqueName } from '../src/lib/explorer';
import { fileIdsOf } from '../src/lib/files';
import { addPaper, defaultPaper, paperOf, removePaper, setDefaultPaper, sheetOf, validPaper, withPaper } from '../src/lib/papers';
import { libraryOrganize } from '../mcp/tools';

const item = (id: string, title: string, folderId: string | null, extra: Partial<Item> = {}): Item => ({ id, kind: 'note', title, folderId, createdAt: 0, updatedAt: 0, content: 'x', ...extra });
function lib(): Dataset {
  const d = emptyDataset();
  d.folders = [
    { id: 'a', name: 'Uni', parentId: null, color: '#000', createdAt: 0 },
    { id: 'b', name: 'Algebra', parentId: 'a', color: '#000', createdAt: 0 },
    { id: 'n', name: 'Ideas', parentId: null, color: '#000', createdAt: 0, space: 'pages' },
  ];
  d.items = [item('i1', 'Slides.pdf', 'b', { kind: 'pdf', fileId: 'f1' }), item('i2', 'Notes', 'a'), item('p1', 'Quick', 'n', { space: 'pages' })];
  return d;
}

describe('file explorer', () => {
  it('names copies like Finder', () => {
    expect(uniqueName(['Notes'], 'Notes')).toBe('Notes copy');
    expect(uniqueName(['Notes', 'Notes copy'], 'Notes')).toBe('Notes copy 2');
    expect(uniqueName(['Slides.pdf'], 'Slides.pdf')).toBe('Slides copy.pdf');
    expect(uniqueName([], 'Free')).toBe('Free');
  });
  it('moves files and folders, never a folder into itself', () => {
    const d = lib();
    const r = moveEntries(d, { items: ['i1'], folders: [] }, null);
    expect(r.data.items.find((i) => i.id === 'i1')!.folderId).toBeNull();
    const bad = moveEntries(d, { items: [], folders: ['a'] }, 'b');
    expect(bad.skipped).toBe(1);
    expect(bad.data).toBe(d);
    // Notes-space things are left alone
    expect(moveEntries(d, { items: ['p1'], folders: [] }, 'a').moved).toBe(0);
  });
  it('copies a folder with everything inside, with fresh ids', () => {
    const d = lib();
    const r = copyEntries(d, { items: [], folders: ['a'] }, null, 5);
    const top = r.data.folders.find((f) => f.id === r.ids.folders[0])!;
    expect(top.name).toBe('Uni copy');
    const sub = r.data.folders.find((f) => f.parentId === top.id)!;
    expect(sub.name).toBe('Algebra');
    const pdf = r.data.items.find((i) => i.folderId === sub.id)!;
    expect(pdf.fileId).toBe('f1');
    expect(pdf.id).not.toBe('i1');
    expect(r.data.items).toHaveLength(5);
    // copying a folder into its own subfolder puts the copy next to it
    const r2 = copyEntries(d, { items: [], folders: ['a'] }, 'b');
    expect(r2.data.folders.find((f) => f.id === r2.ids.folders[0])!.parentId).toBeNull();
  });
  it('renames, bins several at once, and finds the path', () => {
    let d = renameEntry(lib(), 'folder', 'b', ' Linear algebra ');
    expect(trail(d, 'b').map((f) => f.name)).toEqual(['Uni', 'Linear algebra']);
    const r = binEntries(d, { items: ['i1', 'i2'], folders: ['b'] });
    // i1 went with its folder, so two entries
    expect(r.entryIds).toHaveLength(2);
    expect(r.data.items.map((i) => i.id)).toEqual(['p1']);
    d = renameEntry(d, 'item', 'i2', '   ');
    expect(d.items.find((i) => i.id === 'i2')!.title).toBe('Notes');
  });
  it('knows an untouched new page or notebook', () => {
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: '' }))).toBe(true);
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: 'hi' }))).toBe(false);
    expect(isUntouchedNew(item('x', 'Physics', null, { content: '' }))).toBe(false);
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: '', space: 'pages' }))).toBe(false);
    const nb = item('x', 'Untitled notebook', null, { kind: 'notebook', content: undefined, sheets: [sheetOf('dark:grid')] });
    expect(isUntouchedNew(nb)).toBe(true);
    expect(isUntouchedNew({ ...nb, sheets: [{ ...nb.sheets![0], ink: [{ tool: 'pen', color: '#000', width: 1, pts: [] }] }] })).toBe(false);
  });
});

describe('notebook papers', () => {
  const paper = { id: 'pp1', name: 'Music', fileId: 'bf', kind: 'image' as const, ratio: 1.5, createdAt: 0 };
  it('makes pages on light, dark and custom paper', () => {
    expect(paperOf(sheetOf('grid'))).toBe('grid');
    expect(sheetOf('dark:dotted')).toMatchObject({ template: 'dotted', dark: true });
    const c = sheetOf('custom:pp1', [paper]);
    expect(c.bg).toMatchObject({ fileId: 'bf', paper: 'pp1' });
    expect(c.ratio).toBe(1.5);
    expect(paperOf(c)).toBe('custom:pp1');
    // unknown or removed papers fall back to lined
    expect(validPaper('custom:gone', [paper])).toBe('lined');
    expect(validPaper('dark:nope')).toBe('lined');
  });
  it('switches a page to another paper and back keeping its ink', () => {
    const s = { ...sheetOf('lined'), ink: [{ tool: 'pen' as const, color: '#000', width: 1, pts: [] }] };
    const c = withPaper(s, 'custom:pp1', [paper]);
    expect(c.ink).toHaveLength(1);
    expect(c.ratio).toBe(1.5);
    const back = withPaper(c, 'dark:lined', [paper]);
    expect(back.bg).toBeUndefined();
    expect(back.dark).toBe(true);
    expect(back.ratio).toBeCloseTo(Math.SQRT2);
  });
  it('keeps the default and custom papers in settings, and their files alive', () => {
    let d = addPaper(emptyDataset(), paper);
    d = setDefaultPaper(d, 'custom:pp1');
    expect(defaultPaper(d)).toBe('custom:pp1');
    expect(fileIdsOf(d).has('bf')).toBe(true);
    d = removePaper(d, 'pp1');
    expect(defaultPaper(d)).toBe('lined');
    expect(fileIdsOf(d).has('bf')).toBe(false);
  });
});

describe('connector: library_organize', () => {
  it('creates paths, moves, copies and renames', () => {
    let r = libraryOrganize(lib(), { action: 'create_folder', kind: 'folder', to: 'Uni / Physics' });
    expect(r.d.folders.filter((f) => f.name === 'Physics')).toHaveLength(1);
    r = libraryOrganize(r.d, { action: 'move', kind: 'file', target: 'Slides.pdf', to: 'Uni / Physics' });
    const phys = r.d.folders.find((f) => f.name === 'Physics')!;
    expect(r.d.items.find((i) => i.id === 'i1')!.folderId).toBe(phys.id);
    r = libraryOrganize(r.d, { action: 'copy', kind: 'folder', target: 'Uni / Physics', to: '' });
    expect(r.msg).toContain('Physics');
    expect(r.d.folders.filter((f) => f.name === 'Physics' && f.parentId === null)).toHaveLength(1);
    r = libraryOrganize(r.d, { action: 'rename', kind: 'file', target: 'Notes', to: 'Lecture notes' });
    expect(r.d.items.find((i) => i.id === 'i2')!.title).toBe('Lecture notes');
    expect(libraryOrganize(r.d, { action: 'move', kind: 'folder', target: 'Uni', to: 'Uni / Algebra' }).msg).toMatch(/itself/);
  });
});
