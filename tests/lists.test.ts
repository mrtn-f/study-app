// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteLines, indentItems, joinBack, joinNext, outdentItems, splitItem } from '../src/lib/editorLists';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { renderMarkdown } from '../src/lib/markdown';
import { markLines, overLines } from '../src/lib/markLines';

let root: HTMLElement;
const open = (s: string) => {
  root = document.createElement('div');
  root.innerHTML = renderMarkdown(s, { editable: true });
  document.body.replaceChildren(root);
};
beforeEach(() => open(''));
const spot = (text: string, at: 'start' | 'end' | number): [Text, number] => {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode as Text;
    if (t.data.trim() !== text) continue;
    const lead = t.data.length - t.data.trimStart().length;
    return [t, lead + (at === 'start' ? 0 : at === 'end' ? text.length : at)];
  }
  throw new Error(`no "${text}"`);
};
/** selects and returns the live range, as the editor does */
const sel = (a: [Text, number], b = a) => {
  getSelection()!.setBaseAndExtent(...a, ...b);
  return getSelection()!.getRangeAt(0);
};
const md = () => htmlToMarkdown(root).trim();
/** types at the caret: shows where it is */
const type = (x: string) => {
  const r = getSelection()!.getRangeAt(0);
  r.insertNode(document.createTextNode(x));
};
const A = '- A\n  - a1\n  - a2\n    - deep\n  - a3\n- B';

describe('Enter in an item with sub-points', () => {
  it('the new line is as deep as the lines below it, which stay', () => {
    open(A);
    expect(splitItem(root, sel(spot('A', 'end')))).toBe(true);
    type('x');
    expect(md()).toBe('- A\n  - x\n  - a1\n  - a2\n    - deep\n  - a3\n- B');
    splitItem(root, sel(spot('a2', 'end')));
    type('y');
    expect(md()).toBe('- A\n  - x\n  - a1\n  - a2\n    - y\n    - deep\n  - a3\n- B');
  });
  it('in the middle the rest goes along, at the start the new line goes above', () => {
    open('- one two\n  - a1');
    splitItem(root, sel(spot('one two', 4)));
    expect(md()).toBe('- one\n  - two\n  - a1');
    open(A);
    splitItem(root, sel(spot('A', 'start')));
    expect(md().split('\n').slice(1).join('\n')).toBe(A);
  });
  it('takes the kind of the lines below: to-dos, numbers', () => {
    open('- [x] A\n  - [x] a1');
    splitItem(root, sel(spot('A', 'end')));
    type('x');
    expect(md()).toBe('- [x] A\n  - [ ] x\n  - [x] a1');
    open('- A\n  1. a1\n  2. a2');
    splitItem(root, sel(spot('A', 'end')));
    type('x');
    expect(md()).toBe('- A\n  1. x\n  2. a1\n  3. a2');
  });
  it('a ticked to-do keeps its tick when a line is added above it', () => {
    open('- [x] A\n- [ ] B');
    expect(splitItem(root, sel(spot('A', 'start')))).toBe(true);
    expect(md().split('\n').map((l) => l.trim())).toEqual(['- [ ]', '- [x] A', '- [ ] B']);
  });
  it('leaves items without sub-points to the browser', () => {
    open(A);
    expect(splitItem(root, sel(spot('a1', 'end')))).toBe(false);
  });
});

describe('Tab with sub-points', () => {
  it('the sub-points stay at their depth', () => {
    open('- A\n- B\n  - b1\n    - b2\n  - b3\n- C');
    indentItems(root, sel(spot('B', 'end')));
    expect(md()).toBe('- A\n  - B\n  - b1\n    - b2\n  - b3\n- C');
    outdentItems(root, sel(spot('B', 'end')));
    expect(md()).toBe('- A\n- B\n  - b1\n    - b2\n  - b3\n- C');
  });
  it('the selected ones go along, the others stay', () => {
    open('- A\n- B\n  - b1\n    - b2\n    - b3\n  - b4\n- C');
    indentItems(root, sel(spot('B', 'start'), spot('b2', 'end')));
    expect(md()).toBe('- A\n  - B\n    - b1\n      - b2\n    - b3\n  - b4\n- C');
  });
  it('numbers stay numbers', () => {
    open('- A\n- B\n  1. b1');
    indentItems(root, sel(spot('B', 'end')));
    expect(md()).toBe('- A\n  1. B\n  2. b1');
  });
});

