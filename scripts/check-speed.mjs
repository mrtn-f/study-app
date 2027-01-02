/*
 * Checks that the Library, its tabs and typing stay fluent with a big library (made up here in a temporary folder, never
 * yours), and that what is kept in the back comes forward as it should: npx vite build, then
 *
 *   node scripts/check-speed.mjs [folder for screenshots]
 *
 * The times are far above what they should be (see `limit`): they catch a change that makes the browser lay out or restyle a
 * whole document again, not a slow computer. Takes about 40 s. Needs Playwright (`npm i --no-save playwright`).
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] ? resolve(process.argv[2]) : '';
if (out) mkdirSync(out, { recursive: true });
const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'mystudy-speed-'));
const PORT = 4186;
const url = `http://localhost:${PORT}`;

/* ---- a library of the size a term leaves behind */
const WORDS = 'the transition matrix of a Markov chain has one stationary distribution whenever every state can be reached from every other state and the chain is aperiodic so that the walk forgets where it began'.split(' ');
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const w = (n) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ');
const lecture = (sections) =>
  Array.from({ length: sections }, (_, i) => {
    const points = Array.from({ length: 5 }, (_, k) => `- **${w(2)}** ${w(14)} $\\lambda_{${k}} \\le 1$`).join('\n');
    return `## ${i + 1}. ${w(4)}\n\n${w(60)} $P_{ij} = \\frac{a_{ij}}{\\sum_k a_{ik}}$ and ==mark ${i} ${w(4)}== ${w(20)}.\n\n${points}\n\n$$\n\\pi_j = \\sum_{i} \\pi_i P_{ij}\n$$\n\n${w(70)}\n\n| a | b |\n|---|---|\n|${w(3)}|$x^2$|\n`;
  }).join('\n');
