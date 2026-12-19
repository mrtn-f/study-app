import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Deck } from '../src/types';
import { ensureGroupPath, inactiveAnchor, inactiveCrumbs, inactiveView, setActive } from '../src/lib/supersets';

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
  const sem2 = path('Uni / Semester 2');
  const sub = path('Uni / Mixed / Sub');
  const mixed = path('Uni / Mixed');
  const uni = path('Uni');
  d = {
    ...d,
    decks: [
      deck('l1', alg), // active
      deck('old', alg, true), // inactive beside active ones, Algorithms has no supersets inside
      deck('s3', sem3),
      deck('a1', analysis, true),
      deck('a2', analysis, true),
      deck('s2', sem2, true),
      deck('sub1', sub),
      deck('m1', mixed, true), // inactive beside active ones, but Mixed has a superset inside
      deck('loose', null, true),
    ],
  };
  return { d, alg, sem3, analysis, sem2, sub, mixed, uni };
}

describe('inactive section grouping', () => {
  it('puts an inactive set under the highest all-inactive superset', () => {
    const { d, sem2 } = sample();
    const k = (id: string) => d.decks.find((x) => x.id === id)!;
    expect(inactiveAnchor(d, k('a1'))).toBe(sem2);
    expect(inactiveAnchor(d, k('s2'))).toBe(sem2);
  });
  it('keeps it in its own superset when that has no supersets inside, else at the top', () => {
    const { d, alg } = sample();
    const k = (id: string) => d.decks.find((x) => x.id === id)!;
    expect(inactiveAnchor(d, k('old'))).toBe(alg);
    expect(inactiveAnchor(d, k('m1'))).toBeNull();
    expect(inactiveAnchor(d, k('loose'))).toBeNull();
  });
  it('shows the top level, and browses on its own', () => {
    const { d, alg, sem2, analysis } = sample();
    const top = inactiveView(d, '');
    expect(top.groups.map((g) => [g.group.title, g.partial, g.sets.map((k) => k.id).sort()])).toEqual([
      ['Algorithms', true, ['old']],
      ['Semester 2', false, ['a1', 'a2', 's2']],
    ]);
    expect(top.decks.map((k) => k.id).sort()).toEqual(['loose', 'm1']);
    const in2 = inactiveView(d, sem2);
    expect(in2.groups.map((g) => g.group.title)).toEqual(['Analysis']);
    expect(in2.decks.map((k) => k.id)).toEqual(['s2']);
    expect(inactiveView(d, alg).decks.map((k) => k.id)).toEqual(['old']);
    expect(inactiveCrumbs(d, analysis).map((g) => g.title)).toEqual(['Semester 2', 'Analysis']);
    expect(inactiveCrumbs(d, alg).map((g) => g.title)).toEqual(['Algorithms']);
  });
  it('falls back to the top when the open superset no longer fits', () => {
    const { d, uni, sem2 } = sample();
    expect(inactiveCrumbs(d, uni)).toEqual([]);
    expect(inactiveView(d, uni).groups.length).toBe(2); // = the top level
    const back = setActive(d, ['a1'], true);
    expect(inactiveCrumbs(back, sem2)).toEqual([]);
    // Semester 2 now holds an active set and has a superset inside: s2 comes out loose, a2 stays in Analysis
    const top = inactiveView(back, '');
    expect(top.groups.map((g) => [g.group.title, g.partial])).toEqual([
      ['Algorithms', true],
      ['Analysis', true],
    ]);
    expect(top.decks.map((k) => k.id).sort()).toEqual(['loose', 'm1', 's2']);
  });
});
