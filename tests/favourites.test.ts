import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset } from '../src/types';
import { copyEntries, setStar } from '../src/lib/explorer';
import { changedUi, keepUi } from '../src/lib/deviceState';
import { libraryOrganize } from '../mcp/tools';

const d: Dataset = { ...emptyDataset(), folders: [{ id: 'f1', name: 'Uni', parentId: null, color: '#000', createdAt: 0 }] };

describe('favourites', () => {
  it('stars and unstars, and a copy is not starred', () => {
    const on = setStar(d, 'folder', 'f1', true);
    expect(on.folders[0].starred).toBe(true);
    expect(setStar(on, 'folder', 'f1', true)).toBe(on);
    expect(setStar(on, 'folder', 'f1', false).folders[0].starred).toBeUndefined();
    expect(copyEntries(on, { items: [], folders: ['f1'] }, null).data.folders[1].starred).toBeUndefined();
  });
  it('the connector stars a folder', () => {
    expect(libraryOrganize(d, { action: 'star', kind: 'folder', target: 'Uni' }).d.folders[0].starred).toBe(true);
  });
});

describe('unsaved interface flags', () => {
  it('survive a reload from outside', () => {
    const unsaved = changedUi({ 'nav.open': '' }, { 'nav.open': 'f1' });
    expect(keepUi({ settings: { ui: { 'nav.open': '', other: '1' } } }, unsaved).settings.ui).toEqual({ 'nav.open': 'f1', other: '1' });
  });
});
