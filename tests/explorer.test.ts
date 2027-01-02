import { describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Card, type Dataset, type Deck, type Item } from '../src/types';
import { binEntries, copyEntries, foldCrumbs, isUntouchedNew, moveEntries, renameEntry, setsStay, spring, SPRING_MS, SPRING_DELAY_MS, startFolder, trail, uniqueName } from '../src/lib/explorer';
import { restoreOf } from '../src/lib/bin';
import { fileIdsOf } from '../src/lib/files';
import { addPaper, defaultPaper, paperOf, removePaper, setDefaultPaper, sheetOf, validPaper, withPaper } from '../src/lib/papers';
import { libraryOrganize } from '../mcp/tools';

const item = (id: string, title: string, folderId: string | null, extra: Partial<Item> = {}): Item => ({ id, kind: 'note', title, folderId, createdAt: 0, updatedAt: 0, content: 'x', ...extra });
function lib(): Dataset {
  const d = emptyDataset();
  d.folders = [
    { id: 'a', name: 'Uni', parentId: null, color: '#000', createdAt: 0 },
    { id: 'b', name: 'Algebra', parentId: 'a', color: '#000', createdAt: 0 },
    { id: 'n', name: 'Ideas', parentId: null, color: '#000', createdAt: 0, space: 'pages' },
  ];
  d.items = [item('i1', 'Slides.pdf', 'b', { kind: 'pdf', fileId: 'f1' }), item('i2', 'Notes', 'a'), item('p1', 'Quick', 'n', { space: 'pages' })];
  return d;
}

describe('file explorer', () => {
  it('names copies like Finder', () => {
    expect(uniqueName(['Notes'], 'Notes')).toBe('Notes copy');
    expect(uniqueName(['Notes', 'Notes copy'], 'Notes')).toBe('Notes copy 2');
    expect(uniqueName(['Slides.pdf'], 'Slides.pdf')).toBe('Slides copy.pdf');
    expect(uniqueName([], 'Free')).toBe('Free');
  });
  it('moves files and folders, never a folder into itself', () => {
    const d = lib();
    const r = moveEntries(d, { items: ['i1'], folders: [] }, null);
    expect(r.data.items.find((i) => i.id === 'i1')!.folderId).toBeNull();
    const bad = moveEntries(d, { items: [], folders: ['a'] }, 'b');
    expect(bad.skipped).toBe(1);
    expect(bad.data).toBe(d);
    // Notes-space things are left alone
    expect(moveEntries(d, { items: ['p1'], folders: [] }, 'a').moved).toBe(0);
  });
  it('copies a folder with everything inside, with fresh ids', () => {
    const d = lib();
    const r = copyEntries(d, { items: [], folders: ['a'] }, null, 5);
    const top = r.data.folders.find((f) => f.id === r.ids.folders[0])!;
    expect(top.name).toBe('Uni copy');
    const sub = r.data.folders.find((f) => f.parentId === top.id)!;
    expect(sub.name).toBe('Algebra');
    const pdf = r.data.items.find((i) => i.folderId === sub.id)!;
    expect(pdf.fileId).toBe('f1');
    expect(pdf.id).not.toBe('i1');
    expect(r.data.items).toHaveLength(5);
    // copying a folder into its own subfolder puts the copy next to it
    const r2 = copyEntries(d, { items: [], folders: ['a'] }, 'b');
    expect(r2.data.folders.find((f) => f.id === r2.ids.folders[0])!.parentId).toBeNull();
  });
  it('renames, bins several at once, and finds the path', () => {
    let d = renameEntry(lib(), 'folder', 'b', ' Linear algebra ');
    expect(trail(d, 'b').map((f) => f.name)).toEqual(['Uni', 'Linear algebra']);
    const r = binEntries(d, { items: ['i1', 'i2'], folders: ['b'] });
    // i1 went with its folder, so two entries
    expect(r.entryIds).toHaveLength(2);
    expect(r.data.items.map((i) => i.id)).toEqual(['p1']);
    d = renameEntry(d, 'item', 'i2', '   ');
    expect(d.items.find((i) => i.id === 'i2')!.title).toBe('Notes');
  });
  it('knows an untouched new page or notebook', () => {
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: '' }))).toBe(true);
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: 'hi' }))).toBe(false);
    expect(isUntouchedNew(item('x', 'Physics', null, { content: '' }))).toBe(false);
    expect(isUntouchedNew(item('x', 'Untitled page', null, { content: '', space: 'pages' }))).toBe(false);
    const nb = item('x', 'Untitled notebook', null, { kind: 'notebook', content: undefined, sheets: [sheetOf('dark:grid')] });
    expect(isUntouchedNew(nb)).toBe(true);
    expect(isUntouchedNew({ ...nb, sheets: [{ ...nb.sheets![0], ink: [{ tool: 'pen', color: '#000', width: 1, pts: [] }] }] })).toBe(false);
  });
});

