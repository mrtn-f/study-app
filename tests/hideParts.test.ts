import { describe, expect, it } from 'vitest';
import type { Card, Dataset } from '../src/types';
import { bigEnough, deletePictureCard, groupBoxes, hiddenHtml, keepBoxIds, moveRect, onPage, pictureGroup, rectBetween, resizeRect, savePicture, shownBoxes, textUnder, validHide, type Box } from '../src/lib/hideParts';
import { cardFace, parseCardMarkdown, toCardMarkdown } from '../src/lib/cardFormat';
import { importParsed, parseCardCsv, toCsv, CSV_COLUMNS, CSV_HIDE } from '../src/lib/importers';
import { fileIdsOf } from '../src/lib/files';
import { addStudyFile, extrasFor, packStudyFile, readStudyFile } from '../src/lib/studyFile';
import { askedSide } from '../src/lib/studyOptions';
import { cardToAnkiFields } from '../src/lib/anki';
import { labelsPrompt, parseLabels } from '../src/lib/claudeLabels';

const boxes: Box[] = [
  { id: 'a', r: [0.1, 0.1, 0.2, 0.1], label: 'Outer membrane' },
  { id: 'b', r: [0.5, 0.2, 0.2, 0.1], label: 'Stroma' },
  { id: 'c', r: [0.5, 0.6, 0.2, 0.1], label: '' },
];
let n = 0;
const id = () => `card${++n}xx`;
const draft = { fileId: 'fileABCD', ratio: 0.75, boxes, only: false, deckId: 'deck1' };
const made = () => savePicture([], [], draft, id, 1000).cards;

describe('geometry', () => {
  it('draws from any corner and stays on the picture', () => {
    expect(rectBetween([0.6, 0.5], [0.2, 0.1])).toEqual([0.2, 0.1, 0.4, 0.4]);
    expect(rectBetween([-1, 0.5], [2, 0.6])).toEqual([0, 0.5, 1, 0.1]);
    expect(bigEnough([0, 0, 0.005, 0.2])).toBe(false);
    expect(moveRect([0.8, 0.1, 0.2, 0.2], 0.5, -0.5)).toEqual([0.8, 0, 0.2, 0.2]);
  });
  it('resizes by a corner, the opposite one staying', () => {
    expect(resizeRect([0.2, 0.2, 0.4, 0.4], 'se', [0.8, 0.9])).toEqual([0.2, 0.2, 0.6, 0.7]);
    expect(resizeRect([0.2, 0.2, 0.4, 0.4], 'nw', [0.1, 0.3])).toEqual([0.1, 0.3, 0.5, 0.3]);
    const small = resizeRect([0.2, 0.2, 0.4, 0.4], 'se', [0, 0]);
    expect(small[2]).toBeCloseTo(0.012);
    expect(small[0]).toBe(0.2);
  });
});

