/*
 * Browser-only preview (`npm run build:demo`): replaces the local API with an in-page fake so the app runs as a
 * static page. Data stays in this browser (localStorage when allowed), files in memory, Claude is not available.
 * Never part of the normal build. The sample library itself is in src/lib/demoData.ts.
 */
import type { NamePart, PlacesBody } from './lib/claudeFiles';
import { demoCourses, demoOthers } from './lib/demoProjects';
import { applyPatch } from './lib/patch';
import { demoDataset, files, SAMPLE_PDFS } from './lib/demoData';
import { todayKey } from './lib/ids';
import { demoKeepState, demoVersionList } from './lib/demoVersions';
import { versionsReply } from './lib/versionsApi';
import type { Dataset } from './types';

export const DEMO = import.meta.env.VITE_DEMO === '1';
export { demoFileUrl, demoUpload } from './lib/demoData';

// storage can be blocked in sandboxed frames: fall back to memory
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  if (!DEMO) break;
  try {
    const s = window[name];
    s.setItem('__t', '1');
    s.removeItem('__t');
  } catch {
    Object.defineProperty(window, name, { value: memStorage(), configurable: true });
  }
}

/** the browser preview's stand-in for Claude's answer in Ask Claude */
function sampleAnswer(b: { question?: string; card?: string; selection?: string; image?: unknown; docs?: { title: string }[]; history?: unknown[] }): string {
  if (b.history?.length)
    return `A sample follow-up answer from the browser preview: in the app, Claude builds on the ${b.history.length === 1 ? 'first answer' : `${b.history.length} earlier answers`} here.

- **In short:** if $Av = \\lambda v$, then also $A(2v) = \\lambda (2v)$, so every multiple of $v$ is an eigenvector too.

You followed up: _${String(b.question ?? '').replace(/[_*]/g, '').slice(0, 200)}_`;
  const about = b.image ? 'this picture' : b.selection ? `the words you selected (“${b.selection.replace(/\s+/g, ' ').slice(0, 60)}${b.selection.length > 60 ? '…' : ''}”)` : b.card ? 'this card' : 'this document';
  const docs = b.docs?.length ? `\n\nI also read **${b.docs.map((d) => d.title).join(', ')}** for this.` : '';
  return `This is a sample answer from the browser preview: in the app, Claude answers here about ${about}.${docs}

- **Short answer:** the idea behind it is that $Av = \\lambda v$ only changes the length of $v$, never its direction.
- **Why it matters:** that is what makes the eigenvectors the "natural axes" of the matrix.
- **Tip:** try it with a $2 \\times 2$ example and check both sides.

You asked: _${String(b.question ?? '').replace(/[_*]/g, '').slice(0, 200)}_`;
}

function sampleQuiz(docs0: { title: string; text: string }[], context: { name: string; text?: string }[] = []): string {
  const docs = docs0.length ? docs0 : context.map((c) => ({ title: c.name, text: c.text ?? '' }));
  const heads = docs.flatMap((d) => [...d.text.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => ({ doc: d.title, h: m[1].trim() })));
  const all = heads.length ? heads : docs.map((d) => ({ doc: d.title, h: d.title }));
  const fakes = ['Historical background', 'Summary of results', 'Open problems', 'Further reading'];
  const note = '? Sample question from the browser preview — on your Mac, Claude writes real questions from the documents.';
  const qs = all.slice(0, 6).map(({ doc, h }, i) =>
    i % 2 === 0
      ? `## MC: Which of these is a section of “${doc}”?\n- [x] ${h}\n${fakes.slice(0, 3).map((f) => `- [ ] ${f}`).join('\n')}\n${note}`
      : `## TF: “${doc}” has a section called “${h}”.\n= true\n${note}`,
  );
  return `---\ndeck: ${docs.length === 1 ? docs[0].title.replace(/\.pdf$/i, '') : 'Mixed'} · sample quiz\n---\n\n${qs.join('\n\n')}\n`;
}


