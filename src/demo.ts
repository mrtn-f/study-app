/*
 * Browser-only preview (`npm run build:demo`): replaces the local API with an in-page fake so the app runs as a
 * static page. Data stays in this browser (localStorage when allowed), files in memory, Claude is not available.
 * Never part of the normal build. The sample library itself is in src/lib/demoData.ts.
 */
import { demoDataset, files, samplePdf } from './lib/demoData';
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

/* ---------------------------------------------------------------- fake API */
const LS = 'mystudy-demo/data';
let data: Dataset | null = null;
function load(): Dataset {
  if (data) return data;
  try {
    const raw = localStorage.getItem(LS);
    if (raw) {
      data = JSON.parse(raw) as Dataset;
      // blob URLs don't survive a reload: re-create the sample PDF
      const pdf = data.items.find((i) => i.kind === 'pdf' && i.title === 'Lecture 4 slides.pdf' && i.fileId);
      if (pdf?.fileId) files.set(pdf.fileId, URL.createObjectURL(samplePdf()));
      return data;
    }
  } catch {
    /* fresh */
  }
  const d = demoDataset();
  // a backup that is "due", so the reminder shows in the preview
  data = { ...d, settings: { ...d.settings, ui: { ...d.settings.ui, 'backup.since': String(Date.now() - 40 * 864e5) } }, rev: 1 };
  return data;
}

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

let sync = { configured: false, enabled: false, url: '', host: null as string | null, hasToken: false, lastSync: null, lastError: null as string | null };

const reply = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

if (DEMO) {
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
      data = { ...(body.data as Dataset), rev };
      try {
        localStorage.setItem(LS, JSON.stringify(data));
      } catch {
        /* memory only */
      }
      return reply({ rev });
    }
    if (path === '/api/calendar/today') return reply(today());
    if (path === '/api/calendar/tick') return reply({ ok: true });
    if (path === '/api/claude/status' || path === '/api/claude/key') return reply(NO_CLAUDE);
    if (path === '/api/claude/tailor') return reply({ error: NO_CLAUDE.reason }, 502);
    if (path === '/api/backup' && method === 'GET') return reply({ defaultDir: '~/Documents/MyStudy Backups', volumes: [{ name: 'USB Stick', path: '/Volumes/USB Stick' }] });
    if (path === '/api/backup' && method === 'POST') {
      const dir = (body?.dir as string) || '~/Documents/MyStudy Backups';
      return reply({ path: `${dir}/MyStudy Backup ${new Date().toISOString().slice(0, 10)} (preview — nothing was copied)`, at: Date.now() });
    }
    if (path.startsWith('/api/sync/')) {
      if (path === '/api/sync/config') sync = { ...sync, ...(body?.url ? { url: body.url, host: String(body.url).replace(/^https?:\/\//, '').split('/')[0], configured: true } : {}), ...(body?.token ? { hasToken: true } : {}), ...(body?.enabled !== undefined ? { enabled: !!body.enabled && !!sync.url } : {}) };
      return reply({ ...sync, lastError: sync.enabled ? 'not available in the browser preview' : null });
    }
    if (path === '/api/info')
      return reply({ dataDir: '~/Library/Application Support/MyStudy/data', mcp: '/path/to/study-app/mcp/study-mcp.mjs', node: '/opt/homebrew/bin/node', mcpBuilt: true });
    return reply({ error: 'not in preview' }, 404);
  };
}
