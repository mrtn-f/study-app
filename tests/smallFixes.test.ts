/* The smaller problems from the review of Dec 29: event counts, formulas as text, quizzes in the Bin, undone ratings. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { emptyDataset, type Dataset, type Item } from '../src/types';
import { binOf, restoreOf } from '../src/lib/bin';
import { fileIdsOf } from '../src/lib/files';
import { merge3 } from '../src/lib/merge';
import { freshTitle, snippet, titleFrom } from '../src/lib/notes';
import { mathToText, texText } from '../src/lib/texText';

describe('MyCalendar events that repeat', () => {
  const home = mkdtempSync(join(tmpdir(), 'mystudy-cal-'));
  const file = join(home, 'calendar-data.json');
  let cal: typeof import('../server/calendar');
  beforeAll(async () => {
    vi.resetModules();
    vi.doMock('../server/paths', async (orig) => ({ ...(await orig<object>()), CALENDAR_FILE: file }));
    cal = await import('../server/calendar');
  });
  afterAll(() => (vi.doUnmock('../server/paths'), rmSync(home, { recursive: true, force: true })));
  const days = (start: Date, recurrence: object, exdates: string[] = [], n = 120) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ rev: 1, user: { events: [{ id: 'e', title: 'E', start: +start, end: +start + 36e5, recurrence, exdates }] } }));
    return Array.from({ length: n }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12))
      .filter((d) => cal.calendarToday(d).events.length)
      .map((d) => `${d.getMonth() + 1}/${d.getDate()}`);
  };
  it('REPORTED: three times from 6 October is over on 20 October', () => {
    expect(days(new Date(2026, 9, 6, 9), { freq: 'weekly', interval: 1, count: 3 })).toEqual(['10/6', '10/13', '10/20']);
  });
  it('counts several weekdays, every second week, and days that were taken out', () => {
    expect(days(new Date(2026, 9, 6, 9), { freq: 'weekly', interval: 2, byWeekday: [2, 4], count: 4 })).toEqual(['10/6', '10/8', '10/20', '10/22']);
    expect(days(new Date(2026, 9, 6, 9), { freq: 'daily', interval: 1, count: 4 }, ['2026-10-07'])).toEqual(['10/6', '10/8', '10/9']);
  });
  it('monthly on the second Tuesday or the last Friday', () => {
    expect(days(new Date(2026, 9, 13, 9), { freq: 'monthly', interval: 1, monthlyMode: 'weekday', count: 3 })).toEqual(['10/13', '11/10', '12/8']);
    expect(days(new Date(2026, 9, 30, 9), { freq: 'monthly', interval: 1, monthlyMode: 'weekday' }, [], 70)).toEqual(['10/30', '11/27', '12/25']);
  });
});

describe('formulas as text', () => {
  it.each([
    ['\\det(A - \\lambda I) = 0', 'det(A − λI) = 0'],
    ['\\frac{a}{b} \\leq x^2', 'a/b ≤ x²'],
    ['x_{1,2} = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', 'x_(1,2) = (−b ± √(b²−4ac))/2a'],
    ['\\sum_{i=1}^{n} a_i', '∑ᵢ₌₁ⁿ aᵢ'],
    ['A \\in \\mathbb{R}^{n \\times n}', 'A ∈ ℝ^(n × n)'],
    ['f\\colon \\text{rank}(A) \\to \\{0, 1\\}', 'fcolon rank(A) → {0, 1}'],
    ['e^{-x} \\cdot 90^\\circ', 'e^(−x) · 90°'],
    ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', 'a b ; c d'],
  ])('%s', (tex, text) => expect(texText(tex)).toBe(text));
  it('never hangs or throws on half-typed input', () => {
    for (const t of ['\\frac{', '{{{', '^', '_', 'x^', '\\', '}{', '\\sqrt[3', '^'.repeat(200), '{'.repeat(3000)]) expect(typeof texText(t)).toBe('string');
  });
  it('REPORTED: previews and titles read like the formula', () => {
    const md = 'Why is $\\det(A - \\lambda I) = 0$?\n\nIt costs $5 and $6. `$x$` stays.';
    expect(snippet(md)).toBe('Why is det(A − λI) = 0? It costs $5 and $6. $x$ stays.');
    expect(titleFrom(md)).toBe('Why is det(A − λI) = 0?');
    expect(snippet('A $a_1 * b_1 * c$ and *more*')).toBe('A a₁ * b₁ * c and more');
    expect(mathToText('no math \\$5 here')).toBe('no math \\$5 here');
  });
  it('titles older versions took from a formula are taken again, typed ones never change', () => {
    const i = { kind: 'note', title: 'Why is \\det(A)', content: 'Why is $\\det(A)$', autoTitle: true } as Item;
    expect(freshTitle(i).title).toBe('Why is det(A)');
    const own = { ...i, autoTitle: undefined };
    expect(freshTitle(own)).toBe(own);
  });
});

describe('quizzes in the Bin', () => {
  const quiz = { id: 'z1', title: 'Cells', sourceItemIds: [], folderId: 'gone', questions: [{ id: 'q', type: 'basic', front: '![](file:pic12345)' }], createdAt: 1, updatedAt: 1 };
  const d = { ...emptyDataset(), quizSets: [quiz], quizzes: [{ id: 'r1', quizId: 'z1' }, { id: 'r2', quizId: 'other' }] } as unknown as Dataset;
  it('REPORTED: a deleted quiz waits there with its results and comes back', () => {
    const { data, entryId } = binOf(d, 'quiz', 'z1');
    expect([data.quizSets.length, data.quizzes.map((q) => q.id)]).toEqual([0, ['r2']]);
    expect(data.bin[0]).toMatchObject({ kind: 'quiz', title: 'Cells' });
    expect([...fileIdsOf(data)]).toEqual(['pic12345']); // its pictures are kept
    const back = restoreOf(data, entryId);
    expect(back.quizSets).toEqual([{ ...quiz, folderId: null }]);
    expect(back.quizzes.map((q) => q.id).sort()).toEqual(['r1', 'r2']);
    expect(back.bin).toEqual([]);
  });
});

it('a rating taken back stays taken back in the sync', () => {
  const card = (last: number, reps: number) => ({ id: 'c', srs: { due: 1, interval: 1, ease: 2.5, reps, lapses: 0, last } });
  const rated = { ...emptyDataset(), cards: [card(200, 0)], reviews: [{ cardId: 'c', deckId: 'd', at: 200, grade: 1 }] };
  const undone = { ...rated, cards: [card(100, 4)], reviews: [] };
  const other = { ...rated, decks: [{ id: 'new' }] };
  for (const m of [merge3(rated, undone, other), merge3(rated, other, undone)] as unknown as Dataset[]) {
    expect(m.cards[0].srs.reps).toBe(4);
    expect(m.reviews).toEqual([]);
    expect(m.decks).toHaveLength(1);
  }
});

it('the iPad app makes its first screen in code (a class named in the storyboard was not found: black screen)', () => {
  const ios = (f: string) => readFileSync(join(__dirname, '../ios/App/App', f), 'utf8');
  expect(ios('Base.lproj/Main.storyboard')).not.toContain('customClass');
  expect(ios('SceneDelegate.swift')).toContain('window.rootViewController = StudyViewController()');
});
