/*
 * Syncing only the changes: two Macs' engines (server/sync.ts) with the real backend's logic (azure/functions/src/data.ts)
 * and with one from before it knew changes; the data file with its parts (server/store.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getData, getRev, KEEP, putData, type Blobs, type Reply } from '../azure/functions/src/data';
import type { Dataset, InkStroke } from '../src/types';

const TOKEN = 't'.repeat(40);
const blobs = new Map<string, { bytes: Buffer; rev: number; etag: string }>();
const memory: Blobs = {
  props: async (n) => (blobs.has(n) ? { rev: blobs.get(n)!.rev, size: blobs.get(n)!.bytes.length, etag: blobs.get(n)!.etag } : null),
  get: async (n) => blobs.get(n)?.bytes ?? null,
  async put(n, bytes, rev, was) {
    if (was === null ? blobs.has(n) : was !== undefined && blobs.get(n)?.etag !== was) return false;
    blobs.set(n, { bytes, rev, etag: `${n}${rev}${Math.random()}` });
    return true;
  },
  del: async (n) => void blobs.delete(n),
};
let delta = true;
let up = 0;
let down = 0;
const asked: string[] = [];
let server: Server;
let url = '';
const root = mkdtempSync(join(tmpdir(), 'mystudy-cloud-'));

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const u = new URL(req.url!, 'http://x');
    const gzip = delta && /gzip/.test(String(req.headers['accept-encoding']));
    let r: Reply;
    if (u.pathname === '/api/data/rev') r = delta ? await getRev(memory) : { status: 200, body: JSON.stringify({ rev: blobs.get('study-data.json')?.rev ?? 0 }) };
    else if (u.pathname === '/api/data') {
      asked.push(`${req.method} ${u.search}`);
      // the backend from before: no `since`, no compression, no changes
      if (!delta && req.method === 'PUT' && !('data' in JSON.parse(body.toString()))) r = { status: 400, body: '{}' };
      else r = req.method === 'GET' ? await getData(memory, delta ? Number(u.searchParams.get('since')) || 0 : 0, gzip) : await putData(memory, body, u.searchParams.get('gz') === '1', gzip);
      up += body.length;
      down += r.body?.length ?? 0;
    } else r = { status: 404, body: '{}' };
    res.writeHead(r.status, r.gzip ? { 'Content-Encoding': 'gzip' } : {}).end(r.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});
const reset = () => ((up = 0), (down = 0), void (asked.length = 0));

const devices: Record<string, string> = {};
async function device(name: string, primary = true) {
  const home = (devices[name] ??= mkdtempSync(join(root, name)));
  const conf = join(home, 'sync.json');
  mkdirSync(join(home, 'Library', 'Application Support', 'MyStudy'), { recursive: true });
  writeFileSync(conf, JSON.stringify({ url, token: TOKEN, enabled: true, primary }));
  vi.stubEnv('HOME', home);
  vi.stubEnv('MYSTUDY_DATA_DIR', join(home, 'data'));
  vi.stubEnv('MYSTUDY_SYNC_FILE', conf);
  vi.resetModules();
  const sync = await import('../server/sync');
  const store = await import('../server/store');
  return { home, dir: join(home, 'data'), sync, store, round: () => sync.kick(() => undefined), backup: await import('../server/backup') };
}
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const stroke = (n = 60): InkStroke => ({ tool: 'pen', color: '#111', width: 0.002, pts: Array.from({ length: n }, () => [Math.round(rnd() * 1e5) / 1e5, Math.round(rnd() * 1e5) / 1e5, 0.5]) });
const pages = (n: number) => Array.from({ length: n }, (_, k) => ({ id: `s${k}`, template: 'lined' as const, ratio: 1.4, ink: Array.from({ length: 60 }, () => stroke()) }));
const library = (over: Partial<Dataset> = {}) =>
  ({
    version: 1, folders: [], decks: [{ id: 'd', title: 'Set' }], deckGroups: [], quizSets: [], quizzes: [], reviews: [], bin: [], settings: { design: 'bold', ui: {}, newPerDay: 20 },
    items: [{ id: 'nb', kind: 'notebook', title: 'Notebook', folderId: null, createdAt: 1, updatedAt: 1, sheets: pages(6) }, { id: 'note', kind: 'note', title: 'Note', content: 'Hello', folderId: null, createdAt: 1, updatedAt: 1 }],
    cards: Array.from({ length: 300 }, (_, i) => ({ id: `c${i}`, deckId: 'd', type: 'basic', front: `Q${i}`, back: `A${i}`, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } })),
    syncShared: { crossDevice: true }, ...over,
  }) as unknown as Dataset;
const write = (d: Dataset): Dataset => ({ ...d, items: d.items.map((i) => (i.id === 'nb' ? { ...i, sheets: i.sheets!.map((s, k) => (k ? s : { ...s, ink: [...s.ink, stroke()] })) } : i)) });
const content = (d: Dataset) => ({ items: d.items, cards: d.cards, reviews: d.reviews, decks: d.decks });

describe.each([true, false])('two devices, backend knows changes: %s', (knows) => {
  beforeEach(() => void (delta = knows));
  it('stay the same through strokes, ratings and changes on both sides', async () => {
    for (const k of Object.keys(devices)) delete devices[k];
    blobs.clear();
    let a = await device('a');
    a.store.writeData(library());
    await a.round();
    let b = await device('b', false);
    await b.round();
    expect(content(b.store.readData())).toEqual(content(a.store.readData()));

    // a pen stroke on one device
    reset();
    a = await device('a');
    a.store.update(write);
    await a.round();
    if (knows) expect(up).toBeLessThan(1500);
    else expect(up).toBeGreaterThan(300_000);
    b = await device('b', false);
    await b.round();
    if (knows) expect(down).toBeLessThan(3000);
    expect(b.store.readData().items[0].sheets![0].ink).toHaveLength(61);
    expect(content(b.store.readData())).toEqual(content(a.store.readData()));

    // both at once: another stroke there, a rating here
    b.store.update(write);
    b.store.update((d) => ({ ...d, items: d.items.map((i) => (i.id === 'note' ? { ...i, content: 'Hello there', updatedAt: 9 } : i)) }));
    a = await device('a');
    a.store.update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === 'c7' ? { ...c, srs: { ...c.srs, reps: 1, last: 5 } } : c)), reviews: [{ cardId: 'c7', at: 5, rating: 3 } as never] }));
    await a.round();
    b = await device('b', false);
    reset();
    await b.round();
    if (knows) expect(up + down).toBeLessThan(6000);
    a = await device('a');
    await a.round();
    const [x, y] = [a.store.readData(), b.store.readData()];
    expect(content(x)).toEqual(content(y));
    expect(x.items[0].sheets![0].ink).toHaveLength(62);
    expect(x.items[1].content).toBe('Hello there');
    expect(x.cards[7].srs.reps).toBe(1);
    expect(x.reviews).toHaveLength(1);
    // nothing new: nothing but the question whether there is
    reset();
    await a.round();
    expect(asked).toEqual([]);
  });
});

describe('the backend', () => {
  beforeEach(() => (blobs.clear(), void (delta = true)));
  const put = (body: object) => putData(memory, Buffer.from(JSON.stringify(body)), false, false);
  it('gives everything to a device it can’t tell the changes, and keeps only the last ones', async () => {
    await put({ baseRev: 0, data: { items: [] } });
    for (let r = 1; r <= KEEP + 20; r++) expect((await put({ baseRev: r, patch: { o: { n: { v: r } } } })).status).toBe(200);
    expect([...blobs.keys()].filter((k) => k.startsWith('changes/')).length).toBeLessThanOrEqual(KEEP);
    const few = JSON.parse(String((await getData(memory, KEEP + 18, false)).body));
    expect(few.patches).toHaveLength(3);
    expect(JSON.parse(String((await getData(memory, 3, false)).body))).toMatchObject({ items: [], n: KEEP + 20, rev: KEEP + 21 });
    // an old device saved everything: no changes known for that one
    await put({ baseRev: KEEP + 21, data: { items: [], n: 'x' } });
    expect(JSON.parse(String((await getData(memory, KEEP + 20, false)).body))).toMatchObject({ n: 'x' });
  });
  it('refuses changes to another version and reads the plain file from before', async () => {
    blobs.set('study-data.json', { bytes: Buffer.from('{"rev":4,"items":[{"id":"a"}]}'), rev: 4, etag: 'e' });
    expect(JSON.parse(String((await getData(memory, 0, false)).body)).rev).toBe(4);
    expect((await put({ baseRev: 3, patch: { o: {} } })).status).toBe(409);
    expect((await put({ baseRev: 4, patch: { o: { items: { i: [7, {}] } } } })).status).toBe(422);
    expect((await put({ baseRev: 3, data: {} })).status).toBe(409);
    expect((await put({ baseRev: 4 })).status).toBe(400);
    expect((await putData(memory, Buffer.from('nonsense'), true, false)).status).toBe(400);
    expect((await put({ baseRev: 4, patch: { o: { b: { v: 1 } } } })).status).toBe(200);
    expect(JSON.parse(String((await getData(memory, 0, false)).body))).toEqual({ rev: 5, items: [{ id: 'a' }], b: 1 });
  });
});

describe('the data file', () => {
  let m: Awaited<ReturnType<typeof device>>;
  const text = () => readFileSync(join(m.dir, 'study-data.json'), 'utf8');
  const parts = () => (existsSync(join(m.dir, 'parts')) ? readdirSync(join(m.dir, 'parts')) : []);
  beforeEach(async () => {
    delete devices.m;
    m = await device('m');
  });
  it('names big drawings, a stroke writes one page, and reads the same afterwards', async () => {
    m.store.writeData(library());
    const before = m.store.readData();
    expect(parts()).toHaveLength(6);
    expect(text().length).toBeLessThan(60_000);
    const old = new Set(parts());
    m.store.update(write);
    expect(parts().filter((p) => !old.has(p))).toHaveLength(1);
    const again = (await device('m')).store.readData();
    expect(content(again)).toEqual(content(m.store.readData()));
    expect(again.items[0].sheets![1]).toEqual(before.items[0].sheets![1]);
  });
  it('sweeps away drawings nobody names, but not those of the last synced version', () => {
    m.store.writeData(library());
    const base = join(m.home, 'Library', 'Application Support', 'MyStudy', 'sync-base.json');
    writeFileSync(base, text());
    const page = parts();
    m.store.update((d) => ({ ...d, items: d.items.filter((i) => i.id !== 'nb') }));
    for (const p of parts()) utimesSync(join(m.dir, 'parts', p), 1, 1);
    m.store.sweepParts(text(), Date.now() + 120_000);
    expect(parts()).toEqual(page);
    writeFileSync(base, text());
    m.store.sweepParts(text(), Date.now() + 240_000);
    expect(parts()).toEqual([]);
  });
  it('a missing drawing is trouble, never an empty page that is saved', async () => {
    m.store.writeData(library());
    rmSync(join(m.dir, 'parts', parts()[0]));
    m = await device('m');
    expect(m.store.dataTrouble()).toBe('damaged');
    expect(() => m.store.writeData(library())).toThrow(/damaged/);
  });
  it('takes a window’s changes; what doesn’t fit is asked for whole; another program’s save is noticed', async () => {
    m.store.writeData(library());
    expect(m.store.saveFrom(1, null, { o: { decks: { i: [1, { 0: { o: { title: { v: 'New name' } } } }] } } })).toEqual({ rev: 2 });
    expect(m.store.readData().decks[0].title).toBe('New name');
    expect(m.store.saveFrom(2, null, { o: { decks: { i: [9, {}] } } })).toEqual({ again: true });
    expect(m.store.dataFor()).toMatchObject({ rev: 2 });
    const connector = await device('m');
    connector.store.update((d) => void d.decks.push({ id: 'd2', title: 'By Claude' } as never));
    expect(m.store.currentRev()).toBe(3);
    expect(m.store.saveFrom(2, null, { o: {} })).toHaveProperty('newer');
    expect(m.store.dataFor(2)).toEqual({ rev: 3, patch: { o: { decks: { s: [1, 1, 0, [{ v: { id: 'd2', title: 'By Claude' } }]] } } } });
  });
  it('a copy handed out can be changed in place without touching what others see', () => {
    m.store.writeData(library());
    const mine = m.store.readData();
    mine.items[1].content = 'changed';
    mine.cards.length = 0;
    expect(m.store.peekData().items[1].content).toBe('Hello');
    expect(m.store.readData().cards).toHaveLength(300);
  });
  it('automatic copies are compressed, older ones too, and restore everything; backups hold it all in one file', () => {
    m.store.writeData(library());
    const day = join(m.dir, 'daily', '2026-12-01');
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, 'study-data.json'), JSON.stringify(library({ decks: [] }), null, 1));
    writeFileSync(join(day, 'file-ids.json'), '[]');
    const plain = statSync(join(day, 'study-data.json')).size;
    m.store.update(write); // the day's first change
    expect(readdirSync(day).sort()).toEqual(['file-ids.json', 'study-data.json.gz']);
    expect(statSync(join(day, 'study-data.json.gz')).size).toBeLessThan(plain / 3);
    const made = m.backup.backupNow(join(m.home, 'out'));
    expect(content(JSON.parse(readFileSync(join(made.path, 'study-data.json'), 'utf8')))).toEqual(content(m.store.readData()));
    const list = m.backup.listBackups().filter((x) => x.where === 'Automatic copy');
    expect(list.map((x) => [x.pages, x.sets, x.cards])).toEqual([[2, 1, 300], [2, 0, 300]]);
    vi.stubEnv('MYSTUDY_BACKUP_DIR', join(m.home, 'backups'));
    m.backup.restoreBackup(list[0].path);
    expect(m.store.readData().items[0].sheets![0].ink).toHaveLength(60);
  });
});