describe('joining lines', () => {
  it('Backspace at the start keeps the sub-points', () => {
    open('- A\n  - a1\n- B\n  - b1\n    - b2');
    joinBack(root, sel(spot('B', 'start')));
    type('|');
    expect(md()).toBe('- A\n  - a1|B\n  - b1\n    - b2');
    open('Top\n\n- A\n  - a1');
    joinBack(root, sel(spot('A', 'start')));
    expect(md()).toBe('TopA\n\n- a1');
  });
  it('a to-do loses its box first', () => {
    open('- [ ] A\n- [x] B');
    joinBack(root, sel(spot('B', 'start')));
    expect(md()).toBe('- [ ] A\n- B');
    joinBack(root, sel(spot('B', 'start')));
    expect(md()).toBe('- [ ] AB');
  });
  it('Delete at the end takes the next line in, without its box', () => {
    open('- [ ] A\n  - [x] a1\n    - [ ] deep\n  - [ ] a2');
    joinNext(root, sel(spot('A', 'end')));
    expect(md()).toBe('- [ ] Aa1\n  - [ ] deep\n  - [ ] a2');
  });
  it('not in the middle of a line', () => {
    open(A);
    expect(joinBack(root, sel(spot('a2', 1)))).toBe(false);
    expect(joinNext(root, sel(spot('a2', 1)))).toBe(false);
    expect(md()).toBe(A);
  });
});

describe('a selection over several lines', () => {
  const del = (from: string, to: string) => {
    expect(deleteLines(root, sel(spot(from, 'start'), spot(to, 'end')))).toBe(true);
    type('x');
    return md();
  };
  it('leaves no empty lines behind', () => {
    open(A);
    expect(del('a1', 'deep')).toBe('- A\n  - x\n  - a3\n- B');
    open(A);
    expect(del('A', 'a2')).toBe('- x\n  - deep\n  - a3\n- B');
    open(`Top\n\n${A}`);
    expect(del('Top', 'a2')).toBe('x\n\n- deep\n- a3\n- B');
  });
  it('never takes a gallery with it', () => {
    open('- A\n\ntext\n\n- B');
    root.children[1].className = 'gallery';
    expect(deleteLines(root, sel(spot('A', 'start'), spot('B', 'end')))).toBe(false);
  });
});

/** whatever keys are pressed where: every word survives, lists stay well-formed, other lines keep their depth */
describe('hundreds of random steps', () => {
  const depths = () => new Map(Array.from(root.querySelectorAll('li')).map((li) => {
    let d = 0;
    for (let p = li.parentElement; p && p !== root; p = p.parentElement) if (p.tagName === 'LI') d++;
    return [li, d] as const;
  }));
  it('keep the words and the shape', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 40; round++) {
      let d = 0;
      const todo = round % 3 === 0;
      const lines = Array.from({ length: 9 }, (_, i) => `${'  '.repeat((d = i ? rnd(d + 2) : 0))}- ${todo ? '[ ] ' : ''}w${i}`);
      open(`Top\n\n${lines.join('\n')}`);
      for (let step = 0; step < 15; step++) {
        const lis = Array.from(root.querySelectorAll('li'));
        if (!lis.length) break;
        const li = lis[rnd(lis.length)];
        const texts = Array.from(li.childNodes).filter((n) => n.nodeType === 3 && /w\d/.test(n.textContent!)) as Text[];
        if (!texts.length) continue;
        const t = texts[texts.length - 1];
        const lead = t.data.length - t.data.trimStart().length;
        const words = (root.textContent!.match(/w\d/g) ?? []).sort().join();
        const before = depths();
        const op = rnd(5);
        const r = sel([t, op % 2 ? lead : t.data.trimEnd().length]);
        const changed = [splitItem, joinBack, joinNext, outdentItems, indentItems][op](root, r);
        expect((root.textContent!.match(/w\d/g) ?? []).sort().join()).toBe(words);
        expect(root.querySelector(':is(ul, ol):empty, :is(ul, ol) > :not(li)')).toBeNull();
        expect(root.contains(getSelection()!.anchorNode)).toBe(true);
        if (changed && (op === 0 || op === 4)) for (const [el, was] of depths()) if (el !== li && before.has(el)) expect(was).toBe(before.get(el));
        open(md());
      }
    }
  });
});

describe('highlighting several lines at once', () => {
  it('every list item gets a highlight of its own, again takes them off', () => {
    open('1. one\n2. two\n3. three');
    expect(markLines(root, sel(spot('one', 'start'), spot('three', 'end')))).toBe(true);
    expect(md()).toBe('1. ==one==\n2. ==two==\n3. ==three==');
    markLines(root, getSelection()!.getRangeAt(0), 'hl-green');
    expect(md()).toBe('1. =={green}one==\n2. =={green}two==\n3. =={green}three==');
    markLines(root, getSelection()!.getRangeAt(0));
    expect(md()).toBe('1. one\n2. two\n3. three');
  });
  it('bullets with sub-points, from the middle of a word, and the paragraph after them', () => {
    open('- alpha **bold**\n  - beta\n\ngamma\n\n```\ncode\n```');
    markLines(root, sel(spot('alpha', 2), spot('gamma', 3)));
    expect(md()).toBe('- al==pha **bold**==\n  - ==beta==\n\n==gam==ma\n\n```\ncode\n```');
  });
  it('one line is not several', () => {
    open('- alpha\n- beta');
    expect(overLines(root, sel(spot('alpha', 'start'), spot('alpha', 'end')))).toBe(false);
  });
});
