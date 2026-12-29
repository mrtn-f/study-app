/* Two sides changed the same library: nothing either of them wrote may disappear (src/lib/merge.ts, mergeText.ts). */
import { describe, expect, it } from 'vitest';
import { changesOf, emptied, merge3 } from '../src/lib/merge';
import { mergeText } from '../src/lib/mergeText';

const note = (content: string, updatedAt = 1, more = {}) => ({ id: 'n1', kind: 'note', title: 'Lecture', folderId: null, createdAt: 1, updatedAt, content, ...more });
const doc = (...items: object[]) => ({ items }) as { items: Record<string, any>[]; [k: string]: any };
const srs = (due: number, last?: number) => ({ due, interval: 1, ease: 2.5, reps: last ? 1 : 0, lapses: 0, ...(last ? { last } : {}) });
const card = (more = {}) => ({ id: 'c1', deckId: 'd1', type: 'basic', front: 'Q', back: 'A', srs: srs(0), createdAt: 1, ...more });

describe('two versions of one text', () => {
  const b = 'One.\n\nTwo.\n\nThree.';
  it('puts changes in different paragraphs together', () => {
    expect(mergeText(b, 'One, mine.\n\nTwo.\n\nThree.', 'One.\n\nTwo.\n\nThree, theirs.')).toEqual({ text: 'One, mine.\n\nTwo.\n\nThree, theirs.', lost: false });
  });
  it('keeps both when each adds a paragraph at the end', () => {
    expect(mergeText(b, b + '\n\nMine', b + '\n\nTheirs')).toEqual({ text: b + '\n\nMine\n\nTheirs', lost: false });
  });
  it('merges neighbouring list lines and two places of one line', () => {
    expect(mergeText('- a\n- b', '- a1\n- b', '- a\n- b1').text).toBe('- a1\n- b1');
    expect(mergeText('The quick fox jumps', 'The slow fox jumps', 'The quick fox jumps high').text).toBe('The slow fox jumps high');
  });
  it('keeps a paragraph deleted on one side deleted', () => {
    expect(mergeText(b, 'One.\n\nThree.', 'One!\n\nTwo.\n\nThree.').text).toBe('One!\n\nThree.');
  });
  it('says when words of the other side are lost', () => {
    expect(mergeText('Due Monday', 'Due Tuesday', 'Due Friday', 'l')).toEqual({ text: 'Due Tuesday', lost: true });
    expect(mergeText('Due Monday', 'Due Tuesday', 'Due Friday', 'r').text).toBe('Due Friday');
  });
});

