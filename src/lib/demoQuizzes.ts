/*
 * Demo data for the Quizzes page: lectures in a few folders, most with a quiz, some taken several times (with right / wrong
 * per question), two unfinished, some without a quiz. The questions of a subject repeat between its quizzes.
 */
import type { Dataset, Folder, Item, QuizResult, QuizSet } from '../types';
import { quizFromMarkdown } from './quizzes';
import { uid } from './ids';

/** question | right answer | wrong answers … | why; a leading !T / !F = true / false: statement | why */
const BANK: Record<string, string> = {
  la: `What is det(AB) for square matrices?|det A · det B|det A + det B|det(A + B)|It can't be known|The determinant of a product is the product of the determinants.
Av = λv with v ≠ 0. What is λ called?|An eigenvalue|A pivot|The rank|The trace|v keeps its direction and only changes length, by the factor λ.
!F A matrix with determinant 0 has an inverse.|It squashes space flat, and nothing can undo that.
How many pivots does an invertible 3 × 3 matrix have?|3|2|1|0|Every row and every column needs one.
What is the trace of a matrix?|The sum of its diagonal|The product of its diagonal|Its largest entry|Its number of rows|It also equals the sum of the eigenvalues.
!T Two orthogonal vectors have the dot product 0.|The dot product contains the cosine of the angle, and cos 90° is 0.
What are the eigenvalues of a triangular matrix?|Its diagonal entries|Its row sums|All 1|All 0|det(A − λI) is then just the product of the diagonal.`,
  st: `What does the standard deviation measure?|How far values spread around the mean|The middle value|The most common value|The size of the sample|It is the square root of the variance.
!F A p-value is the probability that the null hypothesis is true.|It is the chance of data at least this extreme if the null hypothesis holds.
How much of a normal distribution lies within 1 standard deviation?|About 68%|About 50%|About 95%|About 99%|Two standard deviations hold about 95%.
What is a type I error?|Rejecting a true null hypothesis|Keeping a false null hypothesis|A sample that is too small|A wrong mean|Its probability is the significance level.
Which of these reacts most to outliers?|The mean|The median|The mode|The interquartile range|Every value counts towards the mean, however extreme.
!T The variance is the square of the standard deviation.|That is why its unit is squared too.
Which distribution counts successes in n independent trials?|Binomial|Normal|Exponential|Uniform|Every trial has the same chance of success.`,
  es: `Preterite of “hablar”: yo …|hablé|hablaba|hablo|hablaré|Regular -ar verbs end in -é in the first person.
What does “la cuenta” mean in a restaurant?|The bill|The menu|The starter|The tip|“La cuenta, por favor” asks for it.
!T “Ser” and “ir” share the same preterite forms.|Fui, fuiste, fue … Only the context tells them apart.
Preterite of “tener”: él …|tuvo|tenía|tiene|tendrá|The stem changes to tuv-.
What is a strawberry?|la fresa|la frambuesa|la manzana|la uva|La frambuesa is the raspberry.
!T “Ayer” usually goes with the preterite.|It names a finished moment in the past.`,
  al: `How long does binary search take at worst?|O(log n)|O(n)|O(1)|O(n log n)|Every step halves what is left.
!T Merge sort is stable.|Equal entries keep their order when two halves are merged.
What is the worst case of quicksort?|O(n²)|O(n log n)|O(n)|O(log n)|It happens when the pivot is always the smallest or largest entry.
Which structure does breadth-first search use?|A queue|A stack|A heap|A hash map|What was found first is visited first.
How long does a lookup in a hash table take on average?|O(1)|O(log n)|O(n)|O(n log n)|The hash leads straight to the slot.
!T Insertion sort is fast on almost sorted lists.|Each entry then moves only a few places.`,
};
const question = (l: string) => {
  if (l[0] === '!') {
    const [q, why] = l.slice(3).split('|');
    return `## TF: ${q}\n= ${l[1] === 'T'}\n? ${why}\n`;
  }
  const [q, right, ...rest] = l.split('|');
  const why = rest.pop();
  return `## MC: ${q}\n- [x] ${right}\n${rest.map((o) => `- [ ] ${o}`).join('\n')}\n? ${why}\n`;
};

