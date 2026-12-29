import { describe, expect, it } from 'vitest';
import { backlinksOf, CONTEXT_MAX } from '../src/lib/backlinks';
import { binOf } from '../src/lib/bin';
import { emptyDataset, type Dataset, type Item } from '../src/types';

let t = 0;
const note = (id: string, title: string, content = '', over: Partial<Item> = {}): Item => ({ id, kind: 'note', title, content, folderId: null, createdAt: 1, updatedAt: ++t, ...over });
const set = (...items: Item[]): Dataset => ({ ...emptyDataset(), items });
const only = (d: Dataset, id = 'a') => backlinksOf(d, id);

describe('backlinksOf', () => {
  it('finds id links with the sentence, the link text and the section', () => {
    const d = set(
      note('a', 'Algebra'),
      note('b', 'Week 2', '# Week 2\n\nIntro.\n\n## Eigen values\n\nFirst this. See [[id:a#rank|the **basics**]] for more. Then that.\n', { space: 'pages' }),
    );
    const [l] = only(d);
    expect(l).toMatchObject({ itemId: 'b', title: 'Week 2', space: 'pages', kind: 'note' });
    expect(l.places).toEqual([{ text: 'the basics', context: 'See the basics for more.', mark: [4, 14], anchor: 'eigen-values' }]);
  });

  it('keeps finding an id link after the target is renamed; above the first heading there is no anchor', () => {
    const d = set(note('a', 'Renamed since'), note('b', 'B', 'Go [[id:a|to the old name]]'));
    expect(only(d)[0].places[0].anchor).toBeUndefined();
    expect(only(d)[0].places[0].context).toBe('Go to the old name');
  });

  it('finds wiki links by title, with and without heading, and a PDF without its ending', () => {
    const d = set(note('a', 'Linear Algebra'), note('b', 'B', 'One [[linear algebra]].\n\nTwo [[Linear Algebra#Basics|here]].'), note('p', 'Slides.pdf', '', { kind: 'pdf' }), note('c', 'C', '[[Slides#p3]]'));
    expect(only(d)[0].places.map((p) => p.text)).toEqual(['linear algebra', 'here']);
    expect(only(d, 'p')[0].places[0].text).toBe('Slides › p3');
  });

  it('a title goes to the first document of that name only', () => {
    const d = set(note('a', 'Same'), note('z', 'Same'), note('b', 'B', '[[Same]]'));
    expect(only(d)).toHaveLength(1);
    expect(only(d, 'z')).toHaveLength(0);
  });

  it('ignores links in code, escaped ones, and links to itself', () => {
    const d = set(
      note('a', 'A', '[[id:a|me]] [[A]] [[#x|here]]'),
      note('b', 'B', '```\n[[A]]\n```\n\n~~~md\n[[id:a|x]]\n~~~\n\nUse `[[A]]` or ``[[id:a|y]]``.\n\n    [[A]] indented code\n\n\\[[A]]'),
    );
    expect(only(d)).toEqual([]);
    expect(only(set(note('a', 'A'), note('b', 'B', '- item\n\n    in the list [[A]]')))).toHaveLength(1);
  });

  it('writes formulas as text and drops markdown marks', () => {
    const d = set(note('a', 'A'), note('b', 'B', '- [ ] ==Where $\\lambda^2$ is== in [[id:a|$\\alpha$ notes]], see *`x_1`* [web](https://x.de)'));
    const p = only(d)[0].places[0];
    expect(p.text).toBe('α notes');
    expect(p.context).toBe('Where λ² is in α notes, see x_1 web');
    expect(p.context.slice(...p.mark!)).toBe('α notes');
  });

  it('cuts a long sentence around the link', () => {
    const d = set(note('a', 'A'), note('b', 'B', `${'word '.repeat(60)}[[id:a|the link]] ${'tail '.repeat(60)}`));
    const p = only(d)[0].places[0];
    expect(p.context.length).toBeLessThanOrEqual(CONTEXT_MAX);
    expect(p.context.slice(...p.mark!)).toBe('the link');
  });

  it('counts link cards of a PDF workspace', () => {
    const card = { id: 'e', kind: 'link' as const, text: '', itemId: 'a', page: 2, x: 0, y: 0, color: '', createdAt: 1 };
    const d = set(note('a', 'Target'), note('p', 'Script.pdf', '', { kind: 'pdf', excerpts: [card] }));
    expect(only(d)[0]).toMatchObject({ itemId: 'p', kind: 'pdf', space: 'library', places: [{ text: 'Target', context: 'Target', anchor: 'p2' }] });
  });

  it('newest first; documents in the Bin do not count', () => {
    const d = set(note('a', 'A'), note('b', 'B', '[[A]]'), note('c', 'C', '[[A]]'));
    expect(only(d).map((l) => l.itemId)).toEqual(['c', 'b']);
    expect(only(binOf(d, 'item', 'c').data).map((l) => l.itemId)).toEqual(['b']);
  });

  it('is quick with 1,000 notes', () => {
    const filler = 'A line of ordinary text with [[Other note]] and $x^2$ in it.\n\n'.repeat(40);
    const items = [note('a', 'Target'), ...Array.from({ length: 1000 }, (_, n) => note(`n${n}`, `Note ${n}`, `## Part\n\n${filler}${n % 20 === 0 ? 'See [[id:a|this]].' : ''}`))];
    const d = set(...items);
    backlinksOf(d, 'a');
    const t0 = performance.now();
    const list = backlinksOf(d, 'a');
    const ms = performance.now() - t0;
    console.log(`backlinks, 1000 notes of ${filler.length} chars, ${list.length} linking: ${ms.toFixed(1)} ms`);
    expect(list).toHaveLength(50);
    expect(ms).toBeLessThan(50);
  });
});
