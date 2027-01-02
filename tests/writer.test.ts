import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { safeMarkdown } from '../src/lib/modelText';
import { renderMarkdown } from '../src/lib/markdown';
import { addMade, buildExercises, buildReview, buildSummary, madeFor, material, picturedPlaces, placesOf } from '../src/lib/writer';
import { writeImages, writePrompt } from '../src/lib/claudeWrite';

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

describe('review with pictures and diagrams', () => {
  const raw = '## Heat\nIt ==flows== [src 4]\n\n[picture 4 | A <b>bar</b> chart | What [flows](https://x.example)]\n[picture src 5 | Two]\n\nMore.\n\n[picture 4 | Again | x]\n[picture 2 | A note section | x]\n[picture 99 | Nothing | x]\n\n```mermaid\n%%{init: {"theme":"dark"}}%%\nflowchart TD\n  A["Hot"] --> B["Cold<br/>end"]; click A "https://evil.example/h"\n  style A fill:#f00\n  C["<img src=x>"]\n```\n\n### Exercise 1\nTry.\n### Solution\nDone.';
  it('knows which pages to make pictures of', () => {
    expect(picturedPlaces(raw, places).map((p) => p.section)).toEqual(['p1', 'p3']);
  });
  it('puts them in as a gallery and keeps the diagram without links and colours', () => {
    const { content, foldLocks } = buildReview(raw, places, new Map([[4, { id: 'b_a', ratio: 9 / 16 }], [5, { id: 'b_b', ratio: 0.75 }]]));
    expect(content).toContain('\n\n::: gallery m\n![A bbar/b chart](file:b_a "crop:free,0,-16.67,100,133.33") What flows(https x.example) (p. 1)\n![Two](file:b_b) (p. 3)\n:::\n\nMore.\n\n```mermaid\n');
    expect(content).not.toMatch(/evil|style A|%%|<img|picture|\u0002/);
    expect(content).toContain('B["Cold<br/>end"]');
    expect(content).toContain('==flows==');
    expect(foldLocks).toEqual(['H3:Solution:0']);
    const html = renderMarkdown(content);
    expect(html.match(/class="g-item"/g)).toHaveLength(2);
    expect(html).toContain('<mermaid-diagram');
    // one alone is shown whole with its caption; a picture that couldn't be made leaves no trace
    expect(buildReview(raw, places, new Map([[5, { id: 'b_b', ratio: 0.75 }]])).content).toContain('\n\n![Two](file:b_b)\n\n*(p. 3)*\n\n');
    expect(buildReview(raw, places).content).not.toMatch(/gallery|picture/);
  });
  it('a page that is only a picture counts when Claude sees the pages', () => {
    const seen = placesOf([pdf], new Map([['file', ['Text', ' ']]]), undefined, true);
    expect(seen.map((p) => p.text)).toEqual(['Text', '(no text, only a picture)']);
  });
  it('explains the pictures only when there are any, and only to reviews', () => {
    const sheets = [{ mime: 'image/jpeg', data: 'aa' }, { mime: 'text/html', data: 'aa' }];
    const p = writePrompt({ kind: 'review', material: 'x', sheets });
    expect(p.prompt).toContain('[picture 12 |');
    expect(p.prompt).toContain('mermaid');
    expect(p.prompt).toContain('=={pink}pink==');
    expect(writeImages({ kind: 'review', material: 'x', sheets })).toHaveLength(1);
    expect(writePrompt({ kind: 'review', material: 'x' }).prompt).not.toContain('[picture 12 |');
    expect(writeImages({ kind: 'summary', material: 'x', sheets })).toEqual([]);
    expect(writePrompt({ kind: 'summary', material: 'x' }).system).toContain('no pictures, no HTML');
  });
});

describe('summary', () => {
  it('a page that is written out and linked is there once', () => {
    const { content } = buildSummary('## A\n- 60 students (p. 3). [src 5]\n- Other page (p. 9) stays [src 5]\n| x | (p. 3) [src 5] |', places);
    const page = places.find((p) => p.n === 5)!;
    expect(content).toMatch(/- 60 students\. \[\[id:/);
    expect(content).toContain('Other page (p. 9) stays [[id:');
    expect(content).toContain('| x | (p. 3) |');
    expect(page.section).toBe('p3');
  });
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
