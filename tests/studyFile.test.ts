import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { addStudyFile, connectedTo, extrasFor, itemsWith, packStudyFile, readStudyFile } from '../src/lib/studyFile';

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

describe('bundles', () => {
  const srs = { due: 5, interval: 9, ease: 2, reps: 3, lapses: 1 };
  const d: Dataset = {
    ...emptyDataset(),
    folders: [{ id: 'fold-1', name: 'Bio', parentId: null, color: '#000', createdAt: 1 }],
    items: [main, two, { ...note, folderId: 'fold-1', reviewDue: '2026-01-01', uniTasks: [{ id: 't', title: 'T' }] }, other],
    deckGroups: [
      { id: 'g-uni', title: 'Uni', parentId: null, color: '#000', createdAt: 1, updatedAt: 1 },
      { id: 'g-bio', title: 'Bio', parentId: 'g-uni', color: '#000', createdAt: 1, updatedAt: 1 },
    ],
    decks: [
      { id: 'deck-1', title: 'Cells', folderId: 'fold-1', sourceItemId: 'i-note', color: '#000', createdAt: 1, updatedAt: 1, groupId: 'g-bio' },
      { id: 'deck-2', title: 'By card', folderId: null, color: '#000', createdAt: 1, updatedAt: 1 },
      { id: 'deck-3', title: 'Unrelated', folderId: null, color: '#000', createdAt: 1, updatedAt: 1 },
    ],
    cards: [
      { id: 'card-1', deckId: 'deck-1', type: 'basic', front: 'deck-1 ![x](file:file-card)', back: 'b', source: { itemId: 'i-note', anchor: 'intro' }, srs, seenAt: 4, createdAt: 1 },
      { id: 'card-2', deckId: 'deck-2', type: 'basic', front: 'q', source: { itemId: 'i-note' }, srs, createdAt: 1 },
      { id: 'card-3', deckId: 'deck-2', type: 'basic', front: 'q', source: { itemId: 'i-other' }, srs, createdAt: 1 },
      { id: 'card-4', deckId: 'deck-3', type: 'basic', front: 'q', srs, createdAt: 1 },
    ],
    quizSets: [{ id: 'quiz-1', title: 'Quiz', sourceItemIds: ['i-note', 'i-other'], folderId: 'fold-1', questions: [{ id: 'qq-1', type: 'tf', front: 'q ![y](file:file-quiz)', truth: true, source: { itemId: 'i-note' } }], createdAt: 1, updatedAt: 1 }],
  };
  it('brings documents, sets and quizzes back with their links', async () => {
    const c = connectedTo(d, ['i-note']);
    expect([c.decks.map((k) => k.id), c.quizzes.map((z) => z.id)]).toEqual([['deck-1', 'deck-2'], ['quiz-1']]);
    const items = [d.items[2]];
    const { bytes, problems } = await packStudyFile(items, file, extrasFor(d, items, { deckIds: ['deck-1', 'deck-2'], quizIds: ['quiz-1'], folderIds: ['fold-1'] }));
    expect(problems).toEqual([]);
    const s = await readStudyFile(bytes, id, 'dest', 99);
    const out = addStudyFile({ ...emptyDataset(), deckGroups: [d.deckGroups[0]] }, s);
    const doc = out.items[0];
    expect(out.folders[0]).toMatchObject({ name: 'Bio', parentId: 'dest' });
    expect(doc.folderId).toBe(out.folders[0].id);
    expect([doc.reviewDue, doc.uniTasks]).toEqual([undefined, undefined]);
    const [cells, byCard] = out.decks;
    expect(cells).toMatchObject({ title: 'Cells', sourceItemId: doc.id, folderId: out.folders[0].id });
    expect(byCard).toMatchObject({ folderId: 'dest', groupId: null });
    // the superset is found again or made
    expect(out.deckGroups.map((g) => g.title)).toEqual(['Uni', 'Bio']);
    expect(cells.groupId).toBe(out.deckGroups[1].id);
    const card = out.cards.find((x) => x.deckId === cells.id)!;
    expect(card).toMatchObject({ source: { itemId: doc.id, anchor: 'intro' }, srs: { reps: 0, due: 0 } });
    expect(card.seenAt).toBeUndefined();
    expect(card.front.startsWith('deck-1 ')).toBe(true);
    const stored = s.files.map((f) => f.id);
    expect(stored).toContain(/file:([\w-]+)/.exec(card.front)![1]);
    expect(stored).toContain(/file:([\w-]+)/.exec(out.quizSets[0].questions[0].front)![1]);
    // a card about a document that wasn't exported keeps only its name
    expect(out.cards.find((x) => x.source?.title)!.source).toEqual({ title: 'Private' });
    expect(out.quizSets[0]).toMatchObject({ sourceItemIds: [doc.id], questions: [{ source: { itemId: doc.id } }] });
    expect(JSON.stringify(out)).not.toMatch(/"(i-note|deck-1|deck-2|quiz-1|card-1|fold-1)"/);
  });
  it('a document alone still opens in older versions', async () => {
    const { bytes } = await packStudyFile([note], file, extrasFor(d, [note], {}));
    const z = await JSZip.loadAsync(bytes);
    expect(JSON.parse(await z.file('mystudy.json')!.async('string')).version).toBe(1);
  });
});
