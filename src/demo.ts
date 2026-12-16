/*
 * Browser-only preview (`npm run build:demo`): replaces the local API with an in-page fake so the app runs as a
 * static page. Data stays in this browser (localStorage when allowed), files in memory, Claude is not available.
 * Never part of the normal build.
 */
import { seedDataset } from './lib/seed';
import { parseCardMarkdown } from './lib/cardFormat';
import { importParsed } from './lib/importers';
import { uid } from './lib/ids';
import { quizFromMarkdown } from './lib/quizzes';
import type { Dataset, Item } from './types';

export const DEMO = import.meta.env.VITE_DEMO === '1';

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

/* ---------------------------------------------------------------- files */
const files = new Map<string, string>(); // id → blob URL
export const demoFileUrl = (id: string) => files.get(id) ?? '';
export function demoUpload(id: string, blob: Blob) {
  files.set(id, URL.createObjectURL(blob));
}

/** a small real PDF (lecture slides) so the reader has something to show */
function samplePdf(): Blob {
  const pages = [
    ['Lecture 4', 'Eigenvalues and eigenvectors', 'Linear Algebra · Winter term'],
    ['Definition 4.3', 'v != 0 is an eigenvector of A if Av = lambda v.', 'lambda is the eigenvalue belonging to v.', 'The direction of v stays the same, only its length changes.'],
    ['The characteristic polynomial', 'chi(t) = det(A - tI)', 'The eigenvalues are exactly the roots of chi.', 'Example: A = (2 1; 1 2) gives chi(t) = (t - 1)(t - 3).'],
    ['Rotations', 'A rotation by 90 degrees has no real eigenvalue:', 'no direction stays fixed.', 'Over C its eigenvalues are i and -i.'],
  ];
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) && objs.length;
  const catalog = add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // pages, filled below
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const kids: number[] = [];
  for (const [title, ...lines] of pages) {
    let s = `0.95 0.96 1 rg 0 0 842 595 re f 0.25 0.3 0.75 rg 60 470 6 60 re f 0.1 0.1 0.2 rg BT /F2 34 Tf 84 490 Td (${esc(title)}) Tj ET `;
    lines.forEach((l, i) => (s += `BT /F1 20 Tf 84 ${410 - i * 44} Td (${esc(l)}) Tj ET `));
    s += `0.5 0.5 0.6 rg BT /F1 11 Tf 84 40 Td (MyStudy preview · sample slides) Tj ET`;
    const content = add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out.replace(/·/g, '-')], { type: 'application/pdf' });
}

const BIO_NOTE = `# Photosynthesis

## Overview
Plants turn light, water and CO₂ into ==glucose== and oxygen.

## Light reactions
Take place in the ==thylakoid membranes==. Water is split, ATP and NADPH are made, O₂ is released.

## Calvin cycle
Takes place in the ==stroma==. The enzyme =={green}RuBisCO== fixes CO₂; ATP and NADPH from the light reactions are used up.
`;

const BIO_CARDS = `---
deck: Photosynthesis
source: Photosynthesis
---

## GAP
The light reactions take place in the {{thylakoid membranes|thylakoid …}}.
@source [[#Light reactions]]

## MC: Which enzyme fixes CO₂ in the Calvin cycle?
- [x] RuBisCO
- [ ] ATP synthase
- [ ] Amylase
- [ ] Catalase
? It is the most abundant protein on Earth.
@source [[#Calvin cycle]]

## TF: The Calvin cycle releases oxygen.
= false
? O₂ comes from splitting water in the ==light reactions==.
@source [[#Light reactions]]

## Q: What are the products of photosynthesis?
A: ==Glucose== and =={green}oxygen==.
@source [[#Overview]]
`;

const PY_NOTE = `# Python snippets

## Power iteration

\`\`\`python
import numpy as np

def power_iteration(A, steps=100):
    """Largest eigenvalue of A."""
    v = np.random.rand(A.shape[0])
    for _ in range(steps):
        v = A @ v
        v /= np.linalg.norm(v)
    return v @ A @ v  # Rayleigh quotient
\`\`\`

## Shell

\`\`\`bash
npm run dev -- --port 5183
\`\`\`
`;

