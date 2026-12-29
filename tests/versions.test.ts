// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { changedNotes, diffLines, EVERY, forgottenNotes, infos, keep, large, notDue, readState, safeVersionId, thin, whenLabel, type NoteState, type Version } from '../src/lib/versions';
import { versionsReply } from '../src/lib/versionsApi';
import type { Item } from '../src/types';

const NOW = new Date(2026, 11, 29, 14, 0).getTime();
const MIN = 60_000;
const DAY = 86_400_000;
const st = (content: string, extra: Partial<NoteState> = {}): NoteState => ({ title: 'T', content, updatedAt: NOW - MIN, createdAt: NOW - 30 * DAY, ...extra });
const note = (content: string, extra: Partial<Item> = {}): Item => ({ id: 'n1', kind: 'note', title: 'T', folderId: null, content, createdAt: 0, updatedAt: 1, ...extra });
const v = (kept: number, content = `c${kept}`): Version => ({ id: `v${kept}`, at: kept, kept, by: 'you', title: 'T', content });

describe('when a version is kept', () => {
  it('typing: only after ten minutes, or when much goes at once', () => {
    expect(notDue(NOW - MIN, st('hello'), st('hello!'), 'you', NOW)).toBe(true);
    expect(notDue(NOW - EVERY, st('hello'), st('hello!'), 'you', NOW)).toBe(false);
    expect(notDue(NOW - MIN, st('x'.repeat(500)), st(''), 'you', NOW)).toBe(false);
    // a brand-new note: nothing for its first ten minutes; an old one at its first edit
    expect(notDue(null, st('a', { createdAt: NOW - MIN }), st('ab'), 'you', NOW)).toBe(true);
    expect(notDue(null, st('a'), st('ab'), 'you', NOW)).toBe(false);
  });
  it('always before the connector and a restore; sync once per stretch', () => {
    expect(notDue(NOW, st('a'), st('b'), 'claude', NOW)).toBe(false);
    const one = keep([], st('one'), 'sync', NOW, st('two'))!;
    expect(one).toHaveLength(1);
    expect(keep(one, st('two'), 'sync', NOW + MIN, st('three'))).toBeNull();
    expect(keep(one, st('two'), 'claude', NOW + MIN)).toHaveLength(2);
    expect(keep(one, st('two'), 'sync', NOW + EVERY, st('three'))).toHaveLength(2);
    expect(keep(one, st('y'.repeat(900)), 'sync', NOW + MIN, st(''))).toHaveLength(2);
  });
  it('skips identical and empty texts', () => {
    const l = keep([], st('same'), 'claude', NOW)!;
    expect(keep(l, st('same'), 'claude', NOW + 1)).toBeNull();
    expect(keep(l, st('same'), 'sync', NOW + 1)).toEqual([{ ...l[0], by: 'sync', kept: NOW + 1 }]);
    expect(keep([], st('  \n'), 'claude', NOW)).toBeNull();
    expect(keep(l, st('same', { sketch: [{ tool: 'pen', color: '#000', width: 2, pts: [[1, 1, 0.5]] }] }), 'you', NOW + 1)).toHaveLength(2);
  });
  it('large change', () => {
    expect(large('a'.repeat(100), 'a'.repeat(30))).toBe(true);
    expect(large('a'.repeat(100), 'a'.repeat(100) + 'b')).toBe(false);
    expect(large('short', '')).toBe(false);
  });
});

describe('thinning', () => {
  it('all of the last day, one per day for a month, one per week for a year', () => {
    const list: Version[] = [];
    for (let t = NOW - 400 * DAY; t <= NOW; t += 6 * 3_600_000) list.push(v(t));
    const out = thin(list, NOW);
    const age = (a: number, b: number) => out.filter((x) => NOW - x.kept > a * DAY && NOW - x.kept <= b * DAY).length;
    expect(age(-1, 1)).toBe(5);
    expect(age(1, 30)).toBeGreaterThanOrEqual(29);
    expect(age(1, 30)).toBeLessThanOrEqual(31);
    expect(age(30, 365)).toBeLessThanOrEqual(50);
    expect(age(30, 365)).toBeGreaterThanOrEqual(47);
    expect(age(365, 999)).toBe(0);
    expect(out[out.length - 1].kept).toBe(NOW);
    expect(thin(out, NOW)).toEqual(out);
  });
  it('keeps the newest within the size cap', () => {
    const big = [v(NOW - 3, 'a'.repeat(100)), v(NOW - 2, 'b'.repeat(100)), v(NOW - 1, 'c'.repeat(100))];
    expect(thin(big, NOW, 450).map((x) => x.content[0])).toEqual(['b', 'c']);
    expect(thin(big, NOW, 1)).toHaveLength(1);
    expect(thin([v(NOW - 500 * DAY)], NOW)).toHaveLength(1);
  });
});

