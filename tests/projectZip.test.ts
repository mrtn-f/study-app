import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { exportParts, packZip, ZIP_DEFAULTS, zipPlan, type ZipMakers, type ZipOptions } from '../src/lib/projectZip';
import type { ProjectExportOptions } from '../src/lib/studyFile';

const ALL: ProjectExportOptions = { comments: true, cards: true, progress: true };
const base = { folderId: 'fold', createdAt: 1, updatedAt: 1 };
const srs = { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
const project: Project = {
  id: 'proj', title: 'Algebra', color: '#a896f5', folderId: 'fold', make: ['review'], auto: true, createdAt: 1, updatedAt: 1,
  sessions: [
    { id: 'ses1', kind: 'lecture', date: '2026-10-01', itemIds: ['slid', 'imag'], done: 5 },
    { id: 'ses2', kind: 'lecture', date: '2026-10-08', itemIds: ['note'] },
    { id: 'ses3', kind: 'exercise', title: 'Sheet 1', itemIds: ['shee'], points: { got: 3, of: 4 } },
  ],
  compare: { cols: [{ id: 'q', name: 'Question' }], rows: [{ itemId: 'slid', cells: { q: { text: 'what', page: 2 } } }], at: 1 },
};
const comment = { id: 'c1', quote: 'word', text: 'MY COMMENT', createdAt: 1 };
const ask = { id: 'a1', q: 'why?', a: 'MY ANSWER', at: 1 };
const items: Item[] = [
  { ...base, id: 'slid', kind: 'pdf', title: 'Slides (1).pdf', fileId: 'f-pdf1', comments: [comment], asks: [ask] },
  { ...base, id: 'imag', kind: 'image', title: 'Board.png', fileId: 'f-png1', comments: [{ ...comment, quote: '', pin: { x: 0, y: 0 } }] },
  { ...base, id: 'note', kind: 'note', title: 'Notes: a/b', content: 'see [[id:slid#p3|page 3]] and [[id:gone|GONE]]\n\n![x](file:f-png1)', comments: [comment], floats: [{ id: 'fl', src: 'file:f-png2', x: 0, y: 0, w: 9 } as never] },
  { ...base, id: 'shee', kind: 'pdf', title: 'Sheet 1.pdf', fileId: 'f-pdf2' },
  { ...base, id: 'made_pj_ses1_review', kind: 'note', title: 'Review', content: 'about it', made: { kind: 'review', from: ['slid'], at: 1 } },
  { ...base, id: 'loos', kind: 'note', title: 'Notes: a/b', content: 'the same name' },
];
const data = (): Dataset => ({
  ...emptyDataset(),
  folders: [{ id: 'fold', name: 'Algebra', parentId: null, color: '#000', createdAt: 1 }],
  items,
  decks: [{ id: 'deck', title: 'Cards', folderId: 'fold', sourceItemId: 'slid', color: '#000', createdAt: 1, updatedAt: 1 } as never],
  cards: [{ id: 'card', deckId: 'deck', type: 'basic', front: 'q ![](file:f-png1)', back: 'a', srs, asks: [ask], createdAt: 1 }],
  quizSets: [{ id: 'quiz', title: 'Quiz', sourceItemIds: ['slid'], folderId: 'fold', questions: [{ id: 'qq', type: 'tf', front: 'really', truth: true }], createdAt: 1, updatedAt: 1 }],
  exams: [{ id: 'exam', title: 'Final', date: '2027-02-10', folderIds: ['fold'], projectId: 'proj', createdAt: 1, updatedAt: 1 }],
  projects: [project],
});
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const say = (t: string) => new TextEncoder().encode(t);
const make: ZipMakers = {
  file: async (id) => (id.startsWith('f-png') ? png : say(`%PDF ${id}`)),
  notes: async (i) => say(`notes ${i.comments?.length ?? 0}`),
  workspace: async () => say('workspace'),
  notebook: async () => say('notebook'),
  page: async (i) => say(`page ${i.title}`),
  apkg: async () => say('apkg'),
};
const zip = async (o: Partial<ProjectExportOptions> = {}, z: Partial<ZipOptions> = {}, m: Partial<ZipMakers> = {}, d = data()) => {
  const { bytes, problems } = await packZip(zipPlan(d, 'proj', { ...ALL, ...o }, { ...ZIP_DEFAULTS, ...z }), { ...make, ...m });
  const f = await JSZip.loadAsync(bytes);
  const names = Object.keys(f.files).filter((n) => !f.files[n].dir).sort();
  return { names, problems, text: (n: string) => f.file(n)!.async('string') };
};

describe('a project as a zip', () => {
  it('lists everything by its lecture', () => {
    expect(exportParts(data(), 'proj').map((g) => [g.title, ...g.rows.map((r) => `${r.kind} ${r.title}`)])).toEqual([
      ['Lecture 1', 'pdf Slides (1).pdf', 'image Board.png', 'text Review', 'cards Cards', 'quiz Quiz'],
      ['Lecture 2', 'page Notes: a/b'],
      ['Sheet 1', 'pdf Sheet 1.pdf'],
      ['Whole project', 'compare Comparison'],
      ['Other files', 'page Notes: a/b'],
    ]);
  });

  it('has a folder for each lecture, links between the files and pictures once', async () => {
    const z = await zip();
    expect(z.names).toEqual([
      '1 Lecture 1/Board (comments).md', '1 Lecture 1/Board.png', '1 Lecture 1/Cards.cards.md', '1 Lecture 1/Quiz.quiz.md', '1 Lecture 1/Review.md', '1 Lecture 1/Slides (1) (questions).md', '1 Lecture 1/Slides (1).pdf',
      '2 Lecture 2/Notes a b.md', '3 Sheet 1/Sheet 1.pdf', 'Other files/Notes a b.md', 'Overview.md', 'Pictures/1.png', 'Pictures/2.png', 'Whole project/Comparison.md',
    ]);
    const note = await z.text('2 Lecture 2/Notes a b.md');
    expect(note).toContain('see [page 3](../1%20Lecture%201/Slides%20%281%29.pdf#page=3) and GONE');
    expect(note).toMatch(/!\[x\]\(\.\.\/Pictures\/\d\.png\)[\s\S]+!\[\]\(\.\.\/Pictures\/\d\.png\)[\s\S]+MY COMMENT/);
    expect(await z.text('1 Lecture 1/Cards.cards.md')).toMatch(/Pictures\/\d\.png[\s\S]+@ask why\?/);
    expect(await z.text('1 Lecture 1/Quiz.quiz.md')).toContain('## TF: really');
    // your comments are in the PDF, the untouched one is as it was
    expect(await z.text('1 Lecture 1/Slides (1).pdf')).toBe('notes 1');
    expect(await z.text('3 Sheet 1/Sheet 1.pdf')).toBe('%PDF f-pdf2');
    const o = await z.text('Overview.md');
    expect(o).toMatch(/Final: Wed, 10 Feb 2027[\s\S]+## Lecture 1\n\nThu, 1 Oct 2026, done[\s\S]+Cards\]\([^)]+\) \(1 card\)[\s\S]+3 of 4 points/);
    expect(await z.text('Whole project/Comparison.md')).toMatch(/\| what \[p\. 2\]\(\.\.\/1%20Lecture%201\/Slides%20%281%29\.pdf#page=2\) \|/);
    expect(z.problems).toEqual([]);
  });

  it('leaves out what was switched off', async () => {
    const z = await zip({ comments: false, cards: false, progress: false, dates: false, without: ['loos', '#compare', 'imag'] });
    expect(z.names).toEqual(['1 Lecture 1/Review.md', '1 Lecture 1/Slides (1).pdf', '2 Lecture 2/Notes a b.md', '3 Sheet 1/Sheet 1.pdf', 'Overview.md', 'Pictures/1.png', 'Pictures/2.png']);
    const all = (await Promise.all(z.names.map(z.text))).join();
    expect(all).not.toMatch(/MY COMMENT|MY ANSWER|2026|2027|done|points/);
  });

  it('formats and folders', async () => {
    const z = await zip({}, { notes: 'pdf', cards: 'apkg', pdfs: 'original', folders: 'kinds', overview: false });
    expect(z.names).toEqual(['Documents/Board (comments).md', 'Documents/Board.png', 'Documents/Notes a b 2.pdf', 'Documents/Notes a b.pdf', 'Documents/Sheet 1.pdf', 'Documents/Slides (1) (comments).md', 'Documents/Slides (1).pdf', 'Flashcards/Cards.apkg', 'Quizzes/Quiz.quiz.md', 'Texts/Comparison.pdf', 'Texts/Review.pdf']);
    expect(await z.text('Documents/Slides (1) (comments).md')).toMatch(/MY COMMENT[\s\S]+MY ANSWER/);
    const lib = await zip({}, { folders: 'library', notes: 'txt', cards: 'csv' });
    expect(lib.names).toContain('Notes a b.txt');
    expect(lib.names).toContain('Cards.csv');
    expect(await lib.text('Notes a b.txt')).toContain('see page 3 and GONE');
  });

  it('one broken file doesn’t keep back the others', async () => {
    const fail = async () => Promise.reject(new Error('broken'));
    const z = await zip({}, {}, { notes: fail, file: async (id) => (id === 'f-pdf2' ? null : make.file(id)) });
    expect(await z.text('1 Lecture 1/Slides (1).pdf')).toBe('%PDF f-pdf1');
    expect(z.names).not.toContain('3 Sheet 1/Sheet 1.pdf');
    expect(z.problems).toEqual(['“Slides (1).pdf” is in it without your notes', '“3 Sheet 1/Sheet 1.pdf” is missing (its file is missing)']);
  });

  it('changes nothing in the data', async () => {
    const d = data();
    const before = JSON.stringify(d);
    await zip({ comments: false }, {}, {}, d);
    expect(JSON.stringify(d)).toBe(before);
  });
});
