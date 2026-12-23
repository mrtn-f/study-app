import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Item } from '../src/types';
import { itemsWith, packStudyFile, readStudyFile } from '../src/lib/studyFile';

const base = { folderId: 'f1', createdAt: 1, updatedAt: 1 };
const c = { color: '#fff', createdAt: 1, x: 5, y: 6, text: '' };
const main: Item = {
  ...base, id: 'i-main', kind: 'pdf', title: 'Reading.pdf', fileId: 'file-pdf', pinned: true, page: 3,
  marks: [{ id: 'm1', page: 1, rects: [[0, 0, 1, 1]], text: 'x', color: '#ff0', createdAt: 1 }],
  excerpts: [
    { ...c, id: 'x1', kind: 'excerpt', page: 2, doc: 'i-two', markId: 'm1', group: 'g1' },
    { ...c, id: 'x2', kind: 'image', fileId: 'file-pic', group: 'g1' },
    { ...c, id: 'x3', kind: 'link', itemId: 'i-note' },
    { ...c, id: 'x4', kind: 'link', url: 'javascript:alert(1)' },
    { ...c, id: 'x5', kind: 'note', text: 'i-two' },
  ],
  wsGroups: [{ id: 'g1', x: 1, y: 2, closed: true }],
  wsLinks: [{ id: 'l1', a: { card: 'x1' }, b: { doc: 'i-two', page: 1, x: 0, y: 0 }, color: '#000', label: 'why' }],
  wsDocs: ['i-two'],
  comments: [{ id: 'c1', quote: 'x', text: 'hm', page: 1, createdAt: 1 }],
};
const two: Item = { ...base, id: 'i-two', kind: 'pdf', title: 'Slides.pdf', fileId: 'file-two' };
const note: Item = { ...base, id: 'i-note', kind: 'note', title: 'Note', content: 'see ![a](file:file-inside)' };
const other: Item = { ...base, id: 'i-other', kind: 'note', title: 'Private', content: '' };
const file = async (id: string) => new TextEncoder().encode(id);
let n = 0;
const id = (k: string) => `${k}-new-${n++}`;

describe('MyStudy files', () => {
  it('takes what belongs to the document, nothing else', () => {
    const all = [other, note, two, main];
    expect(itemsWith(main, all).map((i) => i.id)).toEqual(['i-main', 'i-note', 'i-two']);
    expect(itemsWith(main, all, false).map((i) => i.id)).toEqual(['i-main', 'i-two']);
  });
  it('comes back as it was, with new ids that fit together', async () => {
    const { bytes, problems } = await packStudyFile(itemsWith(main, [two, note]), file);
    expect(problems).toEqual([]);
    const r = await readStudyFile(bytes, id, 'here', 99);
    const m = r.items[0], byTitle = (t: string) => r.items.find((i) => i.title === t)!;
    expect(m).toMatchObject({ title: 'Reading.pdf', folderId: 'here', page: 3, marks: main.marks, wsGroups: main.wsGroups, comments: main.comments });
    expect(m.id).not.toBe('i-main');
    expect(m.pinned).toBeUndefined();
    expect(m.wsDocs).toEqual([byTitle('Slides.pdf').id]);
    expect(m.excerpts![0]).toMatchObject({ ...main.excerpts![0], doc: byTitle('Slides.pdf').id });
    expect(m.excerpts![2].itemId).toBe(byTitle('Note').id);
    expect(m.wsLinks![0]).toEqual({ ...main.wsLinks![0], b: { ...main.wsLinks![0].b, doc: byTitle('Slides.pdf').id } });
    // words stay words, and an address that isn't one is dropped
    expect(m.excerpts![4].text).toBe('i-two');
    expect(m.excerpts![3].url).toBe('');
    // every file is there under its new id
    const get = async (f?: string) => new TextDecoder().decode(await r.files.find((x) => x.id === f)!.bytes());
    expect(await get(m.fileId)).toBe('file-pdf');
    expect(await get(m.excerpts![1].fileId)).toBe('file-pic');
    expect(await get(/file:([\w-]+)/.exec(byTitle('Note').content!)![1])).toBe('file-inside');
  });
  it('says so when it is something else', async () => {
    await expect(readStudyFile(new Uint8Array([1, 2, 3]), id, null)).rejects.toThrow(/isn’t a MyStudy file/);
    const z = new JSZip();
    z.file('mystudy.json', JSON.stringify({ format: 'mystudy-document', version: 9, items: [] }));
    await expect(readStudyFile(await z.generateAsync({ type: 'uint8array' }), id, null)).rejects.toThrow(/newer version/);
  });
});
