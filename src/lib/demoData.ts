/*
 * Demo data: a made-up library (folders, notes, a PDF, Pages, two card sets, something in the Bin) for trying MyStudy
 * without touching your own data. Used by demo mode (Settings → Demo mode, `setDemo` in src/store.tsx), which keeps it
 * in memory only — never saved, synced or seen by the Claude connector — and by the browser preview build
 * (`npm run build:demo`, src/demo.ts). Files uploaded while demo mode is on stay in memory as blob URLs too.
 */
import { seedDataset } from './seed';
import { parseCardMarkdown } from './cardFormat';
import { importParsed } from './importers';
import { uid } from './ids';
import type { Dataset, Item } from '../types';

/** true while demo mode is on (set by the store): uploads then stay in memory */
export const demoState = { on: false };

/* ---------------------------------------------------------------- files */
export const files = new Map<string, string>(); // id → blob URL
export const hasDemoFile = (id: string) => files.has(id);
export const demoFileUrl = (id: string) => files.get(id) ?? '';
export function demoUpload(id: string, blob: Blob) {
  files.set(id, URL.createObjectURL(blob));
}

/** a small real PDF (lecture slides) so the reader has something to show */
export function samplePdf(): Blob {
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

/** the sample library demo mode shows (built fresh each time it starts); its PDF lives in memory only */
export function demoDataset(): Dataset {
  const d = seedDataset(); // the example folder, lecture note, welcome page and set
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
  const base: Dataset = { ...d, folders: [...d.folders, bio, ex, ideas], items: [...items, pdf, note, sheet, ...pages] };
  const { deck, cards } = importParsed(base, parseCardMarkdown(BIO_CARDS), { folderId: bio.id, origin: 'Claude connector' });
  // two cards already learned and due again, so "Up next" has reviews
  const learned = cards.map((c, i) => (i < 2 ? { ...c, seenAt: now - 864e5, srs: { due: now - 36e5, interval: 1, ease: 2.5, reps: 1, lapses: 0, last: now - 864e5 } } : c));
  // something in the Bin, and a backup that is "due", so both features show in the preview
  const old: Item = { id: uid('i'), kind: 'note', title: 'Old draft', folderId: null, createdAt: now - 9e8, updatedAt: now - 9e8, content: '# Old draft\n\nNotes from last term.\n' };
  const bin = [{ id: uid('bin'), kind: 'item' as const, title: old.title, deletedAt: now - 3 * 864e5, folders: [], items: [old], decks: [], cards: [] }];
  return { ...base, bin, decks: [...base.decks, deck], cards: [...base.cards, ...learned] };
}
