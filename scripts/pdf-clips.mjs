/*
 * Records the clips behind the "?" of the PDF view (src/components/pdf/Help.tsx) from the browser demo:
 *   npm run build:demo && node scripts/pdf-clips.mjs [highlight,link,…]   → src/assets/pdf-clips/<id>.webp
 * Needs Playwright (`npm i --no-save playwright`) and ffmpeg. Run it again after visible changes to the PDF view.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'src/assets/pdf-clips');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const W = 800, H = 500, FPS = 15;
const DATA = 'mystudy-demo/data-v6';
const only = process.argv[2]?.split(',');

const server = http.createServer((q, r) => {
  const f = path.join(root, 'dist-demo', q.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
  fs.readFile(f, (e, b) => (e ? r.writeHead(404).end() : r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(b)));
});
await new Promise((ok) => server.listen(0, ok));
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();

/** only the PDF view is in the picture, with a mouse pointer drawn in */
const LOOK = `
  .demo-bar, .view-toolbar, .ws-docs, .backup-nudge, .toasts, .cm-side { display: none !important; }
  .pdf-view { position: fixed !important; inset: 0; z-index: 40; background: var(--stage-bg, #1c1a18); }
  *:has(> .pdf-view), *:has(.pdf-view) { transform: none !important; filter: none !important; backdrop-filter: none !important; contain: none !important; will-change: auto !important; }
  #ptr { position: fixed; left: 0; top: 0; z-index: 99999; pointer-events: none; width: 26px; height: 26px; }
  #ptr svg { transition: transform .12s; transform-origin: 4px 3px; filter: drop-shadow(0 2px 3px #0008); }
  #ptr.down svg { transform: scale(.82); }
  #ptr::before { content: ''; position: absolute; left: -13px; top: -14px; width: 34px; height: 34px; border-radius: 50%; background: #f5a62366; opacity: 0; transform: scale(.4); transition: .16s; }
  #ptr.down::before { opacity: 1; transform: none; }
  body:has(.tool-link .pdf-body) #ptr.over svg { opacity: 0; }
`;
const pointer = () => {
  const p = document.createElement('div');
  p.id = 'ptr';
  p.innerHTML = '<svg width="24" height="26" viewBox="0 0 24 26"><path d="M4 3v17l4.6-4.2 3 6.8 3.3-1.4-3-6.7h6.3z" fill="#fff" stroke="#222" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  document.body.append(p);
  const at = (e) => {
    p.style.transform = `translate(${e.clientX - 4}px, ${e.clientY - 3}px)`;
    p.classList.toggle('over', !!document.elementFromPoint(e.clientX, e.clientY)?.closest('.pdf-scroll, .ws-scroll'));
  };
  addEventListener('pointermove', at, true);
  addEventListener('pointerdown', (e) => (at(e), p.classList.add('down')), true);
  addEventListener('pointerup', () => setTimeout(() => p.classList.remove('down'), 90), true);
};

