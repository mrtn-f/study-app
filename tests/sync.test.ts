/*
 * The Mac's sync engine (server/sync.ts) against a small in-memory copy of the Azure backend's contract
 * (azure/functions): storage modes, previews, dynamic download and cross-device sync.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOKEN = 't'.repeat(40);
const cloud: { data: string | null; rev: number; files: Map<string, Buffer> } = { data: null, rev: 0, files: new Map() };
let server: Server;
let url = '';
const root = mkdtempSync(join(tmpdir(), 'mystudy-sync-'));

beforeAll(async () => {
  server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return void res.writeHead(401).end();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const path = (req.url ?? '').split('?')[0];
    const send = (status: number, j?: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(j === undefined ? undefined : JSON.stringify(j));
    if (path === '/api/data/rev') return send(200, { rev: cloud.rev });
    if (path === '/api/data' && req.method === 'GET') return cloud.data ? send(200, JSON.parse(cloud.data)) : send(204);
    if (path === '/api/data' && req.method === 'PUT') {
      const { baseRev, data } = JSON.parse(body.toString('utf8'));
      if (cloud.data && baseRev !== undefined && cloud.rev > baseRev) return send(409, JSON.parse(cloud.data));
      cloud.rev++;
      cloud.data = JSON.stringify({ ...data, rev: cloud.rev });
      return send(200, { rev: cloud.rev });
    }
    const m = /^\/api\/files\/(.+)$/.exec(path);
    if (m && req.method === 'GET') return cloud.files.has(m[1]) ? res.writeHead(200).end(cloud.files.get(m[1])) : send(404, {});
    if (m && req.method === 'PUT') {
      if (!cloud.files.has(m[1])) cloud.files.set(m[1], body);
      return send(200, { ok: true });
    }
    send(404, {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

type Sync = typeof import('../server/sync');
/** one device = its own home folder, data folder and fresh module state */
async function device(name: string, conf: Record<string, unknown>) {
  const home = join(root, name);
  const dataDir = join(home, 'data');
  mkdirSync(join(home, 'Library', 'Application Support', 'MyStudy'), { recursive: true });
  writeFileSync(join(home, 'Library', 'Application Support', 'MyStudy', 'sync.json'), JSON.stringify({ url, token: TOKEN, enabled: true, ...conf }));
  vi.stubEnv('HOME', home);
  vi.stubEnv('MYSTUDY_DATA_DIR', dataDir);
  vi.stubEnv('MYSTUDY_SYNC_FILE', join(home, 'Library', 'Application Support', 'MyStudy', 'sync.json'));
  vi.resetModules();
  const s: Sync = await import('../server/sync');
  const store = await import('../server/store');
  return { s, store, dataDir, file: (id: string) => join(dataDir, 'files', id), read: () => JSON.parse(readFileSync(join(dataDir, 'study-data.json'), 'utf8')) };
}
const quiet = () => undefined;

describe('Mac sync engine', () => {
  let mac: Awaited<ReturnType<typeof device>>;

  it('uploads data, files and previews; "all in the cloud" removes the file here, opening it brings it back', async () => {
    mac = await device('mac', { storage: 'cloud' });
    const old = Date.now() - 90 * 86_400_000;
    mac.store.writeData({
      version: 1,
      folders: [],
      items: [{ id: 'i1', kind: 'pdf', title: 'Lecture', folderId: null, fileId: 'fLecture1', createdAt: old, updatedAt: old }],
      decks: [],
      deckGroups: [],
      cards: [],
      reviews: [],
      quizzes: [],
      quizSets: [],
      settings: {} as never,
      bin: [],
    });
    mac.store.saveFile('fLecture1', Buffer.from('%PDF lecture'));
    mac.store.saveThumb('fLecture1', Buffer.from('jpeg'));
    await mac.s.kick(quiet);
    expect(cloud.rev).toBe(1);
    expect(cloud.files.get('fLecture1')?.toString()).toBe('%PDF lecture');
    expect(cloud.files.get('th_fLecture1')?.toString()).toBe('jpeg');
    await mac.s.kick(quiet); // the file plan runs after the upload
    expect(existsSync(mac.file('fLecture1'))).toBe(false);
    expect(existsSync(join(mac.dataDir, 'thumbs', 'fLecture1'))).toBe(true); // previews always stay
    expect(mac.s.syncStatus().files).toEqual({ total: 1, local: 0, cloudOnly: 1 });
    expect(await mac.s.ensureLocal('fLecture1')).toBe(true);
    expect(readFileSync(mac.file('fLecture1'), 'utf8')).toBe('%PDF lecture');
  });

  it('a joining device waits while cross-device sync is off, then takes the data; dynamic download leaves files in the cloud', async () => {
    const ipad = await device('other', { primary: false, download: 'dynamic' });
    ipad.store.writeData({ ...ipad.store.readData(), items: [{ id: 'own', kind: 'note', title: 'Mine', folderId: null, createdAt: 1, updatedAt: 1 }] });
    await ipad.s.saveSyncConf({ takeRemote: true });
    await ipad.s.kick(quiet);
    expect(ipad.s.syncStatus().paused).toBe(true);
    expect(ipad.read().items.map((i: { id: string }) => i.id)).toEqual(['own']); // nothing taken, nothing sent
    expect(cloud.rev).toBe(1);

    // the Mac switches it on
    mac = await device('mac', { storage: 'cloud' });
    mac.s.setCrossDevice(true);
    await mac.s.kick(quiet);
    expect(JSON.parse(cloud.data!).syncShared.crossDevice).toBe(true);

    const ipad2 = await device('other', { primary: false, download: 'dynamic' });
    await ipad2.s.kick(quiet);
    expect(ipad2.s.syncStatus().paused).toBe(false);
    expect(ipad2.read().items.map((i: { id: string }) => i.id)).toEqual(['i1']); // took the Mac's data
    expect(existsSync(join(ipad2.dataDir, 'conflicts'))).toBe(true); // its own copy kept aside
    expect(existsSync(ipad2.file('fLecture1'))).toBe(false); // dynamic: not downloaded yet
    expect(existsSync(join(ipad2.dataDir, 'thumbs', 'fLecture1'))).toBe(true); // but the preview is here
    await ipad2.s.downloadAll();
    await vi.waitFor(() => expect(existsSync(ipad2.file('fLecture1'))).toBe(true));
  });
});
