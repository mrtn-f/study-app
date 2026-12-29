/*
 * Proves in the running app that nothing typed or saved gets lost: every way data was lost before December 29, 2026,
 * done again on purpose. Uses throwaway folders and its own ports, never your library.
 *
 *   node scripts/check-saving.mjs [folder of a checkout, default: this one] [--electron]
 *
 * Needs Playwright (`npm i --no-save playwright && npx playwright install chromium`). --electron also quits the real
 * Mac app window right after typing (run `npm run build && npm run build:electron` first).
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, _electron } = require('playwright');
const APP = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '.');
const ELECTRON = process.argv.includes('--electron');
const root = mkdtempSync(join(tmpdir(), 'mystudy-check-'));
const P = 20000 + Math.floor(Math.random() * 600) * 20; // two runs at once don’t meet; below 32768, where the system takes ports for itself
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15000) => {
  for (const end = Date.now() + ms; ; await wait(100)) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v || Date.now() > end) return v;
  }
};
const kids = [];
const results = [];
const check = (what, ok, saw = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && saw ? `  (${saw})` : ''}`);
};

const T = 1_700_000_000_000;
const note = (id, title, content) => ({ id, kind: 'note', space: 'pages', title, folderId: null, createdAt: T, updatedAt: T, content });
const srs = { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
const library = (more = {}) => ({
  version: 1, rev: 1, folders: [], deckGroups: [], reviews: [], quizzes: [], quizSets: [], bin: [],
  settings: { design: 'dusk', theme: 'espresso', ui: {}, newPerDay: 20 },
  items: [note('noteAAAA', 'Lecture notes', 'First line.\n\nSecond line.'), { id: 'pdfAAAA', kind: 'pdf', title: 'Script.pdf', fileId: 'filePDF1', folderId: null, createdAt: T, updatedAt: T }],
  decks: [{ id: 'deckAAAA', title: 'Set', folderId: null, color: '#88f', createdAt: T, updatedAt: T }],
  cards: [{ id: 'cardAAAA', deckId: 'deckAAAA', type: 'basic', front: 'Q', back: 'A', srs, createdAt: T }],
  ...more,
});

/** one Mac: its own home and data folder and the app's own server */
async function mac(name, port, sync) {
  const home = join(root, name);
  const support = join(home, 'Library', 'Application Support', 'MyStudy');
  const dir = join(support, 'data');
  mkdirSync(join(dir, 'files'), { recursive: true });
  const file = join(dir, 'study-data.json');
  writeFileSync(file, JSON.stringify(library()));
  writeFileSync(join(dir, 'files', 'filePDF1'), '%PDF');
  utimesSync(join(dir, 'files', 'filePDF1'), T / 1000, T / 1000);
  if (sync) writeFileSync(join(support, 'sync.json'), JSON.stringify(sync));
  const url = `http://localhost:${port}`;
  const env = { ...process.env, HOME: home, MYSTUDY_DATA_DIR: dir, MYSTUDY_BACKUP_DIR: join(home, 'backups') };
  let p;
  const boot = async () => {
    kids.push((p = spawn(join(APP, 'node_modules/.bin/vite'), ['--port', String(port), '--strictPort'], { cwd: APP, env, stdio: 'ignore' })));
    if (!(await until(async () => (await fetch(url + '/api/info')).ok, 40000))) throw new Error('the app’s server did not start');
  };
  await boot();
  const m = {
    url, dir, file, env,
    restart: async () => {
      const gone = new Promise((r) => p.once('exit', r));
      p.kill();
      await gone;
      await boot();
    },
    get: async () => (await fetch(url + '/api/data')).json(),
    put: (baseRev, data) => fetch(url + '/api/data', { method: 'PUT', body: JSON.stringify({ baseRev, data }) }),
    post: async (path, body = {}) => (await fetch(url + path, { method: 'POST', body: JSON.stringify(body) })).json(),
    /** read, change, save: what the Claude connector or another device does */
    change: async (f) => {
      for (;;) {
        const d = await m.get();
        f(d);
        const r = await m.put(d.rev, d);
        if (r.status !== 409) return r; // the window saved in between: read again
      }
    },
    reset: async () => m.put(undefined, library()),
  };
  return m;
}
const open = async (page) => {
  await page.keyboard.press('Meta+Alt+KeyN');
  await page.getByText('Lecture notes').first().click({ timeout: 20000 });
  await page.getByText('Second line.').last().click({ timeout: 20000 });
  await page.keyboard.press('End');
};
const start = async (b, m) => {
  const page = await (b.newPage ? b.newPage({ viewport: { width: 1300, height: 850 } }) : b);
  await page.goto(m.url, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await open(page);
  return page;
};
const text = (d) => d.items?.find((i) => i.id === 'noteAAAA')?.content ?? '';

/* 1 + 2: typing while someone else saves, closing right after typing */
async function typing(b) {
  const m = await mac('typing', P);
  const page = await start(b, m);
  await page.keyboard.type(' The exam covers chapters 3 to 7.', { delay: 15 });
  await m.change((d) => (d.decks[0].title = 'Renamed by Claude'));
  await wait(3000);
  let d = await m.get();
  check('Claude saves while you type: your sentence is kept', text(d).includes('chapters 3 to 7'), JSON.stringify(text(d)));
  check('  … and so is Claude’s change', d.decks[0].title === 'Renamed by Claude', d.decks[0].title);

  await page.keyboard.type(' And', { delay: 15 });
  await m.change((x) => (x.items[0].content = x.items[0].content.replace('First line.', 'First line, corrected by Claude.')));
  await page.keyboard.type(' chapter 9.', { delay: 60 });
  await wait(3500);
  await page.keyboard.type(' Bring a calculator.', { delay: 15 });
  await wait(1500);
  d = await m.get();
  check('Claude edits the same note while you type: both are kept, the cursor stays', text(d).includes('corrected by Claude') && text(d).includes('chapters 3 to 7. And chapter 9. Bring a calculator.'), JSON.stringify(text(d)));
  await page.close();

  await m.reset();
  b = await b.newContext(); // one browser: the next window sees what the closed one left
  const two = await start(b, m);
  await two.keyboard.type(' LASTWORDS');
  await two.close({ runBeforeUnload: true });
  await wait(1000);
  const again = await b.newPage();
  await again.goto(m.url);
  await wait(3000);
  d = await m.get();
  check('The browser tab is closed right after typing: the words are there next time', text(d).includes('LASTWORDS'), JSON.stringify(text(d)));
  await again.close();
}

/* 3: a damaged data file */
async function damaged(b) {
  const m = await mac('damaged', P + 1);
  await m.change((d) => (d.decks[0].title = 'Saved today')); // the first save of the day
  const whole = readFileSync(m.file, 'utf8');
  writeFileSync(m.file, whole.slice(0, whole.length / 2));
  const half = readFileSync(m.file, 'utf8');
  await m.restart(); // the app is opened again
  const page = await b.newPage({ viewport: { width: 1300, height: 850 } });
  await page.goto(m.url);
  await wait(3500);
  // something else tries to save on top of it, like the connector did
  const d0 = await m.get();
  await m.put(d0.rev, { ...library(), items: [], decks: [], cards: [], ...(d0.error ? {} : d0) });
  check('A damaged data file is not overwritten', readFileSync(m.file, 'utf8') === half, 'the file was replaced');
  check('  … and the PDFs are not deleted', existsSync(join(m.dir, 'files', 'filePDF1')));
  const btn = page.getByRole('button', { name: 'Restore this copy' });
  const offered = await btn.isVisible().catch(() => false);
  if (process.env.SHOTS && offered) await page.screenshot({ path: join(process.env.SHOTS, 'damaged.png') });
  check('  … and the app offers an automatic copy', offered, 'it showed an empty library');
  if (offered) await btn.click();
  await wait(2500);
  const d = await m.get();
  check('  … which brings the library back', d.items?.length === 2 && d.cards?.length === 1, `${d.items?.length ?? 0} documents`);
  await page.close();

  // it breaks while a window is open
  await m.reset().catch(() => null);
  if (!offered) writeFileSync(m.file, JSON.stringify(library({ rev: 900 })));
  const live = await start(b, m);
  writeFileSync(m.file, '{"version":1,"items":[{');
  await wait(3500);
  await live.keyboard.type(' Still here.', { delay: 15 });
  await wait(2500);
  const l = await m.get().catch(() => ({}));
  check('It breaks while a window is open: the window writes everything back', text(l).includes('Still here.') && l.cards?.length === 1, JSON.stringify(text(l)));
  await live.close();
}

/* 4: other websites */
async function websites(b) {
  const m = await mac('websites', P + 2);
  const conf = () => m.post('/api/sync/config').then((s) => s.url);
  const evil = await fetch(m.url + '/api/sync/config', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' }, body: JSON.stringify({ url: 'https://evil.example', token: 'x'.repeat(40) }) });
  check('A request from a foreign website can’t change the sync address', evil.status === 403 && (await conf()) === '', `answered ${evil.status}, address now “${await conf()}”`);
  // a real page of another address in a real browser
  const site = createServer((_q, r) => r.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>A website</h1>')).listen(P + 12);
  const page = await b.newPage();
  await page.goto(`http://127.0.0.1:${P + 12}`);
  await m.post('/api/sync/config', { url: '' });
  await page.evaluate((u) => fetch(u + '/api/sync/config', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ url: 'https://evil.example' }) }).catch(() => 0), m.url);
  check('A web page open in a real browser can’t change it either', (await conf()) === '', `address now “${await conf()}”`);
  const rebind = await new Promise((res) => {
    const q = require('node:http').request({ port: P + 2, host: 'localhost', path: '/api/data', headers: { Host: 'evil.example' } }, (r) => res(r.statusCode));
    q.end();
  });
  check('A foreign address pointed at this Mac can’t read the library', rebind === 403 || rebind === 400, `answered ${rebind}`);
  const own = await b.newPage();
  const bad = [];
  own.on('response', (r) => r.url().includes('/api/') && r.status() === 403 && bad.push(r.url()));
  await own.goto(m.url);
  await wait(2500);
  check('The app itself is still let in', bad.length === 0 && (await own.evaluate(() => fetch('/api/data').then((r) => r.status))) === 200, bad.join(' '));
  site.close();
  await page.close();
  await own.close();
}

