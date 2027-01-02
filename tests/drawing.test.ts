import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanSvg, drawingsOf, withDrawings } from '../src/lib/drawing';
import { parseCardMarkdown } from '../src/lib/cardFormat';
import { quizPrompt, tailorPrompt } from '../src/lib/claudePrompts';
import { writePrompt } from '../src/lib/claudeWrite';
import { PROMPTS } from '../src/lib/projectTypes';
import { buildReview } from '../src/lib/writer';

const svg = '<svg viewBox="0 0 800 600"><rect width="800" height="600" fill="#f6f1e8"/><text x="40" y="60" font-size="24">D & H</text></svg>';
const md = `Text\n\n\`\`\`svg Scoring [matrix] | Best of **three**.\n${svg}\n\`\`\`\n\nMore`;

describe('graphics Claude draws', () => {
  it('are found with their header and caption', () => {
    expect(drawingsOf(md)).toEqual([{ svg, head: 'Scoring matrix', cap: 'Best of three.' }]);
    expect(drawingsOf('```js\n<svg/>\n```')).toEqual([]);
  });
  it('become pictures in the text; one that fails leaves no trace', async () => {
    expect(await withDrawings(md, async () => 'b_1', '\n\n')).toEqual({ md: 'Text\n\n![Scoring matrix](file:b_1)\n\n*Best of three.*\n\nMore', stored: 1, failed: 0 });
    const r = await withDrawings(md, () => Promise.reject(new Error('x')));
    expect(r).toMatchObject({ stored: 0, failed: 1 });
    expect(r.md).not.toMatch(/svg/);
  });
  it('only draw: no scripts, links, outside files or animation', () => {
    const bad = cleanSvg(
      '<svg viewBox="0 0 400 200" onload="a()"><script>x</script><style>@import "https://e.example"</style><foreignObject><p>hi</p></foreignObject><image href="https://e.example/a.png"/>' +
        '<a href="https://e.example"><text onclick="b()">Go</text></a><rect fill="url(https://e.example/#a)" style="fill:red"/><use href="#ok"/><use xlink:href="https://e.example/#x"/><animate attributeName="x"/></svg>',
    )!;
    expect(bad.svg).not.toMatch(/e\.example|script|onload|onclick|foreignObject|<image|<a\b|animate|style/);
    expect(bad.svg).toContain('<use href="#ok"/>');
    expect([bad.w, bad.h]).toEqual([1600, 800]);
    expect(cleanSvg(svg)!.svg).toContain('D &amp; H');
    for (const no of ['', '<svg><rect/></svg>', '<svg viewBox="0 0 0 5"></svg>', '<p>no</p>', '<svg viewBox="0 0 10000 1"></svg>']) expect(cleanSvg(no)).toBeNull();
  });
  it('stand in a review like the slides: alone with a caption, together as a gallery', () => {
    const f = { id: 'b_1', ratio: 0.75 };
    expect(buildReview(md, [], new Map(), new Map([[0, f]])).content).toBe('Text\n\n![Scoring matrix](file:b_1)\n\n*Best of three.*\n\nMore\n');
    const two = `${md.replace('\n\nMore', '')}\n\n${md.slice(6)}`;
    expect(buildReview(two, [], new Map(), new Map([[0, f], [1, { ...f, id: 'b_2' }]])).content).toMatch(/::: gallery m\n!.*b_1.*\n!.*b_2.*\n:::/);
    expect(buildReview(md, []).content).toBe('Text\n\nMore\n');
  });
  it('work in cards', async () => {
    const card = `## Q: How is the matrix filled?\nEach cell takes the best of three.\n\n\`\`\`svg Matrix | Filled in\n${svg}\n\`\`\`\n? Because.`;
    const { cards, errors } = parseCardMarkdown((await withDrawings(card, async () => 'b_1')).md);
    expect(errors).toEqual([]);
    expect(cards).toHaveLength(1);
    expect(JSON.stringify(cards[0])).toContain('![Matrix](file:b_1)');
  });
  it('the prompts ask for them where they can be kept', () => {
    for (const k of ['review', 'cards', 'quiz', 'chapter'] as const) expect(PROMPTS[k], k).toMatch(/draw a graphic/i);
    for (const k of ['review', 'chapter'] as const) expect(writePrompt({ kind: k, material: 'x' }).prompt).toContain('```svg');
    expect(writePrompt({ kind: 'summary', material: 'x' }).prompt).not.toContain('svg');
    expect(quizPrompt({ docs: [] }).prompt).toContain('```svg');
    expect(tailorPrompt({ text: 'x', highlights: true, choice: true, gaps: true, generate: true }).prompt).toContain('```svg');
    expect(tailorPrompt({ text: 'x', highlights: true, choice: true, gaps: true, generate: false }).prompt).not.toContain('```svg');
  });
});

describe('connector: drawings and SVG files become PNGs', () => {
  let images: typeof import('../mcp/images');
  const dir = mkdtempSync(join(tmpdir(), 'draw-'));
  beforeAll(async () => {
    process.env.MYSTUDY_DATA_DIR = dir;
    images = await import('../mcp/images');
  });
  it('stores the picture and links it', async () => {
    const r = await images.storePictures(md);
    expect(r).toMatchObject({ stored: 1, problems: [] });
    const id = /\(file:([^)]+)\)/.exec(r.md)![1];
    const { FILES_DIR } = await import('../server/paths');
    expect(FILES_DIR.startsWith(dir)).toBe(true);
    expect(images.pictureInfo(readFileSync(join(FILES_DIR, id)))).toEqual({ mime: 'image/png', w: 1600, h: 1200 });
  });
  it('an SVG file too, and says what is wrong with a broken one', async () => {
    const p = join(dir, 'a.svg');
    writeFileSync(p, `<?xml version="1.0"?>\n${svg}`);
    expect(await images.storePicture(p)).toMatchObject({ mime: 'image/png', ratio: 0.75 });
    const r = await images.storePictures('a\n\n```svg X\n<p>no</p>\n```');
    expect(r.stored).toBe(0);
    expect(r.problems[0]).toMatch(/not an SVG/);
  });
});