describe('cards of one picture', () => {
  it('one card per box, the label is the answer', () => {
    const c = made();
    expect(c.map((x) => [x.back, x.front, x.type, x.hide!.ask])).toEqual([['Outer membrane', '', 'basic', 'a'], ['Stroma', '', 'basic', 'b'], ['', '', 'basic', 'c']]);
    expect(new Set(c.map((x) => JSON.stringify(x.hide!.boxes))).size).toBe(1);
  });
  it('editing keeps schedules, adds for new boxes, drops removed ones', () => {
    const cards = made().map((c, i) => ({ ...c, srs: { ...c.srs, reps: i + 1, due: 50 + i }, front: i === 1 ? 'Which fluid?' : '', seenAt: 7 }));
    const other: Card = { ...cards[0], id: 'other', hide: undefined };
    const all = [other, ...cards];
    const next: Box[] = [{ ...boxes[0], label: 'Membrane' }, { ...boxes[1], r: [0.4, 0.2, 0.2, 0.1] }, { id: 'd', r: [0, 0, 0.1, 0.1], label: 'Granum' }];
    const r = savePicture(all, pictureGroup(all, cards[0]), { ...draft, boxes: next, only: true, deckId: 'deck2' }, id, 2000);
    expect([r.added, r.removed]).toEqual([1, 1]);
    expect(r.cards.map((c) => c.id)).toEqual(['other', cards[0].id, cards[1].id, r.cards[3].id]);
    expect(r.cards[1]).toMatchObject({ back: 'Membrane', srs: cards[0].srs, deckId: 'deck1', seenAt: 7 });
    expect(r.cards[2]).toMatchObject({ front: 'Which fluid?', srs: cards[1].srs, hide: { only: true, ask: 'b' } });
    expect(r.cards[2].hide!.boxes[1].r).toEqual([0.4, 0.2, 0.2, 0.1]);
    expect(r.cards[3]).toMatchObject({ back: 'Granum', deckId: 'deck2', srs: { reps: 0, due: 0 } });
    expect(r.cards[0]).toBe(other);
  });
  it('a group follows a card moved to another set, and takes an edited answer as the label', () => {
    const cards = made();
    cards[2] = { ...cards[2], deckId: 'elsewhere', back: 'Lamella' };
    const g = pictureGroup(cards, cards[0]);
    expect(g).toHaveLength(3);
    expect(groupBoxes(g, cards[0]).map((b) => b.label)).toEqual(['Outer membrane', 'Stroma', 'Lamella']);
  });
  it('deleting one card takes its box off the others', () => {
    const cards = made();
    const left = deletePictureCard(cards, cards[1]);
    expect(left.map((c) => c.hide!.boxes.map((b) => b.id))).toEqual([['a', 'c'], ['a', 'c']]);
  });
  it('shows covers, the asked one and the outline', () => {
    const h = made()[1].hide!;
    expect(shownBoxes(h, false).map((x) => x.look)).toEqual(['covered', 'asked', 'covered']);
    expect(shownBoxes({ ...h, only: true }, true).map((x) => x.look)).toEqual(['found']);
    expect(cardFace(made()[1])).toBe('What is hidden here? (2)');
  });
  it('is never asked back to front', () => {
    const d = { settings: { newPerDay: 20, ui: {}, rootOptions: { direction: 'back' } }, decks: [{ id: 'deck1' }], deckGroups: [] } as unknown as Dataset;
    expect(askedSide(d, made()[0]).hide).toBeDefined();
    expect(askedSide(d, made()[0]).front).toBe('');
  });
});

describe('words under a box', () => {
  it('takes the words whose middle lies inside, in reading order, mapped from the cut-out to the page', () => {
    const runs = [
      { str: 'membrane', r: [0.3, 0.33, 0.1, 0.02] as [number, number, number, number] },
      { str: 'Outer part of it', r: [0.1, 0.3, 0.4, 0.02] as [number, number, number, number] },
    ];
    expect(textUnder(runs, [0.09, 0.29, 0.12, 0.03])).toBe('Outer');
    expect(textUnder(runs, [0.09, 0.29, 0.5, 0.07])).toBe('Outer part of it membrane');
    expect(onPage([0.5, 0.5, 0.5, 0.5], [0.2, 0.2, 0.4, 0.2]).map((v) => +v.toFixed(4))).toEqual([0.4, 0.3, 0.2, 0.1]);
  });
});

