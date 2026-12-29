/*
 * Demo data: a made-up library (folders, notes, a PDF, Pages, card sets in supersets, quizzes, something in the Bin)
 * for trying MyStudy without touching your own data. Used by demo mode (Settings → Demo mode, `setDemo` in
 * src/store.tsx), which keeps it in memory only — never saved, synced or seen by the Claude connector — and by the
 * browser preview build (`npm run build:demo`, src/demo.ts). Files uploaded while demo mode is on stay in memory too.
 */
import { demoExam } from './demoExam';
import { demoProjects } from './demoProjects';
import { ensureGroupPath } from './supersets';
import { seedDataset } from './seed';
import { parseCardMarkdown } from './cardFormat';
import { importParsed } from './importers';
import { todayKey, uid } from './ids';
import { quizFromMarkdown } from './quizzes';
import { demoQuizzes } from './demoQuizzes';
import type { Dataset, Item } from '../types';
import { demoHistory } from './demoHistory';
import { demoNotebook } from './demoNotebook';
import { annotatedReading, SAMPLE_FILES, SLIDES, SLIDES_TITLE } from './demoReading';

/** true while demo mode is on (set by the store): uploads then stay in memory */
export const demoState = { on: false };

/* ---------------------------------------------------------------- files */
export const files = new Map<string, string>(Object.entries(SAMPLE_FILES)); // id → blob URL
export const hasDemoFile = (id: string) => files.has(id);
export const demoFileUrl = (id: string) => files.get(id) ?? '';
export function demoUpload(id: string, blob: Blob) {
  files.set(id, URL.createObjectURL(blob));
}

/** a tiny PDF writer for the sample files: one content stream per page, Helvetica (F1) and Helvetica-Bold (F2) */
function buildPdf(streams: string[], [w, h]: [number, number]): Blob {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) && objs.length;
  const catalog = add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // pages, filled below
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const kids: number[] = [];
  for (const s of streams) {
    const content = add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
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
  return new Blob([out], { type: 'application/pdf' });
}
const esc = (s: string) => s.replace(/[\\()]/g, (c) => '\\' + c);

/** slides in landscape: a title and a few lines per page */
function slides(pages: string[][], footer: string): Blob {
  return buildPdf(
    pages.map(([title, ...lines]) => {
      let s = `0.95 0.96 1 rg 0 0 842 595 re f 0.25 0.3 0.75 rg 60 470 6 60 re f 0.1 0.1 0.2 rg BT /F2 34 Tf 84 490 Td (${esc(title)}) Tj ET `;
      lines.forEach((l, i) => (s += `BT /F1 20 Tf 84 ${410 - i * 44} Td (${esc(l)}) Tj ET `));
      return s + `0.5 0.5 0.6 rg BT /F1 11 Tf 84 40 Td (${esc(footer)}) Tj ET`;
    }),
    [842, 595],
  );
}

/** a small real PDF (lecture slides) so the reader has something to show */
export function samplePdf(): Blob {
  return slides(
    [
      ['Lecture 4', 'Eigenvalues and eigenvectors', 'Linear Algebra - Winter term'],
      ['Definition 4.3', 'v != 0 is an eigenvector of A if Av = lambda v.', 'lambda is the eigenvalue belonging to v.', 'The direction of v stays the same, only its length changes.'],
      ['The characteristic polynomial', 'chi(t) = det(A - tI)', 'The eigenvalues are exactly the roots of chi.', 'Example: A = (2 1; 1 2) gives chi(t) = (t - 1)(t - 3).'],
      ['Rotations', 'A rotation by 90 degrees has no real eigenvalue:', 'no direction stays fixed.', 'Over C its eigenvalues are i and -i.'],
    ],
    'MyStudy preview - sample slides',
  );
}

/** last week's slides, sitting in the Bin (shows the PDF thumbnails there) */
export function binnedPdf(): Blob {
  return slides(
    [
      ['Lecture 3', 'Determinants', 'Linear Algebra - Winter term'],
      ['Properties', 'det(AB) = det(A) det(B)', 'det(A) != 0 exactly when A is invertible.', 'Swapping two rows changes the sign.'],
    ],
    'MyStudy preview - sample slides',
  );
}

