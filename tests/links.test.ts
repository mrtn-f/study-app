// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { linkHits, linkPlaces, linksByTitle, parseWiki, placeOf, webAddress, wikiOf } from '../src/lib/links';
import { plainText, renderMarkdown } from '../src/lib/markdown';
import type { Item } from '../src/types';

const items = [
  { id: 'n1', kind: 'note', title: 'Eigenvalues', content: '# Eigenvalues\n\n## Characteristic polynomial\n\n## Proof\n\n## Proof\n' },
  { id: 'p1', kind: 'pdf', title: 'Slides 4.pdf' },
  { id: 'me', kind: 'note', title: 'My page', content: '## Summary\n' },
] as unknown as Item[];
const places = linkPlaces(items);

describe('links', () => {
  it('knows web addresses', () => {
    expect(webAddress('example.com/a')).toBe('https://example.com/a');
    expect(webAddress('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(webAddress('https://en.wikipedia.org/wiki/Tree_(graph)')).toBe('https://en.wikipedia.org/wiki/Tree_%28graph%29');
    expect(webAddress('me@uni.de')).toBe('mailto:me@uni.de');
    for (const no of ['', 'Eigenvalues', 'two words.com', 'javascript:alert(1)', 'file:///etc', 'data:text/html,x']) expect(webAddress(no)).toBe('');
  });
  it('keeps the text apart from the place through the editor', () => {
    const md = `See [the paper](https://example.com/a) and [[${wikiOf('n1', 'proof-2', 'that [second] proof')}]].`;
    const el = document.createElement('div');
    el.innerHTML = renderMarkdown(md, { editable: true });
    expect(htmlToMarkdown(el).trim()).toBe(md);
    expect(renderMarkdown(md)).toContain('>that (second) proof</a>');
    expect(plainText(md)).toContain('that (second) proof');
  });
  it('still leads there after the page was renamed', () => {
    const later = linkPlaces(items.map((i) => (i.id === 'n1' ? { ...i, title: 'Spectra' } : i)));
    expect(placeOf(wikiOf('n1', 'proof-2', 'x'), later)?.name).toBe('Spectra › Proof');
    expect(placeOf('Eigenvalues#Proof', later)).toBeNull();
    expect(placeOf('#summary|x', places, 'me')?.name).toBe('Summary');
    expect(placeOf('slides 4', places)?.place.id).toBe('p1');
  });
  it('finds pages, sections, own sections and pages of a PDF', () => {
    expect(linkHits('', places, 'me').map((h) => [h.id, h.section])).toEqual([['n1', undefined], ['p1', undefined], [null, 'summary']]);
    expect(linkHits('proof', places, 'me').map((h) => h.section)).toEqual(['proof', 'proof-2']);
    expect(linkHits('slides 12', places, 'me')[0]).toMatchObject({ id: 'p1', section: 'p12' });
    expect(linkHits('slides 4', places, 'me')[0]).not.toHaveProperty('section');
  });
  it('leaves the app with titles', () => {
    expect(linksByTitle('[[id:n1#characteristic-polynomial|here]] [[id:p1#p3|Slides]] [[id:gone|old]]', items)).toBe('[[Eigenvalues#Characteristic polynomial|here]] [[Slides 4.pdf#p3|Slides]] old');
    expect(parseWiki('A#B|C')).toEqual({ id: undefined, title: 'A', section: 'B', text: 'C' });
  });
});
