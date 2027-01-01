// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { binOf, purgeBin, restoreOf } from '../src/lib/bin';
import { merge3 } from '../src/lib/merge';
import { searchAll } from '../src/lib/search';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { renderMarkdown } from '../src/lib/markdown';
import { emptyDataset, type Dataset } from '../src/types';

const base = (): Dataset => ({
  ...emptyDataset(),
  folders: [
    { id: 'f1', name: 'Maths', parentId: null, color: '#000', createdAt: 0 },
    { id: 'f2', name: 'Sub', parentId: 'f1', color: '#000', createdAt: 0 },
  ],
  items: [
    { id: 'i1', kind: 'note', space: 'pages', title: 'Eigenvalues', folderId: 'f2', createdAt: 0, updatedAt: 0, content: '# Eigenvalues\n\n## Characteristic polynomial\n' },
    { id: 'i2', kind: 'pdf', title: 'Slides.pdf', folderId: null, createdAt: 0, updatedAt: 0, fileId: 'b1' },
  ],
  decks: [{ id: 'd1', title: 'Cards', folderId: 'f1', color: '#000', createdAt: 0, updatedAt: 0, sourceItemId: 'i1' }],
  cards: [{ id: 'c1', deckId: 'd1', type: 'basic', front: 'a', back: 'b', srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: 0 }],
});

describe('bin', () => {
  it('moves a folder with its documents, not its flashcard sets, and restores it', () => {
    const { data, entryId } = binOf(base(), 'folder', 'f1', 1000);
    expect(data.folders).toEqual([]);
    expect(data.items.map((i) => i.id)).toEqual(['i2']);
    expect(data.cards).toHaveLength(1);
    expect(data.decks[0]).toMatchObject({ folderId: null, sourceItemId: undefined });
    expect(data.bin[0]).toMatchObject({ kind: 'folder', title: 'Maths' });
    const back = restoreOf(data, entryId);
    expect(back.folders).toHaveLength(2);
    expect(back.items).toHaveLength(2);
    expect(back.decks).toHaveLength(1);
    expect(back.decks[0]).toMatchObject({ folderId: 'f1', sourceItemId: 'i1' });
    expect(back.bin).toEqual([]);
  });
  it('restores into the top level when the old folder is gone', () => {
    const one = binOf(base(), 'item', 'i1');
    const both = binOf(one.data, 'folder', 'f1');
    expect(restoreOf(both.data, one.entryId).items.find((i) => i.id === 'i1')?.folderId).toBeNull();
  });
  it('drops entries after 14 days', () => {
    const { data } = binOf(base(), 'item', 'i2', 0);
    expect(purgeBin(data.bin, 13 * 864e5)).toHaveLength(1);
    expect(purgeBin(data.bin, 15 * 864e5)).toHaveLength(0);
  });
});

describe('merge3', () => {
  it('keeps changes from both sides item by item', () => {
    const b = base();
    const local = { ...b, items: [...b.items.map((i) => (i.id === 'i1' ? { ...i, title: 'Eigen (local)', updatedAt: 5 } : i)), { ...b.items[1], id: 'i3', title: 'New here' }] };
    const remote = { ...b, items: b.items.filter((i) => i.id !== 'i2') };
    const m = merge3(b, local, remote);
    expect(m.items.map((i) => i.title)).toEqual(['Eigen (local)', 'New here']);
  });
  it('an edit wins over a delete', () => {
    const b = base();
    const local = { ...b, items: b.items.map((i) => (i.id === 'i2' ? { ...i, title: 'Renamed' } : i)) };
    const remote = { ...b, items: b.items.filter((i) => i.id !== 'i2') };
    expect(merge3(b, local, remote).items.map((i) => i.title)).toContain('Renamed');
  });
});

