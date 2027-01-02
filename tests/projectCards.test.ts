import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Folder, type Item, type Project } from '../src/types';
import { cardsGroup, cardsPlaceOf, placeCards } from '../src/lib/projectCards';
import { addCardSet } from '../src/lib/projectJobs';
import { settle } from '../src/lib/projects';
import { pathLabel } from '../src/lib/supersets';

const folder = (id: string, name: string, parentId: string | null): Folder => ({ id, name, parentId, color: '#fff', createdAt: 0 });
const group = (id: string, title: string, parentId: string | null) => ({ id, title, parentId, color: '#fff', createdAt: 0, updatedAt: 0 });
const deck = (id: string, groupId: string | null, sourceItemId?: string) => ({ id, title: id, folderId: null, color: '#fff', createdAt: 0, updatedAt: 0, groupId, sourceItemId });
const proj = (x: Partial<Project> = {}): Project => ({ id: 'p', title: 'Algorithms', color: '#fff', folderId: 'f3', sessions: [{ id: 's', kind: 'lecture', itemIds: ['i'] }], make: ['cards'], auto: true, createdAt: 0, updatedAt: 0, ...x });
// Uni / Master / 3. Semester with an older course in it, whose cards are already on that path
const world = (x: Partial<Dataset> = {}, folderId = 'f3'): Dataset => ({
  ...emptyDataset(),
  folders: [folder('f0', 'Uni', null), folder('f1', 'Master', 'f0'), folder('f2', '3. Semester', 'f1'), folder('f3', 'Algorithms', 'f2'), folder('f4', 'Databases', 'f2')],
  items: [{ id: 'i', kind: 'pdf', title: 'L1', folderId, createdAt: 0, updatedAt: 0 } as Item],
  deckGroups: [group('g0', 'Uni', null), group('g1', 'master', 'g0'), group('g2', '3. Semester', 'g1'), group('g4', 'Databases', 'g2')],
  decks: [deck('db', 'g4')],
  projects: [proj({ folderId })],
  ...x,
});
const wish = { id: 'w', at: 0, project: { id: 'p', sessionId: 's' }, cards: { title: 'L1', itemIds: ['i'], extra: '', group: 'Algorithms' } } as never;
const at = (d: Dataset, id: string) => pathLabel(d, d.decks.find((k) => k.id === id)!.groupId);

describe('the card sets of a project', () => {
  it('go where its folder is, beside the older course', () => {
    const d = addCardSet(world(), wish, '## Q: a\nA: b', world().items);
    expect(at(d, 'deck_w')).toBe('Uni › master › 3. Semester › Algorithms');
    expect(d.deckGroups).toHaveLength(5);
  });
  it('make the supersets that are missing, the same on every device', () => {
    const make = () => placeCards(world({ deckGroups: [] }), proj(), true).d;
    expect(pathLabel(make(), 'sg_p')).toBe('Uni › Master › 3. Semester › Algorithms');
    expect(make().deckGroups.map((g) => g.id)).toEqual(['sg_f0', 'sg_f1', 'sg_f2', 'sg_p']);
  });
  it('a folder that holds other courses too is a level of its own', () => {
    const d = placeCards(world({}, 'f2'), proj({ folderId: 'f2' }), true);
    expect(pathLabel(d.d, d.id)).toBe('Uni › master › 3. Semester › Algorithms');
  });
});

describe('a superset on the first level from before', () => {
  const old = (x: Partial<Dataset> = {}, folderId?: string) => world({ deckGroups: [...world().deckGroups, group('root', 'Algorithms', null)], decks: [deck('db', 'g4'), deck('mine', 'root', 'i')], ...x }, folderId);
  it('moves to the path of the folder by itself, once', () => {
    const d = settle(old());
    expect(at(d, 'mine')).toBe('Uni › master › 3. Semester › Algorithms');
    expect(d.deckGroups.find((g) => g.id === 'root')?.parentId).toBe('g2');
    expect(settle(d)).toBe(d);
  });
  it('also when the project lies in the semester folder itself', () => {
    expect(at(settle(old({}, 'f2')), 'mine')).toBe('Uni › master › 3. Semester › Algorithms');
  });
  it('joins the one that is there already, no set is lost', () => {
    const o = old();
    const d = settle({ ...o, deckGroups: [...o.deckGroups, group('there', 'Algorithms', 'g2')], decks: [...o.decks, deck('two', 'there')] });
    expect(d.deckGroups.some((g) => g.id === 'root')).toBe(false);
    expect([at(d, 'mine'), at(d, 'two')]).toEqual(Array(2).fill('Uni › master › 3. Semester › Algorithms'));
  });
  it('one of the same name that has nothing to do with the project stays', () => {
    const o = old({ decks: [deck('other', 'root')] });
    expect(settle(o)).toBe(o);
  });
});

describe('later', () => {
  const placed = placeCards(world(), proj(), true).d;
  it('moves along when the folder moves', () => {
    const d = settle({ ...placed, folders: placed.folders.map((f) => (f.id === 'f3' ? { ...f, parentId: 'f0' } : f)) });
    expect(pathLabel(d, cardsGroup(d, d.projects![0])!.id)).toBe('Uni › Algorithms');
  });
  it('stays where the user puts it or calls it otherwise, and new sets go there', () => {
    const d = { ...placed, deckGroups: placed.deckGroups.map((g) => (g.id === 'sg_p' ? { ...g, parentId: null, title: 'Algo' } : g)) };
    expect(settle(d)).toBe(d);
    expect(at(addCardSet(d, wish, '## Q: a\nA: b', d.items), 'deck_w')).toBe('Algo');
  });
  it('a set from the connector about one of its documents goes there too, others nowhere', () => {
    expect(cardsPlaceOf(world(), 'i').id).toBe('sg_p');
    expect(cardsPlaceOf(world(), 'x').id).toBe(null);
  });
});