/** summary / exercises in the browser preview: it names the first places of the material, so the links work */
function sampleWrite(b: { kind?: string; count?: number; material?: string }): string {
  const places = [...String(b.material ?? '').matchAll(/^\[src (\d+)\] (.+)$/gm)].map((m) => ({ n: m[1], name: m[2] }));
  if (b.kind === 'review')
    return `${places.slice(0, 5).map((p) => `## ${p.name.replace(/^.*[›>] /, '')}\n**Main goal:** what this part wants to show, in one sentence (sample from the browser preview). [src ${p.n}]\n\n[picture ${p.n} | ${p.name.replace(/^.*[›>] /, '')} | What this page shows, in one sentence.]\n\n**What it is for:** the purpose in simple words, with an analogy where it helps. [src ${p.n}]`).join('\n\n')}\n\n## Summary\nThe whole lecture once more in a few lines. [src ${places[0]?.n ?? 1}]\n\n## Exercises\n### Exercise 1\nApply the main idea to an example of your own. [src ${places[0]?.n ?? 1}]\n### Solution\nA sample solution: in the app, Claude works it out step by step.`;
  if (b.kind === 'exercises')
    return Array.from({ length: Math.min(b.count ?? 3, places.length || 1) }, (_, i) => {
      const p = places[i] ?? { n: '1', name: 'the document' };
      return `## Problem ${i + 1}\nExplain the main idea of “${p.name}” in your own words and give one example.\n[src ${p.n}]\n### Solution\nA sample solution from the browser preview: in the app, Claude works it out step by step from the document.`;
    }).join('\n');
  return `## Main points\n${places.slice(0, 6).map((p) => `- Sample point about “${p.name}” (browser preview) [src ${p.n}]`).join('\n')}`;
}

/** cards of a lecture in the browser preview: one per page */
function sampleCards(text: string): string {
  const pages = [...text.matchAll(/^\[page (\d+)\]\n(.+)$/gm)].slice(0, 8);
  return `---\ndeck: Sample\n---\n\n${(pages.length ? pages : [['', '1', 'this lecture']]).map((m) => `## Q: What is page ${m[1]} about?\nA: ==${m[2].replace(/[=[\]{}|]/g, '').split(/\s+/).slice(0, 8).join(' ')}== (sample card from the browser preview)\n@source [[#p${m[1]}]]`).join('\n\n')}\n`;
}

/* ---------------------------------------------------------------- fake API */
export const DEMO_DATA = 'mystudy-demo/data-v7';
/** the build that made the stored data (its script has a hashed name): a newer preview loads its own sample data, keeping the settings */
const LS_BUILD = 'mystudy-demo/build';
const BUILD = import.meta.url.split('/').pop()!.split('?')[0];
// tabs left open in an older preview point at documents that no longer exist
if (DEMO && localStorage.getItem(LS_BUILD) !== BUILD) localStorage.removeItem('mystudy/workspace');
let data: Dataset | null = null;
function load(): Dataset {
  if (data) return data;
  let kept: Dataset['settings'] | undefined;
  try {
    const raw = localStorage.getItem(DEMO_DATA);
    if (raw && localStorage.getItem(LS_BUILD) !== BUILD) kept = (JSON.parse(raw) as Dataset).settings;
    else if (raw) {
      data = JSON.parse(raw) as Dataset;
      // blob URLs don't survive a reload: re-create the sample PDFs (in the Library and in the Bin)
      for (const i of [...data.items, ...(data.bin ?? []).flatMap((b) => b.items)])
        if (i.kind === 'pdf' && i.fileId && SAMPLE_PDFS[i.title]) files.set(i.fileId, URL.createObjectURL(SAMPLE_PDFS[i.title]()));
      return data;
    }
  } catch {
    /* fresh */
  }
  const d = demoDataset();
  // a backup that is "due", so the reminder shows in the preview
  data = { ...d, settings: kept ?? { ...d.settings, theme: 'espresso', ui: { ...d.settings.ui, 'backup.since': String(Date.now() - 40 * 864e5) } }, rev: 1 };
  return data;
}

/** the exams in the sample MyCalendar */
const demoExams = () => [['ex1', 'Linear Algebra exam', 45], ['ex2', 'Biology exam', 52]].map(([id, title, days]) => ({ id, title, date: todayKey(new Date(Date.now() + Number(days) * 864e5)) }));