describe('search', () => {
  const actions = [{ id: 'new-page', title: 'New page', icon: 'page', keywords: 'create note' }];
  it('finds pages, headings, files, sets and actions', () => {
    const d = base();
    expect(searchAll(d, actions, 'eig', 'all')[0]).toMatchObject({ itemId: 'i1', group: 'pages' });
    expect(searchAll(d, actions, 'charact', 'pages')[0]).toMatchObject({ itemId: 'i1', anchor: 'characteristic-polynomial' });
    expect(searchAll(d, actions, 'slides', 'files')[0].itemId).toBe('i2');
    expect(searchAll(d, actions, 'slides', 'pages')).toEqual([]);
    expect(searchAll(d, actions, 'create', 'actions')[0].actionId).toBe('new-page');
    expect(searchAll(d, actions, '> new', 'all').every((h) => h.group === 'actions')).toBe(true);
  });
});

describe('rich editor round trip', () => {
  const md = [
    '## Definition 4.3',
    '',
    'A **vector** $v \\neq 0$ with ==Av = λv== and =={green}more==, <u>underlined</u>, ~~gone~~, `code` and [[Lecture 4#Rotations]].',
    '',
    '- one',
    '  - nested',
    '- [x] done',
    '',
    '1. first',
    '2. second',
    '',
    '> quoted',
    '',
    '$$',
    '\\det(A - tI)',
    '$$',
    '',
    '```python',
    'print(1)',
    '```',
    '',
    '---',
    '',
    '[site](https://example.com)',
    '',
  ].join('\n');
  it('renders editable and serialises back to the same Markdown', () => {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md, { editable: true });
    expect(htmlToMarkdown(div)).toBe(md);
  });
});

describe('pages space', () => {
  it('moves expired temporary pages to the Bin without their timer', async () => {
    const { expirePages } = await import('../src/lib/spaces');
    const d = base();
    d.items = d.items.map((i) => (i.id === 'i1' ? { ...i, expiresAt: 1000 } : i));
    const kept = expirePages(d, 500);
    expect(kept.items.some((i) => i.id === 'i1')).toBe(true);
    const out = expirePages(d, 2000);
    expect(out.items.some((i) => i.id === 'i1')).toBe(false);
    expect(JSON.stringify(out.bin)).toContain('i1');
    expect(JSON.stringify(out.bin)).not.toContain('"expiresAt":1000');
  });
  it('copies a page into the Library as an independent copy', async () => {
    const { copyToLibrary, inLibrary } = await import('../src/lib/spaces');
    const d = base();
    d.items = d.items.map((i) => (i.id === 'i1' ? { ...i, pinned: true } : i));
    const { data, id } = copyToLibrary(d, 'i1', null);
    const copy = data.items.find((i) => i.id === id)!;
    expect(copy.title).toBe('Eigenvalues');
    expect(inLibrary(copy)).toBe(true);
    expect(copy.pinned).toBeUndefined();
    expect(data.items.find((i) => i.id === 'i1')!.space).toBe('pages');
  });
});

describe('code highlighting', () => {
  it('colours known languages and tags the block', () => {
    const html = renderMarkdown('```python\ndef f(x):\n    return x\n```');
    expect(html).toContain('hljs');
    expect(html).toContain('data-lang');
    expect(html).toMatch(/hljs-keyword/);
  });
  it('leaves unknown languages as plain escaped code', () => {
    const html = renderMarkdown('```nope\n<b>x</b>\n```');
    expect(html).toContain('&lt;b&gt;');
  });
});

import { splitTitleLine } from '../src/lib/notes';
describe('note title line', () => {
  it('hides a first "# Title" line that repeats a typed title', () => {
    expect(splitTitleLine('# Plan\n\ntext', 'Plan').body).toBe('text');
  });
  it('keeps a heading written in the text when the title only comes from it', () => {
    expect(splitTitleLine('# Plan\n\ntext', 'Plan', true).body).toBe('# Plan\n\ntext');
  });
});