const ES_VERBS = `---
deck: Spanish verbs
---

## Q: to eat
A: comer

## Q: to live
A: vivir

## GAP
Yo {{hablo|hablar}} español.

## MC: "Ellos ___" (ser)
- [x] son
- [ ] están
- [ ] eres
`;

const ES_FOOD = `---
deck: Spanish food words
---

## Q: the apple
A: la manzana

## Q: the bread
A: el pan
`;

const DEMO_QUIZ = `---
deck: Eigenvalues · lecture 4
---

## MC: What is an eigenvector of A?
- [x] A vector v ≠ 0 with Av = λv
- [ ] Any vector with Av = 0
- [ ] A vector of length 1
- [ ] A column of A
? The direction of v stays the same; only its length changes by λ.

## TF: A rotation by 90° has a real eigenvalue.
= false
? No direction stays fixed; over ℂ the eigenvalues are i and −i.

## GAP
The eigenvalues are the {{roots}} of the characteristic polynomial $\\chi(t) = \\det(A - tI)$.

## MC: Eigenvalues of $\\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$?
- [x] 1 and 3
- [ ] 2 and 2
- [ ] 0 and 4
- [ ] −1 and 3
? χ(t) = (t − 1)(t − 3).
`;

const DEMO_QUIZ_BIO = `---
deck: Photosynthesis basics
---

## MC: Where does the Calvin cycle take place?
- [x] In the stroma
- [ ] In the thylakoid membranes
- [ ] In the mitochondria
- [ ] In the nucleus
? The light reactions run in the thylakoids, the Calvin cycle in the stroma.

## TF: Photosynthesis releases oxygen.
= true
? O₂ comes from splitting water in the light reactions.

## GAP
The enzyme {{RuBisCO}} fixes CO₂.
`;

/** the browser preview has no Claude: "Create quiz" answers with a small quiz built from the documents' headings */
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