const now = Date.now();
const items = Array.from({ length: 110 }, (_, i) => {
  const content = lecture(i < 6 ? 45 : 4);
  const comments = i < 6 ? [...content.matchAll(/==(.+?)==/g)].slice(0, 12).map((m, k) => ({ id: `c${i}-${k}`, quote: m[1], text: w(k % 3 ? 8 : 60), createdAt: now })) : [];
  return { id: `i${i}`, kind: 'note', title: `Lecture ${i}`, folderId: `f${i % 20}`, createdAt: now, updatedAt: now - i * 1e6, lastOpenedAt: now - i * 1e6, content, comments };
});
const cards = Array.from({ length: 6000 }, (_, c) => ({ id: `k${c}`, deckId: `d${c % 20}`, type: 'basic', front: w(6), back: w(12), createdAt: now, srs: { due: now + ((c % 9) - 4) * 1e8, interval: 5, ease: 2.5, reps: 1, lapses: 0 } }));
writeFileSync(
  join(dir, 'study-data.json'),
  JSON.stringify({
    rev: 1,
    settings: { design: 'bold', theme: 'espresso', ui: {}, newPerDay: 10 },
    folders: Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, name: `Folder ${i}`, parentId: null, color: '#8fb8ff', createdAt: now })),
    items,
    decks: Array.from({ length: 20 }, (_, i) => ({ id: `d${i}`, title: `Set ${i}`, color: '#8fb8ff', createdAt: now, updatedAt: now, folderId: null })),
    deckGroups: [], quizSets: [], cards, reviews: [], quizzes: [], bin: [],
  }),
);

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { cwd: root, env: { ...process.env, MYSTUDY_DATA_DIR: dir }, detached: true, stdio: 'ignore' });
const end = (code) => {
  try {
    process.kill(-server.pid);
  } catch {
    /* gone already */
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(code);
};
setTimeout(() => (console.log('FAIL  took longer than 2 minutes'), end(1)), 120_000).unref();

let failed = 0;
const check = (what, ok, saw = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${saw === '' ? '' : `  (${saw})`}`);
};

async function run() {
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(url);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => check(`no error on the page: ${e.message}`, false));
  await page.addInitScript(() => {
    if (localStorage.getItem('mystudy/workspace')) return;
    const tabs = ['i0', 'i1', 'i2', 'i3', 'i20'].map((ref) => ({ id: `t-${ref}`, kind: 'item', ref }));
    localStorage.setItem('mystudy/workspace', JSON.stringify({ root: { type: 'group', id: 'g', tabs, active: 't-i0' }, floats: [], focus: 'g' }));
    sessionStorage.setItem('mystudy/page', 'start');
  });
  await page.goto(url);
  await page.waitForTimeout(1500);

  const go = (name) => page.evaluate((n) => [...document.querySelectorAll('button')].find((b) => new RegExp(`^${n}\\b`).test((b.getAttribute('aria-label') || b.textContent || '').trim())).click(), name);
  const tab = (ref) => page.evaluate((r) => [...document.querySelectorAll('.wm-tab')].find((t) => t.title === `Lecture ${r.slice(1)}`).click(), ref);
  /** from the click to the next picture, ms */
  const timed = async (what, limit, act) => {
    await page.evaluate(() => {
      window.took = null;
      const on = () => {
        const t = performance.now();
        requestAnimationFrame(() => setTimeout(() => (window.took = performance.now() - t)));
      };
      window.addEventListener('click', on, { capture: true, once: true });
    });
    await act();
    await page.waitForFunction(() => window.took !== null);
    const ms = Math.round(await page.evaluate(() => window.took));
    check(what, ms < limit, `${ms} ms, limit ${limit}`);
    await page.waitForTimeout(700);
  };
  const shown = () => page.evaluate(() => document.querySelector('.wm-content:not([hidden])')?.dataset.ref);
  const scroll = (to) => page.evaluate((y) => { const p = document.querySelector('.wm-content:not([hidden]) .note-read'); if (y !== undefined) p.scrollTop = y; return Math.round(p.scrollTop); }, to);

  await timed('the Library opens', 4000, () => go('Library'));
  check('only the document in front was built', (await page.evaluate(() => document.querySelectorAll('.rt').length)) === 1);
  const look = () =>
    page.evaluate(() => {
      const c = document.querySelector('.wm-content:not([hidden])');
      const at = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); };
      return JSON.stringify([...c.querySelectorAll('.cm-block, .rt > *, .note-outline')].map(at));
    });
  await page.waitForTimeout(800);
  await scroll(3000);
  await page.waitForTimeout(400);
  const before = await look();
  check('long comments are cut to five lines', (await page.evaluate(() => [...document.querySelectorAll('.cm-block')].filter((b) => /more/.test(b.textContent)).length)) >= 4);
  if (out) await page.screenshot({ path: join(out, 'lecture.png') });
  await timed('another lecture opens', 4000, () => tab('i1'));
  await timed('back to the first tab', 400, () => tab('i0'));
  check('it is where it was left', (await scroll()) === 3000, await scroll());
  check('text and comments stand where they stood', (await look()) === before);
  await timed('the other tab again', 400, () => tab('i1'));
  await tab('i0');
  await timed('Home', 400, () => go('Home'));
  check('the Library is not on screen', await page.evaluate(() => document.querySelector('.rt')?.checkVisibility() === false));
  await timed('back to the Library', 400, () => go('Library'));
  check('still where it was left', (await scroll()) === 3000 && (await look()) === before);

  /* typing */
  const caret = (n) =>
    page.evaluate((k) => {
      const c = document.querySelector('.wm-content:not([hidden])');
      const p = c.querySelectorAll('.rt > p')[k];
      p.scrollIntoView({ block: 'center' });
      c.querySelector('.rt').focus();
      const r = document.createRange();
      r.selectNodeContents(p);
      r.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }, n);
  await caret(20);
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    window.long = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.long += e.duration))).observe({ type: 'longtask' });
  });
  for (const ch of 'Words typed into a big lecture with four more open') {
    await page.keyboard.type(ch);
    await page.waitForTimeout(ch === ' ' ? 300 : 50);
  }
  await page.waitForTimeout(800);
  const long = Math.round(await page.evaluate(() => window.long));
  check('typing never holds the page up', long < 1000, `${long} ms of long tasks in 50 letters, limit 1000`);

  /* what was typed is saved also when the page is left at once, and is there on the way back */
  await page.keyboard.type(' LASTWORD');
  await go('Home');
  await page.waitForTimeout(1500);
  const api = async () => (await fetch(`${url}/api/data`)).json();
  let d = await api();
  check('words typed right before leaving are saved', d.items.find((i) => i.id === 'i0').content.includes('LASTWORD'));

  /* someone else changes one document and deletes another while the Library is in the back */
  d.items = d.items.filter((i) => i.id !== 'i3').map((i) => (i.id === 'i0' ? { ...i, content: i.content.replace('LASTWORD', 'OUTSIDE') } : i.id === 'i1' ? { ...i, title: 'Lecture 1', content: `FIRSTLINE\n\n${i.content}` } : i));
  const put = await fetch(`${url}/api/data`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseRev: d.rev, data: d }) });
  check('(the change from outside was taken)', put.ok, put.status);
  await page.waitForTimeout(3500);
  await go('Library');
  await page.waitForTimeout(800);
  const text = () => page.evaluate(() => document.querySelector('.wm-content:not([hidden]) .rt').textContent);
  check('the document in front shows the change', (await shown()) === 'i0' && (await text()).includes('OUTSIDE'));
  check('the tab of the deleted one is gone', (await page.evaluate(() => [...document.querySelectorAll('.wm-tab')].map((t) => t.title).join())) === 'Lecture 0,Lecture 1,Lecture 2,Lecture 20');
  await tab('i1');
  await page.waitForTimeout(600);
  check('a tab in the back shows its change when it comes forward', (await text()).startsWith('FIRSTLINE'));
  d = await api();
  check('nothing in the back overwrote it', d.items.find((i) => i.id === 'i1').content.startsWith('FIRSTLINE') && d.items.find((i) => i.id === 'i0').content.includes('OUTSIDE'));

  /* a window resized meanwhile */
  await tab('i0');
  await go('Home');
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.waitForTimeout(400);
  await go('Library');
  await page.waitForTimeout(800);
  check('a new window size counts for what was in the back', await page.evaluate(() => { const r = document.querySelector('.wm-content:not([hidden]) .rt').getBoundingClientRect(); return r.width > 300 && r.right <= innerWidth; }));
  await page.setViewportSize({ width: 1440, height: 900 });

  /* closing: the next one comes forward */
  await tab('i1');
  await page.waitForTimeout(600);
  await tab('i0');
  await page.waitForTimeout(600);
  await timed('closing a tab', 4000, () => page.evaluate(() => document.querySelector('.wm-tab.on .wm-tab-x').click()));
  check('another one is in front', !!(await shown()) && (await shown()) !== 'i0', await shown());
  await browser.close();
}
run().then(
  () => (console.log(failed ? `\n${failed} failed` : '\nAll fine'), end(failed ? 1 : 0)),
  (e) => (console.log('FAIL ', e), end(1)),
);