function today() {
  const at = (h: number, m = 0) => new Date().setHours(h, m, 0, 0);
  return {
    connected: true,
    events: [
      { id: 'e1', title: 'Linear Algebra lecture', start: at(10, 15), end: at(11, 45), allDay: false, location: 'Room H1', uni: true },
      { id: 'e2', title: 'Study group', start: at(14), end: at(15, 30), allDay: false },
      { id: 'e3', title: 'Biology tutorial', start: at(16, 15), end: at(17), allDay: false, uni: true },
    ],
    habits: [
      { id: 'h1', name: 'Review flashcards', emoji: '🧠', done: false },
      { id: 'h2', name: 'Read 20 pages', emoji: '📖', done: true },
    ],
  };
}

const NO_CLAUDE = {
  available: false,
  hasKey: false,
  reason: 'Not available in this browser preview. On your Mac it uses Claude Code or an API key.',
};

let sync = {
  configured: false,
  enabled: false,
  url: '',
  host: null as string | null,
  hasToken: false,
  lastSync: null,
  lastError: null as string | null,
  storage: 'local' as string,
  download: 'complete' as string,
  primary: true,
  crossDevice: false,
  paused: false,
  files: { total: 5, local: 5, cloudOnly: 0 },
  downloading: 0,
};

const reply = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

