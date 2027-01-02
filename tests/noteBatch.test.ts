import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Folder, type Item } from '../src/types';
import { restoreOf } from '../src/lib/bin';
import { binNotes, collectionPath, ensureCollectionPath, exportFiles, hasGallery, moveNotes, noteMarkdown, notePlainText, parseNoteFile, pinNotes, relinkImages, upTo } from '../src/lib/noteBatch';
import { wholeGalleryHtml, wholeHeight } from '../src/lib/gallery';
import { notesBulk } from '../mcp/tools';

const note = (id: string, title: string, content: string, patch: Partial<Item> = {}): Item => ({ id, kind: 'note', space: 'pages', title, folderId: null, createdAt: 0, updatedAt: 0, content, ...patch });
const coll = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId, color: '#fff', createdAt: 0, space: 'pages' });
const base = (): Dataset => ({
  ...emptyDataset(),
  folders: [coll('c1', 'Uni'), coll('c2', 'Algorithms', 'c1')],
  items: [
    note('n1', 'Plan', '# Plan\n\n- [ ] milk\n- [x] **bread**\n\n![pic|200](file:abcd1)\n'),
    note('n2', 'Sorting', 'Quick ==sort==', { folderId: 'c2' }),
    note('n3', 'first line', 'first line\nsecond', { autoTitle: true }),
  ],
});

describe('several notes', () => {
  it('moves, pins and bins notes together; Undo restores each', () => {
    const d = moveNotes(base(), ['n1', 'n3'], 'c1', 5);
    expect(d.items.filter((i) => i.folderId === 'c1').map((i) => i.id)).toEqual(['n1', 'n3']);
    expect(pinNotes(d, ['n1', 'n2'], true).items.filter((i) => i.pinned)).toHaveLength(2);
    const r = binNotes(d, ['n1', 'n2', 'missing'], 10);
    expect(r.entryIds).toHaveLength(2);
    expect(r.data.items.map((i) => i.id)).toEqual(['n3']);
    const back = r.entryIds.reduce((x, e) => restoreOf(x, e), r.data);
    expect(back.items.map((i) => i.id).sort()).toEqual(['n1', 'n2', 'n3']);
  });
});

describe('export', () => {
  it('Markdown with or without the title and pictures; a never-typed title is not repeated', () => {
    const [n1, , n3] = base().items;
    expect(noteMarkdown(n1)).toBe('# Plan\n\n- [ ] milk\n- [x] **bread**\n\n![pic|200](file:abcd1)\n');
    expect(noteMarkdown(n1, { title: false, images: false })).toBe('- [ ] milk\n- [x] **bread**\n');
    expect(noteMarkdown(n3)).toBe('first line\nsecond\n');
  });
  it('plain text drops the marks', () => {
    expect(notePlainText(base().items[0])).toBe('Plan\n\n☐ milk\n☑ bread\n');
    expect(notePlainText(base().items[1], { title: false })).toBe('Quick sort\n');
  });
  it('several notes: one file each in collection folders, or all in one', () => {
    const d = base();
    const each = exportFiles(d.items, d.folders, { format: 'md', title: true, images: true, together: false });
    expect(each.map((f) => f.path)).toEqual(['Plan.md', 'Uni/Algorithms/Sorting.md', 'first line.md']);
    expect(collectionPath(d.folders, 'c2')).toBe('Uni/Algorithms');
    const one = exportFiles(d.items, d.folders, { format: 'txt', title: true, images: true, together: true });
    expect(one).toHaveLength(1);
    expect(one[0].text).toContain('Sorting\n\nQuick sort');
    const same = exportFiles([note('a', 'X', 'a'), note('b', 'X', 'b')], [], { format: 'md', title: true, images: true, together: false });
    expect(same.map((f) => f.path)).toEqual(['X.md', 'X 2.md']);
  });
  it('relinks pictures for a zip', () => {
    const path = 'Uni/Algorithms/Sorting.md';
    expect(relinkImages('![a](file:abcd1) ![b](file:zzzz9)', (id) => (id === 'abcd1' ? `${upTo(path)}images/abcd1.png` : undefined))).toBe('![a](../../images/abcd1.png) ![b](file:zzzz9)');
  });
});