function demoDataset(): Dataset {
  const d = seedDataset();
  const now = Date.now();
  const bio = { id: uid('f'), name: 'Biology', parentId: null, color: '#7fd1a8', createdAt: now };
  const la = d.folders[0];
  const pdfId = uid('file');
  files.set(pdfId, URL.createObjectURL(samplePdf()));
  const pdf: Item = { id: uid('i'), kind: 'pdf', title: 'Lecture 4 slides.pdf', folderId: la.id, createdAt: now - 3e6, updatedAt: now - 3e6, lastOpenedAt: now - 2e6, fileId: pdfId, mime: 'application/pdf', page: 2, pages: 4 };
  const note: Item = { id: uid('i'), kind: 'note', title: 'Photosynthesis', folderId: bio.id, createdAt: now - 5e6, updatedAt: now - 5e6, lastOpenedAt: now - 4e6, content: BIO_NOTE };
  const items = d.items.map((i) => (i.kind === 'note' && i.folderId ? { ...i, lastOpenedAt: now - 1e6 } : i));
  // a nested Library folder, and Pages of their own (folder, pinned, temporary, code)
  const ex = { id: uid('f'), name: 'Exercises', parentId: la.id, color: '#8fb8ff', createdAt: now };
  const sheet: Item = { id: uid('i'), kind: 'note', title: 'Exercise sheet 4', folderId: ex.id, createdAt: now - 7e6, updatedAt: now - 7e6, content: '# Exercise sheet 4\n\n1. Find the eigenvalues of $A = \\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$.\n2. Show that $\\det(A - \\lambda I) = 0$ has at most $n$ roots.\n' };
  const ideas = { id: uid('f'), name: 'Ideas', parentId: null, color: '#f5a3c7', createdAt: now, space: 'pages' as const };
  const pg = (title: string, content: string, extra: Partial<Item> = {}): Item => ({ id: uid('i'), kind: 'note', space: 'pages', title, folderId: null, createdAt: now - 2e6, updatedAt: now - 2e6, content, ...extra });
  const pages: Item[] = [
    pg('Thesis topics', '# Thesis topics\n\n- Spectral methods for graph clustering\n- ==Eigenvalue bounds== for random matrices\n', { folderId: ideas.id, updatedAt: now - 9e5 }),
    pg('Python snippets', PY_NOTE, { pinned: true, updatedAt: now - 3e5 }),
    pg('Shopping list', '# Shopping list\n\n- [ ] Coffee\n- [ ] Index cards\n- [x] Highlighters\n', { expiresAt: now + 2.5 * 36e5, updatedAt: now - 6e5 }),
  ];
  // collections of notes (fanned stacks on the Notes screen)
  const uniC = { id: uid('f'), name: 'Uni', parentId: null, color: '#8fb8ff', createdAt: now, space: 'pages' as const };
  const cook = { id: uid('f'), name: 'Recipes', parentId: null, color: '#ffc38a', createdAt: now, space: 'pages' as const };
  pages.push(
    pg('Exam plan', '# Exam plan\n\n- Linear Algebra: **Feb 12**, sheets 1–9\n- Analysis: Feb 19\n- [ ] Book a study room\n', { folderId: uniC.id, updatedAt: now - 1e5 }),
    pg('Questions for the tutorial', '# Questions for the tutorial\n\nWhy is $\\det(A - \\lambda I) = 0$ exactly the condition for an eigenvalue?\n', { folderId: uniC.id, updatedAt: now - 4e5 }),
    pg('Group project', '# Group project\n\nMeet Thursdays 16:00. Slides due in two weeks.\n', { folderId: uniC.id, updatedAt: now - 7e5 }),
    pg('Reading list', '# Reading list\n\n1. Axler, *Linear Algebra Done Right*\n2. Strang, *Introduction to Linear Algebra*\n', { folderId: uniC.id, updatedAt: now - 8e5 }),
    pg('Pasta al limone', '# Pasta al limone\n\nZest of 2 lemons, butter, parmesan, pasta water. 10 minutes.\n', { folderId: cook.id, updatedAt: now - 2e6 }),
    pg('Overnight oats', '# Overnight oats\n\nOats, milk, yoghurt, a spoon of honey. Fridge overnight.\n', { folderId: cook.id, updatedAt: now - 3e6 }),
    // loose notes, so Latest has more than fits in two rows
    pg('Gift ideas', '# Gift ideas\n\n- Mum: the blue scarf from the market\n- Jonas: board game *Cascadia*\n', { updatedAt: now - 1.2e6 }),
    pg('Wi-Fi at the library', '# Wi-Fi at the library\n\nNetwork **eduroam**, log in with the uni account. Quiet floor is the 3rd.\n', { updatedAt: now - 1.5e6 }),
    pg('Podcast notes', '# Podcast notes\n\n“Habits are the compound interest of self-improvement.” Try the 2-minute rule.\n', { updatedAt: now - 2.4e6 }),
    pg('Bike repair', '# Bike repair\n\n- [ ] New brake pads (front)\n- [ ] Pump the tyres to 4 bar\n', { updatedAt: now - 2.8e6 }),
    pg('Weekend trip', '# Weekend trip\n\nTrain to Cologne Sat 9:12, back Sun evening. Book the hostel by Friday.\n', { updatedAt: now - 3.4e6 }),
    pg('Movie list', '# Movie list\n\n1. *Past Lives*\n2. *Perfect Days*\n3. *Aftersun*\n', { updatedAt: now - 4.1e6 }),
    pg('Meeting with Prof. Weber', '# Meeting with Prof. Weber\n\nAsk about the seminar topic and whether the thesis can start in April.\n', { folderId: ideas.id, updatedAt: now - 4.6e6 }),
    pg('Flat chores', '# Flat chores\n\nBins on Tuesday, bathroom this week, plants every Sunday.\n', { updatedAt: now - 5.2e6 }),
  );
  const base: Dataset = { ...d, folders: [...d.folders, bio, ex, ideas, uniC, cook], items: [...items, pdf, note, sheet, ...pages] };
  const { deck, cards } = importParsed(base, parseCardMarkdown(BIO_CARDS), { folderId: bio.id, origin: 'Claude connector' });
  // supersets: Uni › Winter term › Linear Algebra, Biology, Languages › Spanish (with an inactive set)
  const g = (title: string, parentId: string | null, color: string) => ({ id: uid('sg'), title, parentId, color, createdAt: now, updatedAt: now });
  const uni = g('Uni', null, '#8b7cf0');
  const term = g('Winter term', uni.id, '#5b9df0');
  const laG = g('Linear Algebra', term.id, '#8fb8ff');
  const bioG = g('Biology', term.id, '#7fd1a8');
  const langs = g('Languages', null, '#f5a3c7');
  const es = g('Spanish', langs.id, '#e9a05a');
  const deckGroups = [uni, term, laG, bioG, langs, es];
  const withGroups = { ...base, deckGroups };
  const verbs = importParsed(withGroups, parseCardMarkdown(ES_VERBS), { groupId: es.id, origin: 'Workshop' });
  const food = importParsed(withGroups, parseCardMarkdown(ES_FOOD), { groupId: es.id, origin: 'Workshop' });
  // two cards already learned and due again, so "Up next" has reviews
  const learned = cards.map((c, i) => (i < 2 ? { ...c, seenAt: now - 864e5, srs: { due: now - 36e5, interval: 1, ease: 2.5, reps: 1, lapses: 0, last: now - 864e5 } } : c));
  // something in the Bin, and a backup that is "due", so both features show in the preview
  const old: Item = { id: uid('i'), kind: 'note', title: 'Old draft', folderId: null, createdAt: now - 9e8, updatedAt: now - 9e8, content: '# Old draft\n\nNotes from last term.\n' };
  const bin = [{ id: uid('bin'), kind: 'item' as const, title: old.title, deletedAt: now - 3 * 864e5, folders: [], items: [old], decks: [], cards: [] }];
  const settings = { ...base.settings, ui: { ...base.settings.ui, 'backup.since': String(now - 40 * 864e5) } };
  const decks = [
    ...base.decks.map((k) => ({ ...k, groupId: laG.id })),
    { ...deck, groupId: bioG.id },
    verbs.deck,
    { ...food.deck, inactive: true },
  ];
  // a quiz Claude "made" from the Lecture 4 note, taken once
  const lecture = base.items.find((i) => i.kind === 'note' && i.folderId === la.id && !i.space);
  const quiz = quizFromMarkdown(withGroups, DEMO_QUIZ, { sources: lecture ? [lecture, pdf] : [pdf], origin: 'Claude' }).quiz;
  const quiz2 = quizFromMarkdown(withGroups, DEMO_QUIZ_BIO, { sources: [note], origin: 'Claude' }).quiz;
  const quizSets = [{ ...quiz, createdAt: now - 3 * 864e5 }, { ...quiz2, createdAt: now - 36e5 }];
  const quizzes = [{ id: uid('q'), deckId: '', quizId: quiz.id, at: now - 2 * 864e5, total: quiz.questions.length, correct: quiz.questions.length - 1, answered: quiz.questions.length, cardIds: quiz.questions.map((q) => q.id) }];
  return { ...base, deckGroups, quizSets, quizzes, settings, bin, decks, cards: [...base.cards, ...learned, ...verbs.cards, ...food.cards] };
}

/* ---------------------------------------------------------------- fake API */
const LS = 'mystudy-demo/data-v2'; // bump when the sample data gains features, so old previews reload it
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
  data = { ...demoDataset(), rev: 1 };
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
    if (path === '/api/claude/quiz') {
      await new Promise((r) => setTimeout(r, 2500));
      return reply({ markdown: sampleQuiz(body?.docs ?? [], body?.context ?? []) });
    }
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
