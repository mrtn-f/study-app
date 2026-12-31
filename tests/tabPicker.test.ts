import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/workspace', async (real) => ({ ...(await real<object>()), useWorkspace: () => ({}) }));
vi.mock('../src/store', async (real) => ({
  ...(await real<object>()),
  useStore: () => ({ data: { decks: [], items: [{ id: 'a', kind: 'note', title: 'Vectors' }, { id: 'b', kind: 'pdf', title: 'Slides.pdf' }] } }),
}));
const { TabPicker } = await import('../src/components/WindowManager');
const { ACTIONS } = await import('../src/lib/commands');
const tab = (ref: string) => ({ id: `t-${ref}`, kind: 'item' as const, ref });
const html = (refs: string[], on?: string) => renderToStaticMarkup(createElement(TabPicker, { group: { type: 'group', id: 'g', tabs: refs.map(tab), active: `t-${on}` } as never, active: on ? tab(on) : undefined }));

describe('the open tab as a menu button (iPhone)', () => {
  it('names the open file and says how many tabs there are', () => {
    const h = html(['a', 'b'], 'b');
    expect(h).toContain('Slides.pdf');
    expect(h).not.toContain('Vectors');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('2 open tabs');
    expect(h).toContain('wm-pick-n');
  });
  it('shows no number for a single tab and nothing to open without one', () => {
    expect(html(['a'], 'a')).not.toContain('wm-pick-n');
    expect(html([])).toContain('disabled');
  });
  it('is in ⌘K too', () => {
    expect(ACTIONS.some((a) => a.id === 'tabs-show')).toBe(true);
  });
});