describe('line breaks in the editor', () => {
  const md = (html: string) => {
    const d = document.createElement('div');
    d.innerHTML = html;
    return htmlToMarkdown(d);
  };
  it('keeps empty lines between paragraphs and survives the round trip', () => {
    const out = md('<p>a</p><p><br></p><p><br></p><p>b</p>');
    expect(out).toBe('a\n\n&nbsp;\n\n&nbsp;\n\nb\n');
    expect(md(renderMarkdown(out, { editable: true }))).toBe(out);
  });
  it('drops empty lines at the end', () => {
    expect(md('<p>a</p><p><br></p><p><br></p>')).toBe('a\n');
  });
  it('keeps line breaks in text typed straight into the editor', () => {
    expect(md('a<br>b<div>c</div>')).toBe('a  \nb\n\nc\n');
  });
});

import { keepLines } from '../src/components/RichEditor';
describe('bullet lists and pasted lines', () => {
  const md = (html: string) => {
    const d = document.createElement('div');
    d.innerHTML = html;
    return htmlToMarkdown(d);
  };
  it('keeps a list the editor put inside a paragraph', () => {
    const d = document.createElement('div');
    const p = document.createElement('p');
    p.innerHTML = '<ul><li>milk</li><li>eggs</li></ul>';
    d.append(p);
    const a = document.createElement('p');
    a.textContent = 'after';
    d.append(a);
    expect(htmlToMarkdown(d)).toBe('- milk\n- eggs\n\nafter\n');
    expect(md('<p>a</p>')).toBe('a\n');
  });
  it('pasted text keeps single line breaks and blank lines, code stays as is', () => {
    expect(keepLines('one\ntwo\n\n\nthree')).toBe('one  \ntwo\n\n&nbsp;\n\nthree');
    expect(keepLines('list\n- a\n- b')).toBe('list\n- a\n- b');
    expect(keepLines('```\nx\ny\n```')).toBe('```\nx\ny\n```');
    expect(renderMarkdown(keepLines('one\ntwo'), { editable: true })).toContain('<br');
  });
});

import { toggleList, unnest } from '../src/lib/editorLists';
describe('editor lists', () => {
  const setup = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    document.body.append(root);
    return root;
  };
  it('turns the selected lines into to-dos and keeps their text', () => {
    const root = setup('<p>one</p><p>two</p><p>three</p>');
    const r = document.createRange();
    r.setStart(root.children[0].firstChild!, 0);
    r.setEnd(root.children[1].firstChild!, 3);
    toggleList(root, r, 'todo');
    expect(htmlToMarkdown(root)).toBe('- [ ] one\n- [ ] two\n\nthree\n');
    root.remove();
  });
  it('numbered list and back to text', () => {
    const root = setup('<p>a</p><p>b</p>');
    const r = document.createRange();
    r.selectNodeContents(root);
    toggleList(root, r, 'ol');
    expect(htmlToMarkdown(root)).toBe('1. a\n2. b\n');
    const r2 = document.createRange();
    r2.selectNodeContents(root);
    toggleList(root, r2, 'ol');
    expect(htmlToMarkdown(root)).toBe('a\n\nb\n');
    root.remove();
  });
  it('lifts a list out of the paragraph Chrome put it in', () => {
    const root = setup('');
    const p = document.createElement('p');
    p.innerHTML = 'x<ul><li>a</li></ul>';
    root.append(p);
    unnest(root);
    expect(root.innerHTML).toBe('<p>x</p><ul><li>a</li></ul>');
    root.remove();
  });
  it('two to-do lists in a row stay one tight list', () => {
    const d = document.createElement('div');
    d.innerHTML = '<ul><li><input type="checkbox"> a</li></ul><ul><li><input type="checkbox"> b</li></ul>';
    expect(htmlToMarkdown(d)).toBe('- [ ] a\n- [ ] b\n');
  });
});