const READING: [string, string[]][] = [
  ['Photosynthesis', [
    'Photosynthesis is the process by which plants, algae and some bacteria turn light energy into',
    'chemical energy. Carbon dioxide and water are converted into glucose, and oxygen is released',
    'as a by-product:',
    '',
    '      6 CO2 + 6 H2O + light  ->  C6H12O6 + 6 O2',
    '',
    'In plants it takes place in the chloroplasts, mostly in the cells of the leaves. A chloroplast',
    'is surrounded by two membranes. Inside lies the stroma, a fluid in which stacks of flattened',
    'sacs float: the thylakoids. Their membranes hold the pigment chlorophyll, which absorbs red',
    'and blue light and reflects green - which is why leaves look green.',
    '',
    'The process has two stages that depend on each other: the light reactions and the Calvin',
    'cycle. The first needs light directly; the second uses the products of the first.',
  ]],
  ['1  The light reactions', [
    'The light reactions take place in the thylakoid membranes. Light excites electrons in',
    'chlorophyll molecules of photosystem II. To replace them, water is split (photolysis):',
    '',
    '      2 H2O  ->  4 H+ + 4 e- + O2',
    '',
    'This is where the oxygen we breathe comes from. The excited electrons pass along an',
    'electron transport chain to photosystem I, and on the way protons are pumped into the',
    'thylakoid space. The proton gradient drives the enzyme ATP synthase, which makes ATP.',
    'At photosystem I the electrons are excited again and finally reduce NADP+ to NADPH.',
    '',
    'Products of the light reactions: ATP, NADPH and O2.',
  ]],
  ['2  The Calvin cycle', [
    'The Calvin cycle runs in the stroma and does not need light directly. It has three phases:',
    '',
    '  1. Fixation: the enzyme RuBisCO attaches CO2 to ribulose bisphosphate (RuBP).',
    '  2. Reduction: ATP and NADPH from the light reactions turn the products into G3P.',
    '  3. Regeneration: most of the G3P is used to rebuild RuBP, so the cycle can continue.',
    '',
    'For every three turns of the cycle one G3P molecule leaves it; two of them make one',
    'glucose. RuBisCO is probably the most abundant protein on Earth - and a slow enzyme,',
    'which is one reason why plants need so much of it.',
    '',
    'Review questions',
    '  - Where exactly do the light reactions take place?',
    '  - Which molecules link the light reactions and the Calvin cycle?',
    '  - Why does a plant release oxygen?',
  ]],
];

/** a reading in A4 portrait: running text, so the reader, text selection, excerpts and quizzes have more to work with */
export function readingPdf(): Blob {
  return buildPdf(
    READING.map(([title, lines], p) => {
      let s = `0.1 0.1 0.2 rg BT /F2 ${p ? 18 : 26} Tf 64 760 Td (${esc(title)}) Tj ET `;
      if (!p) s += `0.45 0.45 0.55 rg BT /F1 11 Tf 64 738 Td (Biology - reading for week 6) Tj ET 0.1 0.1 0.2 rg `;
      lines.forEach((l, i) => l && (s += `BT /${l.startsWith('Review') ? 'F2' : 'F1'} 11.5 Tf 64 ${700 - i * 19} Td (${esc(l)}) Tj ET `));
      return s + `0.5 0.5 0.6 rg BT /F1 9 Tf 64 40 Td (MyStudy preview - sample reading) Tj 440 0 Td (Page ${p + 1} of ${READING.length}) Tj ET`;
    }),
    [595, 842],
  );
}

/** the slides read together with it on the same workspace (demoReading.ts) */
export const bioSlidesPdf = () => slides(SLIDES, 'MyStudy preview - sample slides');

/** the sample PDFs by title, so the browser preview can re-create their blob URLs after a reload */
export const SAMPLE_PDFS: Record<string, () => Blob> = {
  'Lecture 4 slides.pdf': samplePdf,
  'Photosynthesis reading.pdf': readingPdf,
  'Lecture 3 slides.pdf': binnedPdf,
  [SLIDES_TITLE]: bioSlidesPdf,
};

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