describe('import', () => {
  it('takes the title from front matter, the first heading or the file name', () => {
    expect(parseNoteFile('x.md', '---\ntitle: "Week 1"\ntags: a\n---\n\nHello')).toEqual({ title: 'Week 1', content: '# Week 1\n\nHello\n' });
    expect(parseNoteFile('x.md', '# Graphs\r\n\r\nBFS')).toEqual({ title: 'Graphs', content: '# Graphs\n\nBFS\n' });
    expect(parseNoteFile('folder/Shopping list.txt', 'milk\nbread')).toEqual({ title: 'Shopping list', content: '# Shopping list\n\nmilk\nbread\n' });
  });
  it('round trip: an exported note imports with the same title and text', () => {
    const n = base().items[0];
    const back = parseNoteFile('Plan.md', noteMarkdown(n));
    expect(back.title).toBe('Plan');
    expect(back.content).toBe(n.content);
  });
  it('zip folders become nested collections, reusing ones that exist', () => {
    const r = ensureCollectionPath(base(), null, ['Uni', 'Algorithms', 'Week 2']);
    expect(r.d.folders).toHaveLength(3);
    expect(r.d.folders.find((f) => f.id === r.id)).toMatchObject({ name: 'Week 2', parentId: 'c2', space: 'pages' });
    expect(ensureCollectionPath(base(), 'c1', []).id).toBe('c1');
  });
});

describe('connector: notes_bulk', () => {
  it('moves, deletes and exports several notes; unknown titles change nothing', () => {
    const m = notesBulk(base(), { notes: ['Plan', 'n3'], action: 'move', collection: 'Inbox' });
    const inbox = m.d.folders.find((f) => f.name === 'Inbox')!;
    expect(m.d.items.filter((i) => i.folderId === inbox.id)).toHaveLength(2);
    expect(notesBulk(base(), { notes: ['Plan', 'Nope'], action: 'delete' }).msg).toMatch(/^Nothing changed/);
    expect(notesBulk(base(), { notes: ['Plan', 'Sorting'], action: 'delete' }).d.bin).toHaveLength(2);
    const ex = notesBulk(base(), { notes: ['Plan', 'Sorting'], action: 'export' });
    expect(ex.text).toContain('# Sorting\n\nQuick ==sort==');
    expect(ex.text).not.toContain('file:abcd1');
  });
});

describe('PDF with whole gallery pictures', () => {
  const pics = [
    { src: 'file:b_1', head: 'A <b>', cap: 'Words', crop: { x: 10, y: 10, z: 3 } },
    { src: 'file:b_2', head: '', cap: '' },
  ];
  it('shows each picture uncut with its words below it', () => {
    const html = wholeGalleryHtml({ size: 's', scroll: true, pics }, (s) => `/x/${s}`, () => '200mm');
    expect(html.match(/<figure>/g)).toHaveLength(2);
    expect(html).toContain('<img src="/x/file:b_1" alt="A &lt;b&gt;" style="max-height:200mm"><figcaption><b>A &lt;b&gt;</b><span>Words</span></figcaption>');
    expect(html).not.toMatch(/scale|g-scroll|object-/);
    expect(html.match(/<figcaption>/g)).toHaveLength(1);
  });
  it('leaves room for the words on every paper, and less for the picture when they are long', () => {
    const long = { head: 'Head', cap: 'word '.repeat(200) };
    for (const paper of ['A4', 'A5', 'Letter'] as const)
      for (const wide of [false, true]) {
        const short = wholeHeight({ head: 'Head', cap: 'x' }, paper, wide);
        expect(short).toBeLessThan((wide ? { A4: 210, A5: 148, Letter: 216 } : { A4: 297, A5: 210, Letter: 279 })[paper] - 40);
        expect(wholeHeight(long, paper, wide)).toBeLessThan(short);
      }
    expect(wholeHeight({ head: '', cap: 'word '.repeat(5000) })).toBe(Math.round((297 - 34) / 3));
  });
  it('is offered only for notes with pictures in a gallery', () => {
    const n = (content: string) => ({ content }) as Item;
    expect(hasGallery(n('a\n\n::: gallery m scroll\n![H](file:b_1) c\n:::'))).toBe(true);
    expect(hasGallery(n('::: gallery m\n:::'))).toBe(false);
    expect(hasGallery(n('![H](file:b_1)'))).toBe(false);
  });
});
