import { describe, expect, it } from 'vitest';
import { parseCardMarkdown, splitGaps, toCardMarkdown } from '../src/lib/cardFormat';
import { resolveSource } from '../src/lib/importers';
import { addTextCard, deckFor, gapDraft, locate, makeGap, pdfJoin, pickDeck, sentenceAround, sentences, undoTextCard } from '../src/lib/textCard';
import type { Dataset, Item } from '../src/types';

const cut = (t: string) => sentences(t).map(([a, b]) => t.slice(a, b));
const at = (t: string, w: string): [number, number] => [t.indexOf(w), t.indexOf(w) + w.length];
const around = (t: string, w: string) => t.slice(...sentenceAround(t, ...at(t, w)));

describe('sentence around a selection', () => {
  it('splits at full stops, not at abbreviations, decimals or inside formulas', () => {
    expect(cut('Use e.g. Gauss here. It costs 3.5 units (see p. 12). Done!')).toEqual(['Use e.g. Gauss here.', 'It costs 3.5 units (see p. 12).', 'Done!']);
    expect(cut('Let $f(x). Y$ be given. $x$ is real.')).toEqual(['Let $f(x). Y$ be given.', '$x$ is real.']);
  });
  it('gives the sentence that holds the words, or all they touch', () => {
    const t = 'One is here. The roots are real. Three.';
    expect(around(t, 'roots')).toBe('The roots are real.');
    expect(around(t, 'here. The')).toBe('One is here. The roots are real.');
  });
});

describe('gaps', () => {
  const t = 'Intro. So the eigenvalues are the roots of $\\chi_A$. More.';
  it('part of a sentence: the sentence with those words as the gap', () => {
    expect(gapDraft(t, ...at(t, 'roots'))).toEqual({ front: 'So the eigenvalues are the {{roots}} of $\\chi_A$.', whole: false });
  });
  it('a whole sentence: left for the person to choose', () => {
    expect(gapDraft(t, ...at(t, 'So the eigenvalues are the roots of $\\chi_A$.'))).toEqual({ front: 'So the eigenvalues are the roots of $\\chi_A$.', whole: true });
  });
  it('make gap trims, strips marks, keeps "/" and toggles off', () => {
    const s = 'Speed in **km/h** matters.';
    const g = makeGap(s, ...at(s, ' **km/h** '))!;
    expect(g).toBe('Speed in {{km\\/h}} matters.');
    expect(splitGaps(g)[1]).toMatchObject({ answers: ['km/h'] });
    expect(makeGap(g, ...at(g, 'km'))).toBe('Speed in km/h matters.');
  });
  it('refuses a formula with braces', () => {
    const s = 'It is $\\frac{a}{b}$ here.';
    expect(makeGap(s, ...at(s, '$\\frac{a}{b}$'))).toBeNull();
  });
});

describe('PDF text', () => {
  it('joins hyphenated lines and carries positions along', () => {
    const raw = 'The greenhouse effect keeps the sur-\nface warm and the Navier-\nStokes equations or the Ein-\nund Ausgang.';
    const r = pdfJoin(raw, [raw.indexOf('sur-'), raw.indexOf('face') + 4]);
    expect(r.text).toBe('The greenhouse effect keeps the surface warm and the Navier-Stokes equations or the Ein- und Ausgang.');
    expect(r.text.slice(...(r.marks as [number, number]))).toBe('surface');
  });
  it('keeps a heading apart from the sentence below it', () => {
    const r = pdfJoin('Greenhouse gases\nThe surface is warmer than it would be without the air around it,\nabout 33 degrees.');
    expect(cut(r.text)).toEqual(['Greenhouse gases', 'The surface is warmer than it would be without the air around it, about 33 degrees.']);
  });
});

describe('finding the words again', () => {
  it('ignores blanks and hyphenation, prefers the place after the section', () => {
    const t = 'a root here.\nmore: a ro-\not here';
    expect(t.slice(...locate(t, 'a root here')!)).toBe('a root here');
    expect(locate(t, 'a root here', 5)![0]).toBe(t.indexOf('a ro-'));
    expect(locate(t, 'gone')).toBeNull();
  });
});

const item = { id: 'n1', kind: 'note', title: 'Lecture 4', folderId: 'f1' } as Item;
const data = (over: Partial<Dataset> = {}) => ({ decks: [], cards: [], items: [item], ...over }) as unknown as Dataset;
const deck = (id: string, src?: string, updatedAt = 1) => ({ id, title: id, folderId: null, color: '#000', createdAt: 1, updatedAt, sourceItemId: src });

describe('the set', () => {
  it('last used, then the set made from the document, then where its cards are, then new', () => {
    const d = data({ decks: [deck('a'), deck('b', 'n1'), deck('c')], cards: [{ deckId: 'c', source: { itemId: 'n1' } } as never] });
    expect(pickDeck(d, 'n1', 'a')).toBe('a');
    expect(pickDeck(d, 'n1', 'deleted')).toBe('b');
    expect(pickDeck({ ...d, decks: [deck('a'), deck('c')] }, 'n1')).toBe('c');
    expect(pickDeck(data({ decks: [deck('a')] }), 'n1')).toBeNull();
  });
  it('adds the card with a new set and takes both back', () => {
    const fresh = deckFor(data(), item, 'd1');
    expect(fresh).toMatchObject({ title: 'Lecture 4', folderId: 'f1', sourceItemId: 'n1' });
    const next = addTextCard(data(), { id: 'c1', deck: fresh, type: 'basic', front: ' Q ', back: 'A', source: { itemId: 'n1', quote: 'A' } });
    expect(next.cards[0]).toMatchObject({ deckId: 'd1', front: 'Q', back: 'A', source: { quote: 'A' } });
    expect(undoTextCard(next, 'c1', 'd1')).toMatchObject({ cards: [], decks: [] });
  });
});

describe('quote in Card Markdown', () => {
  const card = { type: 'basic' as const, front: 'Q', back: 'A' };
  it('round trips, with and without a section', () => {
    for (const source of [{ itemId: 'n1', title: 'Lecture 4', label: 'Roots', anchor: 'roots', quote: 'the roots of' }, { itemId: 'n1', title: 'Lecture 4', quote: 'the roots of' }]) {
      const md = toCardMarkdown({ deck: 'S', source: 'Lecture 4' }, [{ ...card, source }], () => 'Lecture 4');
      const p = parseCardMarkdown(md);
      expect(p.errors).toEqual([]);
      expect(resolveSource(p.cards[0].sourceRef, [item], item)).toMatchObject({ itemId: 'n1', quote: 'the roots of' });
    }
  });
  it('old files read as before', () => {
    const p = parseCardMarkdown('## Q: a\nA: b\n@source [[Lecture 4#p3]]\n');
    expect(p.cards[0].sourceRef).toEqual({ title: 'Lecture 4', page: 3 });
    expect(toCardMarkdown({}, [{ ...card, source: { title: 'L', page: 3 } }])).not.toContain('@quote');
  });
});