describe('the same thing changed on two devices', () => {
  it('REPORTED: a card edited on the Mac and reviewed on the iPad keeps the edit and the review', () => {
    const base = { cards: [card()] };
    const mac = { cards: [card({ back: 'A better answer' })] };
    const ipad = { cards: [card({ srs: srs(99, 50) })] };
    for (const m of [merge3(base, mac, ipad), merge3(base, ipad, mac)]) expect(m.cards).toEqual([card({ back: 'A better answer', srs: srs(99, 50) })]);
  });
  it('a card reviewed on both keeps the later review', () => {
    const m = merge3({ cards: [card()] }, { cards: [card({ srs: srs(1, 10) })] }, { cards: [card({ srs: srs(2, 20) })] });
    expect(m.cards[0].srs.last).toBe(20);
  });
  it('REPORTED: a note edited in different paragraphs keeps both edits', () => {
    const m = merge3(doc(note('One.\n\nTwo.')), doc(note('One, from the Mac.\n\nTwo.', 5)), doc(note('One.\n\nTwo, from the iPad.', 9)));
    expect(m.items).toEqual([note('One, from the Mac.\n\nTwo, from the iPad.', 9)]);
  });
  it('the same words changed twice: the newer version stays, the other one is kept beside it', () => {
    const base = doc(note('Due Monday'));
    const a = doc(note('Due Tuesday', 5));
    const b = doc(note('Due Friday', 9));
    const m = merge3(base, a, b);
    expect(m.items.map((i) => [i.title, i.content])).toEqual([['Lecture', 'Due Friday'], ['Lecture (other version)', 'Due Tuesday']]);
    // whichever device merges, the copy is the same one, and merging again adds nothing
    expect(merge3(base, b, a).items).toEqual(m.items);
    expect(merge3(base, m, b).items).toEqual(m.items);
  });
  it('the same side of a card changed twice: both versions stay in the set', () => {
    const m = merge3({ cards: [card()] }, { cards: [card({ back: 'X' })] }, { cards: [card({ back: 'Y' })] });
    expect(m.cards.map((c: any) => c.back)).toEqual(['X', 'Y']);
    expect(m.cards[1]).toMatchObject({ deckId: 'd1', tags: ['other version'] });
  });
  it('renamed here, moved and commented there', () => {
    const c = { id: 'k1', quote: 'x', text: 'hm', createdAt: 2 };
    const m = merge3(doc(note('T')), doc(note('T', 5, { title: 'New name' })), doc(note('T', 6, { folderId: 'f1', comments: [c] })));
    expect(m.items).toEqual([note('T', 6, { title: 'New name', folderId: 'f1', comments: [c] })]);
  });
  it('handwriting: strokes of both devices on one page, an erased one stays erased, a new page keeps its place', () => {
    const s = (x: number) => ({ tool: 'pen', color: '#000', width: 1, pts: [[x, 0, 1]] });
    const nb = (sheets: object[], updatedAt: number) => doc({ id: 'b', kind: 'notebook', updatedAt, sheets });
    const p1 = (...x: number[]) => ({ id: 'p1', ink: x.map(s) });
    const p2 = { id: 'p2', ink: [] };
    const m = merge3(nb([p1(1, 2), p2], 1), nb([p1(1, 2, 3), p2], 2), nb([p1(2, 4), { id: 'pNew', ink: [] }, p2], 3));
    expect(m.items[0].sheets.map((p: any) => p.id)).toEqual(['p1', 'pNew', 'p2']);
    expect(m.items[0].sheets[0].ink.map((k: any) => k.pts[0][0])).toEqual([2, 3, 4]);
  });
  it('PDF ink per page', () => {
    const s = (x: number) => ({ pts: [[x, 0, 1]] });
    const m = merge3(doc({ id: 'p', ink: { 1: [s(1)] } }), doc({ id: 'p', ink: { 1: [s(1), s(2)] } }), doc({ id: 'p', ink: { 1: [s(1)], 2: [s(3)] } }));
    expect(m.items[0].ink).toEqual({ 1: [s(1), s(2)], 2: [s(3)] });
  });
  it('settings are merged one by one', () => {
    const m = merge3({ settings: { newPerDay: 20, ui: { a: '1' } } }, { settings: { newPerDay: 30, ui: { a: '1' } } }, { settings: { newPerDay: 20, ui: { a: '2' } } });
    expect(m.settings).toEqual({ newPerDay: 30, ui: { a: '2' } });
  });
  it('without a common version the newer one is taken, without copies', () => {
    expect(merge3(undefined, doc(note('old', 1)), doc(note('new', 2))).items).toEqual([note('new', 2)]);
    expect(merge3(undefined, doc(note('old', 1), { id: 'mine' }), doc(note('new', 2))).items).toHaveLength(2);
  });
});

describe('random edits on two sides', () => {
  it('no added line, card, review or stroke ever disappears', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let run = 0; run < 400; run++) {
      const base = doc(...Array.from({ length: 4 }, (_, i) => note(Array.from({ length: 6 }, (_, j) => `line ${i}.${j}`).join('\n'), 1, { id: `n${i}` })));
      const words: string[] = [];
      const edit = (who: string) => {
        const d = structuredClone(base);
        for (let e = 0; e < 1 + rnd(5); e++) {
          const it = d.items[rnd(d.items.length)];
          const lines = it.content.split('\n');
          const w = `${who}-${run}-${e}`;
          words.push(w);
          if (rnd(3)) lines.splice(rnd(lines.length + 1), 0, w);
          else lines[rnd(lines.length)] += ` ${w}`;
          it.content = lines.join('\n');
          it.updatedAt = 2 + rnd(9);
        }
        return d;
      };
      const m = merge3(base, edit('mac'), edit('pad'));
      const all = m.items.map((i) => i.content).join('\n');
      for (const w of words) expect(all.includes(w), `${w} in run ${run}`).toBe(true);
    }
  });
});

describe('changes kept when a window closes', () => {
  it('holds only what changed and applies to a newer version', () => {
    const base = doc(note('A'), note('B', 1, { id: 'n2' }), note('C', 1, { id: 'n3' }));
    const local = { ...base, items: [note('A and more', 2), base.items[1]] };
    const p = changesOf(base, local);
    expect(p.local.items).toHaveLength(1);
    const server = doc(note('A'), note('B by Claude', 5, { id: 'n2' }), note('C', 1, { id: 'n3' }), note('D', 5, { id: 'n4' }));
    expect(merge3(p.base, p.local, server).items!.map((i) => i.content)).toEqual(['A and more', 'B by Claude', 'D']);
  });
  it('knows a library that lost everything at once', () => {
    expect(emptied({ items: [] }, doc(note('A')))).toBe(true);
    expect(emptied({ items: [], bin: [{ id: 'x' }] }, doc(note('A')))).toBe(false);
    expect(emptied({ items: [] }, { items: [] })).toBe(false);
  });
});
