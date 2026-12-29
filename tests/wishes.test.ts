import { describe, expect, it } from 'vitest';
import { emptyDataset, type ClaudeWish, type Dataset } from '../src/types';
import { newSrs } from '../src/lib/importers';
import { addWish, answerWish, dropWish, failWish, savedTurns, wishesOn } from '../src/lib/wishes';
import { merge3 } from '../src/lib/merge';
import { fileIdsOf } from '../src/lib/files';

const base = (): Dataset => ({
  ...emptyDataset(),
  decks: [{ id: 'k', title: 'Set', folderId: null, color: '#000', createdAt: 0, updatedAt: 0 }],
  cards: [{ id: 'c1', deckId: 'k', type: 'basic', front: 'q', back: 'a', srs: newSrs(), createdAt: 0 }],
  items: [{ id: 'n1', kind: 'note', title: 'N', folderId: null, content: 'The cell wall is stiff.', createdAt: 0, updatedAt: 0 }],
});
const card = { kind: 'card' as const, id: 'c1' };
const ask = (id: string, question: string, extra: Partial<NonNullable<ClaudeWish['ask']>> = {}): ClaudeWish => ({ id, at: 1, ask: { target: card, question, saveAs: 'a1', ...extra } });

describe('questions that wait for the Mac', () => {
  it('puts the answer on the card and stops waiting', () => {
    const w = ask('w1', 'Why?');
    const d = addWish(base(), w);
    expect(wishesOn(d, card)).toHaveLength(1);
    const e = answerWish(d, w, 'Because.', 5);
    expect(savedTurns(e, card, 'a1')).toMatchObject([{ q: 'Why?', a: 'Because.' }]);
    expect(e.wishes).toEqual([]);
  });
  it('adds a follow-up to the same conversation', () => {
    const [w1, w2] = [ask('w1', 'Why?'), ask('w2', 'And then?')];
    let d = answerWish(addWish(base(), w1), w1, 'Because.');
    d = answerWish(addWish(d, w2), w2, 'Nothing.');
    expect(savedTurns(d, card, 'a1').map((t) => t.a)).toEqual(['Because.', 'Nothing.']);
  });
  it('a question about selected words becomes a comment on them', () => {
    const t = { kind: 'item' as const, id: 'n1' };
    const w = ask('w1', 'Meaning?', { target: t, saveAs: 'cm1', cm: { quote: 'cell wall' } });
    const d = answerWish(addWish(base(), w), w, 'A layer.');
    expect(d.items[0].comments).toMatchObject([{ id: 'cm1', quote: 'cell wall', text: 'A layer.', ai: { q: 'Meaning?' } }]);
  });
  it('an answer to a question taken back or a deleted card is dropped', () => {
    const w = ask('w1', 'Why?');
    expect(answerWish(dropWish(addWish(base(), w), 'w1'), w, 'x').cards[0]).toEqual(base().cards[0]);
    const gone = { ...addWish(base(), w), cards: [] };
    expect(answerWish(gone, w, 'x')).toMatchObject({ cards: [], wishes: [] });
  });
  it('a failed one keeps its reason until it is tried again', () => {
    const d = failWish(addWish(base(), ask('w1', 'Why?')), 'w1', 'offline');
    expect(d.wishes![0].error).toBe('offline');
    expect(failWish(d, 'w1', undefined).wishes![0].error).toBeUndefined();
  });
  it('syncs: answered on the Mac while the iPad asks another one', () => {
    const w1 = ask('w1', 'Why?');
    const b = addWish(base(), w1);
    const mac = answerWish(b, w1, 'Because.');
    const pad = addWish(b, ask('w2', 'How?', { saveAs: 'a2' }));
    const m = merge3(b, mac, pad) as Dataset;
    expect(m.wishes!.map((w) => w.id)).toEqual(['w2']);
    expect(savedTurns(m, card, 'a1')).toHaveLength(1);
  });
  it('keeps the pictures a waiting quiz needs', () => {
    const d = addWish(base(), { id: 'w', at: 1, quiz: { title: 'Q', itemIds: ['n1'], count: 5, language: '', extra: '', context: [{ name: 'p', kind: 'image', fileId: 'f_pic' }] } });
    expect([...fileIdsOf(d)]).toContain('f_pic');
  });
});
