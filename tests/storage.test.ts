import { describe, expect, it } from 'vitest';
import { canThumb, crossDeviceOn, downloadMode, fileUses, planFiles, storageCounts, storageMode, thumbFiles, thumbId, wantLocal } from '../src/lib/storageModes';
import { merge3 } from '../src/lib/merge';

const DAY = 86_400_000;
const now = 1_800_000_000_000;
const doc = {
  items: [
    { id: 'a', kind: 'pdf', fileId: 'fOld', updatedAt: now - 60 * DAY, createdAt: now - 90 * DAY },
    { id: 'b', kind: 'pdf', fileId: 'fNew', updatedAt: now - 2 * DAY, createdAt: now - 3 * DAY },
    { id: 'c', kind: 'note', content: 'see ![x](file:fPic)', updatedAt: now - 100 * DAY, createdAt: now - 100 * DAY },
    { id: 'd', kind: 'pdf', fileId: 'fOpened', updatedAt: now - 80 * DAY, lastOpenedAt: now - DAY, createdAt: now - 80 * DAY },
  ],
  settings: { notebook: { papers: [{ fileId: 'fPaper' }] } },
};

describe('storage modes', () => {
  it('reads unknown values as the defaults', () => {
    expect(storageMode(undefined)).toBe('local');
    expect(storageMode('cloud')).toBe('cloud');
    expect(downloadMode('x')).toBe('complete');
    expect(downloadMode('dynamic')).toBe('dynamic');
  });

  it('knows when each file was last used and which must stay', () => {
    const u = fileUses(doc);
    expect(u.get('fOld')).toEqual({ at: now - 60 * DAY, keep: false });
    expect(u.get('fOpened')!.at).toBe(now - DAY);
    expect(u.get('fPic')!.keep).toBe(true);
    expect(u.get('fPaper')!.keep).toBe(true);
  });

  it('all local keeps everything, last 30 days only recent files, cloud only what was opened here today', () => {
    const u = fileUses(doc);
    expect(wantLocal('local', u.get('fOld'), 0, now)).toBe(true);
    expect(wantLocal('recent', u.get('fOld'), 0, now)).toBe(false);
    expect(wantLocal('recent', u.get('fOld'), now - 5 * DAY, now)).toBe(true); // opened on this device
    expect(wantLocal('recent', u.get('fNew'), 0, now)).toBe(true);
    expect(wantLocal('cloud', u.get('fNew'), 0, now)).toBe(false);
    expect(wantLocal('cloud', u.get('fNew'), now - 3_600_000, now)).toBe(true);
    expect(wantLocal('cloud', u.get('fPic'), 0, now)).toBe(true); // pictures in notes always
  });

  it('complete downloads everything the mode keeps, dynamic only the pictures in notes', () => {
    const none = () => false;
    const all = new Set<string>();
    expect(planFiles(doc, { mode: 'local', download: 'complete', have: none, uploaded: all, now }).download.sort()).toEqual(['fNew', 'fOld', 'fOpened', 'fPaper', 'fPic']);
    expect(planFiles(doc, { mode: 'local', download: 'dynamic', have: none, uploaded: all, now }).download.sort()).toEqual(['fPaper', 'fPic']);
    expect(planFiles(doc, { mode: 'recent', download: 'complete', have: none, uploaded: all, now }).download.sort()).toEqual(['fNew', 'fOpened', 'fPaper', 'fPic']);
    expect(planFiles(doc, { mode: 'cloud', download: 'complete', have: none, uploaded: all, now }).download.sort()).toEqual(['fPaper', 'fPic']);
  });

  it('removes a file only once the cloud has it and it is not in use', () => {
    const have = () => true;
    expect(planFiles(doc, { mode: 'recent', download: 'complete', have, uploaded: new Set(), now }).evict).toEqual([]);
    expect(planFiles(doc, { mode: 'recent', download: 'complete', have, uploaded: new Set(['fOld', 'fNew']), now }).evict).toEqual(['fOld']);
    expect(planFiles(doc, { mode: 'cloud', download: 'complete', have, uploaded: new Set(['fOld', 'fNew', 'fPic']), now }).evict.sort()).toEqual(['fNew', 'fOld']);
    // just opened here: stays
    expect(planFiles(doc, { mode: 'cloud', download: 'complete', have, uploaded: new Set(['fNew']), used: { fNew: now - 60_000 }, now }).evict).toEqual([]);
    expect(planFiles(doc, { mode: 'local', download: 'dynamic', have, uploaded: new Set(['fOld']), now }).evict).toEqual([]);
  });

  it('counts files here and only in the cloud', () => {
    expect(storageCounts(doc, (id) => id === 'fPic' || id === 'fNew')).toEqual({ total: 5, local: 2, cloudOnly: 3 });
  });

  it('previews: PDFs and pictures, ids within the backend rule', () => {
    expect(thumbFiles({ items: [...doc.items, { kind: 'image', fileId: 'img1' }] }).sort()).toEqual(['fNew', 'fOld', 'fOpened', 'img1']);
    expect(thumbId('abc')).toBe('th_abc');
    expect(canThumb('x'.repeat(61))).toBe(true);
    expect(canThumb('x'.repeat(62))).toBe(false);
    expect(canThumb('th_abc')).toBe(false);
  });

  it('cross-device flag lives in the dataset and survives a merge', () => {
    expect(crossDeviceOn({})).toBe(false);
    const base = { items: [], syncShared: { crossDevice: false } };
    const mac = { items: [], syncShared: { crossDevice: true, changedAt: 2 } };
    const ipad = { items: [{ id: 'n1', updatedAt: 1 }], syncShared: { crossDevice: false } };
    const merged = merge3(base, ipad, mac);
    expect(crossDeviceOn(merged)).toBe(true);
    expect(merged.items).toHaveLength(1);
  });
});