describe('notebook papers', () => {
  const paper = { id: 'pp1', name: 'Music', fileId: 'bf', kind: 'image' as const, ratio: 1.5, createdAt: 0 };
  it('makes pages on light, dark and custom paper', () => {
    expect(paperOf(sheetOf('grid'))).toBe('grid');
    expect(sheetOf('dark:dotted')).toMatchObject({ template: 'dotted', dark: true });
    const c = sheetOf('custom:pp1', [paper]);
    expect(c.bg).toMatchObject({ fileId: 'bf', paper: 'pp1' });
    expect(c.ratio).toBe(1.5);
    expect(paperOf(c)).toBe('custom:pp1');
    // unknown or removed papers fall back to lined
    expect(validPaper('custom:gone', [paper])).toBe('lined');
    expect(validPaper('dark:nope')).toBe('lined');
  });
  it('switches a page to another paper and back keeping its ink', () => {
    const s = { ...sheetOf('lined'), ink: [{ tool: 'pen' as const, color: '#000', width: 1, pts: [] }] };
    const c = withPaper(s, 'custom:pp1', [paper]);
    expect(c.ink).toHaveLength(1);
    expect(c.ratio).toBe(1.5);
    const back = withPaper(c, 'dark:lined', [paper]);
    expect(back.bg).toBeUndefined();
    expect(back.dark).toBe(true);
    expect(back.ratio).toBeCloseTo(Math.SQRT2);
  });
  it('keeps the default and custom papers in settings, and their files alive', () => {
    let d = addPaper(emptyDataset(), paper);
    d = setDefaultPaper(d, 'custom:pp1');
    expect(defaultPaper(d)).toBe('custom:pp1');
    expect(fileIdsOf(d).has('bf')).toBe(true);
    d = removePaper(d, 'pp1');
    expect(defaultPaper(d)).toBe('lined');
    expect(fileIdsOf(d).has('bf')).toBe(false);
  });
});

describe('connector: library_organize', () => {
  it('creates paths, moves, copies and renames', () => {
    let r = libraryOrganize(lib(), { action: 'create_folder', kind: 'folder', to: 'Uni / Physics' });
    expect(r.d.folders.filter((f) => f.name === 'Physics')).toHaveLength(1);
    r = libraryOrganize(r.d, { action: 'move', kind: 'file', target: 'Slides.pdf', to: 'Uni / Physics' });
    const phys = r.d.folders.find((f) => f.name === 'Physics')!;
    expect(r.d.items.find((i) => i.id === 'i1')!.folderId).toBe(phys.id);
    r = libraryOrganize(r.d, { action: 'copy', kind: 'folder', target: 'Uni / Physics', to: '' });
    expect(r.msg).toContain('Physics');
    expect(r.d.folders.filter((f) => f.name === 'Physics' && f.parentId === null)).toHaveLength(1);
    r = libraryOrganize(r.d, { action: 'rename', kind: 'file', target: 'Notes', to: 'Lecture notes' });
    expect(r.d.items.find((i) => i.id === 'i2')!.title).toBe('Lecture notes');
    expect(libraryOrganize(r.d, { action: 'move', kind: 'folder', target: 'Uni', to: 'Uni / Algebra' }).msg).toMatch(/itself/);
  });
});

