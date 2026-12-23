/*
 * The example library (one folder, a lecture note and a card set linked to it, a welcome page), so every card type,
 * the highlight animation and the "Show in notes" jump can be tried at once. Demo mode builds on it
 * (src/lib/demoData.ts). Fresh installs start empty; installs from before demo mode got it on their first start, and
 * `removeExamples` (Settings → Demo mode) moves it to the Bin.
 */
import { emptyDataset, type Dataset, type Item } from '../types';
import { binOf } from './bin';
import { parseCardMarkdown } from './cardFormat';
import { importParsed } from './importers';
import { uid } from './ids';

export const SAMPLE_NOTE = `# Eigenvalues and eigenvectors

These notes belong to the example set **Eigenvalues**. Every card in that set links to a section here.

## Definition 4.3

Let $A$ be an $n \\times n$ matrix. A scalar $\\lambda$ is an ==eigenvalue== of $A$ if there is a vector $v \\neq 0$ with

$$A v = \\lambda v.$$

Such a $v$ is an **eigenvector** for $\\lambda$.

## The characteristic polynomial

$\\lambda$ is an eigenvalue exactly when $A - \\lambda I$ is not invertible, i.e. when

$$\\chi_A(t) = \\det(A - t I) = 0.$$

So the eigenvalues are the ==roots of the characteristic polynomial==.

## Example 4.5

For $A = \\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$ we get $\\chi_A(t) = (2-t)^2 - 1 = (t-1)(t-3)$, so the eigenvalues are $1$ and $3$.

## Rotations

The rotation by 90° in the plane, $\\begin{pmatrix} 0 & -1 \\\\ 1 & 0 \\end{pmatrix}$, has $\\chi(t) = t^2 + 1$ — no real roots, so
**no real eigenvalue**. Over $\\mathbb{C}$ it has $\\pm i$.

## Trace and determinant

The sum of the eigenvalues (with multiplicity) is the ==trace==, their product is the ==determinant==.
`;

export const SAMPLE_CARDS = `---
deck: Eigenvalues (example)
description: Try every card type — delete this set whenever you like
source: Lecture 4 – Eigenvalues
tags: [example]
---

## Q: What is an eigenvalue of a square matrix $A$?
A: A scalar $\\lambda$ with ==$Av = \\lambda v$== for some vector $v \\neq 0$.
@source [[#Definition 4.3]]

## GAP
The eigenvalues of $A$ are the {{roots}} of the {{characteristic polynomial|χ}}.
? Because $Av=\\lambda v$ has a solution $v \\ne 0$ exactly when $\\det(A-\\lambda I)=0$.
@source [[#The characteristic polynomial]]

## MC: Which are the eigenvalues of $\\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$?
- [x] 1 and 3
- [ ] 2 and 2
- [ ] 0 and 4
- [ ] −1 and 3
? $\\chi(t) = (t-1)(t-3)$
@source [[#Example 4.5]]

## TF: Every real $2 \\times 2$ matrix has a real eigenvalue.
= false
? The rotation by 90° has $\\chi(t)=t^2+1$ — =={pink}no real roots==.
@source [[#Rotations]]

## Q: How are the eigenvalues related to trace and determinant?
A: Their sum is the ==trace==, their product is the =={green}determinant==.
@hint Think of $\\chi(t)$ written out for a 2×2 matrix.
@source [[#Trace and determinant]]
`;

export function seedDataset(): Dataset {
  const d = emptyDataset();
  const now = Date.now();
  const folder = { id: uid('f'), name: 'Linear Algebra', parentId: null, color: '#f4ad55', createdAt: now };
  const note: Item = {
    id: uid('i'),
    kind: 'note',
    title: 'Lecture 4 – Eigenvalues',
    folderId: folder.id,
    createdAt: now,
    updatedAt: now,
    content: SAMPLE_NOTE,
  };
  const welcome: Item = {
    id: uid('i'),
    kind: 'note',
    title: 'Welcome to MyStudy',
    folderId: null,
    space: 'pages',
    pinned: true,
    createdAt: now - 1000,
    updatedAt: now - 1000,
    content: `# Welcome to MyStudy

- **Notes**: quick notes for anything, from anywhere with ⌘N. They save by themselves; sort them into coloured collections, pin the ones you need, or make one temporary.
- **Library**: import PDFs, images and Markdown, or write pages. Open several side by side: drag a tab to an edge of a window, or use the window buttons (split, float, dock).
- **Flashcards**: review what's due. Cards can be questions, multiple choice, gap texts or true / false, with ==highlights== and links back to your notes.
- **Supersets**: group sets on the Flashcards page (Languages › Spanish, Uni › Semester › Course) and study any level at once.
- **Quizzes**: pick notes, PDFs or a folder and Claude writes a quiz on them.
- **New card sets**: New on the Flashcards page: write cards, import CSV / Anki / Card Markdown files, or let the **Deck Tailor** make them with Claude.
- **Settings**: switch between the three designs, connect a MyCalendar habit, and set up Claude.

Try the example set *Eigenvalues (example)* — its cards jump to [[Lecture 4 – Eigenvalues#Definition 4.3]].
`,
  };
  const base = { ...d, folders: [folder], items: [welcome, note] };
  const parsed = parseCardMarkdown(SAMPLE_CARDS);
  const { deck, cards } = importParsed(base, parsed, { folderId: folder.id, origin: 'Example' });
  return { ...base, decks: [deck], cards };
}

const WELCOME_TITLE = 'Welcome to MyStudy';
const SAMPLE_NOTE_TITLE = 'Lecture 4 – Eigenvalues';
const SAMPLE_DECK_TITLE = 'Eigenvalues (example)';

/** the example pages / set / folder a first start used to create, as long as they are still recognisably untouched
 *  examples (same title and content; the folder only when nothing else is in it) */
export function findExamples(d: Dataset): { items: string[]; decks: string[]; folders: string[] } {
  const items = d.items
    .filter(
      (i) =>
        (i.title === WELCOME_TITLE && i.space === 'pages' && (i.content ?? '').startsWith('# Welcome to MyStudy')) ||
        (i.title === SAMPLE_NOTE_TITLE && i.content === SAMPLE_NOTE),
    )
    .map((i) => i.id);
  const decks = d.decks.filter((k) => k.title === SAMPLE_DECK_TITLE && k.origin === 'Example').map((k) => k.id);
  const gone = new Set([...items, ...decks]);
  const folders = d.folders
    .filter(
      (f) =>
        f.name === 'Linear Algebra' &&
        !f.space &&
        !d.folders.some((x) => x.parentId === f.id) &&
        d.items.every((i) => i.folderId !== f.id || gone.has(i.id)) &&
        d.decks.every((k) => k.folderId !== f.id || gone.has(k.id)) &&
        (items.length > 0 || decks.length > 0),
    )
    .map((f) => f.id);
  return { items, decks, folders };
}

export const hasExamples = (d: Dataset) => {
  const x = findExamples(d);
  return x.items.length + x.decks.length > 0;
};

/** pure: moves the examples to the Bin (each its own entry, so they can be restored) */
export function removeExamples(d: Dataset): Dataset {
  const x = findExamples(d);
  let out = d;
  for (const id of x.decks) out = binOf(out, 'deck', id).data;
  for (const id of x.items) out = binOf(out, 'item', id).data;
  for (const id of x.folders) out = binOf(out, 'folder', id).data;
  return out;
}
