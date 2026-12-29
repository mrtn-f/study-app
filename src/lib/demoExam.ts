/* Demo data: the Linear Algebra exam with cards for its lectures, so the exam plan has something to plan (demoData.ts). */
import type { Card, Dataset } from '../types';
import { ensureGroupPath } from './supersets';
import { importParsed } from './importers';
import { parseCardMarkdown } from './cardFormat';
import { todayKey } from './ids';
import { lectureNo } from './quizPage';

const DAY = 864e5;
/** lecture number → its cards, and how many of them sit already */
const CARDS: Record<number, [known: number, qa: [string, string][]]> = {
  1: [6, [['When are vectors linearly independent?', 'Only the zero combination gives the zero vector'], ['What is a basis?', 'A linearly independent set that spans the space'], ['What is the dimension of a space?', 'The number of vectors in a basis'], ['When are two vectors orthogonal?', 'Their dot product is $0$'], ['How long is $(3, 4)$?', '$5$'], ['What is a subspace?', 'A subset closed under addition and scaling']]],
  2: [5, [['When does $AB$ exist?', 'Columns of $A$ = rows of $B$'], ['What is $(AB)^T$?', '$B^T A^T$'], ['What is $(AB)^{-1}$?', '$B^{-1} A^{-1}$'], ['What is the rank of a matrix?', 'The dimension of its column space'], ['What does the rank-nullity theorem say?', '$\\text{rank} + \\text{nullity} = n$'], ['Is $AB = BA$?', 'In general not']]],
  3: [4, [['What is $\\det \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$?', '$ad - bc$'], ['When is $A$ invertible?', 'Exactly when $\\det A \\neq 0$'], ['What is $\\det(AB)$?', '$\\det A \\cdot \\det B$'], ['What does swapping two rows do to the determinant?', 'It changes the sign'], ['What does $|\\det A|$ measure?', 'How the map scales volume'], ['What is the determinant of a triangular matrix?', 'The product of the diagonal']]],
  4: [2, [['How do you find eigenvalues?', 'Solve $\\det(A - \\lambda I) = 0$'], ['What is the eigenspace of $\\lambda$?', 'The kernel of $A - \\lambda I$'], ['What is the sum of the eigenvalues?', 'The trace'], ['What is the product of the eigenvalues?', 'The determinant']]],
  5: [0, [['When is $A$ diagonalisable?', 'When it has a basis of eigenvectors'], ['What stands in $D$ of $A = PDP^{-1}$?', 'The eigenvalues'], ['What stands in the columns of $P$?', 'The eigenvectors'], ['How do you compute $A^{10}$ quickly?', '$P D^{10} P^{-1}$'], ['Are $n$ different eigenvalues enough?', 'Yes, then $A$ is diagonalisable']]],
  6: [0, [['What is an orthonormal basis?', 'Unit vectors, orthogonal in pairs'], ['What does Gram–Schmidt do?', 'It turns a basis into an orthonormal one'], ['What is $Q^{-1}$ for an orthogonal matrix?', '$Q^T$'], ['How do you project $b$ onto $a$?', '$\\frac{a \\cdot b}{a \\cdot a}\\, a$']]],
  7: [0, [['What are the normal equations?', '$A^T A x = A^T b$'], ['What does least squares minimise?', '$\\|Ax - b\\|^2$'], ['When is the solution unique?', 'When the columns of $A$ are independent']]],
  8: [0, [['What is the singular value decomposition?', '$A = U \\Sigma V^T$'], ['What are the singular values?', 'Roots of the eigenvalues of $A^T A$'], ['Does every matrix have an SVD?', 'Yes']]],
};

/** the exam in 45 days, no cards on Sundays; the first four lectures are read */
export function demoExam(d0: Dataset, folderId: string, now: number): Dataset {
  const lectures = d0.items.filter((i) => i.folderId === folderId && i.space !== 'pages' && CARDS[lectureNo(i.title) ?? 0]);
  const at = ensureGroupPath(d0, 'Uni / Winter term / Linear Algebra');
  const d = at.d;
  let deck: Dataset['decks'][number] | undefined;
  const cards: Card[] = [];
  for (const [no, [known, qa]] of Object.entries(CARDS)) {
    const from = lectures.find((i) => lectureNo(i.title) === +no);
    if (!from) continue;
    const more = importParsed(d, parseCardMarkdown(`---\ndeck: Exam cards\n---\n\n${qa.map(([f, b]) => `## Q: ${f}\nA: ${b}\n`).join('\n')}`), { groupId: at.id!, origin: 'Workshop' });
    deck ??= more.deck;
    cards.push(...more.cards.map((c, k): Card => ({
      ...c, deckId: deck!.id, source: { itemId: from.id }, createdAt: now - 9 * DAY + +no * 1000 + k, seenAt: now - 5 * DAY,
      ...(+no > 4 ? {} : { srs: k < known ? { due: now + (2 + ((k * 5 + +no) % 13)) * DAY, interval: 12, ease: 2.5, reps: 3, lapses: 0, last: now - 5 * DAY } : { due: now - DAY, interval: 2, ease: 2.3, reps: 2, lapses: 1, last: now - 3 * DAY } }),
    })));
  }
  if (!deck) return d;
  const sheets = d.items.filter((i) => i.folderId !== folderId && d.folders.find((f) => f.id === i.folderId)?.parentId === folderId).map((i) => i.id);
  return {
    ...d,
    decks: [...d.decks, deck],
    cards: [...d.cards, ...cards],
    items: d.items.map((i) => (lectures.includes(i) && lectureNo(i.title)! < 5 ? { ...i, readAt: now - (12 - 2 * lectureNo(i.title)!) * DAY } : i)),
    exams: [{ id: 'demo-exam', title: 'Linear Algebra exam', date: todayKey(new Date(now + 45 * DAY)), eventId: 'ex1', folderIds: [folderId], skip: sheets, restDays: [0], createdAt: now - 6 * DAY, updatedAt: now - 6 * DAY }],
  };
}