type Lecture = [no: number, name: string, attempts?: [daysAgo: number, marks: string][]];
/** an attempt with fewer marks than questions is unfinished; no attempts = no quiz, [] = a quiz not taken yet */
const LECTURES: Record<string, Lecture[]> = {
  la: [
    [1, 'Vectors', [[18, '1011010'], [11, '1111011'], [4, '1111111']]],
    [2, 'Matrices', [[15, '0101001'], [6, '1111011']]],
    [3, 'Determinants', [[9, '1101110'], [5, '1111011']]],
    [5, 'Diagonalisation', [[1.2, '1110111']]],
    [6, 'Orthogonality', []],
    [7, 'Least squares'],
    [8, 'Singular values'],
  ],
  st: [
    [1, 'Distributions', [[14, '1101101'], [6, '1111101']]],
    [2, 'Confidence intervals', [[8, '1011101']]],
    [3, 'Hypothesis tests', [[4, '1001001'], [2, '1001100']]],
    [4, 'Regression', [[1.4, '101']]],
    [5, 'Correlation'],
  ],
  al: [
    [1, 'Big O', [[13, '110111'], [7, '111111']]],
    [2, 'Sorting', [[9, '100110'], [0.2, '10']]],
    [3, 'Graph search', []],
    [4, 'Hashing'],
  ],
  es: [
    [1, 'Past tense', [[10, '110111'], [3, '111111']]],
    [2, 'Food words', [[12, '011011'], [3.3, '110110']]],
    [3, 'Subjunctive'],
  ],
};

export function demoQuizzes(d: Dataset, laId: string, now: number): Dataset {
  const folder = (name: string, color: string, parentId: string | null = null): Folder => ({ id: uid('f'), name, parentId, color, createdAt: now });
  const cs = folder('Computer Science', '#a99cf0');
  const al = folder('Algorithms', '#a99cf0', cs.id);
  const st = folder('Statistics', '#9ec9d9', cs.id);
  const es = folder('Spanish', '#f2a07b');
  const at: Record<string, string> = { la: laId, st: st.id, al: al.id, es: es.id };
  let out: Dataset = { ...d, folders: [...d.folders, cs, al, st, es] };
  const quizSets: QuizSet[] = [];
  const quizzes: QuizResult[] = [];
  for (const [key, list] of Object.entries(LECTURES)) {
    const bank = BANK[key].split('\n');
    for (const [no, name, attempts] of list) {
      const made = now - (30 - no) * 864e5;
      const doc: Item = { id: uid('i'), kind: 'note', title: `Lecture ${no} – ${name}`, folderId: at[key], createdAt: made, updatedAt: made, content: `# ${name}\n\n${bank.map((l) => `- ${l.split('|').pop()}`).join('\n')}\n` };
      out = { ...out, items: [...out.items, doc] };
      if (!attempts) continue;
      const lines = bank.map((_, i) => bank[(i + no) % bank.length]);
      const quiz: QuizSet = { ...quizFromMarkdown(out, lines.map(question).join('\n'), { sources: [doc], title: name, origin: 'Claude' }).quiz, createdAt: made + 36e5 };
      quizSets.push(quiz);
      for (const [ago, marks] of attempts)
        quizzes.push({ id: uid('q'), deckId: '', quizId: quiz.id, at: now - ago * 864e5, total: quiz.questions.length, correct: [...marks].filter((m) => m === '1').length, answered: marks.length, cardIds: quiz.questions.map((q) => q.id), marks });
    }
  }
  return { ...out, quizSets: [...out.quizSets, ...quizSets], quizzes: [...out.quizzes, ...quizzes] };
}
