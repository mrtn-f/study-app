import { describe, expect, it } from 'vitest';
import { DOCK_KEY, dockOf, DOCKS, dropDock, flickDock, nearestDock, springPath } from '../src/lib/menuBar';
import { ACTIONS } from '../src/lib/commands';
import { SETTINGS } from '../src/lib/settingsIndex';
import { DEVICE_SETTINGS, SHARED_UI } from '../src/lib/deviceState';

describe('the iPad’s menu bar', () => {
  it('sits at the top until it is moved, and never somewhere unknown', () => {
    expect(dockOf({})).toBe('top');
    expect(dockOf({ [DOCK_KEY]: 'left' })).toBe('left');
    expect(dockOf({ [DOCK_KEY]: 'middle' })).toBe('top');
  });
  it('flies on in the direction it was flicked', () => {
    // a short swipe from the top towards the bottom right gets it out of the way
    expect(flickDock('top', 0.9, 0.8)).toBe('bottom');
    expect(flickDock('top', 0.2, 0.17)).toBe('bottom'); // a lazy swipe too
    expect(flickDock('top', 1.2, 0.1)).toBe('right');
    expect(flickDock('top', -1.2, 0.1)).toBe('left');
    expect(flickDock('bottom', 0.2, -1)).toBe('top');
    expect(flickDock('left', 0.8, 0.3)).toBe('right');
    expect(flickDock('right', 0, 1)).toBe('bottom');
    expect(flickDock('top', 0.1, -1)).toBe('top');
    // slow: where it is let go of counts
    expect(flickDock('top', 0.1, 0.1)).toBeNull();
  });
  it('stays at an edge it was carried to, however fast the finger was', () => {
    expect(dropDock('top', 20, 400, -2, 1, 1194, 834)).toBe('left');
    expect(dropDock('top', 650, 90, 0.9, 0.8, 1194, 834)).toBe('bottom');
    expect(dropDock('top', 600, 700, 0, 0, 1194, 834)).toBe('bottom');
  });
  it('goes to the edge it is let go of at', () => {
    for (const [w, h] of [[1194, 834], [834, 1194]]) {
      expect(nearestDock(w / 2, 20, w, h)).toBe('top');
      expect(nearestDock(w / 2, h - 20, w, h)).toBe('bottom');
      expect(nearestDock(20, h / 2, w, h)).toBe('left');
      expect(nearestDock(w - 20, h / 2, w, h)).toBe('right');
      // off the screen counts as the edge it went over
      expect(nearestDock(w * 0.4, -30, w, h)).toBe('top');
      expect(nearestDock(-30, h * 0.6, w, h)).toBe('left');
    }
  });
  it('can be moved with ⌘K and in Settings, and stays on this device', () => {
    for (const d of DOCKS) expect(ACTIONS.some((a) => a.id === `menu-bar-${d.id}`)).toBe(true);
    expect(SETTINGS.find((s) => s.id === 'menu-bar')?.tablet).toBe(true);
    expect([...(SHARED_UI as Iterable<string>), ...DEVICE_SETTINGS]).not.toContain(DOCK_KEY);
  });
  it('goes on with the speed of the flick and comes to rest at its place', () => {
    const p = springPath(0, -400, 0, 1.5); // let go of 400 px above its place, moving down
    expect(p[0]).toEqual([0, -400]);
    expect(p[1][1] - p[0][1]).toBeGreaterThan(20); // 1.5 px/ms for one frame, no stop on the way
    expect(p[p.length - 1]).toEqual([0, 0]);
    expect(Math.max(...p.map((q) => q[1]))).toBeLessThan(12); // hardly any swing past it
    expect(p.length).toBeLessThan(50); // under 0.8 s
    // no jump from one point to the next
    for (let i = 2; i < p.length; i++) expect(Math.abs(p[i][1] - 2 * p[i - 1][1] + p[i - 2][1])).toBeLessThan(40);
  });
});
