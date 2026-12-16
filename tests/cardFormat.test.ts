import { describe, expect, it } from 'vitest';
import { gapMatches, parseCardMarkdown, parseSourceRef, splitGaps, toCardMarkdown } from '../src/lib/cardFormat';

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
