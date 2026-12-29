// @vitest-environment node
// what arrives from another device keeps the text it replaces (server/sync.ts, a faked cloud)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Dataset } from '../src/types';

const home = mkdtempSync(join(tmpdir(), 'versions-sync-'));
vi.stubEnv('HOME', home);
vi.stubEnv('MYSTUDY_DATA_DIR', join(home, 'data'));
vi.stubEnv('MYSTUDY_SYNC_FILE', join(home, 'sync.json'));
mkdirSync(join(home, 'Library', 'Application Support', 'MyStudy'), { recursive: true });
writeFileSync(join(home, 'sync.json'), JSON.stringify({ url: 'http://cloud.test', token: 't', enabled: true }));
const store = await import('../server/store');
const sync = await import('../server/sync');
const { versionList } = await import('../server/versions');
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(home, { recursive: true, force: true });
});

const data = (content: string): Dataset => ({ ...emptyDataset(), items: [{ id: 'noteAAAA', kind: 'note', title: 'T', folderId: null, content, createdAt: Date.now(), updatedAt: Date.now() }] });

describe('versions and sync', () => {
  it('keeps the local text when the cloud’s change is written here', async () => {
    let cloud: { rev: number; doc: unknown } = { rev: 0, doc: null };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/data/rev') return Response.json({ rev: cloud.rev });
      if (path === '/api/data' && init.method === 'PUT') {
        cloud = { rev: cloud.rev + 1, doc: JSON.parse(String(init.body)).data };
        return Response.json({ rev: cloud.rev });
      }
      if (path === '/api/data') return Response.json({ ...(cloud.doc as object), rev: cloud.rev });
      return new Response(null, { status: 404 });
    });
    store.writeData(data('written here'));
    await sync.kick(() => undefined);
    expect(versionList('noteAAAA')).toEqual([]);
    cloud = { rev: cloud.rev + 1, doc: data('from the iPad') };
    await sync.kick(() => undefined);
    expect(store.readData().items[0].content).toBe('from the iPad');
    expect(versionList('noteAAAA').map((v) => [v.by, v.content])).toEqual([['sync', 'written here']]);
  });
});
