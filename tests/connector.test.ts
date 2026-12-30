import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { importFolder, setFolder } from '../src/lib/explorer';
import { importParsed } from '../src/lib/importers';
import { parseCardMarkdown } from '../src/lib/cardFormat';
import { pictureInfo } from '../mcp/images';
import { ensureGroupPath } from '../src/lib/supersets';
import { newSrs } from '../src/lib/importers';
import { quizFromMarkdown } from '../src/lib/quizzes';
import { binList, binMove, binRestore, commentsChange, findGroup, pageOrganize, pdfCounts, pdfRead, pdfWorkspace, placePictures, insertBelow, uniChange, quizDelete, quizRead, quizUpdate, supersetManage } from '../mcp/tools';

const note = (id: string, title: string, folderId: string | null, extra: Partial<Item> = {}): Item => ({
  id,
  kind: 'note',
  title,
  folderId,
  content: `# ${title}\n\n## Intro\n\ntext`,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

function sample(): Dataset {
  let d = emptyDataset();
  d.folders = [
    { id: 'bio', name: 'Biology', parentId: null, color: '#000', createdAt: 0 },
    { id: 'chem', name: 'Chemistry', parentId: null, color: '#000', createdAt: 0 },
    { id: 'ideas', name: 'Ideas', parentId: null, color: '#000', createdAt: 0, space: 'pages' },
  ];
  d.items = [note('n1', 'Cells', 'bio'), note('n2', 'Atoms', 'chem'), note('p1', 'Shopping', null, { space: 'pages' })];
  const q = quizFromMarkdown(d, '---\ndeck: Cells quiz\n---\n\n## TF: Cells have walls\n= false\n? Only plants.\n', { sources: [d.items[0]] }).quiz;
  d.quizSets = [q];
  d.quizzes = [{ id: 'r1', deckId: '', quizId: q.id, at: Date.UTC(2026, 11, 1), total: 1, correct: 1, answered: 1, cardIds: [] }];
  const g = ensureGroupPath(d, 'Uni / Semester 3 / Algorithms');
  d = g.d;
  d.decks = [
    { id: 'k1', title: 'Sorting', folderId: null, color: '#000', createdAt: 0, updatedAt: 0, groupId: g.id },
    { id: 'k2', title: 'Graphs', folderId: 'bio', color: '#000', createdAt: 0, updatedAt: 0, groupId: g.id },
  ];
  d.cards = d.decks.map((k, i) => ({ id: `c${i}`, deckId: k.id, type: 'basic' as const, front: 'q', back: 'a', srs: newSrs(), createdAt: 0 }));
  return d;
}

describe('connector: quizzes', () => {
  it('reads a quiz as Card Markdown with its documents and scores', () => {
    const d = sample();
    const out = quizRead(d, 'cells quiz');
    expect(out).toContain('## TF: Cells have walls');
    expect(out).toContain('Documents: Cells');
    expect(out).toContain('2026-12-01 1/1');
    expect(quizRead(d, 'nope')).toContain('No quiz called');
  });
  it('renames, refiles, relinks and adds / replaces questions; scores stay', () => {
    const d = sample();
    const add = quizUpdate(d, { quiz: 'Cells quiz', add_questions: '## Q: What is a cell?\nA: The unit of life\n', rename: 'Cell basics', folder: 'Chemistry', documents: ['Cells', 'Atoms', 'Missing'] });
    const z = add.d.quizSets[0];
    expect(z.title).toBe('Cell basics');
    expect(z.questions).toHaveLength(2);
    expect(z.folderId).toBe('chem');
    expect(z.sourceItemIds).toEqual(['n1', 'n2']);
    expect(add.msg).toContain('No document called "Missing"');
    expect(add.d.quizzes).toHaveLength(1);
    const rep = quizUpdate(add.d, { quiz: z.id, replace_questions: '## TF: Atoms are small\n= true\n' });
    expect(rep.d.quizSets[0].questions.map((q) => q.front)).toEqual(['Atoms are small']);
    const bad = quizUpdate(d, { quiz: 'Cells quiz', replace_questions: 'no questions here' });
    expect(bad.d).toBe(d);
  });
  it('deletes a quiz with its results', () => {
    const d = sample();
    const r = quizDelete(d, 'Cells quiz');
    expect(r.d.quizSets).toHaveLength(0);
    expect(r.d.quizzes).toHaveLength(0);
  });
});

describe('connector: Notes section', () => {
  it('pins, renames, moves into a new collection and makes temporary', () => {
    const d = sample();
    const r = pageOrganize(d, { note: 'shopping', pinned: true, rename: 'Groceries', collection: 'Errands', temporary: '24 hours' }, 1000);
    const p = r.d.items.find((i) => i.id === 'p1')!;
    expect(p).toMatchObject({ title: 'Groceries', pinned: true, expiresAt: 1000 + 24 * 3600_000 });
    const col = r.d.folders.find((f) => f.id === p.folderId)!;
    expect(col).toMatchObject({ name: 'Errands', space: 'pages' });
    const kept = pageOrganize(r.d, { note: 'Groceries', temporary: 'keep', collection: '' });
    expect(kept.d.items.find((i) => i.id === 'p1')).toMatchObject({ expiresAt: undefined, folderId: null });
    expect(pageOrganize(d, { note: 'Shopping', temporary: '2 years' }).d).toBe(d);
  });
  it('sets a place among the pinned notes without changing the collection', () => {
    const d = sample();
    const before = d.items.find((i) => i.id === 'p1')!.folderId;
    const r = pageOrganize(d, { note: 'Shopping', pin_position: 1 });
    expect(r.d.items.find((i) => i.id === 'p1')).toMatchObject({ pinned: true, pinOrder: 0, folderId: before });
    expect(r.msg).toContain('pinned at place 1');
  });
  it('only finds Notes-section notes and copies into the Library', () => {
    const d = sample();
    expect(pageOrganize(d, { note: 'Cells', pinned: true }).msg).toContain('No note in the Notes section');
    const r = pageOrganize(d, { note: 'Shopping', copy_to_library: 'Biology' });
    const copy = r.d.items.find((i) => i.title === 'Shopping' && i.space !== 'pages')!;
    expect(copy.folderId).toBe('bio');
    expect(r.d.items.filter((i) => i.title === 'Shopping')).toHaveLength(2);
  });
});

describe('connector: Bin', () => {
  it('moves notes, folders and sets to the Bin and restores them', () => {
    let d = sample();
    d = binMove(d, 'note', 'Cells').d;
    d = binMove(d, 'set', 'Sorting').d;
    expect(d.items.some((i) => i.id === 'n1')).toBe(false);
    expect(d.cards.some((c) => c.deckId === 'k1')).toBe(false);
    const f = binMove(d, 'folder', 'Biology');
    expect(f.msg).toMatch(/with 0 item\(s\).*The flashcard set filed here stays on the Cards page/);
    d = f.d;
    expect(binList(d)).toMatch(/Biology .* folder with 0 item\(s\), 0 set\(s\)/);
    expect(d.decks.map((k) => k.id)).toEqual(['k2']);
    d = binRestore(d, 'Sorting').d;
    expect(d.decks.map((k) => k.id)).toEqual(['k2', 'k1']);
    expect(d.cards.some((c) => c.deckId === 'k1')).toBe(true);
    expect(binRestore(d, 'nothing').msg).toContain('bin_list');
    expect(binMove(d, 'file', 'Atoms').msg).toContain('No file called');
  });
  it('asks for an id when titles clash', () => {
    const d = sample();
    d.items.push(note('n3', 'Cells', 'chem'));
    const r = binMove(d, 'note', 'Cells');
    expect(r.d).toBe(d);
    expect(r.msg).toContain('n1, n3');
    expect(binMove(d, 'note', 'n3').d.items.map((i) => i.id)).not.toContain('n3');
  });
});

describe('connector: supersets', () => {
  it('finds by path, creates, renames and moves without loops', () => {
    let d = sample();
    expect(findGroup(d, 'Uni / Semester 3').hit?.title).toBe('Semester 3');
    expect(findGroup(d, 'Uni / Nope').err).toBeTruthy();
    const c = supersetManage(d, { superset: 'Languages / Spanish', action: 'create' });
    d = c.d;
    expect(findGroup(d, 'Languages › Spanish').hit).toBeTruthy();
    expect(supersetManage(d, { superset: 'Languages / Spanish', action: 'create' }).msg).toContain('already exists');
    d = supersetManage(d, { superset: 'Semester 3', action: 'rename', to: 'Winter term' }).d;
    expect(findGroup(d, 'Uni / Winter term / Algorithms').hit).toBeTruthy();
    const loop = supersetManage(d, { superset: 'Uni', action: 'move', to: 'Uni / Winter term' });
    expect(loop.d).toBe(d);
    d = supersetManage(d, { superset: 'Algorithms', action: 'move', to: '' }).d;
    expect(findGroup(d, 'Algorithms').hit?.parentId).toBeNull();
  });
  it('removes a superset without deleting sets and toggles all sets active', () => {
    let d = sample();
    d = supersetManage(d, { superset: 'Uni', action: 'deactivate' }).d;
    expect(d.decks.every((k) => k.inactive)).toBe(true);
    d = supersetManage(d, { superset: 'Uni', action: 'activate' }).d;
    expect(d.decks.some((k) => k.inactive)).toBe(false);
    const sem = findGroup(d, 'Uni / Semester 3').hit!;
    d = supersetManage(d, { superset: 'Uni / Semester 3 / Algorithms', action: 'remove' }).d;
    expect(d.decks.every((k) => k.groupId === sem.id)).toBe(true);
    expect(d.cards).toHaveLength(2);
  });
});

describe('connector: comments', () => {
  it('adds a comment on words of a note, lists, resolves and deletes it', () => {
    let d = sample();
    d.items[0] = { ...d.items[0], content: '# Cells\n\n## Intro\n\nThe **cell membrane** keeps things in.' };
    const miss = commentsChange(d, { document: 'Cells', action: 'add', quote: 'cell wall', text: 'x' });
    expect(miss.d).toBe(d);
    const r = commentsChange(d, { document: 'Cells', action: 'add', quote: 'cell membrane keeps', text: 'Also lets things out!' });
    d = r.d;
    const c = d.items[0].comments![0];
    expect(c.quote).toBe('cell membrane keeps');
    expect(commentsChange(d, { document: 'n1', action: 'list' }).msg).toContain('Also lets things out!');
    d = commentsChange(d, { document: 'Cells', action: 'resolve', id: c.id }).d;
    expect(d.items[0].comments![0].resolved).toBe(true);
    d = commentsChange(d, { document: 'Cells', action: 'delete', id: c.id }).d;
    expect(d.items[0].comments).toBeUndefined();
  });

  it('puts a comment on a PDF at the top of the page', () => {
    let d = sample();
    d.items.push({ id: 'p9', kind: 'pdf', title: 'Slides', folderId: null, createdAt: 0, updatedAt: 0, pages: 12 });
    d = commentsChange(d, { document: 'Slides', action: 'add', page: 40, text: 'Exam topic' }).d;
    const c = d.items.find((i) => i.id === 'p9')!.comments![0];
    expect(c.page).toBe(12);
    expect(c.rects?.length).toBe(1);
  });
});

describe('connector: PDF workspace', () => {
  const pdf: Item = {
    id: 'p9', kind: 'pdf', title: 'Slides', folderId: null, createdAt: 0, updatedAt: 0, pages: 12,
    marks: [{ id: 'm1', page: 3, rects: [[0, 0.5, 1, 0.1]], text: 'late', color: '#ffe14d', createdAt: 0 }, { id: 'm2', page: 1, rects: [[0, 0.5, 1, 0.1]], text: 'early', color: '#ffe14d', createdAt: 0 }],
    excerpts: [{ id: 'x1', kind: 'excerpt', text: 'A quote', page: 2, rects: [[0, 0, 1, 0.1]], x: 20, y: 20, color: '#fff', createdAt: 0 }],
    comments: [{ id: 'c1', quote: 'one', text: 'Both!', page: 1, spots: [{ page: 5, rects: [], quote: 'two' }], createdAt: 0 }],
  };
  const d0 = () => ({ ...sample(), items: [...sample().items, pdf] });
  const get = (d: Dataset) => d.items.find((i) => i.id === 'p9')!;
  it('reads highlights in order, cards and comments on several passages', () => {
    const md = pdfRead(d0(), pdf);
    expect(md.indexOf('early')).toBeLessThan(md.indexOf('late'));
    expect(md).toContain('> A quote (p. 2)');
    expect(md).toContain('also p. 5 “two”');
    expect(pdfCounts(pdf)).toBe('2 highlights, 1 workspace card');
  });
  it('adds a note card to a new group, linked to a page, and links two things once', () => {
    let d = pdfWorkspace(d0(), { pdf: 'Slides', action: 'add_note', text: 'Mine', group: 'Exam', to: 'p2', label: 'see' }).d;
    d = pdfWorkspace(d, { pdf: 'p9', action: 'add_note', text: 'Second', group: 'exam' }).d;
    const i = get(d);
    expect(i.wsGroups).toHaveLength(1);
    expect(i.excerpts!.filter((e) => e.group === i.wsGroups![0].id).map((e) => e.text)).toEqual(['Mine', 'Second']);
    expect(i.wsLinks![0]).toMatchObject({ b: { page: 2 }, label: 'see' });
    d = pdfWorkspace(d, { pdf: 'p9', action: 'link', from: 'x1', to: 'p3' }).d;
    expect(get(d).wsLinks).toHaveLength(2);
    expect(pdfWorkspace(d, { pdf: 'p9', action: 'link', from: 'x1', to: 'p99' }).d).toBe(d);
    expect(pdfWorkspace(d, { pdf: 'p9', action: 'link', from: 'x1', to: 'p3' }).d).toBe(d);
  });
});

describe('connector: folder paths', () => {
  it('follows a path instead of making one folder with slashes in its name', () => {
    const r = importFolder(sample(), 'biology / Masters / WS 24/25');
    const made = r.d.folders.slice(3);
    expect(made.map((f) => [f.name, f.parentId])).toEqual([['Masters', 'bio'], ['WS 24/25', made[0].id]]);
    expect(r.id).toBe(made[1].id);
    expect(importFolder(r.d, 'Biology/Masters').id).toBe(made[0].id);
    // a single name is that folder wherever it is
    expect(importFolder(r.d, 'masters').id).toBe(made[0].id);
    expect(importFolder(r.d, 'ideas').id).not.toBe('ideas');
    expect(importFolder(r.d, ' ')).toEqual({ d: r.d, id: null });
  });
  it('a flashcard set never makes a folder', () => {
    const d = sample();
    const place = (head: string) => importParsed(d, parseCardMarkdown(`---\ndeck: X\n${head}\n---\n\n## Q: a\nb\n`), {}).deck;
    expect(place('folder: Uni / Masters').folderId).toBeNull();
    expect(place('folder: chemistry').folderId).toBe('chem');
    // beside its document, whatever else it names
    expect(place('folder: Flashcards\nsource: Cells')).toMatchObject({ folderId: 'bio', sourceItemId: 'n1' });
    expect(setFolder(d, 'Biology / New')).toBeNull();
  });
});

describe('connector: pictures', () => {
  const pic = { fileId: 'b_one', mime: 'image/png', ratio: 0.5, header: 'Cell [1]', caption: 'A cell' };
  const md = '# Cells\n\n## Intro\ntext one\nmore\n\n```\n## Intro in code\n\nx\n```\n\n## End';
  it('goes below a heading, a paragraph or to the end', () => {
    expect(insertBelow(md, 'PIC', 'Intro')).toContain('## Intro\n\nPIC\n\ntext one');
    expect(insertBelow(md, 'PIC', 'more')).toContain('more\n\nPIC\n\n```');
    expect(insertBelow(md, 'PIC', 'in code')).toContain('x\n```\n\nPIC\n\n## End');
    expect(insertBelow(md, 'PIC')).toMatch(/## End\n\nPIC\n$/);
    expect(insertBelow(md, 'PIC', 'nowhere')).toBeNull();
  });
  it('is placed in notes, on workspaces and in notebooks', () => {
    const d = sample();
    d.items.push(note('pdf', 'Slides', null, { kind: 'pdf' }), note('nb', 'Book', null, { kind: 'notebook', sheets: [{ id: 's', template: 'blank', ratio: 2, ink: [] }] }));
    expect(placePictures(d, { document: 'Cells', after: 'Intro' }, [pic]).d.items[0].content).toContain('![Cell  1](file:b_one)\n\n*A cell*');
    expect(placePictures(d, { document: 'Cells', gallery: 'm' }, [pic]).d.items[0].content).toContain('::: gallery m\n![Cell  1](file:b_one) A cell\n:::');
    const p = placePictures(d, { document: 'Slides', group: 'Figures' }, [pic, pic]).d.items.find((i) => i.id === 'pdf')!;
    expect(p.excerpts!.map((e) => [e.kind, e.fileId, e.y, e.group])).toEqual([0, 1].map((n) => ['image', 'b_one', n, p.wsGroups![0].id]));
    const b = placePictures(d, { document: 'Book', w: 0.8 }, [pic]).d.items.find((i) => i.id === 'nb')!;
    expect(b.sheets![0].images![0]).toMatchObject({ w: 0.8, h: 0.2 });
    expect(placePictures(d, { document: 'Book', page: 3 }, [pic]).d).toBe(d);
  });
  it('knows a picture when it sees one', () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    expect(pictureInfo(new Uint8Array(png))).toEqual({ mime: 'image/png', w: 1, h: 1 });
    expect(pictureInfo(new TextEncoder().encode('ssh-rsa AAAA this is no picture at all, really'))).toBeNull();
  });
});

describe('connector: uni tasks', () => {
  it('links documents, sets the status and reviews them', () => {
    let d: Dataset = { ...sample(), uniTasks: [{ id: 't1', title: 'Rework', course: 'Bio' }, { id: 't2', title: 'Rework', course: 'Chem' }] };
    expect(uniChange(d, { action: 'link', documents: ['Cells'], task: 'Rework' }).msg).toContain('Pass the id');
    d = uniChange(d, { action: 'link', documents: ['Cells', 'Atoms'], task: 'rework', course: 'bio' }).d;
    expect(uniChange(d, { action: 'list' }).msg).toContain('Rework (t1) · Bio · linked: Cells, Atoms');
    const one = uniChange(d, { action: 'mark_reviewed', documents: ['Cells'] });
    expect(one.msg).toContain('other files are still to review');
    expect(one.d.items[0].uniTasks![0].pending).toBe('done');
    expect(uniChange(d, { action: 'unlink', documents: ['Cells'], task: 't1' }).d.items[0].uniTasks).toBeUndefined();
    expect(uniChange(d, { action: 'mark_for_review', documents: ['nope'] }).d).toBe(d);
  });
});