/* 5: the Mac and an iPad, both real, with a stand-in for the Azure backend: one from before Dec 29 2026 that only takes the
   whole library, and (`port` 7) today's own code (azure/functions/src/data.ts) with its storage in memory */
async function today() {
  const out = join(root, 'backend.mjs');
  await createRequire(join(APP, 'package.json'))('esbuild').build({ entryPoints: [join(APP, 'azure/functions/src/data.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out });
  const logic = await import(pathToFileURL(out).href);
  const all = new Map();
  const blobs = {
    props: async (n) => all.get(n) ?? null,
    get: async (n) => all.get(n)?.bytes ?? null,
    put: async (n, bytes, rev, was) => (was === null ? !all.has(n) : was === undefined || all.get(n)?.etag === was) && !!all.set(n, { bytes, rev, size: bytes.length, etag: String(Math.random()) }),
    del: async (n) => void all.delete(n),
  };
  return (path, q, req, body) => (path === '/api/data/rev' ? logic.getRev(blobs) : req.method === 'GET' ? logic.getData(blobs, Number(q.get('since')) || 0, true) : logic.putData(blobs, body, q.get('gz') === '1', true));
}
async function devices(b, port = 3) {
  const backend = port === 7 ? await today() : null;
  const with_ = backend ? ' with today’s backend' : '';
  let sent = 0;
  const TOKEN = 't'.repeat(40);
  const cloud = { rev: 0, data: null, files: new Map() };
  const server = createServer(async (req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    const parts = [];
    for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts);
    const send = (s, j) => res.writeHead(s, { ...cors, 'Content-Type': 'application/json' }).end(j === undefined ? undefined : JSON.stringify(j));
    const path = req.url.split('?')[0];
    if (backend && path.startsWith('/api/data')) {
      const r = await backend(path, new URL(req.url, 'http://x').searchParams, req, body);
      sent += body.length;
      return res.writeHead(r.status, { ...cors, 'Content-Type': 'application/json', ...(r.gzip ? { 'Content-Encoding': 'gzip' } : {}) }).end(r.body);
    }
    if (path === '/api/data/rev') return send(200, { rev: cloud.rev });
    if (path === '/api/data' && req.method === 'GET') return cloud.data ? send(200, cloud.data) : send(204);
    if (path === '/api/data') {
      const { baseRev, data } = JSON.parse(body.toString());
      if (cloud.data && baseRev !== undefined && cloud.rev > baseRev) return send(409, cloud.data);
      cloud.data = { ...data, rev: ++cloud.rev };
      return send(200, { rev: cloud.rev });
    }
    const id = path.split('/').pop();
    if (req.method === 'PUT') return cloud.files.set(id, body), send(200, { ok: true });
    return cloud.files.has(id) ? res.writeHead(200, cors).end(cloud.files.get(id)) : send(404, {});
  }).listen(P + 10 + port);
  const conf = { url: `http://localhost:${P + 10 + port}`, token: TOKEN, enabled: true };
  const m = await mac(`devices${port}`, P + port, conf);
  await m.post('/api/sync/config', { crossDevice: true });
  await m.post('/api/sync/now');
  const p = spawn(join(APP, 'node_modules/.bin/vite'), ['--port', String(P + port + 1), '--strictPort'], { cwd: APP, env: { ...process.env, VITE_NATIVE: '1', HOME: join(root, `pad${port}`) }, stdio: 'ignore' });
  kids.push(p);
  const padUrl = `http://localhost:${P + port + 1}`;
  await until(async () => (await fetch(padUrl)).ok, 40000);
  const pad = await b.newPage({ viewport: { width: 1100, height: 800 } });
  await pad.goto(padUrl, { timeout: 60000 });
  await wait(2500);
  const api = (path, body, method = 'POST') => pad.evaluate(([u, x, k]) => fetch(u, k === 'GET' ? undefined : { method: k, body: JSON.stringify(x) }).then((r) => (r.status === 204 ? null : r.json())), [path, body, method]);
  const joined = await api('/api/sync/config', { code: 'mystudy1:' + Buffer.from(JSON.stringify({ url: `http://cloud.test:${P + 10 + port}`, token: TOKEN })).toString('base64') });
  await until(async () => (await api('/api/data', null, 'GET'))?.cards?.length === 1) || console.log('      the iPad did not get the library', JSON.stringify(joined), JSON.stringify(await api('/api/sync/now', {})));
  // offline on both sides: the cloud answers nobody until both have changed something
  const pull = async () => {
    for (let i = 0; i < 3; i++) {
      await m.post('/api/sync/now');
      await api('/api/sync/now', {});
    }
  };
  await pull();
  await api('/api/sync/config', { enabled: false });
  await m.post('/api/sync/config', { enabled: false });
  await m.change((d) => {
    d.cards[0].back = 'Edited on the Mac';
    Object.assign(d.items[0], { content: 'First line, from the Mac.\n\nSecond line.', updatedAt: T + 1000 });
  });
  const x = await api('/api/data', null, 'GET');
  Object.assign(x.cards[0].srs, { due: T, reps: 1, interval: 3, last: T + 5000 });
  Object.assign(x.items[0], { content: 'First line.\n\nSecond line, from the iPad.', updatedAt: T + 2000 });
  await api('/api/data', { baseRev: x.rev, data: x }, 'PUT');
  await m.post('/api/sync/config', { enabled: true });
  await m.post('/api/sync/now');
  await api('/api/sync/config', { enabled: true });
  await pull();
  const [a, c] = [await m.get(), await api('/api/data', null, 'GET')];
  for (const [who, d] of [['Mac', a], ['iPad', c]]) {
    check(`A card edited on the Mac and reviewed on the iPad keeps both (seen on the ${who}${with_})`, d.cards[0].back === 'Edited on the Mac' && d.cards[0].srs.last === T + 5000, `answer “${d.cards[0].back}”, review ${d.cards[0].srs.last ? 'kept' : 'lost'}`);
    check(`A note edited in two places keeps both (seen on the ${who}${with_})`, text(d) === 'First line, from the Mac.\n\nSecond line, from the iPad.', JSON.stringify(text(d)));
  }
  if (backend) {
    // a word more on the Mac: only the word travels
    sent = 0;
    const size = JSON.stringify(await m.get()).length;
    await m.change((d) => Object.assign(d.items[0], { content: d.items[0].content + ' And one more word.', updatedAt: T + 9000 }));
    await pull();
    check('A changed note reaches the iPad, and only the change is sent', text(await api('/api/data', null, 'GET')).endsWith('And one more word.') && sent < 500, `${sent} of ${size} bytes`);
  }
  server.close();
  await pad.close();
}

/* 6: the Mac app itself, quit right after the last letter */
async function electron() {
  const home = join(root, 'electron');
  const dir = join(home, 'Library', 'Application Support', 'MyStudy', 'data');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'study-data.json');
  writeFileSync(file, JSON.stringify(library()));
  const go = () => _electron.launch({ executablePath: require(join(APP, 'node_modules/electron')), args: [APP, '--no-sandbox'], cwd: APP, env: { ...process.env, HOME: home, MYSTUDY_DATA_DIR: dir, MYSTUDY_PORT: String(P + 5) } });
  for (const [how, end] of [['quit', ({ app }) => app.quit()], ['its window closed', ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()]]) {
    writeFileSync(file, JSON.stringify(library()));
    const a = await go();
    const w = await a.firstWindow();
    await w.waitForTimeout(3000);
    await open(w);
    const gone = new Promise((r) => a.process().once('exit', r));
    await w.keyboard.type(' LASTWORDS');
    const t = Date.now();
    await a.evaluate(end).catch(() => null);
    const closed = await Promise.race([gone.then(() => true), wait(8000).then(() => false)]);
    const got = text(JSON.parse(readFileSync(file, 'utf8')));
    check(`The Mac app is ${how} right after typing: the words are in the file`, got.includes('LASTWORDS') && closed, `${JSON.stringify(got)}${closed ? '' : ', still running'}`);
    if (closed) console.log(`      closed after ${Date.now() - t} ms`);
    else a.process().kill('SIGKILL');
  }
}

let failed = 0;
try {
  const b = await chromium.launch({ args: ['--host-resolver-rules=MAP cloud.test 127.0.0.1'] });
  const all = [['typing', typing], ['damaged', damaged], ['websites', websites], ['devices', devices], ...(existsSync(join(APP, 'azure/functions/src/data.ts')) ? [['changes', (b) => devices(b, 7)]] : []), ...(ELECTRON ? [['electron', electron]] : [])];
  const only = process.env.ONLY?.split(',');
  await Promise.all(all.filter(([n]) => !only || only.includes(n)).map(([n, f]) => f(b).catch((e) => check(`${n}: ran to the end`, false, e.message.split('\n').slice(0, 4).join(' ')))));
  await b.close();
  failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} of ${results.length} passed`);
} finally {
  for (const k of kids) k.kill();
  await wait(300);
  rmSync(root, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
