/* ⌘K looks inside notes, PDFs, cards and comments (lib/searchInside.ts, lib/search.ts) */
import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { searchEverything } from '../src/lib/search';
import { foldText, noteLines, searchInside } from '../src/lib/searchInside';

const note = (id: string, title: string, content: string, more: Partial<Item> = {}) => ({ id, kind: 'note', title, folderId: null, createdAt: 1, updatedAt: 1, content, ...more }) as Item;
const srs = { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
const d: Dataset = {
  ...emptyDataset(),
  items: [
    note('n1', 'Photosynthesis', '# Photosynthesis\n\nIntro.\n\n## Where it happens\n\nA **greenhouse** keeps plants warm. In a [big greenhouse](id:x) there is more light.\n\n## Übung\n\nThe matrix $\\det(A - \\lambda I)$ and `code_word` and ==marked words==.'),
    note('n2', 'Other', 'Nothing here', { space: 'pages', comments: [{ id: 'c1', quote: 'Nothing', text: 'Ask about the greenhouse', createdAt: 1 }] }),
    { id: 'p1', kind: 'pdf', fileId: 'f1', title: 'Slides', folderId: null, createdAt: 1, updatedAt: 5 } as Item,
  ],
  decks: [{ id: 'k', title: 'Plants', folderId: null, color: '#fff', createdAt: 1, updatedAt: 1 }],
  cards: [{ id: 'k1', deckId: 'k', type: 'basic', front: 'What does a **greenhouse** do?', back: 'Keeps the heat in', srs, createdAt: 1 }],
};
const pdf = new Map([['f1', ['Page one', 'Every Greenhouse has glass.\nA greenhouse gas is something else']]]);

describe('search inside', () => {
  it('REPORTED: a word in a note, a PDF, a card and a comment is found with its sentence', () => {
    const r = searchInside(d, 'greenhouse', { pdf });
    expect(r.docs.map((h) => [h.itemId, h.page ?? h.anchor ?? h.comment])).toEqual([['p1', 2], ['n1', 'where-it-happens'], ['n2', 'c1']]);
    expect(r.docs[1]).toMatchObject({ before: 'A ', match: 'greenhouse', after: ' keeps plants warm. In a big greenhouse there is more light.', head: 'Where it happens', more: 1 });
    expect(r.cards[0]).toMatchObject({ cardId: 'k1', title: 'Plants', before: 'What does a ', match: 'greenhouse' });
    expect([r.places, r.cardPlaces]).toEqual([5, 1]);
  });
  it('Enter opens the place, not an empty new note; a title that fits still comes first', () => {
    expect(searchEverything(d, [], 'greenhouse', 'all', pdf).hits[0].inside?.itemId).toBe('p1');
    expect(searchEverything(d, [], 'photo', 'all', pdf).hits[0]).toMatchObject({ group: 'files', title: 'Photosynthesis' });
    expect(searchEverything(d, [], 'greenhouse', 'pages', pdf).hits.map((h) => h.itemId)).toEqual(['n2']);
    expect(searchEverything(d, [], 'greenhouse', 'sets', pdf).hits.map((h) => h.group)).toEqual(['cards']);
    expect(searchEverything(d, [], '> greenhouse', 'all', pdf).hits).toEqual([]);
  });
  it('capitals and accents don’t count; several words may stand apart, but close together', () => {
    expect(foldText('Übung É ß 中')).toBe('ubung e ß 中');
    expect(searchInside(d, 'ubung').docs[0].itemId).toBe('n1');
    expect(searchInside(d, 'warm plants').docs[0]).toMatchObject({ itemId: 'n1', rank: 1 });
    expect(searchInside(d, 'warm matrix').docs).toEqual([]);
    expect(searchInside(d, 'a').docs).toEqual([]);
  });
  it('formulas read as text, Markdown marks are gone', () => {
    expect(noteLines(d.items[0].content!).at(-1)!.text).toBe('The matrix det(A − λI) and code_word and marked words.');
    expect(searchInside(d, 'marked words').docs[0].match).toBe('marked words');
  });
  it('is quick in a large library', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i} lorem ipsum`).join(' ');
    const big = { ...d, items: Array.from({ length: 1000 }, (_, i) => note(`b${i}`, `Note ${i}`, `## Part\n\n${words}\n\nneedle ${i}`)) };
    searchInside(big, 'needle'); // reads everything once
    const t = performance.now();
    expect(searchInside(big, 'needle 77').docs.length).toBeGreaterThan(0);
    expect(performance.now() - t).toBeLessThan(400);
  });
});