/** `keep` = which sample cards stay, `marks` whether the sample highlights do */
async function scene(id, { keep = [], marks = false, ui = {}, start = [420, 400] }, play) {
  if (only && !only.includes(id)) return;
  const context = await browser.newContext({ viewport: { width: W, height: H } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(id, 'page error:', e.message));
  page.setDefaultTimeout(6000);
  const openPdf = async () => {
    await page.goto(url);
    await page.waitForTimeout(500);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(250);
    await page.keyboard.type('Photosynthesis reading');
    await page.waitForTimeout(350);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.pdf-page canvas');
  };
  // the demo stores its data with the first change (the PDF was opened); then the scene is set in it
  await openPdf();
  await page.waitForFunction((key) => localStorage.getItem(key), DATA);
  const data = await page.evaluate(
    ([key, keep, marks, ui]) => {
      const d = JSON.parse(localStorage.getItem(key));
      Object.assign(d.settings.ui, { 'pdf.tour': 'done', 'backup.remind': '0', 'pdf.wsSize': '0.44', 'comments.show': '0', ...ui });
      const i = d.items.find((x) => /Photosynthesis reading/.test(x.title));
      const names = (e) => keep.some((k) => (e.text ?? '').includes(k));
      i.excerpts = i.excerpts.filter(names).map((e, n) => ({ ...e, group: undefined, x: 40, y: 50 + n * 170 }));
      i.wsGroups = [];
      i.wsLinks = [];
      i.wsInk = [];
      i.wsDocs = [];
      i.comments = [];
      i.ink = {};
      i.page = 1;
      delete i.leftOff;
      if (!marks) i.marks = [];
      return JSON.stringify(d);
    },
    [DATA, keep, marks, ui],
  );
  await page.addInitScript(([key, data]) => {
    if (sessionStorage.getItem('scene')) return;
    sessionStorage.setItem('scene', '1');
    localStorage.setItem(key, data);
  }, [DATA, data]);
  await openPdf();
  if (!(await page.locator('.pdf-ws').count())) await page.locator('.ws-toggle').click();
  await page.addStyleTag({ content: LOOK });
  await page.evaluate(pointer);
  await page.waitForTimeout(900);
  // closer to the words, without the paper's margins
  for (let i = 0; i < 2; i++) await page.locator('[aria-label="Zoom in"]').dispatchEvent('click');
  await page.waitForTimeout(700);
  await page.locator('.pdf-scroll').evaluate((e) => e.scrollTo((e.scrollWidth - e.clientWidth) / 2, 26));
  await page.waitForTimeout(400);
  const h = hand(page, start);
  await page.mouse.move(...start);
  await page.waitForTimeout(200);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-'));
  const cdp = await context.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ t: f.metadata.timestamp, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId });
  });
  await cdp.send('Page.startScreencast', { format: 'png', maxWidth: W, maxHeight: H });
  await page.waitForTimeout(500);
  try {
    await play(page, h);
  } catch (e) {
    console.log(id, 'failed:', e.message.split('\n')[0]);
    process.exitCode = 1;
  }
  await page.waitForTimeout(1300);
  await cdp.send('Page.stopScreencast');
  await context.close();
  const end = Date.now() / 1000;
  const list = frames.map((f, i) => {
    fs.writeFileSync(path.join(dir, `${i}.png`), Buffer.from(f.data, 'base64'));
    return `file '${i}.png'\nduration ${Math.max(0.001, Math.min(3, (frames[i + 1]?.t ?? Math.min(end, f.t + 1.2)) - f.t)).toFixed(4)}`;
  });
  fs.writeFileSync(path.join(dir, 'list.txt'), `${list.join('\n')}\nfile '${frames.length - 1}.png'\n`);
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, `${id}.webp`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-i', path.join(dir, 'list.txt'), '-vf', `fps=${FPS}`, '-c:v', 'libwebp_anim', '-lossless', '1', '-quality', '60', '-compression_level', '4', '-loop', '0', file]);
  fs.rmSync(dir, { recursive: true });
  console.log(id, `${frames.length} frames, ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

/** a calm hand on the mouse */
function hand(page, at) {
  let [x, y] = at;
  const wait = (ms) => page.waitForTimeout(ms);
  const to = async (nx, ny, ms = 550) => {
    const x0 = x, y0 = y, t0 = Date.now();
    for (;;) {
      const t = Math.min(1, (Date.now() - t0) / ms), e = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      await page.mouse.move((x = x0 + (nx - x0) * e), (y = y0 + (ny - y0) * e));
      if (t === 1) return;
      await wait(12);
    }
  };
  const box = async (loc) => (await loc.first().boundingBox()) ?? Promise.reject(new Error(`not on screen: ${loc}`));
  return {
    wait, to, box,
    click: async (nx, ny, ms) => (await to(nx, ny, ms), await wait(120), await page.mouse.down(), await wait(90), await page.mouse.up(), await wait(250)),
    twice: async (nx, ny) => (await to(nx, ny), await wait(150), await page.mouse.down(), await wait(60), await page.mouse.up(), await wait(90), await page.mouse.down({ clickCount: 2 }), await wait(60), await page.mouse.up({ clickCount: 2 }), await wait(350)),
    drag: async (a, b, ms = 800) => (await to(...a), await wait(120), await page.mouse.down(), await wait(120), await to(...b, ms), await wait(150), await page.mouse.up(), await wait(300)),
    along: async (pts, ms) => {
      await to(...pts[0]);
      await wait(120);
      await page.mouse.down();
      for (const p of pts.slice(1)) await page.mouse.move((x = p[0]), (y = p[1])), await wait(ms / pts.length);
      await wait(120);
      await page.mouse.up();
      await wait(500);
    },
    words: async (text) => {
      // where some words of the page stand
      const r = await page.evaluate((q) => {
        for (const s of document.querySelectorAll('.textLayer span')) {
          const n = s.firstChild, i = n?.nodeType === 3 ? n.data.indexOf(q) : -1;
          if (i < 0) continue;
          const g = document.createRange();
          g.setStart(n, i);
          g.setEnd(n, i + q.length);
          const b = g.getBoundingClientRect();
          return [b.left, b.top + b.height / 2, b.right];
        }
        return null;
      }, text);
      if (!r) throw new Error(`words not found: ${text}`);
      return { a: [r[0] + 1, r[1]], b: [r[2] - 1, r[1]], mid: [(r[0] + r[2]) / 2, r[1]] };
    },
  };
}
const mid = (b) => [b.x + b.width / 2, b.y + b.height / 2];
const ring = (cx, cy, rx, ry, n = 60) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 6.35 - 2; return [cx + rx * Math.cos(a) + 3 * Math.sin(i / 5), cy + ry * Math.sin(a) + 3 * Math.cos(i / 6)]; });

await scene('highlight', {}, async (p, h) => {
  const w = await h.words('converted into glucose');
  await h.drag(w.a, w.b);
  await h.click(...mid(await h.box(p.locator('.excerpt-pop .dot').nth(1))));
  await h.wait(500);
  await h.click(...mid(await h.box(p.locator('.pdf-dock [aria-label="Highlighter"]'))));
  await h.click(...mid(await h.box(p.locator('.dk-colors .swatch').nth(0))));
  const v = await h.words('mostly in the cells');
  await h.drag(v.a, v.b);
});
await scene('excerpt', {}, async (p, h) => {
  const w = await h.words('The process has two stages');
  await h.drag(w.a, w.b);
  const b = await h.box(p.locator('.excerpt-pop .drag'));
  const s = await h.box(p.locator('.ws-scroll'));
  await h.drag(mid(b), [s.x + 190, s.y + 110], 900);
  await h.wait(600);
  await h.to(s.x + 200, s.y + 330);
});
await scene('note', {}, async (p, h) => {
  const s = await h.box(p.locator('.ws-scroll'));
  await h.twice(s.x + 70, s.y + 110);
  await p.keyboard.type('Ask in the seminar: why are leaves green?', { delay: 48 });
  await h.click(s.x + 220, s.y + 330);
});
await scene('link', { keep: ['proton gradient', 'Exam question'], marks: true }, async (p, h) => {
  const c = await h.box(p.locator('.ws-card').last());
  await h.twice(c.x + 90, c.y + 40);
  const m = await h.words('Their membranes');
  await h.to(c.x - 40, c.y - 30, 500);
  await h.to(m.mid[0], m.mid[1], 1000);
  await h.click(...m.mid);
  await h.wait(500);
  const d = await h.box(p.locator('.ws-card').last());
  await h.twice(d.x + 60, d.y + 30);
  const e = await h.box(p.locator('.ws-card').first());
  await h.click(e.x + 120, e.y + e.height - 30, 900);
});
await scene('cut', {}, async (p, h) => {
  await h.to(...mid(await h.box(p.locator('.pdf-dock .dk-more'))));
  await h.wait(450);
  const s = p.locator('.pdf-dock [aria-label^="Cut out"]');
  await h.click(...mid(await h.box(s)));
  await h.wait(250);
  await h.click(...mid(await h.box(s)));
  await h.wait(300);
  const w = await h.words('6 CO2');
  await h.along(ring(w.mid[0] + 78, w.mid[1], 92, 46), 1000);
  await h.wait(350);
  const b = await h.box(p.locator('.excerpt-pop .drag'));
  const c = await h.box(p.locator('.ws-scroll'));
  await h.drag(mid(b), [c.x + 190, c.y + 90], 900);
  await h.wait(500);
});
await scene('group', { keep: ['proton gradient', 'To replace them', 'Exam question'] }, async (p, h) => {
  const a = await h.box(p.locator('.ws-card').nth(0)), b = await h.box(p.locator('.ws-card').nth(1));
  await h.drag([b.x + 110, b.y + 14], [a.x + 112, a.y + a.height + 18], 900);
  await h.wait(400);
  const t = p.locator('.wg-head input');
  await h.click(...mid(await h.box(t)));
  await p.keyboard.type('Light reactions', { delay: 55 });
  await p.keyboard.press('Enter');
  await h.wait(300);
  const f = p.locator('.wg-head button').first();
  await h.click(...mid(await h.box(f)));
  await h.wait(700);
  await h.click(...mid(await h.box(f)));
});
await scene('squeeze', { keep: ['Exam question'], start: [300, 80] }, async (p, h) => {
  const a = await h.words('Carbon dioxide'), b = await h.words('and blue light');
  await p.keyboard.down('Alt');
  await h.drag([a.a[0] + 60, a.a[1] + 8], [b.a[0] + 100, b.a[1] + 8], 900);
  await p.keyboard.up('Alt');
  await h.wait(800);
  await h.click(...mid(await h.box(p.locator('.pdf-fold'))));
  await h.wait(500);
});
await scene('media', { keep: ['Exam question'] }, async (p, h) => {
  const s = await h.box(p.locator('.ws-scroll'));
  await h.to(s.x + 60, s.y + 165);
  await p.mouse.down({ button: 'right' });
  await p.mouse.up({ button: 'right' });
  await h.wait(500);
  for (const t of ['Picture, audio', 'Record a voice', 'Web link']) await h.to(...mid(await h.box(p.locator('.fp-pop button', { hasText: t }))), 420), await h.wait(300);
  await h.click(...mid(await h.box(p.locator('.fp-pop button', { hasText: 'Web link' }))));
  await h.wait(300);
  await p.keyboard.type('youtube.com/watch?v=sQK3Yr4Sc_k', { delay: 22 });
  await p.keyboard.press('Enter');
  await h.wait(700);
});
await scene('pen', { keep: ['Exam question', 'proton gradient'] }, async (p, h) => {
  await h.click(...mid(await h.box(p.locator('.pdf-dock [aria-label="Pen"]'))));
  await h.click(...mid(await h.box(p.locator('.dk-colors .swatch').nth(1))));
  const w = await h.words('6 CO2');
  await h.along(ring(w.mid[0] + 72, w.mid[1], 88, 17), 800);
  const c = await h.box(p.locator('.ws-card').first());
  const n = 45, a = [w.mid[0] + 162, w.mid[1] + 6], b = [c.x + 60, c.y + 40];
  await h.along(Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n + 22 * Math.sin((i / n) * Math.PI)]), 900);
});
await scene('dock', { keep: ['Exam question'], start: [300, 200] }, async (p, h) => {
  await h.to(...mid(await h.box(p.locator('.dk-main'))));
  await h.wait(900);
  const g = async () => mid(await h.box(p.locator('.dk-grip')));
  await h.drag(await g(), [16, 240], 1000);
  await h.to(140, 330);
  await h.wait(600);
  await h.drag(await g(), [300, 488], 1000);
  await h.to(300, 300);
});
await browser.close();
server.close();
