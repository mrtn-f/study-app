import { reachTrouble } from '../src/lib/claudeApi';
import { describe, expect, it } from 'vitest';
import { askLine, asksOf, cardText, deckAskCount, historyFor, moreOf, parseSummary, removeAsk, saveAsk, turnsOf, type AskTarget } from '../src/lib/asks';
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

describe('follow-up questions', () => {
  it('a conversation is the first question + answer, then the follow-ups', () => {
    const n = { q: 'Why?', a: 'Because.', more: [{ q: 'And then?', a: 'Then this.', at: 5 }] };
    expect(turnsOf(n)).toEqual([
      { q: 'Why?', a: 'Because.' },
      { q: 'And then?', a: 'Then this.' },
    ]);
    expect(turnsOf({ q: 'Q', a: 'A' })).toEqual([{ q: 'Q', a: 'A' }]);
  });

  it('stores the follow-ups and keeps the time of the ones already saved', () => {
    const turns = [
      { q: 'Why?', a: 'Because.' },
      { q: 'And then?', a: 'Then this.' },
      { q: 'Last?', a: 'Yes.' },
    ];
    expect(moreOf(turns, [{ q: 'And then?', a: 'Then this.', at: 5 }], 99)).toEqual([
      { q: 'And then?', a: 'Then this.', at: 5 },
      { q: 'Last?', a: 'Yes.', at: 99 },
    ]);
    expect(moreOf(turns.slice(0, 1))).toBeUndefined();
  });

  it('sends the newest turns and always the first one when the conversation is long', () => {
    const long = 'x'.repeat(10_000);
    const turns = [{ q: 'First', a: 'a' }, ...[1, 2, 3, 4].map((i) => ({ q: `Q${i}`, a: long }))];
    const h = historyFor(turns, 25_000);
    expect(h[0].q).toBe('First');
    expect(h.map((t) => t.q)).toEqual(['First', 'Q3', 'Q4']);
  });

  it('round-trips in Card Markdown as @followup lines', () => {
    const asks = [{ q: 'Why?', a: 'Because.', more: [{ q: 'And then?', a: 'Line 1\nLine 2' }] }, { q: 'Other', a: 'Yes.' }];
    const c = { ...card('c1'), asks: asks.map((a, i) => ({ ...a, id: `a${i}`, at: i, ...(a.more ? { more: a.more.map((t) => ({ ...t, at: 1 })) } : {}) })) };
    const md = toCardMarkdown({ deck: 'Set' }, [c], () => undefined, { asks: true });
    expect(md).toContain('@ask Why?\n@answer Because.\n@followup And then?\n@answer Line 1\n@answer Line 2\n@ask Other');
    expect(parseCardMarkdown(md).cards[0].asks).toEqual(asks);
    const { cards } = importParsed(emptyDataset(), parseCardMarkdown(md), {});
    expect(cards[0].asks?.[0].more?.[0]).toMatchObject({ q: 'And then?', a: 'Line 1\nLine 2' });
  });

  it('lists follow-ups in one-line summaries and comment exports', async () => {
    const { commentBody } = await import('../src/lib/comments');
    expect(askLine({ id: 'a', q: 'Why?', a: 'Because.', at: 0, more: [{ q: 'And?', a: 'So.', at: 1 }] })).toBe('Why? → Because. | follow-up: And? → So.');
    expect(commentBody({ text: 'Because.', ai: { q: 'Why?', more: [{ q: 'And?', a: 'So.', at: 1 }] } })).toBe('Asked Claude: Why? — Because.\nFollow-up: And? — So.');
  });

  it('puts the earlier conversation into the prompt of a follow-up', async () => {
    const { askPrompt } = await import('../src/lib/claudePrompts');
    const p = askPrompt({ question: 'And then?', about: 'selection', selection: 'words', history: [{ q: 'Why?', a: 'Because.' }] });
    expect(p.prompt).toContain('<earlier_conversation>');
    expect(p.prompt).toContain('<your_answer>\nBecause.\n</your_answer>');
    expect(p.prompt).toMatch(/The student follows up: And then\?$/);
    expect(askPrompt({ question: 'Why?', about: 'card' }).prompt).not.toContain('earlier_conversation');
  });
});

describe('a question that gets no answer', () => {
  it('says why in plain words', () => {
    expect(reachTrouble(new TypeError('Failed to fetch'), true)).toMatch(/Couldn’t reach Claude/);
    expect(reachTrouble(new TypeError('Failed to fetch'), false)).toMatch(/offline/);
    expect(reachTrouble(new DOMException('', 'TimeoutError'), true)).toMatch(/too long/);
    // what the server itself says stays
    expect(reachTrouble(undefined, true)).toBeUndefined();
    expect(reachTrouble(new Error('Claude declined this request.'), true)).toBeUndefined();
  });
});