describe('round trips and files', () => {
  const md = () => toCardMarkdown({ deck: 'Cell' }, made());
  it('keeps the file alive, also from the Bin', () => {
    expect(fileIdsOf({ cards: made() }).has('fileABCD')).toBe(true);
    expect(fileIdsOf({ bin: [{ cards: made() }] }).has('fileABCD')).toBe(true);
  });
  it('Card Markdown', () => {
    expect(md()).toContain('## Q: \nA: Outer membrane\n@hide file:fileABCD 0.75 1\n@box 10,10,20,10 Outer membrane\n@box 50,20,20,10 Stroma\n@box 50,60,20,10\n');
    const p = parseCardMarkdown(md());
    expect(p.errors).toEqual([]);
    expect(p.cards).toHaveLength(3);
    expect(toCardMarkdown({ deck: 'Cell' }, p.cards)).toBe(md());
    const r = importParsed({ decks: [], items: [], folders: [], deckGroups: [], cards: [] } as unknown as Dataset, p);
    const again = importParsed({ decks: [], items: [], folders: [], deckGroups: [], cards: [] } as unknown as Dataset, p);
    expect(pictureGroup(r.cards, r.cards[0])).toHaveLength(3);
    expect(pictureGroup([...r.cards, ...again.cards], r.cards[0])).toHaveLength(3);
    const kept = keepBoxIds(again.cards, made());
    expect(kept.map((c) => c.hide!.ask)).toEqual(['a', 'b', 'c']);
  });
  it('a broken directive is reported, not dropped silently', () => {
    expect(parseCardMarkdown('## Q: \nA: x\n@hide nonsense').errors.length).toBeGreaterThan(0);
  });
  it('CSV keeps them in their own column', () => {
    const lines = md().split('\n').filter((l) => /^@(hide|box)/.test(l)).slice(0, 4).join('\n');
    const csv = toCsv([[...CSV_COLUMNS, CSV_HIDE], ['basic', '', 'Outer membrane', '', '', '', '', '', lines]]);
    const p = parseCardCsv(csv);
    expect(p.errors).toEqual([]);
    expect(p.cards[0].hide?.boxes).toHaveLength(3);
  });
  it('.mystudy bundles carry the picture and give it a new id', async () => {
    const d = { items: [], folders: [], deckGroups: [], quizSets: [], cards: made(), decks: [{ id: 'deck1', title: 'Cell', folderId: null, color: '#000', createdAt: 1, updatedAt: 1 }] } as unknown as Dataset;
    const note = { id: 'note1', kind: 'note' as const, title: 'n', folderId: null, createdAt: 1, updatedAt: 1, content: '' };
    const { bytes, problems } = await packStudyFile([note], async (f) => (f === 'fileABCD' ? new Uint8Array([1, 2, 3]) : null), extrasFor(d, [note], { deckIds: ['deck1'] }));
    expect(problems).toEqual([]);
    let k = 0;
    const s = await readStudyFile(bytes, (kind) => `${kind}NEW${++k}`, null);
    const out = addStudyFile({ items: [], folders: [], deckGroups: [], quizSets: [], cards: [], decks: [] } as unknown as Dataset, s);
    const fileId = s.files[0].id;
    expect(out.cards.map((c) => c.hide!.fileId)).toEqual([fileId, fileId, fileId]);
    expect(pictureGroup(out.cards, out.cards[0])).toHaveLength(3);
  });
  it('Anki gets the picture covered in front and uncovered behind', () => {
    const f = cardToAnkiFields(made()[1], (s) => s);
    expect(f.images).toContain('fileABCD');
    expect(f.fields[0]).toContain('src="file:fileABCD"');
    expect(f.fields[0]).toContain('>?</span>');
    expect(f.fields[1]).toContain('Stroma');
    expect(f.fields[1]).not.toContain('>?</span>');
    expect(hiddenHtml(made()[1].hide!, true)).toContain('border:3px solid');
  });
  it('refuses malformed picture data', () => {
    expect(validHide(made()[0].hide)).toBe(true);
    expect(validHide({ ...made()[0].hide, ask: 'zz' })).toBe(false);
    expect(validHide({ ...made()[0].hide, fileId: '../x' })).toBe(false);
  });
});

describe('reading the labels', () => {
  it('asks with the boxes and reads the list', () => {
    expect(labelsPrompt({ image: { mime: 'image/png', data: '' }, boxes: [[0.1, 0.2, 0.3, 0.05]] }).prompt).toContain('1. 10, 20, 30, 5');
    expect(parseLabels('```json\n["A", 3]\n```', 3)).toEqual(['A', '', '']);
  });
});
