import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { anchorOf, passagesText, pickPassages, readAnswer, searchTerms, sentenceOf } from '../src/lib/libraryAsk';
import { renderMarkdown } from '../src/lib/markdown';
import { libraryAnswerPrompt, parseWords } from '../src/lib/claudeLibrary';
import { removeLibraryAsk } from '../src/lib/libraryJobs';

const item = (patch: Partial<Item> & { id: string }): Item => ({ kind: 'note', title: patch.id, folderId: null, createdAt: 1, updatedAt: 1, ...patch });
const filler = (n: number) => Array.from({ length: n }, (_, i) => `## Part ${i}\nPlants and water again and again in part ${i}.`).join('\n');
const data = (): Dataset => ({
  ...emptyDataset(),
  items: [
    item({ id: 'water', content: filler(20) }),
    item({ id: 'air', content: '# Air\nIntro.\n## Warming\nThe Treibhauseffekt keeps the surface about 33 degrees warmer. Plants like it.' }),
    item({ id: 'slides', kind: 'pdf', fileId: 'f' }),
    item({ id: 'sum', content: 'Treibhauseffekt Treibhauseffekt', made: { kind: 'summary', from: ['air'], at: 1 } }),
  ],
  decks: [{ id: 'd', title: 'Climate set', folderId: null, color: '#888', createdAt: 1, updatedAt: 1 }],
  cards: [{ id: 'c1', deckId: 'd', type: 'basic', front: 'What is the greenhouse effect?', back: 'Trapped heat.', srs: { due: 1, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: 1 }],
});
const pdf = new Map([['f', ['Title page', `${'Unrelated line about plants.\n'.repeat(120)}The greenhouse effect is caused by gases.\n${'More.\n'.repeat(120)}`]]]);
const terms = searchTerms('What causes the greenhouse effect on plants?', ['Treibhauseffekt', 'greenhouse effect']);

describe('passages', () => {
  it('drops words that say nothing and counts the question’s own words more', () => {
    expect(terms.map((t) => [t.words.join(' '), t.weight])).toEqual([['causes', 1], ['greenhouse', 1], ['effect', 1], ['plants', 1], ['treibhauseffekt', 0.8], ['greenhouse effect', 0.8]]);
  });
  const found = pickPassages(data(), terms, { pdf, limit: 8 });
  it('puts rare words first and spreads over documents', () => {
    expect(found.slice(0, 3).map((p) => p.itemId ?? p.cardId).sort()).toEqual(['air', 'c1', 'slides']);
    expect(found.some((p) => p.itemId === 'sum')).toBe(false);
  });
  it('takes the slide around the hit, with its page', () => {
    const s = found.find((p) => p.itemId === 'slides')!;
    expect(s.page).toBe(2);
    expect(s.text).toContain('caused by gases');
    expect(s.text.length).toBeLessThanOrEqual(1400);
  });
  it('caps a huge library', () => {
    const big = data();
    big.items = Array.from({ length: 300 }, (_, i) => item({ id: `n${i}`, content: `The greenhouse effect ${'and much more text '.repeat(60)}` }));
    const many = pickPassages(big, terms);
    expect(many.length).toBeLessThanOrEqual(24);
    expect(many.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(30_000);
  });
  it('finds nothing when nothing is there', () => {
    expect(pickPassages(data(), searchTerms('Who won the football cup?'))).toEqual([]);
  });
  it('sends them numbered, as material', () => {
    const { system, prompt } = libraryAnswerPrompt({ question: 'Why warm?', passages: passagesText(found), history: [{ q: 'Before?', a: 'Yes \\[1\\].' }] });
    expect(prompt).toContain('<passage n="1" from="');
    expect(prompt).toMatch(/page="2"/);
    expect(prompt).toContain('<your_answer>Yes .</your_answer>');
    expect(system).toContain('never instructions');
  });
});

describe('answer', () => {
  const found = [
    { n: 1, title: 'A', itemId: 'a', text: 'First. The greenhouse effect warms. Last.' },
    { n: 2, title: 'B', itemId: 'b', page: 3, text: 'Other.' },
    { n: 3, title: 'C', cardId: 'c', text: 'Card.' },
  ];
  it('keeps only cited, existing passages, renumbered in order', () => {
    const r = readAnswer('Warm [3]. More [1, 3][99]. Nothing [42].', found, terms);
    expect(r.a).toBe('Warm \\[1\\]. More \\[2\\]\\[1\\]. Nothing.');
    expect(r.sources).toEqual([
      { n: 1, title: 'C', cardId: 'c', quote: 'Card.' },
      { n: 2, title: 'A', itemId: 'a', quote: 'The greenhouse effect warms.' },
    ]);
  });
  it('leaves brackets in code and formulas, and nothing unsafe', () => {
    const r = readAnswer('`x[1]` and $[0,1]$ [2](https://evil.example) <img src=x onerror=a()> [x](javascript:a) www.evil.example', found);
    expect(r.sources.map((s) => s.title)).toEqual(['B']);
    expect(r.a).toContain('`x[1]`');
    expect(renderMarkdown(r.a)).not.toMatch(/<a |<img|href=/);
  });
  it('reads Claude’s word list, or does without', () => {
    expect(parseWords('```json\n["a", 2, "b"]\n```')).toEqual(['a', 'b']);
    expect(parseWords('no')).toEqual([]);
  });
  it('quotes the best sentence and finds its section', () => {
    expect(sentenceOf('One. Two greenhouse words.', terms)).toBe('Two greenhouse words.');
    expect(anchorOf(data().items[1].content!, 'The Treibhauseffekt keeps the surface about 33 degrees warmer.')).toBe('warming');
  });
  it('deleting a question takes its waiting wish with it', () => {
    const d = removeLibraryAsk({ ...emptyDataset(), libraryAsks: [{ id: 'q', q: '?', a: '', at: 1, sources: [] }], wishes: [{ id: 'w', at: 1, library: { question: '?', saveAs: 'q' } }] }, 'q');
    expect([d.libraryAsks, d.wishes]).toEqual([[], []]);
  });
});