import { escapeText } from '../src/lib/htmlToMarkdown';
import { createHistory } from '../src/lib/editorHistory';
describe('plain signs typed in the Text editor stay plain in Markdown', () => {
  const round = (html: string) => {
    const d = document.createElement('div');
    d.innerHTML = html;
    const md = htmlToMarkdown(d);
    const back = document.createElement('div');
    back.innerHTML = renderMarkdown(md, { editable: true });
    return { md, text: back.textContent?.trim() };
  };
  it('escapes $, \\, *, ==, [[ and entities', () => {
    expect(escapeText('cost $5 and $x$')).toBe('cost \\$5 and \\$x\\$');
    expect(escapeText('a\\b')).toBe('a\\\\b');
    expect(escapeText('snake_case _em_')).toBe('snake_case \\_em\\_');
    for (const t of ['cost $5 and $x$', 'C:\\path\\to', '2 * 3 * 4', 'a ==b== c', '[[not a link]]', '[x](y)', '&nbsp; literally', 'a <u>tag</u>', 'x ~~y~~'])
      expect(round(`<p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).text).toBe(t);
  });
  it('a line that looks like a block stays text', () => {
    for (const t of ['1. not a list', '- not a bullet', '# not a heading', '> not a quote', '---'])
      expect(round(`<p>${t.replace(/>/g, '&gt;')}</p>`).text).toBe(t);
    expect(round('<p>a<br>2. b</p>').md).toBe('a  \n2\\. b\n');
  });
  it('real formatting still round-trips', () => {
    const md = 'Some **bold** and $x^2$ and ==mark== and [[Note]]\n';
    const d = document.createElement('div');
    d.innerHTML = renderMarkdown(md, { editable: true });
    expect(htmlToMarkdown(d)).toBe(md);
  });
});

describe('editor lists from pasted lines', () => {
  it('every line of a pasted paragraph becomes its own bullet', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>milk<br>eggs<br>bread</p>';
    document.body.append(root);
    const r = document.createRange();
    r.selectNodeContents(root);
    toggleList(root, r, 'ul');
    expect(htmlToMarkdown(root)).toBe('- milk\n- eggs\n- bread\n');
    root.remove();
  });
  it('only the selected lines', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>a<br>b<br>c</p>';
    document.body.append(root);
    const p = root.firstElementChild!;
    const r = document.createRange();
    r.setStart(p.childNodes[2], 0);
    r.setEnd(p.childNodes[4], 1);
    toggleList(root, r, 'todo');
    expect(htmlToMarkdown(root)).toBe('a\n\n- [ ] b\n- [ ] c\n');
    root.remove();
  });
});

describe('editor undo', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  it('undoes and redoes a list made by hand', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>a</p><p>b</p>';
    document.body.append(root);
    let restored = 0;
    const h = createHistory(root, () => restored++);
    const r = document.createRange();
    r.selectNodeContents(root);
    toggleList(root, r, 'ul');
    await tick();
    expect(root.innerHTML).toContain('<ul>');
    expect(h.undo()).toBe(true);
    expect(root.innerHTML).toBe('<p>a</p><p>b</p>');
    expect(h.undo()).toBe(false);
    expect(h.redo()).toBe(true);
    expect(root.innerHTML).toContain('<ul>');
    expect(restored).toBe(2);
    h.stop();
    root.remove();
  });
  it('steps one change at a time', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>x</p>';
    document.body.append(root);
    const h = createHistory(root, () => {});
    root.firstElementChild!.append(' one');
    await tick();
    root.append(Object.assign(document.createElement('p'), { textContent: 'two' }));
    await tick();
    h.undo();
    expect(root.innerHTML).toBe('<p>x one</p>');
    h.undo();
    expect(root.innerHTML).toBe('<p>x</p>');
    h.stop();
    root.remove();
  });
});

describe('editor undo with the title', () => {
  it('a tagged change undoes and redoes the outside part too', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<p><br></p>';
    document.body.append(root);
    let title = '';
    const h = createHistory(root, () => {});
    h.tagNext(() => (title = ''), () => (title = 'T'));
    title = 'T';
    root.innerHTML = '<p>pasted</p>';
    await new Promise((r) => setTimeout(r, 0));
    h.undo();
    expect(title).toBe('');
    expect(root.innerHTML).toBe('<p><br></p>');
    h.redo();
    expect(title).toBe('T');
    h.stop();
    root.remove();
  });
});

import { ensureTitleRow, titleRowHtml } from '../src/lib/titleRow';
describe('title row in the note editor', () => {
  it('is skipped in the Markdown and comes back when everything was deleted', () => {
    const root = document.createElement('div');
    root.innerHTML = titleRowHtml('My note', 'Title') + '<p>text</p>';
    expect(htmlToMarkdown(root)).toBe('text\n');
    root.innerHTML = '<p><br></p>';
    const { row, made } = ensureTitleRow(root, 'Title');
    expect(made).toBe(true);
    expect(root.firstElementChild).toBe(row);
  });
  it('stays plain text and lets merged blocks out', () => {
    const root = document.createElement('div');
    root.innerHTML = titleRowHtml('', 'Title');
    const row = root.firstElementChild as HTMLElement;
    row.innerHTML = 'A <b>bold</b> title<ul><li>x</li></ul>';
    ensureTitleRow(root, 'Title');
    expect(row.innerHTML).toBe('A bold title');
    expect(root.children[1].tagName).toBe('UL');
  });
});

import { codeText } from '../src/lib/htmlToMarkdown';
describe('code blocks typed in the editor', () => {
  it('keeps the lines whether they are <br>s or <div>s', () => {
    const pre = document.createElement('pre');
    pre.innerHTML = '<code>a = 1<br>b = 2<div>c = 3</div><div>d = 4</div></code>';
    expect(codeText(pre)).toBe('a = 1\nb = 2\nc = 3\nd = 4\n');
    const d = document.createElement('div');
    d.append(pre);
    expect(htmlToMarkdown(d)).toBe('```\na = 1\nb = 2\nc = 3\nd = 4\n```\n');
  });
});

describe('gallery block', () => {
  const md = ['Before', '', '::: gallery l', '![Mitochondria \\] zoomed](file:b_abc123) The powerhouse, 40×', '![](https://example.com/x.png)', ':::', '', 'After', ''].join('\n');
  it('round-trips through the editor', () => {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md, { editable: true });
    const g = div.querySelector('.gallery')!;
    expect(g.getAttribute('contenteditable')).toBe('false');
    expect(g.querySelectorAll('figure.g-item')).toHaveLength(2);
    expect((g.querySelector('input.g-head') as HTMLInputElement).value).toBe('Mitochondria ] zoomed');
    expect(htmlToMarkdown(div)).toBe(md);
  });
  it('keeps edits made in the fields (data attributes) and the size', () => {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown('::: gallery m\n![](file:b_1111)\n:::\n', { editable: true });
    const f = div.querySelector('figure')!;
    f.setAttribute('data-head', 'Cell');
    f.setAttribute('data-cap', 'line one\nline two');
    (div.querySelector('.gallery') as HTMLElement).dataset.size = 's';
    expect(htmlToMarkdown(div)).toBe('::: gallery s\n![Cell](file:b_1111) line one line two\n:::\n');
  });
  it('renders read-only with headers and captions, and an empty gallery stays', () => {
    const html = renderMarkdown(md);
    expect(html).toContain('class="gallery g-l"');
    expect(html).toContain('<figcaption class="g-cap">The powerhouse, 40×</figcaption>');
    expect(html).not.toContain('<input');
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown('::: gallery\n:::\n', { editable: true });
    expect(htmlToMarkdown(div)).toBe('::: gallery m\n:::\n');
  });
  it("keeps a picture's cutout (crop) through the editor and shows it in read mode", async () => {
    const { parseCrop, normCrop } = await import('../src/lib/gallery');
    const src = '::: gallery s\n![Leaf](file:b_1111 "crop:30,72.5,1.75") Veins\n![](file:b_2222)\n:::\n';
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(src, { editable: true });
    expect(div.querySelector('figure')!.getAttribute('data-crop')).toBe('30,72.5,1.75');
    expect(htmlToMarkdown(div)).toBe(src);
    // a changed cutout (what the crop editor writes), and back to the default (dropped from the Markdown)
    div.querySelector('figure')!.setAttribute('data-crop', '10,20,2');
    expect(htmlToMarkdown(div)).toContain('![Leaf](file:b_1111 "crop:10,20,2") Veins');
    div.querySelector('figure')!.setAttribute('data-crop', '50,50,1');
    expect(htmlToMarkdown(div)).toContain('![Leaf](file:b_1111) Veins');
    const html = renderMarkdown(src);
    expect(html).toContain('object-position:30% 72.5%');
    expect(html).toContain('scale(1.75)');
    expect(parseCrop('120,-3,9')).toEqual({ x: 100, y: 0, z: 6 });
    expect(normCrop({ x: 50, y: 50, z: 1 })).toBeUndefined();
  });
  it('never becomes a list: a bullet toggle around it and one put into a list item', async () => {
    const { toggleList, unnest } = await import('../src/lib/editorLists');
    const root = document.createElement('div');
    root.innerHTML = '<p>one</p>' + renderMarkdown('::: gallery m\n![](file:b_1111)\n:::\n', { editable: true }) + '<p>two</p>';
    document.body.append(root);
    const r = document.createRange();
    r.setStart(root.firstChild!.firstChild!, 0);
    r.setEnd(root.lastChild!.firstChild!, 3);
    toggleList(root, r, 'ul');
    expect(Array.from(root.children).map((c) => c.tagName + (c.classList.contains('gallery') ? '.gallery' : ''))).toEqual(['UL', 'DIV.gallery', 'UL']);
    expect(root.querySelector('li .gallery')).toBeNull();
    // a gallery that got into a list item is lifted out again
    const g = root.querySelector('.gallery')!;
    root.querySelector('li')!.append(g);
    unnest(root);
    expect(g.parentElement).toBe(root);
    expect(htmlToMarkdown(root)).toBe('- one\n\n::: gallery m\n![](file:b_1111)\n:::\n\n- two\n');
    root.remove();
  });
  it('keeps the scroll switch', () => {
    const src = '::: gallery l scroll\n![](file:b_1111)\n:::\n';
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(src, { editable: true });
    expect(div.querySelector('.gallery')!.classList.contains('g-scroll')).toBe(true);
    expect(htmlToMarkdown(div)).toBe(src);
    expect(renderMarkdown(src)).toContain('class="gallery g-l g-scroll"');
  });
  it("keeps a cutout past the picture's edges", async () => {
    const { parseCrop, cropStyle } = await import('../src/lib/gallery');
    const src = '::: gallery m\n![Leaf](file:b_1111 "crop:free,-10,5,120,90") Veins\n:::\n';
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(src, { editable: true });
    expect(div.querySelector('.g-frame')!.classList.contains('g-free')).toBe(true);
    expect(htmlToMarkdown(div)).toBe(src);
    expect(parseCrop('free,-10,5,120,90')).toEqual({ free: true, l: -10, t: 5, w: 120, h: 90 });
    expect(cropStyle(parseCrop('free,-10,5,120,90'))).toContain('width:83.333%');
  });
  it('does not take ::: lines that are not galleries', () => {
    expect(renderMarkdown('::: note\ntext\n:::')).not.toContain('gallery');
  });
});

describe('pasting pictures', () => {
  it('keeps own pictures, web pictures and the text around them', async () => {
    const { pastedHtmlToMarkdown, htmlHasImages } = await import('../src/lib/clipboard');
    const html = '<meta charset="utf-8"><p>Look\n  at this:</p><p><img class="note-img" src="http://localhost:5183/api/files/b_abc1" data-src="file:b_abc1" width="320"></p><img src="https://example.com/a.png" width="100%"><p><b>bold</b></p>';
    expect(htmlHasImages(html)).toBe(true);
    // no store: nothing is fetched or uploaded
    const md = await pastedHtmlToMarkdown(html);
    expect(md).toBe('Look at this:\n\n![|320](file:b_abc1)\n\n![](https://example.com/a.png)\n\n**bold**\n');
  });
  it('maps a plain copy of a file URL back to the file', async () => {
    const { pastedHtmlToMarkdown } = await import('../src/lib/clipboard');
    expect(await pastedHtmlToMarkdown('<img src="/api/files/b_zz99?type=image%2Fpng">')).toBe('![](file:b_zz99)\n');
  });
});

describe('clipboard pictures', () => {
  it('decodes data: URLs without fetch (blocked by some content security policies)', async () => {
    const { dataUrlBlob } = await import('../src/lib/clipboard');
    const b = dataUrlBlob('data:image/svg+xml;base64,' + btoa('<svg/>'))!;
    expect(b.type).toBe('image/svg+xml');
    expect(b.size).toBe(6);
    expect(dataUrlBlob('data:text/plain,a%20b')!.size).toBe(3);
    expect(dataUrlBlob('not a data url')).toBeNull();
  });
});

describe('copied galleries', () => {
  it('a read-only gallery (copied from read mode or the editor) reads back with its pictures', async () => {
    const { galleryOfElement } = await import('../src/lib/gallery');
    const md = '::: gallery l scroll\n![Cell](file:b_abc123 "crop:30,60,1.5") The caption\n![](file:b_def456)\n:::';
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md, { editable: false });
    // the editor's copy / Share → Copy put the pictures in as data: URLs; a paste stores them and marks the file
    div.querySelectorAll('img').forEach((img, i) => img.setAttribute('data-src', i ? 'file:b_def456' : 'file:b_abc123'));
    expect(div.textContent).not.toMatch(/Scroll|Remove|Add pictures|Small/);
    const g = galleryOfElement(div.querySelector('.gallery')!);
    expect(g).toEqual({
      size: 'l',
      scroll: true,
      pics: [
        { src: 'file:b_abc123', head: 'Cell', cap: 'The caption', crop: { x: 30, y: 60, z: 1.5 } },
        { src: 'file:b_def456', head: '', cap: '' },
      ],
    });
    expect(htmlToMarkdown(div).trim()).toBe(md);
  });
});

describe('scrolling while dragging', () => {
  it('scrolls only near the edges, faster closer to them, capped past them', async () => {
    const { edgeSpeed } = await import('../src/lib/edgeScroll');
    expect(edgeSpeed(400, 0, 800)).toBe(0);
    expect(edgeSpeed(10, 0, 800)).toBeLessThan(0);
    expect(edgeSpeed(790, 0, 800)).toBeGreaterThan(0);
    expect(edgeSpeed(780, 0, 800)).toBeLessThan(edgeSpeed(795, 0, 800));
    expect(edgeSpeed(5000, 0, 800)).toBe(edgeSpeed(900, 0, 800));
  });
});

import { moveSidebar, setSidebar as setSide, sidebarIds as sideIds } from '../src/lib/sidebarNotes';
describe('⌘N sidebar order', () => {
  const ds = () => {
    const d = emptyDataset();
    const notes = ['a', 'b', 'c'].map((id) => ({ id, kind: 'note' as const, title: id, folderId: null, createdAt: 0, updatedAt: 0, space: 'pages' as const, content: '' }));
    return { ...d, items: notes, settings: { ...d.settings, ui: { ...d.settings.ui, 'qn.pinned': JSON.stringify(['a', 'b', 'c']) } } } as Dataset;
  };
  it('moves a note to a new number', () => {
    expect(sideIds(moveSidebar(ds(), 'c', 0))).toEqual(['c', 'a', 'b']);
    expect(sideIds(moveSidebar(ds(), 'a', 9))).toEqual(['b', 'c', 'a']);
  });
  it('undo puts a note back at its old number', () => {
    const off = setSide(ds(), 'b', false);
    expect(sideIds(off)).toEqual(['a', 'c']);
    expect(sideIds(setSide(off, 'b', true, 1))).toEqual(['a', 'b', 'c']);
  });
});