/** small sets that give the folder wheel something to fan out: superset path, set, [question, answer] */
const MORE_SETS: [string, string, [string, string][]][] = [
  ['Languages / Chinese / HSK 1', 'Measure words', [['one book', '一本书'], ['two cups of tea', '两杯茶'], ['three people', '三个人']]],
  ['Languages / Chinese / HSK 1', 'Everyday characters', [['人', 'person'], ['水', 'water'], ['火', 'fire'], ['山', 'mountain']]],
  ['Languages / Chinese / HSK 2', 'Particles', [['了', 'a finished action'], ['过', 'an experience']]],
  ['Languages / Chinese', 'Radicals', [['氵', 'water'], ['木', 'tree'], ['口', 'mouth']]],
  ['General / Geography', 'Capitals', [['Portugal', 'Lisbon'], ['Kenya', 'Nairobi'], ['Peru', 'Lima'], ['Vietnam', 'Hanoi']]],
  ['General / Geography', 'Rivers', [['Budapest', 'the Danube'], ['Cologne', 'the Rhine']]],
  ['General / Music theory', 'Intervals', [['C to G', 'a perfect fifth'], ['C to E', 'a major third']]],
  // deep: more rings than fit beside each other
  ['General / Geography / Europe / Western Europe / France / Regions', 'Wine regions of France', [['Médoc', 'Bordeaux'], ['Chablis', 'Burgundy']]],
  ['General / Geography / Europe / Western Europe / France / Regions', 'Départements in the south', [['13', 'Bouches-du-Rhône'], ['06', 'Alpes-Maritimes']]],
  ['General / Geography / Europe / Western Europe / France', 'French cities', [['Capital of Brittany', 'Rennes']]],
  ['General / Geography / Europe / Western Europe', 'Languages of Western Europe', [['Luxembourg', 'Luxembourgish, French, German']]],
  ['General / Geography / Europe', 'European mountain ranges', [['Spain and France', 'the Pyrenees']]],
  // full: a ring that has to turn
  ...['Family', 'Food', 'Weather', 'Colours', 'Numbers', 'Time', 'Body', 'Clothes', 'Transport', 'School', 'Work', 'Animals', 'House', 'Hobbies', 'Shopping', 'Directions'].map((t): [string, string, [string, string][]] => ['Languages / Chinese / HSK 3', `HSK 3: ${t}`, [[`${t} words`, 'see the word list']]]),
  // more at the top
  ['Programming / Python', 'Python basics', [['A list', '[1, 2, 3]'], ['A dict', "{'a': 1}"]]],
  ['Programming / Python', 'Comprehensions', [['Squares below 10', '[n * n for n in range(10)]']]],
  ['Programming / Algorithms', 'Sorting', [['Merge sort, worst case', 'O(n log n)']]],
  ['Programming / Algorithms', 'Graphs', [['Shortest path, no negative edges', 'Dijkstra']]],
  ['Medicine / Anatomy', 'Bones of the hand', [['How many carpal bones?', '8']]],
  ['Medicine / Anatomy', 'Muscles', [['Bends the elbow', 'biceps brachii']]],
  ['History', 'Roman emperors', [['The first one', 'Augustus']]],
  ['Law / Contract law', 'Formation of a contract', [['Two things it takes', 'offer and acceptance']]],
  ['Driving licence', 'Road signs', [['Octagon', 'Stop']]],
];

