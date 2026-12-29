/* Nothing saved gets lost: the data file (server/store.ts), who may call the API, sync after trouble, copies on the iPad. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { emptyDataset, type Dataset } from '../src/types';

const root = mkdtempSync(join(tmpdir(), 'mystudy-saving-'));
let n = 0;
let dir = '';
let file = '';
let store: typeof import('../server/store');
const DAY = 86_400_000;
const lib = (over: Partial<Dataset> = {}) =>
  ({ ...emptyDataset(), decks: [{ id: 'd1', title: 'Set' }], items: [{ id: 'i1', kind: 'pdf', title: 'Script', fileId: 'filePDF1' }], ...over }) as unknown as Dataset;

beforeEach(async () => {
  dir = join(root, String(n++));
  file = join(dir, 'study-data.json');
  vi.stubEnv('HOME', dir);
  vi.stubEnv('MYSTUDY_DATA_DIR', dir);
  vi.stubEnv('MYSTUDY_SYNC_FILE', join(dir, 'sync.json'));
  vi.resetModules();
  store = await import('../server/store');
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('a damaged or missing data file', () => {
  it('REPORTED: is never taken for an empty library nor overwritten, and is kept', () => {
    store.writeData(lib());
    writeFileSync(file, '{"version":1,"items":[{');
    expect(store.dataTrouble()).toBe('damaged');
    expect(() => store.readData()).toThrow(/damaged/);
    expect(() => store.currentRev()).toThrow(/damaged/);
    expect(() => store.update((d) => d)).toThrow(/damaged/); // the connector
    expect(() => store.writeData(emptyDataset())).toThrow(/damaged/);
    expect(() => store.saveFrom(undefined, emptyDataset())).toThrow(/damaged/);
    expect(readFileSync(file, 'utf8')).toBe('{"version":1,"items":[{');
    expect(readdirSync(join(dir, 'damaged'))).toHaveLength(1);
    for (const bad of ['', 'null', '[]', '{}']) {
      writeFileSync(file, bad);
      expect(store.dataTrouble()).toBe('damaged');
    }
  });
  it('a first start is no trouble; a vanished file with automatic copies is', () => {
    expect(store.dataTrouble()).toBeNull();
    expect(store.readData().items).toEqual([]);
    store.writeData(lib());
    store.writeData(lib()); // makes today's copy
    unlinkSync(file);
    expect(store.dataTrouble()).toBe('missing');
    expect(() => store.writeData(emptyDataset())).toThrow(/gone/);
  });
  it('a window that still has everything writes it back, with a rev other windows notice', () => {
    store.writeData(lib());
    writeFileSync(file, 'x');
    const r = store.saveFrom(1, lib());
    expect(r).toMatchObject({ healed: true });
    expect(store.readData().items).toHaveLength(1);
    expect(store.currentRev()).toBeGreaterThan(1000);
  });
  it('an automatic copy restores it, and the rev goes up', async () => {
    store.writeData(lib());
    store.writeData(lib());
    writeFileSync(file, 'x');
    const b = await import('../server/backup');
    const copy = b.listBackups().find((x) => x.where === 'Automatic copy')!;
    expect(b.restoreBackup(copy.path)).toMatchObject({ recovered: true });
    expect(store.readData().items).toHaveLength(1);
  });
});

describe('automatic daily copies', () => {
  it('keeps the state before the first change of a day, 14 days, and the files they use', () => {
    store.writeData(lib());
    const noon = new Date(2026, 5, 1, 12).getTime();
    for (let i = 0; i < 20; i++) {
      store.keepDaily(store.readData(), noon + i * DAY);
      store.keepDaily(store.readData(), noon + i * DAY + 1000);
    }
    const days = readdirSync(join(dir, 'daily')).sort();
    expect(days).toHaveLength(14);
    expect(days[13]).toBe('2026-06-20');
    // the PDF is deleted in the app, but a copy still needs it; a file nobody knows goes
    store.saveFile('filePDF1', Buffer.from('%PDF'));
    store.saveFile('fileOLD1', Buffer.from('%PDF'));
    for (const f of ['filePDF1', 'fileOLD1']) utimesSync(join(dir, 'files', f), 1, 1);
    store.gcFiles(emptyDataset(), Date.now() + 2 * DAY);
    expect(existsSync(join(dir, 'files', 'filePDF1'))).toBe(true);
    expect(existsSync(join(dir, 'files', 'fileOLD1'))).toBe(false);
  });
  it('never copies an empty library', () => {
    store.writeData(emptyDataset());
    store.writeData(emptyDataset());
    expect(existsSync(join(dir, 'daily'))).toBe(false);
  });
});

it('app and connector are two processes: 4 × 25 changes at the same time all arrive', async () => {
  store.writeData(lib());
  const js = join(dir, 'w.mjs');
  await build({
    stdin: { contents: `import { update } from './server/store'; for (let i = 0; i < 25; i++) update((d) => void d.decks.push({ id: process.argv[2] + i }));`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'esm', outfile: js, logLevel: 'silent',
  });
  await Promise.all(['a', 'b', 'c', 'd'].map((id) => new Promise<void>((ok, no) => spawn(process.execPath, [js, id], { env: { ...process.env, MYSTUDY_DATA_DIR: dir } }).on('exit', (c) => (c ? no(new Error('exit ' + c)) : ok())))));
  expect(store.readData().decks).toHaveLength(101);
  expect(store.currentRev()).toBe(101);
  expect(existsSync(file + '.lock')).toBe(false);
});

it('REPORTED: only MyStudy’s own page may call the API', async () => {
  const { ownPage } = await import('../server/api');
  const host = '127.0.0.1:4327';
  expect(ownPage({ host })).toBe(true);
  expect(ownPage({ host, origin: 'http://127.0.0.1:4327', 'sec-fetch-site': 'same-origin' })).toBe(true);
  expect(ownPage({ host: 'my-mac.local:5183' })).toBe(true); // the dev server from another device at home
  expect(ownPage({ host: '192.168.0.4:5183', origin: 'http://192.168.0.4:5183' })).toBe(true);
  expect(ownPage({ host: '[::1]:5183' })).toBe(true);
  expect(ownPage({ host, origin: 'https://evil.example' })).toBe(false);
  expect(ownPage({ host, origin: 'null' })).toBe(false);
  expect(ownPage({ host, origin: 'http://127.0.0.1:9999' })).toBe(false);
  expect(ownPage({ host: 'evil.example:4327', origin: 'http://evil.example:4327' })).toBe(false);
  expect(ownPage({ host, 'sec-fetch-site': 'cross-site' })).toBe(false);
});

describe('sync', () => {
  const cloud = { rev: 0, data: null as (Dataset & { rev: number }) | null };
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const send = (s: number, j?: unknown) => res.writeHead(s).end(j === undefined ? undefined : JSON.stringify(j));
    if (req.url === '/api/data/rev') return send(200, { rev: cloud.rev });
    if (req.url !== '/api/data') return req.method === 'PUT' ? send(200, {}) : send(404, {});
    if (req.method === 'GET') return cloud.data ? send(200, cloud.data) : send(204);
    const { baseRev, data } = JSON.parse(Buffer.concat(parts).toString());
    if (cloud.rev > baseRev) return send(409, cloud.data);
    cloud.data = { ...data, rev: ++cloud.rev };
    send(200, { rev: cloud.rev });
  });
  const other = (f: (d: Dataset) => void) => {
    f(cloud.data!);
    cloud.data = { ...cloud.data!, rev: ++cloud.rev };
  };
  let sync: typeof import('../server/sync');
  beforeEach(async () => {
    Object.assign(cloud, { rev: 0, data: null });
    if (!server.listening) await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'sync.json'), JSON.stringify({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, token: 't', enabled: true }));
    sync = await import('../server/sync');
    store.writeData(lib());
    await sync.kick(() => undefined);
    expect(cloud.data!.items).toHaveLength(1);
  });
  afterAll(() => void server.close());
  const titles = (d: Dataset) => d.decks.map((x) => x.title).sort();

  it('both sides changed: the combined result is here and, without another edit, in the cloud', async () => {
    store.update((d) => void d.decks.push({ id: 'mine', title: 'Mine' } as never));
    other((d) => void d.decks.push({ id: 'theirs', title: 'Theirs' } as never));
    await sync.kick(() => undefined);
    expect(titles(store.readData())).toEqual(['Mine', 'Set', 'Theirs']);
    expect(titles(cloud.data!)).toEqual(['Mine', 'Set', 'Theirs']);
  });
  it('while the file is damaged nothing is uploaded; after restoring an older copy newer cloud changes come back', async () => {
    store.update((d) => void d); // today's copy
    other((d) => void d.decks.push({ id: 'theirs', title: 'Theirs' } as never));
    writeFileSync(file, 'x');
    await sync.kick(() => undefined);
    expect(cloud.data!.decks).toHaveLength(2);
    const b = await import('../server/backup');
    b.restoreBackup(b.listBackups().find((x) => x.where === 'Automatic copy')!.path);
    sync.syncAfterRecovery();
    await sync.kick(() => undefined);
    expect(titles(store.readData())).toEqual(['Set', 'Theirs']);
    expect(titles(cloud.data!)).toEqual(['Set', 'Theirs']);
  });
  it('a library that is suddenly empty never empties the cloud', async () => {
    store.writeData(emptyDataset());
    await sync.kick(() => undefined);
    expect(cloud.data!.items).toHaveLength(1);
    expect(store.readData().items).toHaveLength(1);
  });
});

describe('copies on the iPad / iPhone', () => {
  it('seven days, kept before the first change of a day, readable, and one from before a restore', async () => {
    const files = new Map<string, string>();
    vi.doMock('../src/native/storage', () => ({ deviceStore: () => ({ readText: async (k: string) => files.get(k) ?? null, writeText: async (k: string, t: string) => void files.set(k, t) }) }));
    const c = await import('../src/native/copies');
    await c.loadCopies();
    const noon = new Date(2026, 5, 1, 12).getTime();
    for (let i = 0; i < 10; i++) for (const k of [0, 60_000]) await c.keepDaily({ ...lib(), rev: i, k } as never, noon + i * DAY + k);
    expect(c.copies()).toHaveLength(7);
    expect(await c.readCopy(c.copies()[0].path)).toMatchObject({ rev: 9, k: 0 });
    expect((await c.readCopy(c.copies()[6].path))!.rev).toBe(3);
    await c.keepBeforeRestore(lib() as never);
    expect(c.copies()).toHaveLength(8);
    expect(await c.readCopy('sync')).toBeNull(); // only its own files
    vi.doUnmock('../src/native/storage');
  });
});

describe('the caret while a note is changed from outside', () => {
  it('stays at the same letter of the same paragraph', async () => {
    const { caretPlace } = await import('../src/lib/editorHistory');
    const { JSDOM } = await import('jsdom');
    const { window } = new JSDOM('<div id="e"><p>One</p><p>Two words</p></div>');
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', window.document);
    vi.stubGlobal('NodeFilter', window.NodeFilter);
    const e = window.document.getElementById('e')!;
    window.getSelection()!.collapse(e.children[1].firstChild, 3);
    const back = caretPlace(e as never)!;
    e.innerHTML = '<p>Zero</p><p>One</p><p>Two words</p>';
    back();
    const s = window.getSelection()!;
    expect([s.anchorNode!.textContent, s.anchorOffset]).toEqual(['Two words', 3]);
    vi.unstubAllGlobals();
  });
});
