import { describe, expect, it } from 'vitest';
import { emptyDataset } from '../src/types';
import { dayLine, HOMES, HOME_STYLE, homeNotes, homeStyle, ownHome, withHome } from '../src/lib/home';

const base = emptyDataset().settings;

describe('the Home page', () => {
  it('follows the design until another one is picked', () => {
    for (const h of HOMES) if (h.design) expect(homeStyle({ ...base, design: h.design })).toBe(h.id);
    const picked = withHome({ ...base, design: 'dusk' }, 'timeline');
    expect(homeStyle(picked)).toBe('timeline');
    expect(homeStyle({ ...picked, design: 'bold' })).toBe('timeline');
  });
  it('picking the design’s own Home goes back to following it', () => {
    const s = withHome(withHome({ ...base, design: 'bold' }, 'panels'), ownHome('bold'));
    expect(s.ui[HOME_STYLE]).toBe('');
    expect(homeStyle({ ...s, design: 'ribbed' })).toBe('timeline');
  });
  it('shows the term once there is a project, unless another Home was picked', () => {
    expect(homeStyle(base, [])).toBe(ownHome(base.design));
    expect(homeStyle(base, [{}])).toBe('projects');
    const s = withHome(base, 'number', [{}]);
    expect(homeStyle(s, [{}])).toBe('number');
    expect(withHome(s, 'projects', [{}]).ui[HOME_STYLE]).toBe('');
    expect(homeStyle(withHome(base, 'projects'))).toBe('projects');
  });
  it('puts the day on a line from 8 to 20, what starts together on one mark', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 14).setHours(h, m, 0, 0);
    const ev = (id: string, start: number, end: number, allDay = false) => ({ id, title: id, start, end, allDay }) as never;
    const line = dayLine([ev('b', at(14), at(15)), ev('a', at(11), at(12, 30)), ev('a2', at(11), at(13)), ev('x', at(0), at(23), true)], at(8));
    expect(line.marks.map((m) => [m.title, m.left])).toEqual([['a, a2', 25], ['b', 50]]);
    expect(line.now).toBe(0);
    expect(dayLine([], at(22)).now).toBe(null);
  });
  it('shows pinned notes, else the latest', () => {
    const d = emptyDataset();
    const note = (id: string, updatedAt: number, pinned = false) => ({ id, title: id, kind: 'note', space: 'pages', folderId: null, createdAt: 0, updatedAt, pinned, content: '' }) as unknown as (typeof d.items)[number];
    const items = [note('a', 1), note('b', 3), note('c', 2)];
    expect(homeNotes({ ...d, items }, 2).notes.map((n) => n.id)).toEqual(['b', 'c']);
    expect(homeNotes({ ...d, items: [...items, note('p', 0, true)] }, 2).notes.map((n) => n.id)).toEqual(['p']);
  });
});
