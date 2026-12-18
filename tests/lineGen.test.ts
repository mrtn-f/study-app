// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { renderMarkdown } from '../src/lib/markdown';
import { appendLine, lineGenIndexFor, lineGensIn, stripLineGens } from '../src/lib/lineGen';
import { snippet, titleFrom } from '../src/lib/notes';
import { isNoteFav, noteOfFav, NOTE_FAV } from '../src/lib/shortcuts';

const editor = (md: string) => {
  const div = document.createElement('div');
  div.innerHTML = renderMarkdown(md, { editable: true });
  return div;
};
const type = (root: HTMLElement, n: number, text: string) => {
  const gen = root.querySelectorAll<HTMLElement>('.linegen')[n];
  appendLine(gen, renderMarkdown(text, { editable: true, inline: true }), text);
};

describe('line generator', () => {
  it('survives the editor round trip, with and without a list kind', () => {
    for (const md of ['- a\n- b\n\n```linegen\n```', 'Text\n\n```linegen todo\n```\n\nAfter']) expect(htmlToMarkdown(editor(md))).toBe(`${md}\n`);
  });

  it('is left out when the page is read, in previews and in titles', () => {
    expect(renderMarkdown('Hi\n\n```linegen\n```')).not.toContain('linegen');
    expect(stripLineGens('```linegen ul\n```\nShopping')).toBe('Shopping');
    expect(titleFrom('```linegen\n```\n\nShopping')).toBe('Shopping');
    expect(snippet('Milk\n\n```linegen\n```', '')).toBe('Milk');
  });

  it('appends to bulleted, numbered and to-do lists above it', () => {
    const ul = editor('- a\n\n```linegen\n```');
    type(ul, 0, 'b **bold**');
    expect(htmlToMarkdown(ul)).toBe('- a\n- b **bold**\n\n```linegen ul\n```\n');
    const ol = editor('1. one\n\n```linegen\n```');
    type(ol, 0, 'two');
    expect(htmlToMarkdown(ol)).toBe('1. one\n2. two\n\n```linegen ol\n```\n');
    const todo = editor('- [ ] milk\n\n```linegen\n```');
    type(todo, 0, 'eggs');
    expect(htmlToMarkdown(todo)).toBe('- [ ] milk\n- [ ] eggs\n\n```linegen todo\n```\n');
  });

  it('starts its own list under other text, else adds paragraphs', () => {
    const r = editor('# Shop\n\n```linegen todo\n```');
    type(r, 0, 'bread');
    type(r, 0, 'jam');
    expect(htmlToMarkdown(r)).toBe('# Shop\n\n- [ ] bread\n- [ ] jam\n\n```linegen todo\n```\n');
    const p = editor('Intro\n\n```linegen\n```');
    type(p, 0, 'next');
    expect(htmlToMarkdown(p)).toBe('Intro\n\nnext\n\n```linegen\n```\n');
  });

  it('names each generator after the heading above it', () => {
    const r = editor('# Groceries\n\n- a\n\n```linegen\n```\n\n## Ideas\n\n```linegen\n```');
    expect(lineGensIn(r).map((g) => [g.label, g.kind])).toEqual([
      ['Groceries', 'ul'],
      ['Ideas', 'text'],
    ]);
  });

  it('shortcuts: ⌃⌥1 … on a Mac, Alt+Shift+1 … elsewhere, never with ⌘', () => {
    const k = (code: string, m: Partial<KeyboardEvent>) => ({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m });
    expect(lineGenIndexFor(k('Digit1', { ctrlKey: true, altKey: true }), true)).toBe(0);
    expect(lineGenIndexFor(k('Digit9', { altKey: true, shiftKey: true }), false)).toBe(8);
    expect(lineGenIndexFor(k('Digit1', { metaKey: true }), true)).toBe(-1);
    expect(lineGenIndexFor(k('Digit0', { ctrlKey: true, altKey: true }), true)).toBe(-1);
  });
});