describe('flashcard sets and folders', () => {
  const deck = (id: string, folderId: string | null, x: Partial<Deck> = {}): Deck => ({ id, title: id, folderId, color: '#000', createdAt: 0, updatedAt: 0, ...x });
  const card = (id: string, deckId: string) => ({ id, deckId, type: 'basic', front: id, back: '', srs: { due: 5, interval: 9, ease: 2.5, reps: 4, lapses: 1 }, createdAt: 0 }) as Card;
  const d: Dataset = { ...lib(), decks: [deck('k1', 'b', { sourceItemId: 'i1' }), deck('k2', null)], cards: [card('c1', 'k1'), card('c2', 'k2')] };
  it('deleting a folder keeps its sets and says so', () => {
    expect(setsStay(d, ['a'])).toBe(' The flashcard set filed here stays on the Cards page.');
    expect(setsStay({ ...d, decks: [] }, ['a'])).toBe('');
    const r = binEntries(d, { items: [], folders: ['a'] });
    expect(r.data.decks.map((k) => [k.id, k.folderId, k.sourceItemId])).toEqual([['k1', null, undefined], ['k2', null, undefined]]);
    expect(r.data.cards).toBe(d.cards);
    // restoring files and links them again; the set isn't there twice
    const back = restoreOf(r.data, r.entryIds[0]);
    expect(back.decks).toEqual(d.decks);
    expect(back.cards).toEqual(d.cards);
  });
  it('restoring leaves a set alone that was linked to something else meanwhile', () => {
    const r = binEntries(d, { items: ['i1'], folders: [] });
    expect(r.data.decks[0]).toMatchObject({ folderId: 'b', sourceItemId: undefined });
    const moved = { ...r.data, decks: r.data.decks.map((k) => (k.id === 'k1' ? { ...k, sourceItemId: 'i2', folderId: null } : k)) };
    expect(restoreOf(moved, r.entryIds[0]).decks[0]).toMatchObject({ sourceItemId: 'i2', folderId: null });
  });
  it('an entry from before, with the sets inside, still brings them back', () => {
    const old = { id: 'bin1', kind: 'folder' as const, title: 'B', deletedAt: 1, folders: [d.folders.find((f) => f.id === 'b')!], items: [], decks: [d.decks[0]], cards: [d.cards[0]] };
    const now = { ...d, folders: d.folders.filter((f) => f.id !== 'b'), decks: [d.decks[1]], cards: [d.cards[1]], bin: [old] };
    expect(restoreOf(now, 'bin1').decks.map((k) => [k.id, k.folderId])).toEqual([['k2', null], ['k1', 'b']]);
  });
});

describe('the folder the explorer opens in', () => {
  it('is the last one, and the top once that is gone or not in the Library', () => {
    expect(startFolder(lib(), 'b')).toBe('b');
    expect(startFolder(lib(), 'gone')).toBeNull();
    expect(startFolder(lib(), 'n')).toBeNull();
    expect(startFolder(lib(), '')).toBeNull();
    expect(startFolder(lib(), undefined)).toBeNull();
  });
});

describe('holding a drag on a folder in the path bar', () => {
  const run = (steps: (s: ReturnType<typeof spring>, open: (k: string) => () => void) => void) => {
    vi.useFakeTimers();
    const opened: string[] = [];
    let blinking: string | null = null;
    steps(spring((k) => (blinking = k)), (k) => () => void opened.push(k));
    vi.useRealTimers();
    return { opened, blinking };
  };
  it('blinks, then opens after the wait, even though the drag keeps reporting', () => {
    const r = run((s, open) => {
      for (let t = 0; t < SPRING_MS + 100; t += 50) {
        if (t < SPRING_MS) s.hover('a', open('a'));
        vi.advanceTimersByTime(50);
      }
    });
    expect(r).toEqual({ opened: ['a'], blinking: null });
  });
  it('waits quietly first on a folder in the list, then blinks, then opens', () => {
    let blinking: string | null = null;
    const opened: string[] = [];
    vi.useFakeTimers();
    const s = spring((k) => (blinking = k));
    s.hover('a', () => opened.push('a'), SPRING_DELAY_MS);
    vi.advanceTimersByTime(SPRING_DELAY_MS - 1);
    expect([blinking, opened]).toEqual([null, []]);
    vi.advanceTimersByTime(1);
    expect([blinking, opened]).toEqual(['a', []]);
    vi.advanceTimersByTime(SPRING_MS);
    expect([blinking, opened]).toEqual([null, ['a']]);
    s.hover('b', () => opened.push('b'), SPRING_DELAY_MS);
    s.leave('b');
    vi.advanceTimersByTime(SPRING_DELAY_MS + SPRING_MS);
    expect([blinking, opened]).toEqual([null, ['a']]);
    vi.useRealTimers();
  });
  it('does nothing when the drag leaves or drops first, and starts over on another folder', () => {
    const r = run((s, open) => {
      s.hover('a', open('a'));
      vi.advanceTimersByTime(SPRING_MS - 1);
      s.leave('a');
      s.hover('b', open('b'));
      s.cancel();
      s.hover('a', open('a'));
      vi.advanceTimersByTime(SPRING_MS - 1);
      s.hover('c', open('c'));
      vi.advanceTimersByTime(SPRING_MS - 1);
    });
    expect(r).toEqual({ opened: [], blinking: 'c' });
  });
});

describe('a path too long for its row', () => {
  it('folds as few folders from the top as needed, never the one you are in', () => {
    const widths = [60, 100, 100, 100];
    expect(foldCrumbs(widths, 360, 30)).toBe(0);
    expect(foldCrumbs(widths, 359, 30)).toBe(1); // 300 + 30
    expect(foldCrumbs(widths, 300, 30)).toBe(2);
    expect(foldCrumbs(widths, 10, 30)).toBe(3);
    expect(foldCrumbs([60], 10, 30)).toBe(0);
  });
});
