import { describe, expect, it } from 'vitest';
import { BAR_DEFAULTS, barLayout, dropIndex, FOLD_ORDER, foldAway, moveButton, rowKey, toolboxKey } from '../src/lib/toolbox';
import { perWindow, windowUi, windowUiAfter, withoutUi } from '../src/lib/windowUi';

describe('button box', () => {
  it('starts with the usual arrangement, also from unreadable settings', () => {
    expect(barLayout('pdf', undefined)).toEqual(BAR_DEFAULTS.pdf);
    expect(barLayout('pdf', '{oops')).toEqual(BAR_DEFAULTS.pdf);
  });
  it('a notebook shows five buttons, the rest is in the box; arrangements from before its single row are left behind', () => {
    expect(BAR_DEFAULTS.notebook.out).toEqual(['image', 'paper', 'add', 'share', 'more']);
    expect(BAR_DEFAULTS.notebook.box.sort()).toEqual(['comments', 'history', 'pages', 'spot']);
    expect(toolboxKey('notebook')).not.toBe('toolbox.notebook');
    expect(toolboxKey('pdf')).toBe('toolbox.pdf');
  });
  it('keeps every button exactly once: unknown ones go, new ones come at their usual place', () => {
    const l = barLayout('pdf', JSON.stringify({ out: ['comments', 'zoom', 'gone', 'zoom'], box: ['ask', 'comments'] }));
    expect([...l.out, ...l.box].sort()).toEqual([...BAR_DEFAULTS.pdf.out, ...BAR_DEFAULTS.pdf.box].sort());
    expect(l.box).toContain('ask');
    expect(l.out.indexOf('page')).toBe(l.out.indexOf('zoom') + 1);
  });
  it('drops a button anywhere, in the box or beside it', () => {
    const l = { out: ['a', 'b', 'c'], box: ['x', 'y'] };
    const shown = ['a', 'b', 'c', 'x', 'y'];
    expect(moveButton(l, 'b', 'box', 1, shown)).toEqual({ out: ['a', 'c'], box: ['x', 'b', 'y'] });
    expect(moveButton(l, 'y', 'out', 0, shown)).toEqual({ out: ['y', 'a', 'b', 'c'], box: ['x'] });
    expect(moveButton(l, 'a', 'out', 2, shown)).toEqual({ out: ['b', 'c', 'a'], box: ['x', 'y'] });
    expect(moveButton({ out: ['a'], box: [] }, 'a', 'box', 0, ['a'])).toEqual({ out: [], box: ['a'] });
  });
  it('buttons that are not on screen keep their place', () => {
    expect(moveButton({ out: ['a', 'hidden', 'b', 'c'], box: [] }, 'c', 'out', 1, ['a', 'b', 'c']).out).toEqual(['a', 'hidden', 'c', 'b']);
  });
  it('lands before the first button whose middle is right of the pointer', () => {
    expect(dropIndex(5, [10, 20])).toBe(0);
    expect(dropIndex(15, [10, 20])).toBe(1);
    expect(dropIndex(50, [10, 20])).toBe(2);
  });
});

describe('windows are independent', () => {
  it('hiding comments in one window leaves the others as they were', () => {
    const key = 'comments.show';
    expect(perWindow(key)).toBe(true);
    const a = windowUiAfter(undefined, key, '0', '', true, 2);
    const b = windowUiAfter(undefined, key, '0', '', false, 2);
    const device = { [key]: '0' };
    expect(windowUi(device, a)[key]).toBe('0');
    expect(windowUi(device, b)[key]).toBe('');
    // the second window hides them too, then the first shows them again
    const b2 = windowUiAfter(b, key, '0', '0', true, 2);
    expect(windowUiAfter(b2, key, '1', '0', false, 2)).toEqual({ [key]: '0' });
  });
  it('a single window follows the device setting', () => {
    expect(windowUiAfter({ 'comments.show': '0', 'pdf.dock': 'left:0.5' }, 'comments.show', '1', '0', true, 1)).toEqual({ 'pdf.dock': 'left:0.5' });
    expect(withoutUi({ a: '1' }, 'a')).toBeUndefined();
  });
});

describe('one row on the iPad and iPhone', () => {
  it('has every button of the usual arrangement, "To review" and the window buttons in the box', () => {
    for (const kind of ['note', 'pdf', 'file', 'notebook'] as const) {
      const row = barLayout(kind, undefined, true);
      const all = [...row.out, ...row.box];
      expect(new Set(all).size).toBe(all.length);
      for (const id of [...BAR_DEFAULTS[kind].out, ...BAR_DEFAULTS[kind].box]) expect(all, kind).toContain(id);
      expect(row.box[0]).toBe('review');
      expect(all.every((id) => FOLD_ORDER.includes(id))).toBe(true);
      expect(rowKey(kind)).not.toBe(toolboxKey('pdf'));
    }
  });
  it('folds only as much as needed, share and the menu last', () => {
    const w = (id: string) => (id === 'page' ? 90 : 46);
    const out = ['page', 'comments', 'workspace', 'share', 'more'];
    expect(foldAway(out, w, 300)).toEqual([]);
    expect(foldAway(out, w, 200)).toEqual(['page']);
    expect(foldAway(out, w, 100)).toEqual(['page', 'workspace', 'comments']);
    expect(foldAway(out, w, 0).at(-1)).toBe('more');
  });
});