describe('what changed in the data', () => {
  it('finds changed notes only', () => {
    const prev = { items: [note('a'), note('b', { id: 'n2' }), { ...note('p', { id: 'p1' }), kind: 'pdf' as const }] };
    const next = { items: [note('a2', { updatedAt: 2 }), note('b', { id: 'n2', updatedAt: 9 }), note('new', { id: 'n3' })] };
    expect(changedNotes(prev, next).map((c) => [c.id, c.before.content])).toEqual([['n1', 'a']]);
    expect(changedNotes(null, next)).toEqual([]);
  });
  it('forgets notes that leave the Bin, not those that move into it', () => {
    const binned = { items: [], bin: [{ items: [note('a')] }] };
    expect(forgottenNotes({ items: [note('a')] }, binned)).toEqual([]);
    expect(forgottenNotes(binned, { items: [], bin: [] })).toEqual(['n1']);
    expect(forgottenNotes(binned, { items: [note('a')], bin: [] })).toEqual([]);
    expect(forgottenNotes({ items: [note('a', { draft: true })] }, { items: [] })).toEqual(['n1']);
    // a note missing without having been in the Bin (an older copy restored): its versions stay
    expect(forgottenNotes({ items: [note('a')] }, { items: [] })).toEqual([]);
  });
});

describe('list, changes, api', () => {
  it('infos: newest first, first words without signs', () => {
    const l = [v(1, '# Head\n\n- [ ] ==do== **this**'), v(2)];
    expect(infos(l).map((x) => x.words)).toEqual(['c2', 'Head do this']);
  });
  it('marks added and removed lines and words', () => {
    const d = diffLines('# A\nthe quick fox\ngone', '# A\nthe slow fox\n\nnew line');
    expect(d.map((l) => l.type)).toEqual(['same', 'del', 'del', 'add', 'add', 'add']);
    expect(d[1].parts.filter((p) => p.changed).map((p) => p.text)).toEqual(['quick']);
    expect(d[3].parts.filter((p) => p.changed).map((p) => p.text)).toEqual(['slow']);
    expect(diffLines('x', 'x')).toEqual([{ type: 'same', parts: [{ text: 'x' }] }]);
  });
  it('labels', () => {
    expect(whenLabel(new Date(2026, 11, 29, 9, 5).getTime(), NOW)).toBe('Today 09:05');
    expect(whenLabel(new Date(2026, 11, 28, 18, 30).getTime(), NOW)).toBe('Yesterday 18:30');
    expect(whenLabel(new Date(2026, 11, 21, 8, 0).getTime(), NOW)).toBe('Mon 21 Dec');
    expect(whenLabel(new Date(2025, 11, 21, 8, 0).getTime(), NOW, true)).toBe('Sun 21 Dec 2025 08:00');
  });
  it('refuses ids that could leave the folder', async () => {
    for (const bad of ['..', 'a/b', '../x', '', 'a.json', '%2e%2e']) expect(safeVersionId(bad), bad).toBe(false);
    const at = { list: () => [v(1)], keep: () => undefined };
    const get = (p: string) => versionsReply(p, 'GET', () => '', at).then((r) => r.status);
    expect(await get('/api/versions/..')).toBe(400);
    expect(await get('/api/versions/n1/..')).toBe(400);
    expect(await get('/api/versions/n1/v1/x')).toBe(400);
    expect(await get('/api/versions/n1/v1')).toBe(200);
    expect(await get('/api/versions/n1/nope')).toBe(404);
    expect((await versionsReply('/api/versions/n1', 'POST', () => '{"x":1}', at)).status).toBe(400);
    expect(readState({ title: 'a', content: 'b', evil: 1 })).not.toHaveProperty('evil');
  });
});