if (DEMO) {
  /** the preview's pretend backup fills its bar over 2.5 s */
  let backupStarted = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = /\/api\/[^?]*/.exec(url);
    if (!m || /^(blob|data):/.test(url)) return realFetch(input, init);
    const path = m[0];
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (path === '/api/data/rev') return reply({ rev: load().rev ?? 1 });
    if (path === '/api/data' && method === 'GET') return reply(load());
    if (path === '/api/data' && method === 'PUT') {
      const rev = (load().rev ?? 1) + 1;
      data = { ...(body.patch ? applyPatch({ ...load(), rev: 0 }, body.patch) : (body.data as Dataset)), rev };
      try {
        localStorage.setItem(DEMO_DATA, JSON.stringify(data));
        localStorage.setItem(LS_BUILD, BUILD);
      } catch {
        /* memory only */
      }
      return reply({ rev });
    }
    if (path.startsWith('/api/versions/')) {
      const note = (id: string) => load().items.find((i) => i.id === id);
      const r = await versionsReply(path, method, () => String(init?.body ?? ''), { list: (id) => demoVersionList(note(id), id), keep: (id, s) => demoKeepState(note(id), id, s) });
      return reply(r.body, r.status);
    }
    if (path === '/api/calendar/today') return reply(today());
    if (path === '/api/calendar/exams') return reply({ connected: true, exams: demoExams() });
    if (path === '/api/calendar/courses') return reply({ connected: true, courses: demoCourses(), others: demoOthers() });
    if (path === '/api/calendar/uni') return reply({ connected: false, tasks: [] });
    if (path === '/api/calendar/tick') return reply({ ok: true });
    if (path === '/api/claude/status' || path === '/api/claude/key') return reply(NO_CLAUDE);
    if (path === '/api/claude/tailor') {
      // only for study projects; the workshop says that Claude is missing here
      if (!body?.generate || !body?.pages) return reply({ error: NO_CLAUDE.reason }, 502);
      await new Promise((r) => setTimeout(r, 2200));
      return reply({ markdown: sampleCards(String(body.text ?? '')) });
    }
    if (path === '/api/claude/ask') {
      await new Promise((r) => setTimeout(r, 4200));
      return reply({ answer: sampleAnswer(body ?? {}) });
    }
    if (path === '/api/claude/ask/summary') {
      await new Promise((r) => setTimeout(r, 1800));
      const q = String(body?.question ?? '').replace(/\s+/g, ' ').trim();
      return reply({ question: q.length > 70 ? q.slice(0, 68).replace(/\s+\S*$/, '') + '…?' : q, answer: 'In short: the key idea is the one marked above, so **check the definition** and the one example that uses it.' });
    }
    if (path === '/api/claude/library/words') return reply({ words: [] });
    if (path === '/api/claude/library') {
      await new Promise((r) => setTimeout(r, 2000));
      const n = (String(body?.passages ?? '').match(/<passage /g) ?? []).length;
      return reply({ answer: `This is a sample answer from the browser preview: in the app, Claude answers here from the passages below [1]${n > 1 ? '[2]' : ''}.` });
    }
    if (path === '/api/claude/write') {
      await new Promise((r) => setTimeout(r, 2500));
      return reply({ markdown: sampleWrite(body ?? {}) });
    }
    if (path === '/api/claude/names') {
      await new Promise((r) => setTimeout(r, 1600));
      // as if it had read them: the first line, or the next part when there is none
      const files = (body?.files ?? []) as NamePart[];
      return reply({
        names: files.map((f) => {
          const line = f.text.split('\n').map((l) => l.replace(/[#*_>]/g, '').trim()).find((l) => l.length > 3);
          return line ? { name: line.replace(/[:/\\]/g, ' ').slice(0, 60) } : f.last ? { name: null } : { more: '' };
        }),
      });
    }
    if (path === '/api/claude/places') {
      await new Promise((r) => setTimeout(r, 1400));
      const r = body as unknown as PlacesBody;
      const no = (s: string) => /\d+/.exec(s)?.[0];
      const word = (s: string) => /exam/i.test(s) ? 'x' : /exercise|sheet/i.test(s) ? 'e' : 'l';
      return reply({ places: r.files.map((f) => { const i = r.places.findIndex((p) => (word(f) === 'x' ? word(p.name) === 'x' : no(f) && no(p.name) === no(f) && word(p.name) === word(f))); return i < 0 ? null : i; }) });
    }
    if (path === '/api/claude/quiz') {
      await new Promise((r) => setTimeout(r, 2500));
      return reply({ markdown: sampleQuiz(body?.docs ?? [], body?.context ?? []) });
    }
    if (path === '/api/backup/progress') return reply({ done: Math.min(100, Math.round((Date.now() - backupStarted) / 25)), total: 100 });
    if (path === '/api/backup/pick') return reply({ path: '/Volumes/USB Stick/Uni' });
    if (path === '/api/backup/list') {
      const at = Date.now() - 12 * 864e5;
      const name = `MyStudy Backup ${new Date(at).toISOString().slice(0, 10)} 18-30`;
      return reply({ backups: [{ path: `~/Documents/MyStudy Backups/${name}`, name, at, where: 'Default folder', pages: 14, sets: 3, cards: 86, files: 5 }] });
    }
    if (path === '/api/backup/restore') return reply({ error: 'The browser preview has no backups to restore. In the app this replaces your data with the backup.' }, 400);
    if (path === '/api/backup' && method === 'GET') return reply({ defaultDir: '~/Documents/MyStudy Backups', volumes: [{ name: 'USB Stick', path: '/Volumes/USB Stick' }] });
    if (path === '/api/backup' && method === 'POST') {
      backupStarted = Date.now();
      await new Promise((r) => setTimeout(r, 2600));
      const dir = (body?.dir as string) || '~/Documents/MyStudy Backups';
      return reply({ path: `${dir}/MyStudy Backup ${new Date().toISOString().slice(0, 10)} (preview — nothing was copied)`, at: Date.now() });
    }
    if (path.startsWith('/api/sync/')) {
      if (path === '/api/sync/config')
        sync = {
          ...sync,
          ...(body?.url ? { url: body.url, host: String(body.url).replace(/^https?:\/\//, '').split('/')[0], configured: true } : {}),
          ...(body?.token ? { hasToken: true } : {}),
          ...(body?.enabled !== undefined ? { enabled: !!body.enabled && !!sync.url } : {}),
          ...(body?.storage ? { storage: body.storage } : {}),
          ...(body?.download ? { download: body.download } : {}),
          ...(body?.crossDevice !== undefined ? { crossDevice: !!body.crossDevice } : {}),
        };
      return reply({ ...sync, lastError: sync.enabled ? 'not available in the browser preview' : null });
    }
    if (path === '/api/info')
      return reply({ dataDir: '~/Library/Application Support/MyStudy/data', mcp: '/path/to/study-app/mcp/study-mcp.mjs', node: '/opt/homebrew/bin/node', mcpBuilt: true });
    return reply({ error: 'not in preview' }, 404);
  };
}
