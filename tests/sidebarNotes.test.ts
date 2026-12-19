import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { setSidebar, sidebarIds, SIDEBAR_KEY } from '../src/lib/sidebarNotes';
import { pageOrganize } from '../mcp/tools';

const note = (id: string, patch: Partial<Item> = {}): Item => ({ id, kind: 'note', space: 'pages', title: id, folderId: null, createdAt: 1, updatedAt: 1, content: 'x', ...patch });
const withNotes = (...items: Item[]): Dataset => ({ ...emptyDataset(), items });

describe('⌘N sidebar notes', () => {
  it('pins, keeps the order, drops gone notes and unpins', () => {
    let d = withNotes(note('a'), note('b', { draft: true }), note('c'));
    d = setSidebar(d, 'a', true);
    d = setSidebar(d, 'b', true);
    d = setSidebar(d, 'a', true);
    expect(sidebarIds(d)).toEqual(['a', 'b']);
    // a quick note stays a draft on the sidebar, and is kept as an ordinary note once taken off
    expect(d.items.find((i) => i.id === 'b')?.draft).toBe(true);
    expect(setSidebar(d, 'b', false).items.find((i) => i.id === 'b')?.draft).toBeUndefined();
    d = { ...d, items: d.items.filter((i) => i.id !== 'a') };
    expect(sidebarIds(d)).toEqual(['b']);
    expect(sidebarIds(setSidebar(d, 'b', false))).toEqual([]);
  });

  it('survives a broken setting', () => {
    const d = withNotes(note('a'));
    expect(sidebarIds({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [SIDEBAR_KEY]: '{oops' } } })).toEqual([]);
  });

  it('the connector adds and removes sidebar notes', () => {
    const d = withNotes(note('Shopping'));
    const on = pageOrganize(d, { note: 'Shopping', sidebar: true });
    expect(sidebarIds(on.d)).toEqual(['Shopping']);
    expect(on.msg).toContain('sidebar');
    expect(sidebarIds(pageOrganize(on.d, { note: 'Shopping', sidebar: false }).d)).toEqual([]);
  });
});
