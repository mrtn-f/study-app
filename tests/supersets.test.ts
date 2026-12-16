import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Deck } from '../src/types';
import { decksInScope, ensureGroupPath, moveGroup, pathLabel, removeGroup, setActive } from '../src/lib/supersets';
import { queueFor } from '../src/lib/derived';
import { parseCardMarkdown } from '../src/lib/cardFormat';
import { importParsed, newSrs } from '../src/lib/importers';
import { commonFolder, quizDue, quizFromMarkdown } from '../src/lib/quizzes';
import { DAY, startOfDay } from '../src/lib/ids';

const deck = (id: string, groupId: string | null, inactive = false): Deck => ({ id, title: id, folderId: null, color: '#000', createdAt: 0, updatedAt: 0, groupId, inactive });

function sample(): Dataset {
  let d = emptyDataset();
  const a = ensureGroupPath(d, 'Uni / Semester 3 / Algorithms');
  d = a.d;
  const sem = d.deckGroups.find((g) => g.title === 'Semester 3')!;
  d = { ...d, decks: [deck('l1', a.id), deck('l2', a.id), deck('old', a.id, true), deck('top', null), deck('sem', sem.id)] };
  d.cards = d.decks.map((k, i) => ({ id: `c${i}`, deckId: k.id, type: 'basic' as const, front: 'q', back: 'a', srs: newSrs(), createdAt: i }));
  return d;
}

describe('supersets', () => {
  it('creates nested paths once', () => {
    const d = sample();
    expect(d.deckGroups).toHaveLength(3);
    const again = ensureGroupPath(d, 'uni › semester 3 › Algorithms');
    expect(again.d.deckGroups).toHaveLength(3);
    expect(pathLabel(d, again.id)).toBe('Uni › Semester 3 › Algorithms');
  });
  it('scopes: all active, a superset with everything below, a selection', () => {
    const d = sample();
    const uni = d.deckGroups.find((g) => g.title === 'Uni')!;
    const alg = d.deckGroups.find((g) => g.title === 'Algorithms')!;
    expect(decksInScope(d, '').map((k) => k.id).sort()).toEqual(['l1', 'l2', 'sem', 'top']);
    expect(decksInScope(d, `g:${uni.id}`).map((k) => k.id).sort()).toEqual(['l1', 'l2', 'sem']);
    expect(decksInScope(d, `g:${alg.id}`).map((k) => k.id).sort()).toEqual(['l1', 'l2']);
    const sel = { ...d, settings: { ...d.settings, ui: { 'cards.pick': JSON.stringify(['old', 'top', 'gone']) } } };
    expect(decksInScope(sel, 'sel').map((k) => k.id).sort()).toEqual(['old', 'top']);
    expect(queueFor(sel, 'sel')).toHaveLength(2);
    expect(queueFor(d, '')).toHaveLength(4);
  });
  it('an all-inactive superset is still studied when asked for', () => {
    const d = sample();
    const alg = d.deckGroups.find((g) => g.title === 'Algorithms')!;
    const off = setActive(d, ['l1', 'l2'], false);
    expect(decksInScope(off, `g:${alg.id}`)).toHaveLength(3);
    expect(setActive(off, ['l1'], true).decks.find((k) => k.id === 'l1')!.inactive).toBeUndefined();
  });
  it('removing a superset moves its content up; no loops when moving', () => {
    const d = sample();
    const uni = d.deckGroups.find((g) => g.title === 'Uni')!;
    const sem = d.deckGroups.find((g) => g.title === 'Semester 3')!;
    expect(moveGroup(d, uni.id, sem.id)).toBe(d);
    const r = removeGroup(d, sem.id);
    expect(r.deckGroups.find((g) => g.title === 'Algorithms')!.parentId).toBe(uni.id);
    expect(r.decks.find((k) => k.id === 'sem')!.groupId).toBe(uni.id);
  });
  it('superset: in the front matter files an imported set', () => {
    const p = parseCardMarkdown('---\ndeck: Verbs\nsuperset: Languages / Spanish\n---\n\n## Q: to eat\nA: comer\n');
    expect(p.meta.superset).toBe('Languages / Spanish');
    const d = emptyDataset();
    const r = importParsed(d, p);
    expect(pathLabel({ ...d, deckGroups: r.deckGroups }, r.deck.groupId)).toBe('Languages › Spanish');
  });
});

describe('quizzes', () => {
  it('parses Card Markdown into a quiz filed under the common folder', () => {
    const d = emptyDataset();
    d.folders = [
      { id: 'u', name: 'Uni', parentId: null, color: '', createdAt: 0 },
      { id: 'a', name: 'Algo', parentId: 'u', color: '', createdAt: 0 },
      { id: 'b', name: 'Bio', parentId: 'u', color: '', createdAt: 0 },
    ];
    const n1 = { id: 'n1', kind: 'note' as const, title: 'L1', folderId: 'a', createdAt: 0, updatedAt: 0, content: '# L1\n\n## Graphs\n' };
    const n2 = { ...n1, id: 'n2', title: 'L2', folderId: 'b' };
    d.items = [n1, n2];
    expect(commonFolder(d, [n1])).toBe('a');
    expect(commonFolder(d, [n1, n2])).toBe('u');
    const { quiz } = quizFromMarkdown(d, '---\ndeck: Q\n---\n\n## TF: x\n= true\n@source [[#Graphs]]\n\n## MC: y\n- [x] a\n- [ ] b\n', { sources: [n1] });
    expect(quiz.title).toBe('Q');
    expect(quiz.folderId).toBe('a');
    expect(quiz.questions).toHaveLength(2);
    expect(quiz.questions[0].source?.anchor).toBe('graphs');
  });
  it('is due again after 1–14 days depending on the score', () => {
    const d = emptyDataset();
    const z = { id: 'z', title: '', sourceItemIds: [], folderId: null, questions: [], createdAt: 5, updatedAt: 5 };
    expect(quizDue(d, z)).toBe(5);
    const at = new Date(2026, 0, 10, 15).getTime();
    d.quizzes = [{ id: 'r', deckId: '', quizId: 'z', at, total: 10, correct: 5, answered: 10, cardIds: [] }];
    expect(Math.round((quizDue(d, z) - startOfDay(at)) / DAY)).toBe(1);
    d.quizzes[0].correct = 10;
    expect(Math.round((quizDue(d, z) - startOfDay(at)) / DAY)).toBe(14);
  });
});
