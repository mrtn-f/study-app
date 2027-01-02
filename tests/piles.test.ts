import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Deck } from '../src/types';
import { ensureGroupPath, cardHits, folderTree, type FolderNode, groupAllInactive, foldRuns, pileRuns, setActive } from '../src/lib/supersets';

const deck = (id: string, groupId: string | null, inactive = false): Deck => ({ id, title: id, folderId: null, color: '#000', createdAt: 0, updatedAt: 0, groupId, inactive });

function sample() {
  let d: Dataset = emptyDataset();
  const path = (p: string) => {
    const r = ensureGroupPath(d, p);
    d = r.d;
    return r.id!;
  };
  const alg = path('Uni / Semester 3 / Algorithms');
  const sem3 = path('Uni / Semester 3');
  const analysis = path('Uni / Semester 2 / Analysis');
  const uni = path('Uni');
  const empty = path('Languages');
  d = {
    ...d,
    decks: [deck('old', alg, true), deck('l10', alg), deck('l2', alg), deck('s3', sem3), deck('a1', analysis, true), deck('loose', null), deck('lost', 'gone')],
  };
  return { d, alg, sem3, analysis, uni, empty };
}
/** "path = sets" per run */
const lines = (d: Dataset, open = '', inactive = false, q = '') => pileRuns(d, open, inactive, q).map((r) => `${r.path.join(' › ')} = ${r.decks.map((k) => k.id).join(' ')}`);

describe('the sets on the Flashcards page', () => {
  it('lays every superset open, sets without one at the end', () => {
    expect(lines(sample().d)).toEqual(['Languages = ', 'Uni › Semester 3 = s3', 'Uni › Semester 3 › Algorithms = l2 l10', ' = loose lost']);
  });
  it('keeps the inactive sets apart, with their path', () => {
    expect(lines(sample().d, '', true)).toEqual(['Uni › Semester 2 › Analysis = a1', 'Uni › Semester 3 › Algorithms = old']);
  });
  it('shows one open superset with everything below it', () => {
    const { d, sem3, analysis } = sample();
    expect(lines(d, sem3)).toEqual([' = s3', 'Algorithms = l2 l10']);
    expect(lines(d, analysis)).toEqual([]);
    expect(lines(d, analysis, true)).toEqual([' = a1']);
  });
  it('finds sets by their name or by a superset above them', () => {
    const { d, alg } = sample();
    expect(lines(d, '', false, 'L1')).toEqual(['Uni › Semester 3 › Algorithms = l10']);
    expect(lines(d, '', false, 'semester 3')).toEqual(['Uni › Semester 3 = s3', 'Uni › Semester 3 › Algorithms = l2 l10']);
    expect(lines(d, alg, true, 'uni')).toEqual([' = old']);
    expect(lines(d, '', false, 'nothing')).toEqual([]);
  });
  it('finds sets by what their cards say, on either side', () => {
    const { d } = sample();
    const card = (id: string, deckId: string, front: string, back: string) => ({ id, deckId, type: 'basic', front, back }) as unknown as Dataset['cards'][number];
    const with2 = { ...d, cards: [card('c1', 'l10', 'What is a heap?', 'A tree'), card('c2', 's3', 'Sorting', 'Uses a HEAP')] };
    const hits = cardHits(with2, 'heap');
    expect([...hits]).toEqual([['l10', 'What is a heap?'], ['s3', 'Sorting']]);
    expect(pileRuns(with2, '', false, 'heap', hits).flatMap((r) => r.decks.map((k) => k.id))).toEqual(['s3', 'l10']);
    expect(cardHits(with2, 'h').size).toBe(0);
  });
  it('counts a superset as inactive when all its sets are', () => {
    const { d, analysis, uni, empty } = sample();
    expect([analysis, uni, empty].map((id) => groupAllInactive(d, id))).toEqual([true, false, false]);
    expect(groupAllInactive(setActive(d, ['a1'], true), analysis)).toBe(false);
  });
});

describe('the folder wheel', () => {
  const say = (n: FolderNode): string => `${n.group.off ? '~' : ''}${n.group.title}(${[...n.folders.map(say), ...n.decks.map((k) => (k.off ? '~' : '') + k.id)].join(' ')})`;
  it('has every superset and set, the inactive ones marked', () => {
    const { d } = sample();
    const t = folderTree(d);
    expect(t.folders.map(say)).toEqual(['Languages()', 'Uni(~Semester 2(~Analysis(~a1)) Semester 3(Algorithms(l2 l10 ~old) s3))']);
    expect(t.loose.map((k) => k.id)).toEqual(['loose', 'lost']);
    expect(folderTree(setActive(d, ['a1'], true)).folders.map(say)[1]).toContain('Uni(Semester 2(Analysis(a1)) ');
  });
  it('with the Smart filter skips mixed supersets and starts at the highest whole one', () => {
    const { d } = sample();
    // Uni and Semester 3 are mixed and hold supersets; Algorithms is mixed too but has none inside, so it stays
    const t = folderTree(d, true);
    expect(t.folders.map(say)).toEqual(['Algorithms(l2 l10 ~old)', 'Languages()', '~Semester 2(~Analysis(~a1))']);
    expect(t.loose.map((k) => k.id)).toEqual(['loose', 'lost', 's3']);
    // all of one kind again: Uni is back as a whole
    expect(folderTree(setActive(d, ['old', 'a1'], true), true).folders.map((n) => n.group.title)).toEqual(['Languages', 'Uni']);
  });
});

describe('inactive folders', () => {
  const say = (d: Dataset, openId = '') => foldRuns(d, pileRuns(d, openId, true), openId).map((r) => `${r.folded ? '[' : ''}${r.group?.title ?? ''}${r.folded ? ']' : ''}:${r.decks.map((k) => k.id).join('+')}`);
  it('a whole inactive superset is one folder, the deepest that holds everything', () => {
    const { d } = sample();
    const off = setActive(d, ['a1', 'old', 'l2', 'l10', 's3'], false);
    expect(say(off)).toEqual(['[Uni]:a1+s3+l2+l10+old']);
    // opened, its folders are tiles again; one with a single set stays a pile
    const uni = off.deckGroups.find((g) => g.title === 'Uni')!.id;
    expect(say(off, uni)).toEqual(['Analysis:a1', '[Semester 3]:s3+l2+l10+old']);
  });
  it('a mixed superset keeps its inactive sets as piles', () => {
    const { d } = sample();
    expect(say(d)).toEqual(pileRuns(d, '', true).map((r) => `${r.group?.title ?? ''}:${r.decks.map((k) => k.id).join('+')}`));
  });
});

