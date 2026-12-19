import { describe, expect, it } from 'vitest';
import { askLine, asksOf, cardText, deckAskCount, parseSummary, removeAsk, saveAsk, type AskTarget } from '../src/lib/asks';
import { parseCardMarkdown, toCardMarkdown } from '../src/lib/cardFormat';
import { importParsed, newSrs } from '../src/lib/importers';
import { quizFromMarkdown } from '../src/lib/quizzes';
import { emptyDataset, type AskNote, type Card, type Dataset } from '../src/types';

const card = (id: string, extra: Partial<Card> = {}): Card => ({ id, deckId: 'k1', type: 'basic', front: 'What is λ?', back: 'An eigenvalue', srs: newSrs(), createdAt: 0, ...extra });
const note = (id: string, q = 'Why?'): AskNote => ({ id, q, a: 'Because **this**.', at: 1 });

function data(): Dataset {
  const d = emptyDataset();
  return {
    ...d,
    cards: [card('c1'), card('c2')],
    items: [{ id: 'n1', kind: 'note', title: 'Lecture 4', folderId: null, createdAt: 0, updatedAt: 0, content: '# Hi' }],
    quizSets: [{ id: 'z1', title: 'Quiz', sourceItemIds: ['n1'], folderId: null, createdAt: 0, updatedAt: 0, questions: [{ id: 'q1', type: 'tf', front: 'Sky is blue', truth: true }] }],
  };
}

describe('saved Claude questions', () => {
  it('saves, replaces and removes them on cards, quiz questions and documents', () => {
    const targets: AskTarget[] = [{ kind: 'card', id: 'c1' }, { kind: 'quiz', quizId: 'z1', id: 'q1' }, { kind: 'item', id: 'n1' }];
    for (const t of targets) {
      let d = saveAsk(data(), t, note('a1'));
      d = saveAsk(d, t, note('a2', 'How?'));
      expect(asksOf(d, t).map((n) => n.q)).toEqual(['Why?', 'How?']);
      d = saveAsk(d, t, { ...note('a1'), q: 'Why exactly?' });
      expect(asksOf(d, t)).toHaveLength(2);
      d = removeAsk(removeAsk(d, t, 'a1'), t, 'a2');
      expect(asksOf(d, t)).toEqual([]);
    }
    // the other card is untouched; an emptied list is dropped
    const d = removeAsk(saveAsk(data(), targets[0], note('a1')), targets[0], 'a1');
    expect(d.cards[0].asks).toBeUndefined();
    expect(deckAskCount(saveAsk(data(), targets[0], note('a1')), 'k1')).toBe(1);
  });

  it('writes a card out for Claude with the right answer', () => {
    expect(cardText({ type: 'mc', front: 'Pick', options: [{ text: 'A', correct: false }, { text: 'B', correct: true }] })).toContain('- [x] B');
    expect(cardText({ type: 'tf', front: 'Sky is green', truth: false })).toContain('Correct answer: false');
    expect(cardText(card('c'))).toContain('Answer: An eigenvalue');
  });

  it('reads the summary reply, also fenced or with words around it', () => {
    expect(parseSummary('{"question":"Why?","answer":"Short."}')).toEqual({ q: 'Why?', a: 'Short.' });
    expect(parseSummary('Here:\n```json\n{"question": "Q", "answer": "A $x$"}\n```')).toEqual({ q: 'Q', a: 'A $x$' });
    expect(parseSummary('no json')).toBeNull();
    expect(parseSummary('{"question":"Q","answer":""}')).toBeNull();
  });

  it('lists one line per saved question', () => {
    expect(askLine({ ...note('a'), quote: 'the  selected\nwords' })).toBe('on “the selected words”: Why? → Because this.');
  });
});

describe('@ask / @answer in Card Markdown', () => {
  const asks = [
    { q: 'Why is it called eigen?', a: 'German for "own".\n\n- a list\n- $x^2$' },
    { q: 'Second one', a: 'Yes.' },
  ];
  it('round-trips only when asked to', () => {
    const c = { ...card('c1'), asks: asks.map((a, i) => ({ ...a, id: `a${i}`, at: i })) };
    const without = toCardMarkdown({ deck: 'Set' }, [c]);
    expect(without).not.toContain('@ask');
    const md = toCardMarkdown({ deck: 'Set' }, [c], () => undefined, { asks: true });
    expect(md).toContain('@ask Why is it called eigen?\n@answer German for "own".\n@answer\n@answer - a list');
    const p = parseCardMarkdown(md);
    expect(p.errors).toEqual([]);
    expect(p.cards[0].back).toBe('An eigenvalue');
    expect(p.cards[0].asks).toEqual(asks);
  });

  it('ignores an @answer without a question and empty questions', () => {
    const p = parseCardMarkdown('## Q: A\nB\n@answer stray\n@ask\n@answer nothing');
    expect(p.cards[0].asks).toBeUndefined();
    expect(p.cards[0].back).toBe('B');
  });

  it('saves them on imported cards and quiz questions', () => {
    const md = '---\ndeck: S\n---\n## TF: Sky is blue\n= true\n@ask Why?\n@answer Light scatters.\n';
    const parsed = parseCardMarkdown(md);
    const { cards } = importParsed(emptyDataset(), parsed, {});
    expect(cards[0].asks?.[0]).toMatchObject({ q: 'Why?', a: 'Light scatters.' });
    expect(cards[0].asks?.[0].id).toBeTruthy();
    const z = quizFromMarkdown(emptyDataset(), md, { sources: [] });
    expect(z.quiz.questions[0].asks?.[0].q).toBe('Why?');
  });
});

describe('answers saved as comments', () => {
  it('read as "Asked Claude" in lists and exports', async () => {
    const { commentBody, commentsMarkdown } = await import('../src/lib/comments');
    const c = { id: 'c', quote: 'the words', text: 'Because.', createdAt: 0, ai: { q: 'Why?' } };
    expect(commentBody(c)).toBe('Asked Claude: Why? — Because.');
    expect(commentBody({ text: 'plain' })).toBe('plain');
    expect(commentsMarkdown({ comments: [c] })).toContain('“the words”: Asked Claude: Why? — Because.');
  });
});
