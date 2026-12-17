import { describe, expect, it } from 'vitest';
import { seedDataset, findExamples, hasExamples, removeExamples } from '../src/lib/seed';
import { restoreOf } from '../src/lib/bin';

describe('first-start examples', () => {
  it('finds and bins the untouched examples', () => {
    const d = seedDataset();
    expect(hasExamples(d)).toBe(true);
    const out = removeExamples(d);
    expect(out.items).toHaveLength(0);
    expect(out.decks).toHaveLength(0);
    expect(out.cards).toHaveLength(0);
    expect(out.folders).toHaveLength(0);
    expect(out.bin.length).toBeGreaterThan(0);
    expect(hasExamples(out)).toBe(false);
  });

  it('keeps an edited note and a folder with own content', () => {
    const d = seedDataset();
    const note = d.items.find((i) => i.title.startsWith('Lecture 4'))!;
    const mine = { ...note, id: 'mine1', title: 'My own note', content: 'hi' };
    const edited = { ...d, items: [...d.items.map((i) => (i.id === note.id ? { ...i, content: 'changed' } : i)), mine] };
    const x = findExamples(edited);
    expect(x.items).not.toContain(note.id);
    expect(x.folders).toHaveLength(0);
    const out = removeExamples(edited);
    expect(out.items.map((i) => i.id).sort()).toEqual([note.id, 'mine1'].sort());
  });

  it('restores from the Bin', () => {
    let out = removeExamples(seedDataset());
    for (const e of [...out.bin].reverse()) out = restoreOf(out, e.id);
    expect(out.items).toHaveLength(2);
    expect(out.decks).toHaveLength(1);
  });
});
