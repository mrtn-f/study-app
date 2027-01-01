import { describe, expect, it } from 'vitest';
import { demoDataset } from '../src/lib/demoData';
import { queueFor } from '../src/lib/derived';

describe('counting many sets at once', () => {
  const d = demoDataset();
  const now = Date.UTC(2027, 0, 1, 12);
  const scopes = ['', ...d.deckGroups.map((g) => `g:${g.id}`), ...d.decks.map((k) => k.id)];
  const ids = (set: typeof d, s: string, at = now) => queueFor(set, s, at).map((c) => c.id);

  it('gives sets and supersets the same cards as when it is asked on its own', () => {
    for (const s of scopes.filter((_, i) => i % 6 === 0)) expect(ids(d, s), s).toEqual(ids({ ...d }, s));
  });
  it('a card that was put out of rotation is gone at once', () => {
    const [first] = ids(d, '');
    const next = { ...d, cards: d.cards.map((c) => (c.id === first ? { ...c, off: true } : c)) };
    expect(ids(next, '')).not.toContain(first);
    expect(ids(d, '')).toContain(first);
  });
  it('another moment is worked out anew', () => {
    const later = now + 20 * 864e5;
    expect(ids(d, '', later)).toEqual(ids({ ...d }, '', later));
    expect(ids(d, '')).toEqual(ids({ ...d }, ''));
  });
  it('the library is gone through once for all of them', () => {
    let looks = 0;
    const cards = new Proxy(d.cards, { get: (t, k, r) => (k === Symbol.iterator && looks++, Reflect.get(t, k, r)) });
    const one = { ...d, cards };
    for (const s of scopes) queueFor(one, s, now);
    expect(looks).toBe(1);
  });
});
