import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Deck } from '../src/types';
import { ensureGroupPath, groupAllInactive, pileSections, setActive } from '../src/lib/supersets';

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
/** "section: path = sets" per run */
const lines = (d: Dataset, open = '', q = '') => pileSections(d, open, q).flatMap((s) => s.runs.map((r) => `${s.group?.title ?? '-'}: ${r.path.join(' › ')} = ${r.decks.map((k) => k.id).join(' ')}`));

describe('the sets on the Flashcards page', () => {
  it('lays every superset open, inactive sets last, sets without a superset at the end', () => {
    expect(lines(sample().d)).toEqual([
      'Languages:  = ',
      'Uni: Semester 2 › Analysis = a1',
      'Uni: Semester 3 = s3',
      'Uni: Semester 3 › Algorithms = l2 l10 old',
      '-:  = loose lost',
    ]);
  });
  it('shows one open superset with everything below it', () => {
    const { d, sem3, analysis } = sample();
    expect(lines(d, sem3)).toEqual(['Semester 3:  = s3', 'Semester 3: Algorithms = l2 l10 old']);
    expect(lines(d, analysis)).toEqual(['Analysis:  = a1']);
  });
  it('finds sets by their name or by a superset above them', () => {
    const { d, alg } = sample();
    expect(lines(d, '', 'L1')).toEqual(['Uni: Semester 3 › Algorithms = l10']);
    expect(lines(d, '', 'semester 3')).toEqual(['Uni: Semester 3 = s3', 'Uni: Semester 3 › Algorithms = l2 l10 old']);
    expect(lines(d, alg, 'uni')).toEqual(['Algorithms:  = l2 l10 old']);
    expect(lines(d, '', 'nothing')).toEqual([]);
  });
  it('counts a superset as inactive when all its sets are', () => {
    const { d, analysis, uni, empty } = sample();
    expect([analysis, uni, empty].map((id) => groupAllInactive(d, id))).toEqual([true, false, false]);
    expect(groupAllInactive(setActive(d, ['a1'], true), analysis)).toBe(false);
  });
});