describe('fixed-note shortcut', () => {
  it('stores the note in the favourite id', () => {
    expect(isNoteFav(NOTE_FAV + 'n1')).toBe(true);
    expect(noteOfFav(NOTE_FAV + 'n1')).toBe('n1');
    expect(noteOfFav('go-start')).toBe('');
  });
});

describe('line generator inside a list', () => {
  it('splits the list after the item, numbered lists keep counting', async () => {
    const { splitListAfter } = await import('../src/lib/lineGen');
    const r = editor('1. a\n2. b\n3. c');
    const ol = r.querySelector('ol')!;
    const rest = splitListAfter(ol, ol.children[0])!;
    const gen = document.createElement('div');
    gen.className = 'linegen';
    ol.after(gen, rest);
    expect(htmlToMarkdown(r)).toBe('1. a\n\n```linegen\n```\n\n2. b\n3. c\n');
    type(r, 0, 'a2');
    expect(htmlToMarkdown(r)).toBe('1. a\n2. a2\n\n```linegen ol\n```\n\n3. b\n4. c\n');
    expect(splitListAfter(ol, ol.lastElementChild!)).toBeNull();
  });
});

describe('moving a line generator', () => {
  it('joins the list it split and splits the one it is dropped into', async () => {
    const { detachGen, placeGen } = await import('../src/lib/lineGen');
    const r = editor('1. a\n\n```linegen ol\n```\n\n2. b\n\nText\n\n- x\n- y\n- z');
    const gen = r.querySelector<HTMLElement>('.linegen')!;
    detachGen(gen);
    placeGen(r, gen, { after: r.querySelector('ul')!.children[0] });
    expect(htmlToMarkdown(r)).toBe('1. a\n2. b\n\nText\n\n- x\n\n```linegen ul\n```\n\n- y\n- z\n');
    detachGen(gen);
    placeGen(r, gen, { before: r.querySelector('p')! });
    expect(htmlToMarkdown(r)).toBe('1. a\n2. b\n\n```linegen ol\n```\n\nText\n\n- x\n- y\n- z\n');
    detachGen(gen);
    placeGen(r, gen, { after: r.querySelector('ol')!.children[0] });
    type(r, 0, 'a2');
    expect(htmlToMarkdown(r)).toBe('1. a\n2. a2\n\n```linegen ol\n```\n\n3. b\n\nText\n\n- x\n- y\n- z\n');
  });
});

describe('unsent text in a line generator', () => {
  it('is kept in the fence and comes back into the input', () => {
    const r = editor('- a\n\n```linegen ul\nhalf typed "line"\n```');
    expect(r.querySelector<HTMLInputElement>('.lg-input')!.value).toBe('half typed "line"');
    r.querySelector<HTMLInputElement>('.lg-input')!.value = 'changed';
    expect(htmlToMarkdown(r)).toBe('- a\n\n```linegen ul\nchanged\n```\n');
    expect(stripLineGens('A\n```linegen\nx\n```\nB')).toBe('A\nB');
    expect(renderMarkdown('```linegen\nsecret\n```')).toBe('');
  });
});

describe('pasting lines into a line generator', () => {
  it('takes the markers off and remembers the kind', async () => {
    const { genLine } = await import('../src/lib/lineGen');
    expect(genLine('- milk')).toEqual({ text: 'milk', kind: 'ul', done: false });
    expect(genLine('• eggs')).toEqual({ text: 'eggs', kind: 'ul', done: false });
    expect(genLine('12. step')).toEqual({ text: 'step', kind: 'ol', done: false });
    expect(genLine('- [x] done')).toEqual({ text: 'done', kind: 'todo', done: true });
    expect(genLine('- [ ] open')).toEqual({ text: 'open', kind: 'todo', done: false });
    expect(genLine('plain line')).toEqual({ text: 'plain line', kind: '', done: false });
    expect(genLine('-1 is negative')).toEqual({ text: '-1 is negative', kind: '', done: false });
  });
});
