/*
 * Checks own start screens in the running app (sample data, never your library): npm run build:demo, then
 *
 *   node scripts/check-home.mjs [folder for screenshots]
 *
 * The main ones: switching between arranging and the normal page moves and resizes nothing inside any widget, and
 * "Your term", today's plan and what is due stand exactly where the fixed page has them.
 * Needs Playwright (`npm i --no-save playwright && npx playwright install chromium`).
 */
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] ? resolve(process.argv[2]) : '';
if (out) mkdirSync(out, { recursive: true });
const dir = resolve(import.meta.dirname, '../dist-demo');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = createServer((q, r) => {
  const p = join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(dir) || !existsSync(p) || !statSync(p).isFile()) return void r.writeHead(404).end();
  r.setHeader('content-type', mime[extname(p)] ?? 'application/octet-stream');
  createReadStream(p).pipe(r);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
let failed = 0;
const check = (what, ok, saw = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && saw ? `  (${typeof saw === 'string' ? saw : JSON.stringify(saw)})` : ''}`);
};

/** where everything inside the widgets is, and how it looks */
const inside = () =>
  Object.fromEntries(
    [...document.querySelectorAll('.hg .hw')].map((w) => {
      const at = w.getBoundingClientRect();
      const r2 = (n) => Math.round(n * 2) / 2;
      const parts = [...w.querySelectorAll('.hw-in, .hw-in *')].filter((e) => e.getClientRects().length).map((e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        return [e.tagName, r2(r.left - at.left), r2(r.top - at.top), r2(r.width), r2(r.height), s.fontSize, s.color, s.opacity].join(' ');
      });
      return [`${w.dataset.t} ${w.dataset.w}`, [r2(w.offsetLeft), r2(w.offsetTop), ...parts]];
    }),
  );
const boxes = () => [...document.querySelectorAll('.hg .hw')].map((w) => ({ id: w.dataset.w, t: w.dataset.t, l: w.offsetLeft, t2: w.offsetTop, w: w.offsetWidth, h: w.offsetHeight }));
const clash = (a) => a.some((x, i) => a.some((y, j) => i < j && x.l < y.l + y.w - 1 && y.l < x.l + x.w - 1 && x.t2 < y.t2 + y.h - 1 && y.t2 < x.t2 + x.h - 1));

async function open(width, height, more = {}) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  page.setDefaultTimeout(6000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // "5 min ago" must not become "6 min ago" between two looks; the focus timer needs a clock that runs
  if (!more.clock) await page.clock.setFixedTime(new Date());
  await page.goto(url);
  await page.waitForSelector('.start.hm');
  await page.waitForTimeout(700);
  return page;
}
const shot = (page, name) => out && page.screenshot({ path: join(out, `${name}.png`) });
const still = (page) => page.waitForTimeout(450);
const press = (page, name) => page.getByRole('button', { name, exact: true }).first().click();
const preset = async (page, name) => {
  await page.getByRole('tab', { name: 'Start from a layout' }).click();
  await page.locator('.ht-pre', { hasText: name }).click();
  await still(page);
};
async function same(page, what) {
  // what is under the pointer lifts a little on the normal page
  await page.mouse.move(1, 1);
  await still(page);
  // pages that are drawn for the first time fade in
  await page.waitForFunction(() => [...document.querySelectorAll('.hg canvas')].every((c) => getComputedStyle(c).opacity === '1'));
  await still(page);
  const arranging = await page.evaluate(inside);
  await page.locator('.hm-tray').getByRole('button', { name: 'Done' }).click();
  await page.waitForSelector('.hm-tray', { state: 'detached' });
  await page.mouse.move(1, 1);
  await still(page);
  const normal = await page.evaluate(inside);
  await press(page, 'Customize');
  await page.waitForSelector('.hm-tray');
  await page.mouse.move(1, 1);
  await still(page);
  const again = await page.evaluate(inside);
  const off = Object.keys(normal).filter((k) => JSON.stringify(normal[k]) !== JSON.stringify(arranging[k]) || JSON.stringify(normal[k]) !== JSON.stringify(again[k]));
  const first = off[0] && normal[off[0]].map((v, i) => [v, arranging[off[0]][i], again[off[0]][i]]).filter(([a, b, c]) => a !== b || a !== c).slice(0, 2);
  check(`${what}: ${Object.keys(normal).length} widgets look the same while arranging`, Object.keys(normal).length > 0 && !off.length, [off, first]);
}

/** every element of the fixed page's parts, or of the widgets in their place, as it stands on the screen */
const parts = () => {
  const page = document.querySelector('.hm-in').getBoundingClientRect();
  const r2 = (n) => Math.round(n * 2) / 2;
  return Object.fromEntries([...document.querySelectorAll('.start [data-part]')].map((p) => [p.dataset.part, [...p.querySelectorAll(':is(h1, h2, button, b, span, li, i, .tm-row, .tm-track, .pj-step, .tm-line)')].filter((e) => e.getClientRects().length).map((e) => {
    const r = e.getBoundingClientRect();
    return [e.textContent.slice(0, 24), r2(r.left - page.left), r2(r.top - page.top), r2(r.width), r2(r.height), getComputedStyle(e).fontSize].join(' | ');
  })]));
};
/** the other fixed pages: previews and rows keep their size */
async function others(name, title) {
  const page = await open(1440, 900);
  await page.keyboard.press('ControlOrMeta+k');
  await page.waitForTimeout(300);
  await page.keyboard.type(`Home: ${title}`);
  await page.waitForTimeout(500);
  if (out) await page.screenshot({ path: join(out, `k-${name}.png`) });
  await page.keyboard.press('Enter');
  await page.waitForSelector(`.hm-${name}`);
  await page.mouse.move(1, 1);
  await still(page);
  const sizes = () => page.evaluate(() => ['.hm-pages .hm-sheet', '.ex-line', '.hm-mark b', '.hm-row'].map((s) => [...document.querySelectorAll(`.start ${s}`)].slice(0, 2).map((e) => [s, s === '.hm-row' ? '' : Math.round(e.getBoundingClientRect().left), s === '.hm-row' ? '' : Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)].join(' '))));
  const before = await sizes();
  await press(page, 'Customize');
  await still(page);
  const during = await sizes();
  check(`${title}: exams, previews and rows keep their size when arranging starts`, JSON.stringify(before) === JSON.stringify(during), [before, during]);
  await shot(page, `mac-${name}-arranging`);
  await page.context().close();
}
/** fixed page → arranging → Done without a change, twice, and then for good with an own screen */
async function fixed(name, width, height) {
  const page = await open(width, height);
  const done = () => page.locator('.hm-tray').getByRole('button', { name: 'Done' }).click();
  const at = async () => (await page.mouse.move(1, 1), await still(page), page.evaluate(parts));
  const before = await at();
  await press(page, 'Customize');
  const during = await at();
  await done();
  const after = await at();
  check(`${name}: Done without a change keeps the fixed page`, (await page.locator('.hg').count()) === 0 && JSON.stringify(after) === JSON.stringify(before));
  await press(page, 'Customize');
  await page.locator('.hw[data-t=plan] .hw-more').click();
  await page.getByRole('radio', { name: 'Box' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await done();
  const own = await at();
  // half a pixel is only the rounding of a column's width
  const near = (x, y) => x === y || (!!y && x.split(' | ').every((v, i) => v === y.split(' | ')[i] || Math.abs(v - y.split(' | ')[i]) <= 0.5));
  const differs = (a, b, t) => (a[t] ?? ['none']).map((v, i) => [v, b[t]?.[i]]).filter(([x, y]) => !near(x, y));
  // on a narrow page the parts stand below each other in steps of a row
  const exact = width > 1000 ? ['term', 'plan', 'due'] : ['term'];
  for (const t of exact) {
    check(`${name}: ${t} stays where it is when arranging starts (${before[t]?.length} elements)`, before[t]?.length > 5 && !differs(before, during, t).length, differs(before, during, t).slice(0, 3));
    check(`${name}: ${t} and after Done on an own screen`, !differs(before, own, t).length, differs(before, own, t).slice(0, 3));
  }
  await page.context().close();
}

/* every layout and every widget, on three widths */
async function looks(name, width, height) {
  const page = await open(width, height);
  await press(page, 'Customize');
  for (const p of ['Mix', 'Panels', 'Big number', 'Day line', 'Your term']) {
    await preset(page, p);
    await same(page, `${name}, ${p}`);
    if (p === 'Mix') await shot(page, `${name}-arranging`);
  }
  await preset(page, 'Empty');
  await page.getByRole('tab', { name: 'All' }).click();
  for (const t of await page.$$eval('.ht-add', (x) => x.map((e) => e.dataset.add))) await page.locator(`[data-add=${t}]`).click();
  await same(page, `${name}, every widget`);
  const all = await page.evaluate(boxes);
  check(`${name}: all 23 widgets, none over another`, all.length === 23 && !clash(all), all.length);
  check(`${name}: the page doesn't scroll sideways`, await page.evaluate(() => document.querySelector('.start').scrollWidth <= document.querySelector('.start').clientWidth));
  check(`${name}: no errors`, !page.errors.length, page.errors);
  if (out) {
    await page.locator('.hm-tray').getByRole('button', { name: 'Done' }).click();
    await page.setViewportSize({ width, height: 2600 });
    await still(page);
    await shot(page, `${name}-every-widget`);
  }
  await page.context().close();
}

