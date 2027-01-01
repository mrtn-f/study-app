// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { plainAfterMark } from '../src/lib/editorLists';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { cloudCopy } from '../src/lib/deviceState';
import { MIN_TEXT, pickWidth, TEXT_WIDTH, textWidthOf, textWidthValue } from '../src/lib/textWidth';
import { perWindow } from '../src/lib/windowUi';

describe('text width', () => {
  it('all the way right is full width, at the mark is the default', () => {
    expect(pickWidth(1240, 1244, 760)).toEqual({ wide: true });
    expect(pickWidth(770, 1244, 760)).toEqual({});
    expect(pickWidth(900, 1244, 760)).toEqual({ width: 900 });
    expect(pickWidth(100, 1244, 760)).toEqual({ width: MIN_TEXT });
  });
  it('the arrow keys get away from both ends of their 10 px steps', () => {
    expect(pickWidth(1230, 1244, 760, true)).toEqual({ width: 1230 });
    expect(pickWidth(770, 1244, 760, true)).toEqual({ width: 770 });
  });
  it('comes back as it was stored, a broken one counts as none', () => {
    for (const w of [{ wide: true as const }, { width: 500 }, {}]) expect(textWidthOf({ [TEXT_WIDTH]: textWidthValue(w) })).toEqual(w);
    expect(textWidthOf({})).toEqual({});
    expect(textWidthOf({ [TEXT_WIDTH]: '3' })).toEqual({});
  });
  it('is one setting of this device and never synced', () => {
    const doc = { items: [], settings: { ui: { [TEXT_WIDTH]: '900' } } };
    expect(JSON.stringify(cloudCopy(doc))).not.toContain('900');
    expect(perWindow(TEXT_WIDTH)).toBe(false);
  });
});

describe('Enter after highlighted words', () => {
  /** the page as the browser leaves it after Enter, the caret in `at` */
  const after = (html: string, at: (r: HTMLElement) => [Node, number]) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    document.body.replaceChildren(root);
    getSelection()!.collapse(...at(root));
    plainAfterMark(root);
    return root;
  };
  it('the new line is plain', () => {
    const r = after('<p>a <mark class="hl hl-yellow">b</mark></p><p><mark class="hl hl-yellow"><br></mark></p>', (x) => [x.querySelectorAll('mark')[1], 0]);
    expect(r.innerHTML).toBe('<p>a <mark class="hl hl-yellow">b</mark></p><p><br></p>');
    expect(getSelection()!.anchorNode).toBe(r.lastChild);
  });
  it('bold inside the highlight leaves nothing behind either', () => {
    const r = after('<ul><li><mark><b>b</b></mark></li><li><mark><b><br></b></mark></li></ul>', (x) => [x.querySelectorAll('b')[1], 0]);
    expect(r.querySelectorAll('li')[1].innerHTML).toBe('<br>');
  });
  it('⇧Enter: the break is behind the highlight', () => {
    const r = after('<p><mark class="hl hl-yellow">b<br><br></mark></p>', (x) => [x.querySelector('mark')!, 2]);
    expect(r.innerHTML).toBe('<p><mark class="hl hl-yellow">b</mark><br><br></p>');
    getSelection()!.getRangeAt(0).insertNode(document.createTextNode('c'));
    expect(htmlToMarkdown(r)).toContain('==b==  \nc');
  });
  it('a highlight split in its middle stays', () => {
    const html = '<p><mark>one</mark></p><p><mark>two</mark></p>';
    expect(after(html, (x) => [x.querySelectorAll('mark')[1].firstChild!, 0]).innerHTML).toBe(html);
  });
});
