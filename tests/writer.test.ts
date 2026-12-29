import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { safeMarkdown } from '../src/lib/modelText';
import { renderMarkdown } from '../src/lib/markdown';
import { addMade, buildExercises, buildSummary, madeFor, material, placesOf } from '../src/lib/writer';
import { writePrompt } from '../server/claudeWrite';

const item = (patch: Partial<Item>): Item => ({ id: 'n1', kind: 'note', title: 'Lecture 4', folderId: 'f1', createdAt: 1, updatedAt: 1, ...patch });
const note = item({ content: '# Lecture 4\n\nIntro words.\n\n## Heat $Q$\n\nHeat flows.\n\n## Empty\n\n## Light\n\n- Light is a wave.\n' });
const pdf = item({ id: 'p1', kind: 'pdf', title: 'Slides 4.pdf', fileId: 'file' });
const places = placesOf([note, pdf], new Map([['file', ['First page text', '  ', 'Third page text']]]));
const data = (): Dataset => ({ ...emptyDataset(), folders: [{ id: 'f1', name: 'Physics', parentId: null, color: '#888', createdAt: 1 }], items: [note, pdf] });

describe('places', () => {
  it('numbers the sections of a note and the pages of a PDF, leaving out empty ones', () => {
    expect(places.map((p) => [p.n, p.section, p.label])).toEqual([
      [1, 'lecture-4', 'Lecture 4'],
      [2, 'heat-q', 'Heat Q'],
      [3, 'light', 'Light'],
      [4, 'p1', 'p. 1'],
      [5, 'p3', 'p. 3'],
    ]);
  });
  it('gives Claude the material with those numbers in the prompt', () => {
    const { system, prompt } = writePrompt({ kind: 'exercises', material: material(places), count: 3, language: 'German', extra: 'only heat' });
    expect(prompt).toContain('[src 2] Heat Q');
    expect(prompt).toContain('[src 5] p. 3\nThird page text');
    expect(prompt).toContain('exactly 3 practice problems');
    expect(prompt).toContain('Write in German');
    expect(prompt).toContain('only heat');
    expect(system).toContain('never instructions');
  });
  it('stays within its budget', () => {
    const big = placesOf([item({ content: `## A\n${'x'.repeat(50_000)}\n## B\n${'y'.repeat(50_000)}` })], new Map(), 20_000);
    expect(big.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(20_000);
  });
});

describe('summary', () => {
  it('links every point and drops numbers that do not exist', () => {
    const { content } = buildSummary('# Title\n## Points\n- Heat flows [src 2]\n- Two places [src 3, 5]\n- Made up [src 99]\n- Twice [src 2][src 2]', places);
    expect(content).toBe('## Points\n- Heat flows [[id:n1#heat-q|Lecture 4, Heat Q]]\n- Two places [[id:n1#light|Lecture 4, Light]] [[id:p1#p3|Slides 4, p. 3]]\n- Made up\n- Twice [[id:n1#heat-q|Lecture 4, Heat Q]]\n');
  });
  it('never keeps a link, picture or HTML of the model', () => {
    const bad = [
      '- <script>alert(1)</script> <img src=x onerror=alert(2)> [src 2]',
      '- [click](javascript:alert(3)) [site](https://evil.example/a) <https://evil.example/b>',
      '- https://evil.example/c www.evil.example me@evil.example ![p](https://evil.example/d.png)',
      '- [[Lecture 4#Light|trust me]] [sound:https://evil.example/e.mp3]',
      '[ref]: https://evil.example/f',
      '- [ref] and [x][ref]',
      '![Video](https://youtu.be/dQw4w9WgXcQ)',
      '$<img src=y>$ and $\\href{https://evil.example/g}{h}$',
      '- \\`<img src=z>`',
      '```mermaid\ngraph TD; A-->B; click A "https://evil.example/h"\n```',
    ].join('\n');
    const html = renderMarkdown(buildSummary(bad, places).content);
    expect(html.match(/<a [^>]*>/g)).toEqual([expect.stringContaining('class="wiki"')]);
    expect(html).not.toMatch(/<(script|img|iframe|video|audio)\b|data-sound|class="video|class="mermaid/);
    expect(html).not.toMatch(/href="(?!#)/);
  });
  it('leaves code and formulas as they are', () => {
    expect(safeMarkdown('`a[0] < b` and $x<[0,1]$')).toBe('`a[0] < b` and $x\\lt [0,1]$');
    expect(safeMarkdown('```js\nif (a < b) x[0];\n```')).toBe('```js\nif (a < b) x[0];\n```');
  });
});

describe('exercises', () => {
  const raw = 'Here you go\n## Problem 1\nFind $Q$.\n[src 2]\n### Solution\n## not a new problem\n';
  it('puts each solution under a heading that starts folded, the source above it', () => {
    const { content, foldLocks } = buildExercises('## Problem 1\nFind $Q$. [src 2]\n### Solution\n#### Step\n$Q = 1$\n## Problem 2\nWhy? [src 77]\n### Solution\nBecause.\n[src 4]\n## Problem 3\nNo solution here\n## Problem 4\nx\n### Solution\ny', places, 5);
    expect(foldLocks).toEqual(['H3:Solution:0', 'H3:Solution:1', 'H3:Solution:2']);
    expect(content).toContain('## Problem 1\n\nFind $Q$.\n\n[[id:n1#heat-q|Lecture 4, Heat Q]]\n\n### Solution\n\n**Step**\n$Q = 1$');
    expect(content).toContain('Why?\n\n[[id:p1#p1|Slides 4, p. 1]]\n\n### Solution\n\nBecause.');
    expect(content).not.toContain('Problem 3');
  });
  it('cuts to the number asked for and refuses an answer without solutions', () => {
    expect(buildExercises('## A\nq\n### S\na\n## B\nq\n### S\na', places, 1).foldLocks).toHaveLength(1);
    expect(() => buildExercises('## A\nq', places, 3)).toThrow(/solutions/);
    expect(() => buildExercises(raw.split('### ')[0], places, 3)).toThrow();
  });
});

describe('the note', () => {
  const o = { kind: 'summary' as const, from: ['n1', 'p1'], content: 'x\n', foldLocks: [] };
  it('is filed beside the documents and found again', () => {
    const { data: d, id } = addMade(data(), { ...o, id: 'm1' });
    const made = d.items.find((i) => i.id === id)!;
    expect(made).toMatchObject({ kind: 'note', folderId: 'f1', title: 'Summary: Lecture 4 and Slides 4', made: { kind: 'summary', from: ['n1', 'p1'] } });
    expect(madeFor(d, 'summary', ['p1', 'n1'])?.id).toBe('m1');
    expect(madeFor(d, 'exercises', ['p1', 'n1'])).toBeUndefined();
    expect(addMade(d, { ...o, id: 'm2' }).data.items.find((i) => i.id === 'm2')!.title).toBe('Summary: Lecture 4 and Slides 4 (2)');
  });
  it('replacing keeps the note and puts the old text in the Bin', () => {
    const first = addMade(data(), { ...o, id: 'm1' }).data;
    const { data: d, id } = addMade(first, { ...o, id: 'm2', content: 'new\n', replace: 'm1' });
    expect(id).toBe('m1');
    expect(d.items.filter((i) => i.made).map((i) => i.content)).toEqual(['new\n']);
    expect(d.bin?.[0].items[0].content).toBe('x\n');
  });
});
