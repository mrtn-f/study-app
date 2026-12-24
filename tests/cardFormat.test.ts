import { describe, expect, it } from 'vitest';
import { DEFAULT_GAP_MODES, gapMatches, setGapAnswers, parseCardMarkdown, parseSourceRef, splitGaps, toCardMarkdown } from '../src/lib/cardFormat';

const SAMPLE = `---
deck: Eigenvalues
folder: Linear Algebra
source: Lecture 4
tags: [la, exam]
---

## Q: What is an ==eigenvector==?
A: A vector $v \\neq 0$ with $Av = \\lambda v$.
? Only the =={green}direction== stays the same.
@source [[#Definition 4.3]]

## MC: Which matrices always have real eigenvalues?
- [x] Symmetric
- [ ] Rotations
- [ ] All 2×2
@hint Think of the spectral theorem.

## GAP
The eigenvalues are the roots of the {{characteristic polynomial|starts with c}}, found via {{det/determinant}}.
@source [[Lecture 4#The characteristic polynomial]]

## TF: Every 2×2 matrix has a real eigenvalue.
= false
@tags tricky
`;

describe('parseCardMarkdown', () => {
  const r = parseCardMarkdown(SAMPLE);
  it('reads the front matter', () => {
    expect(r.meta).toMatchObject({ deck: 'Eigenvalues', folder: 'Linear Algebra', source: 'Lecture 4', tags: ['la', 'exam'] });
  });
  it('reads every card type', () => {
    expect(r.errors).toEqual([]);
    expect(r.cards.map((c) => c.type)).toEqual(['basic', 'mc', 'gap', 'tf']);
  });
  it('keeps answers, explanations, hints and sources', () => {
    const [q, mc, gap, tf] = r.cards;
    expect(q.front).toContain('==eigenvector==');
    expect(q.back).toContain('Av = \\lambda v');
    expect(q.explanation).toContain('=={green}direction==');
    expect(q.sourceRef).toEqual({ title: '', section: 'Definition 4.3' });
    expect(mc.options?.filter((o) => o.correct).map((o) => o.text)).toEqual(['Symmetric']);
    expect(mc.hint).toBe('Think of the spectral theorem.');
    expect(gap.front).toContain('{{characteristic polynomial|starts with c}}');
    expect(gap.sourceRef?.title).toBe('Lecture 4');
    expect(tf.truth).toBe(false);
    expect(tf.tags).toEqual(['tricky']);
  });
  it('round-trips through toCardMarkdown', () => {
    const cards = r.cards.map((c) => ({ ...c, source: undefined }));
    const again = parseCardMarkdown(toCardMarkdown(r.meta, cards));
    expect(again.errors).toEqual([]);
    expect(again.cards.map(({ type, front, back, options, truth, explanation, hint }) => ({ type, front, back, options, truth, explanation, hint }))).toEqual(
      r.cards.map(({ type, front, back, options, truth, explanation, hint }) => ({ type, front, back, options, truth, explanation, hint })),
    );
  });
});

describe('source refs', () => {
  it('parses notes, sections and pdf pages', () => {
    expect(parseSourceRef('[[Lecture 4#Rotations]]')).toEqual({ title: 'Lecture 4', section: 'Rotations' });
    expect(parseSourceRef('[[Slides.pdf#p12]]')).toMatchObject({ title: 'Slides.pdf', page: 12 });
  });
});

describe('gaps', () => {
  it('splits text and gaps', () => {
    expect(splitGaps('a {{b/c|hint}} d')).toEqual(['a ', { answers: ['b', 'c'], hint: 'hint' }, ' d']);
  });
  it('checks answers leniently', () => {
    expect(gapMatches('  Déterminant. ', ['determinant'])).toBe(true);
    expect(gapMatches('trace', ['det', 'determinant'])).toBe(false);
  });
});

describe('variations in gap answers', () => {
  const ok = (a: string, b: string, ...modes: Parameters<typeof gapMatches>[2] & {}) => gapMatches(a, [b], modes.length ? modes : undefined);
  it('takes number formats as the same number', () => {
    for (const x of ['20000', '20,000', '20.000', '20 000', '20’000']) expect(ok(x, '20,000')).toBe(true);
    expect(ok('1.234.567,5', '1234567.5')).toBe(true);
    expect(ok('3,5', '3.5')).toBe(true);
    expect(ok('35', '3.5')).toBe(false);
    expect(ok('0125', '0.125')).toBe(false);
    expect(ok('2000', '20,000')).toBe(false);
    expect(gapMatches('20000', ['20,000'], ['case'])).toBe(false);
  });
  it('checks only what is switched on', () => {
    expect(ok('billion', 'Billion')).toBe(true);
    expect(gapMatches('billion', ['Billion'], [])).toBe(false);
    expect(gapMatches('cafe', ['café'], ['case'])).toBe(false);
    expect(ok('x axis', 'x-axis')).toBe(true);
    expect(ok('5', '-5')).toBe(false);
    expect(ok('cell', 'the cell')).toBe(false);
    expect(gapMatches('Cell', ['the cell'], [...DEFAULT_GAP_MODES, 'articles'])).toBe(true);
    expect(gapMatches('mitochndria', ['mitochondria'], [...DEFAULT_GAP_MODES, 'typos'])).toBe(true);
    expect(gapMatches('20001', ['20000'], [...DEFAULT_GAP_MODES, 'typos'])).toBe(false);
    expect(ok('', '…')).toBe(false);
  });
  it('writes more accepted answers into a gap, slashes included', () => {
    const t = setGapAnswers('at {{100 km/h|speed}} or {{x}}', 1, ['x', 'km/h']);
    expect(t).toBe('at {{100 km/h|speed}} or {{x/km\\/h}}');
    expect(splitGaps(t)[3]).toEqual({ answers: ['x', 'km/h'], hint: undefined });
    expect(setGapAnswers('{{a|h}}', 0, ['a', 'b'])).toBe('{{a/b|h}}');
  });
});