/* arranging with the mouse, profiles, undo */
async function hands() {
  const page = await open(1440, 900);
  const drag = async (from, dx, dy, steps = 14) => {
    const r = await from.boundingBox();
    const at = [r.x + Math.min(r.width / 2, 90), r.y + Math.min(r.height / 2, 24)];
    await page.mouse.move(...at);
    await page.mouse.down();
    await page.mouse.move(at[0] + dx, at[1] + dy, { steps });
    await page.waitForTimeout(120);
    await page.mouse.up();
    await still(page);
  };
  const box = async (t) => (await page.evaluate(boxes)).find((b) => b.t === t);
  check('no switch and no Import on the page itself', (await page.locator('.hg-tabs').count()) === 0 && (await page.locator('.hm-head').getByRole('button', { name: 'Import' }).count()) === 0);
  await press(page, 'Customize');
  check('Customize starts from the page on show', (await page.evaluate(boxes)).map((b) => b.t).sort().join() === 'due,plan,term');
  await page.locator('.hm-tray').getByRole('button', { name: 'Cancel' }).click();
  check('Cancel leaves everything as it was', (await page.locator('.hg').count()) === 0 && (await page.locator('.hg-tabs').count()) === 0);

  await press(page, 'Customize');
  await preset(page, 'Panels');
  const before = await box('notes');
  await page.locator('.start').evaluate((e) => (e.scrollTop = 400));
  await drag(page.locator('.hw[data-t=notes]'), -460, 0);
  const moved = await box('notes');
  check('a widget can be dragged', moved.l < before.l, [before, moved]);
  check('the others make room', !clash(await page.evaluate(boxes)));
  await page.locator('.start').evaluate((e) => (e.scrollTop = 9999));
  await still(page);
  const r = await page.locator('.hw[data-t=cards] .hw-size').boundingBox();
  const size0 = await box('cards');
  await page.mouse.move(r.x + 18, r.y + 18);
  await page.mouse.down();
  await page.mouse.move(r.x + 240, r.y + 18, { steps: 12 });
  await page.mouse.up();
  await still(page);
  check('a widget can be resized at its corner', (await box('cards')).w > size0.w + 90 && !clash(await page.evaluate(boxes)), [size0, await box('cards')]);
  await press(page, 'Undo');
  await still(page);
  check('Undo takes one step back', (await box('cards')).w === size0.w);
  await page.getByRole('tab', { name: 'All' }).click();
  const n = (await page.evaluate(boxes)).length;
  await drag(page.locator('[data-add=number]'), 300, -380, 20);
  check('a widget can be dragged in from the bar', (await page.evaluate(boxes)).length === n + 1 && !clash(await page.evaluate(boxes)), await page.evaluate(boxes));
  await drag(page.locator('[data-add=notes]'), 60, 20);
  check('let go over the bar, nothing is added', (await page.evaluate(boxes)).length === n + 1, (await page.evaluate(boxes)).length);
  await page.locator('.hw[data-t=number] .hw-more').click();
  await page.getByRole('radio', { name: 'Card' }).click();
  await page.keyboard.press('Escape');
  check('the look can be changed', await page.locator('.hw[data-t=number]').evaluate((e) => e.classList.contains('card')));
  await page.locator('.hw[data-t=number]').focus();
  await page.keyboard.press('Delete');
  await still(page);
  check('Delete takes a widget off', !(await box('number')));
  await page.getByLabel('Name of this start screen').fill('Exams');
  await page.locator('.hm-tray').getByRole('button', { name: 'Done' }).click();
  await press(page, 'Customize');
  check('the screen is saved under its name', (await page.locator('.hg-tabs [aria-checked=true]').textContent()) === 'Exams');

  for (let i = 2; i <= 5; i++) await press(page, 'New start screen');
  check('five own screens beside the fixed one, then no more', (await page.locator('.hg-tabs [role=radio]').count()) === 6 && (await page.getByRole('button', { name: 'New start screen' }).count()) === 0);
  await page.locator('.hg-tabs [role=radio]', { hasText: 'Exams' }).click();
  check('one click switches', !!(await box('exams')) && !(await box('term')));
  await shot(page, 'mac-five-screens');
  await page.locator('.hg-tabs [role=radio]', { hasText: 'Your term' }).click();
  check('and back to the fixed page', (await page.locator('.hg-tabs [aria-checked=true]').textContent()) === 'Your term' && (await page.evaluate(boxes)).map((b) => b.t).sort().join() === 'due,plan,term');
  await page.locator('.hw[data-t=due]').focus();
  await page.keyboard.press('Delete');
  await still(page);
  check('with five it can be looked at, not changed', !!(await box('due')) && (await page.locator('.hg-tabs [role=radio]').count()) === 6);
  await page.locator('.hg-tabs [role=radio]', { hasText: 'Exams' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await still(page);
  check('deleting a screen asks, then removes it', (await page.locator('.hg-tabs [role=radio]').count()) === 5 && !(await page.locator('.hg-tabs').textContent()).includes('Exams'));
  check('mouse: no errors', !page.errors.length, page.errors);
  await page.context().close();
}

/* the widgets that do something */
async function tools() {
  const page = await open(1440, 1300, { clock: true });
  await press(page, 'Customize');
  await preset(page, 'Empty');
  await page.getByRole('tab', { name: 'All' }).click();
  for (const t of ['card', 'quick', 'focus', 'words', 'notes', 'folder', 'streak']) await page.locator(`[data-add=${t}]`).click();
  await page.locator('.hw[data-t=words] .hw-more').click();
  await page.getByLabel('Words', { exact: true }).fill('Exams in six weeks');
  await page.keyboard.press('Enter');
  await page.locator('.hm-tray').getByRole('button', { name: 'Done' }).click();
  check('own words', (await page.locator('.hw-words').textContent()) === 'Exams in six weeks');
  const due = async () => parseInt(await page.locator('.hw[data-t=card] header .hm-m').textContent());
  const n = await due();
  const face = await page.locator('.hw-flip').textContent();
  await page.locator('.hw-flip').click();
  check('the card turns', (await page.locator('.hw-flip').textContent()) !== face);
  await press(page, 'Knew it');
  check('a rated card leaves the queue', (await due()) < n, [n, await due()]);
  await page.locator('.hw[data-t=card]').getByRole('button', { name: 'Undo' }).click();
  check('and Undo brings it back', (await due()) === n && (await page.locator('.hw-flip').textContent()) === face);
  await page.getByRole('textbox', { name: 'Quick note' }).fill('Ask about proof 4.5\nand the last sheet');
  await page.keyboard.press('ControlOrMeta+Enter');
  check('a quick note is saved in Notes', (await page.getByRole('textbox', { name: 'Quick note' }).inputValue()) === '');
  await page.locator('.hw[data-t=notes]').click({ button: 'right', position: { x: 60, y: 20 } });
  await page.getByRole('radio', { name: 'Recent' }).click();
  await page.keyboard.press('Escape');
  await still(page);
  check('and leads the recent notes', (await page.locator('.hw[data-t=notes] .hm-row').first().textContent()).startsWith('Ask about proof 4.5'));
  await page.locator('.hw-focus').getByRole('button', { name: 'Focus' }).click();
  await page.waitForTimeout(1200);
  check('the focus timer runs', /^24:5\d$/.test(await page.locator('.hw-focus > b').textContent()), await page.locator('.hw-focus > b').textContent());
  await page.locator('.hw-focus').getByRole('button', { name: 'Pause' }).click();
  check('and can be paused', await page.locator('.hw-focus').getByRole('button', { name: 'Resume' }).isVisible());
  await shot(page, 'mac-tools');
  check('widgets: no errors', !page.errors.length, page.errors);
  await page.context().close();
}

await Promise.all([looks('mac', 1440, 900), looks('ipad', 834, 1112), looks('phone', 390, 844), fixed('mac', 1440, 900), fixed('small window', 1120, 760), fixed('wide', 1900, 1100), fixed('ipad', 834, 1112), fixed('phone', 390, 844), others('panels', 'Panels'), others('timeline', 'Day line'), hands(), tools()].map((p) => p.catch((e) => check('a run stopped', false, e.message))));
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
