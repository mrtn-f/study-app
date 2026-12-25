// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { correctionFor } from '../src/lib/autocorrect';
import { patchHtml } from '../src/lib/editorHistory';
import { indentItems, nextBox, outdentItems } from '../src/lib/editorLists';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { renderMarkdown } from '../src/lib/markdown';

const mount = (md: string) => {
  const root = document.createElement('div');
  root.innerHTML = renderMarkdown(md);
  document.body.replaceChildren(root);
  return root;
};
const caret = (root: HTMLElement, text: string) => {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) if (w.currentNode.textContent!.trim() === text) break;
  const r = document.createRange();
  r.setStart(w.currentNode, 0);
  r.collapse(true);
  return r;
};
const md = (root: HTMLElement) => htmlToMarkdown(root).trim();

describe('Tab in lists', () => {
  it('makes sub-points and brings them back', () => {
    const root = mount('- one\n- two\n- three');
    expect(indentItems(root, caret(root, 'two'))).toBe(true);
    expect(md(root)).toBe('- one\n  - two\n- three');
    expect(outdentItems(root, caret(root, 'two'))).toBe(true);
    expect(md(root)).toBe('- one\n- two\n- three');
  });
  it('the first item has nothing to go under', () => {
    const root = mount('- one\n- two');
    indentItems(root, caret(root, 'one'));
    expect(md(root)).toBe('- one\n- two');
  });
  it('sub-points of both kinds survive saving and opening', () => {
    for (const s of ['- one\n  - two\n    - three\n- four', '1. first\n   1. second\n   2. third\n2. fourth', '1. first\n   - dot\n2. second']) expect(md(mount(s))).toBe(s);
  });
});

describe('Tab between to-do boxes', () => {
  it('goes to the next box and round to the first', () => {
    const root = mount('- [ ] a\n- [ ] b\n\ntext\n\n- [ ] c');
    const boxes = Array.from(root.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    const all = () => true;
    expect(boxes).toHaveLength(3);
    expect(nextBox(root, boxes[0], false, all)).toBe(boxes[1]);
    expect(nextBox(root, boxes[1], false, all)).toBe(boxes[2]);
    expect(nextBox(root, boxes[2], false, all)).toBe(boxes[0]);
    expect(nextBox(root, boxes[0], true, all)).toBe(boxes[2]);
  });
});

describe('automatic corrections', () => {
  const fix = (s: string) => {
    const c = correctionFor(s);
    return c ? s.slice(0, s.length - c.len - c.tail) + c.to + s.slice(s.length - c.tail || undefined).slice(0, c.tail) : s;
  };
  it('after a space or at the start of a line', () => {
    expect(fix('a !=')).toBe('a ≠');
    expect(fix('->')).toBe('→');
    expect(fix('x <=')).toBe('x ≤');
    expect(correctionFor('x ≤>')).toMatchObject({ to: '⇔', typed: '<=>' });
  });
  it('never inside a word, and <- only once a space follows', () => {
    expect(correctionFor('x!=')).toBeNull();
    expect(correctionFor('x <-')).toBeNull();
    expect(fix('x <- ')).toBe('x ← ');
  });
});

describe('patchHtml (undo, outside changes)', () => {
  it('replaces only the blocks that differ, so pictures stay loaded and the page keeps its height', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>a</p><p><img src="x.png"></p><p>c</p>';
    const [a, pic] = Array.from(root.children);
    patchHtml(root, '<p>a</p><p><img src="x.png"></p><p>changed</p><p>new</p>');
    expect(root.innerHTML).toBe('<p>a</p><p><img src="x.png"></p><p>changed</p><p>new</p>');
    expect(root.children[0]).toBe(a);
    expect(root.children[1]).toBe(pic);
  });
});
