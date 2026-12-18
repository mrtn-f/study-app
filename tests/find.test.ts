// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { collectText, expandReplacement, findMatches, nearestMatch, rangeOf, type FindOptions } from '../src/lib/find';

const O: FindOptions = { caseSensitive: false, wholeWord: false, regex: false };
const spans = (text: string, q: string, o: Partial<FindOptions> = {}) => findMatches(text, q, { ...O, ...o }).matches.map((m) => text.slice(m.start, m.end));

describe('findMatches', () => {
  it('finds plain text, ignoring case by default', () => {
    expect(spans('Eigen eigen EIGEN', 'eigen')).toEqual(['Eigen', 'eigen', 'EIGEN']);
    expect(spans('Eigen eigen EIGEN', 'eigen', { caseSensitive: true })).toEqual(['eigen']);
  });
  it('treats special characters literally unless regex is on', () => {
    expect(spans('a.b axb (x)', 'a.b')).toEqual(['a.b']);
    expect(spans('a.b axb', 'a.b', { regex: true })).toEqual(['a.b', 'axb']);
    expect(spans('f(x) = (x)', '(x)')).toEqual(['(x)', '(x)']);
  });
  it('matches whole words only, unicode aware', () => {
    expect(spans('cat concat cat_s cat.', 'cat', { wholeWord: true })).toEqual(['cat', 'cat']);
    expect(spans('Übung Übungen', 'Übung', { wholeWord: true })).toEqual(['Übung']);
  });
  it('reports a broken regex instead of throwing, and nothing for an empty query', () => {
    expect(findMatches('abc', '(', { ...O, regex: true }).error).toBeTruthy();
    expect(findMatches('abc', '', O)).toEqual({ matches: [] });
  });
  it('skips empty regex matches', () => {
    expect(spans('ab', 'x*', { regex: true })).toEqual([]);
  });
});

describe('expandReplacement', () => {
  it('fills in groups for regex matches and keeps plain replacements literal', () => {
    const [m] = findMatches('date 2026-12-18', '(\\d+)-(\\d+)-(?<d>\\d+)', { ...O, regex: true }).matches;
    expect(expandReplacement('$<d>.$2.$1 ($&) $$', m)).toBe('18.12.2026 (2026-12-18) $');
    const [p] = findMatches('a$1', '$1', O).matches;
    expect(expandReplacement('$1x', p)).toBe('$1x');
  });
});

describe('nearestMatch', () => {
  it('picks the next match after a position and wraps', () => {
    const ms = findMatches('a a a', 'a', O).matches;
    expect(nearestMatch(ms, 1)).toBe(1);
    expect(nearestMatch(ms, 9)).toBe(0);
    expect(nearestMatch([], 0)).toBe(-1);
  });
});

describe('collectText', () => {
  it('joins inline formatting, breaks between blocks and leaves out controls and MathML', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<h2>Eigen<b>werte</b></h2><p>first<br>second</p><div role="toolbar"><button>Bold</button></div>' +
      '<p>x <span class="katex"><span class="katex-mathml">hidden</span><span class="katex-html" aria-hidden="true">λ</span></span></p>' +
      '<div class="gallery" contenteditable="false"><div class="g-bar"><span class="g-k">Gallery</span><button>Scroll</button></div><figcaption>Cell</figcaption></div>';
    const map = collectText(root, false);
    expect(map.text).toBe('Eigenwerte\nfirst\nsecond\nx λ\nCell\n');
    // a match across <b> maps back to a DOM range
    const [m] = findMatches(map.text, 'genwer', O).matches;
    const r = rangeOf(map, m)!;
    expect(r.toString()).toBe('genwer');
    // no match runs across a paragraph break
    expect(findMatches(map.text, 'firstsecond', O).matches).toEqual([]);
  });
});
