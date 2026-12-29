// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Dataset, type Item } from '../src/types';

const dir = mkdtempSync(join(tmpdir(), 'versions-'));
process.env.MYSTUDY_DATA_DIR = dir;
const store = await import('../server/store');
const versions = await import('../server/versions');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const T = Date.now() - 86_400_000;
const note = (content: string, id = 'noteAAAA'): Item => ({ id, kind: 'note', title: 'T', folderId: null, content, createdAt: T, updatedAt: T });
const data = (...items: Item[]): Dataset => ({ ...emptyDataset(), items });
const contents = (id = 'noteAAAA') => versions.versionList(id).map((v) => v.content);

describe('versions on disk', () => {
  it('keeps the text before a change, then not again for ten minutes; the connector always', () => {
    store.writeData(data(note('one')));
    store.writeData(data(note('two')));
    store.writeData(data(note('three')));
    expect(contents()).toEqual(['one']);
    store.writeData(data(note('by claude')), undefined, 'claude');
    expect(contents()).toEqual(['one', 'three']);
    const f = join(dir, 'versions', 'noteAAAA.json');
    utimesSync(f, T / 1000, T / 1000);
    store.writeData(data(note('later')));
    expect(contents()).toEqual(['one', 'three', 'by claude']);
    expect(readdirSync(join(dir, 'versions'))).toEqual(['noteAAAA.json']);
  });
  it('unchanged notes are not looked at', () => {
    const f = join(dir, 'versions', 'noteAAAA.json');
    const before = statSync(f).mtimeMs;
    writeFileSync(f, readFileSync(f));
    utimesSync(f, before / 1000, before / 1000);
    store.writeData(data(note('later'), note('x', 'noteBBBB')));
    expect(statSync(f).mtimeMs).toBeCloseTo(before, 0);
    expect(existsSync(join(dir, 'versions', 'noteBBBB.json'))).toBe(false);
  });
  it('a note in the Bin keeps them, emptying the Bin removes them', () => {
    const bin = [{ id: 'bin1', kind: 'item' as const, title: 'T', deletedAt: Date.now(), folders: [], items: [note('later')], decks: [], cards: [] }];
    store.writeData({ ...data(), bin });
    expect(contents()).toHaveLength(3);
    store.writeData(data());
    expect(existsSync(join(dir, 'versions', 'noteAAAA.json'))).toBe(false);
  });
  it('a damaged version file is set aside, not overwritten', () => {
    store.writeData(data(note('a', 'noteCCCC')));
    writeFileSync(join(dir, 'versions', 'noteCCCC.json'), '{oops');
    utimesSync(join(dir, 'versions', 'noteCCCC.json'), T / 1000, T / 1000);
    store.writeData(data(note('b', 'noteCCCC')));
    expect(readFileSync(join(dir, 'versions', 'noteCCCC.json.damaged'), 'utf8')).toBe('{oops');
    expect(contents('noteCCCC')).toEqual(['a']);
  });
  it('pictures of earlier versions survive the file clean-up', () => {
    versions.keepState('noteDDDD', { title: 'T', content: '![](file:b_picture1)', updatedAt: T }, 'you');
    expect(versions.versionFileIds()).toContain('b_picture1');
  });
  it('all together stay under the total cap', () => {
    for (let n = 0; n < 4; n++) versions.keepState('noteEEEE', { title: 'T', content: `${n}`.repeat(1000), updatedAt: T }, 'claude', Date.now() + n);
    versions.capTotal(3000);
    const size = readdirSync(join(dir, 'versions')).filter((n) => n.endsWith('.json')).reduce((s, n) => s + statSync(join(dir, 'versions', n)).size, 0);
    expect(size).toBeLessThanOrEqual(3000);
    expect(contents('noteEEEE').at(-1)).toBe('3'.repeat(1000));
  });
  it('an unwritable versions folder never stops a save', () => {
    rmSync(join(dir, 'versions'), { recursive: true, force: true });
    writeFileSync(join(dir, 'versions'), 'a file where the folder should be');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    store.writeData(data(note('first')));
    const rev = store.writeData(data(note('second')), undefined, 'claude');
    expect(store.readData().items[0].content).toBe('second');
    expect(store.currentRev()).toBe(rev);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