/** many sets with one placeholder card (every fourth is empty), to see how the pages cope: superset path, how many sets, inactive */
const SCALE_SETS: [string, number, boolean?][] = [
  ...Array.from({ length: 12 }, (_, i): [string, number] => [`Scale test / Topic ${i + 1}`, 8]),
  ['Scale test / 40 sets in one folder', 40],
  ['Scale test / Deep / Level 2 / Level 3 / Level 4 / Level 5 / Level 6 / Level 7', 3],
  ['Scale test / A folder with quite a long name to see where it is cut off', 4],
  ...Array.from({ length: 6 }, (_, i): [string, number, boolean] => [`Scale test, inactive / Term ${i + 1}`, 10, true]),
];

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
/** the sample library demo mode shows (built fresh each time it starts); its PDF lives in memory only */
export function demoDataset(): Dataset {
  const d = seedDataset(); // the example folder, lecture note, welcome page and set
  const now = Date.now();
  const bio = { id: uid('f'), name: 'Biology', parentId: null, color: '#7fd1a8', createdAt: now };
  const la = d.folders[0];
  const pdfId = uid('file');
  files.set(pdfId, URL.createObjectURL(samplePdf()));
  const pdf: Item = { id: uid('i'), kind: 'pdf', title: 'Lecture 4 slides.pdf', folderId: la.id, createdAt: now - 3e6, updatedAt: now - 3e6, lastOpenedAt: now - 2e6, fileId: pdfId, mime: 'application/pdf', page: 2, pages: 4 };
  const readingId = uid('file');
  files.set(readingId, URL.createObjectURL(readingPdf()));
  const reading: Item = { id: uid('i'), kind: 'pdf', title: 'Photosynthesis reading.pdf', folderId: bio.id, createdAt: now - 6e6, updatedAt: now - 6e6, fileId: readingId, mime: 'application/pdf', pages: READING.length };
  const slidesId = uid('file');
  files.set(slidesId, URL.createObjectURL(bioSlidesPdf()));
  const bioSlides: Item = { id: uid('i'), kind: 'pdf', title: SLIDES_TITLE, folderId: bio.id, createdAt: now - 6e6, updatedAt: now - 6e6, fileId: slidesId, mime: 'application/pdf', pages: SLIDES.length };
  const note: Item = { id: uid('i'), kind: 'note', title: 'Photosynthesis', folderId: bio.id, createdAt: now - 5e6, updatedAt: now - 5e6, lastOpenedAt: now - 4e6, content: BIO_NOTE,
    // comments beside the text (components/Comments.tsx)
    comments: [
      { id: uid('cm'), quote: 'light, water and CO₂', text: 'Write the full equation here: 6 CO₂ + 6 H₂O → C₆H₁₂O₆ + 6 O₂', createdAt: now - 4.5e6 },
      { id: uid('cm'), quote: 'Water is split', prefix: 'thylakoidmembranes.', text: 'Photolysis! Asked in last year’s exam.', createdAt: now - 3e6 },
      { id: uid('cm'), quote: 'Water is split', prefix: 'thylakoidmembranes.', text: 'Also: the oxygen we breathe comes from this water, not from the CO₂. The electrons from the split water refill photosystem II, the protons build up the gradient that ATP synthase uses, and the O₂ is a by-product that leaves through the stomata. Worth drawing once as a diagram with all three outputs.', createdAt: now - 2.6e6 },
      { id: uid('cm'), quote: 'RuBisCO', text: 'Look up why it is so slow (and binds O₂ too).', createdAt: now - 9e5, hoverOnly: true },
      // a question asked Claude about these words, with a follow-up asked after it (NoteComment.ai.more)
      { id: uid('cm'), quote: 'RuBisCO', text: '**RuBisCO** fixes CO₂ onto RuBP in the Calvin cycle. It is slow (only a few reactions per second) and often grabs **O₂** instead of CO₂, which starts *photorespiration* and wastes energy.', createdAt: now - 8e5,
        ai: { q: 'Why is RuBisCO considered inefficient?', more: [{ q: 'How do C4 plants get around that?', a: 'They first fix CO₂ in mesophyll cells with **PEP carboxylase** (which ignores O₂), then pump it into bundle-sheath cells, so RuBisCO there sees a lot of CO₂ and little O₂.', at: now - 7e5 }] } },
      { id: uid('cm'), quote: 'stroma', text: 'Stroma ≠ stoma! (stoma = leaf pore)', createdAt: now - 8e6, resolved: true, resolvedAt: now - 2e6 },
    ],
    deletedComments: [{ id: uid('cm'), quote: 'chlorophyll', text: 'Old note: check the absorption spectrum figure.', createdAt: now - 9e6, deletedAt: now - 1.5e6 }] };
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
    pg('Botanical garden trip', GARDEN_NOTE(), { updatedAt: now - 5e4 }),
    pg('Movie list', '# Movie list\n\n1. *Past Lives*\n2. *Perfect Days*\n3. *Aftersun*\n', { updatedAt: now - 4.1e6 }),
    pg('Meeting with Prof. Weber', '# Meeting with Prof. Weber\n\nAsk about the seminar topic and whether the thesis can start in April.\n', { folderId: ideas.id, updatedAt: now - 4.6e6 }),
    pg('Flat chores', '# Flat chores\n\nBins on Tuesday, bathroom this week, plants every Sunday.\n', { updatedAt: now - 5.2e6 }),
  );
  const base: Dataset = { ...d, folders: [...d.folders, bio, ex, ideas, uniC, cook], items: [...items, pdf, annotatedReading(reading, bioSlides, note, now), bioSlides, note, sheet, demoNotebook(la.id, pdfId, now), ...pages] };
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
  // something in the Bin
  const old: Item = { id: uid('i'), kind: 'note', title: 'Old draft', folderId: null, createdAt: now - 9e8, updatedAt: now - 9e8, content: '# Old draft\n\nNotes from last term.\n' };
  const oldPdfId = uid('file');
  files.set(oldPdfId, URL.createObjectURL(binnedPdf()));
  const oldPdf: Item = { id: uid('i'), kind: 'pdf', title: 'Lecture 3 slides.pdf', folderId: la.id, createdAt: now - 1e9, updatedAt: now - 1e9, fileId: oldPdfId, mime: 'application/pdf', pages: 2 };
  const bin = [
    { id: uid('bin'), kind: 'item' as const, title: old.title, deletedAt: now - 3 * 864e5, folders: [], items: [old], decks: [], cards: [] },
    { id: uid('bin'), kind: 'item' as const, title: oldPdf.title, deletedAt: now - 864e5, folders: [], items: [oldPdf], decks: [], cards: [] },
  ];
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
  const quizzes = [{ id: uid('q'), deckId: '', quizId: quiz.id, at: now - 2 * 864e5, total: quiz.questions.length, correct: quiz.questions.length - 1, answered: quiz.questions.length, cardIds: quiz.questions.map((q) => q.id), marks: '1101' }];
  // MyCalendar's open uni tasks; the slides belong to one of them, so they are "to review"
  const lectureDay = (ago: number) => ({ date: todayKey(new Date(now - ago * 864e5)), start: now - ago * 864e5 });
  const uniTasks = [
    { id: 'demo-ut1', title: 'Rework lecture 4', course: 'Linear Algebra', kind: 'VL', ...lectureDay(1) },
    { id: 'demo-ut2', title: 'Exercise sheet 4', course: 'Linear Algebra', kind: 'Exercise', ...lectureDay(1), due: todayKey(new Date(now + 2 * 864e5)) },
    { id: 'demo-ut3', title: 'Rework lecture 7', course: 'Biology', kind: 'VL', ...lectureDay(0) },
  ];
  base.items = base.items.map((i) => (i.id === pdf.id ? { ...i, uniTasks: [uniTasks[0]] } : i));
  const past = demoHistory(now, { es, bio: bioG, la: laG });
  const out: Dataset = { ...base, uniTasks, deckGroups, quizSets, quizzes, bin, decks: [...decks, ...past.decks], cards: [...base.cards, ...learned, ...verbs.cards, ...food.cards, ...past.cards], reviews: past.reviews };
  // caught up: only what was due before stays due
  const later = { seenAt: now - 5 * 864e5, srs: { due: now + 6 * 864e5, interval: 11, ease: 2.5, reps: 3, lapses: 0, last: now - 5 * 864e5 } };
  const add = (d: Dataset, path: string, title: string, qa: [string, string][], inactive?: boolean): Dataset => {
    const at = ensureGroupPath(d, path);
    const more = importParsed(at.d, parseCardMarkdown(`---\ndeck: ${title}\n---\n\n${qa.map(([f, b]) => `## Q: ${f}\nA: ${b}\n`).join('\n')}`), { groupId: at.id!, origin: 'Workshop' });
    return { ...at.d, decks: [...at.d.decks, { ...more.deck, inactive }], cards: [...at.d.cards, ...more.cards.map((c) => ({ ...c, ...later }))] };
  };
  const full = MORE_SETS.reduce((d, [path, title, qa]) => add(d, path, title, qa), demoExam(demoQuizzes(out, la.id, now), la.id, now));
  const scaled = SCALE_SETS.reduce((d, [path, n, inactive]) => {
    const name = path.split(' / ').pop()!;
    for (let i = 1; i <= n; i++) d = add(d, path, name.length < 10 ? `${name}, set ${i}` : `Set ${i}`, i % 4 ? [['Placeholder', 'Placeholder']] : [], inactive);
    return d;
  }, full);
  return demoProjects(scaled, { la: la.id, bio: bio.id }, now);
}

/* ------------------------------------------------------------------ a note with pictures (inline + a gallery) */
/** a small flat illustration as an SVG data: URL (the preview has no server for picture files) */
function sketch(bg: string, body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${bg}"/>${body}</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
const LEAF = sketch('#dff0e2', '<path d="M200 260C120 230 90 140 200 40c110 100 80 190 0 220z" fill="#3f9a5b"/><path d="M200 260V60M200 120l-40-30M200 160l45-35M200 200l-50-30" stroke="#d9f2df" stroke-width="6" fill="none" stroke-linecap="round"/>');
const FERN = sketch('#e8f1e4', '<path d="M200 280C200 180 180 110 120 40" stroke="#2f6e3c" stroke-width="7" fill="none"/><g fill="#4d9a5e">' + Array.from({ length: 9 }, (_, i) => `<ellipse cx="${178 - i * 6}" cy="${250 - i * 24}" rx="${46 - i * 4}" ry="9" transform="rotate(${-20 - i * 3} ${178 - i * 6} ${250 - i * 24})"/><ellipse cx="${218 - i * 9}" cy="${244 - i * 24}" rx="${40 - i * 3}" ry="8" transform="rotate(${30 - i * 2} ${218 - i * 9} ${244 - i * 24})"/>`).join('') + '</g>');
const CACTUS = sketch('#f6ead7', '<rect x="120" y="240" width="160" height="50" rx="8" fill="#c9734a"/><rect x="175" y="70" width="50" height="180" rx="25" fill="#4f9b6a"/><rect x="120" y="130" width="40" height="70" rx="20" fill="#4f9b6a"/><rect x="240" y="110" width="40" height="80" rx="20" fill="#4f9b6a"/><rect x="140" y="180" width="50" height="22" fill="#4f9b6a"/><rect x="215" y="170" width="45" height="22" fill="#4f9b6a"/><circle cx="200" cy="66" r="14" fill="#f08bb0"/>');
const LILY = sketch('#dceaf5', '<ellipse cx="200" cy="220" rx="150" ry="40" fill="#5ea36f"/><path d="M200 210l-50-70 50 20 50-20z" fill="#f3b6cf"/><path d="M200 200l-25-95 25 40 25-40z" fill="#f7cde0"/><circle cx="200" cy="175" r="10" fill="#f4c542"/>');
const GREENHOUSE = sketch('#cfe3f3', '<path d="M60 250V140L200 60l140 80v110z" fill="#eef6fb" stroke="#7aa3c2" stroke-width="6"/><path d="M200 60v190M60 140h280M130 100v150M270 100v150" stroke="#7aa3c2" stroke-width="5"/><g fill="#4f9b6a"><circle cx="100" cy="225" r="22"/><circle cx="165" cy="230" r="18"/><circle cx="240" cy="222" r="24"/><circle cx="305" cy="230" r="18"/></g><rect x="40" y="250" width="320" height="18" fill="#9b7b5c"/>');

const GARDEN_NOTE = () => `# Botanical garden trip

Biology field trip, Saturday. The tropical greenhouse was the best part:

![Greenhouse|360](${GREENHOUSE})

What we saw, for the plant families sheet:

::: gallery m
![Monstera leaf](${LEAF}) Split leaves let wind and light through
![Tree fern](${FERN}) Spores under the fronds, no seeds
![Barrel cactus](${CACTUS}) Stores water, spines are leaves
![Water lily](${LILY}) Stomata on the upper side of the leaf
:::

- [ ] Label the photos for the sheet
- [ ] Ask about the seed bank tour
`;
