/* iPad / iPhone: the document's scroll bar, and gallery pictures that open only when they are held */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { THUMB_MIN, thumbAt } from '../src/lib/docScroll';

describe('scroll bar of a document', () => {
  it('runs from the very top to the very bottom', () => {
    expect(thumbAt(800, 1000, 5000, 0)).toEqual({ size: 160, at: 0 });
    expect(thumbAt(800, 1000, 5000, 4000)).toEqual({ size: 160, at: 640 });
    expect(thumbAt(800, 1000, 5000, 9999).at).toBe(640);
    expect(thumbAt(800, 1000, 5000, -50).at).toBe(0);
  });
  it('stays big enough for a finger, and has nothing to do on a short page', () => {
    expect(thumbAt(800, 1000, 900000, 0).size).toBe(THUMB_MIN);
    expect(thumbAt(800, 1000, 700, 0).at).toBe(0);
  });
});

describe('a gallery picture under a finger', () => {
  const on: Record<string, (e: unknown) => void> = {};
  const picture = { isConnected: true, closest: () => null };
  let opened = 0;
  const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }], target: picture, cancelable: true, preventDefault: vi.fn() });
  beforeEach(async () => {
    vi.useFakeTimers();
    opened = 0;
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('document', { addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f) });
    const { installGalleryHold } = await import('../src/native/galleryHold');
    installGalleryHold((el) => el as HTMLImageElement, () => opened++);
  });
  afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));

  it('opens when it is held, once, and the lift is not a tap', () => {
    on.touchstart(touch(10, 10));
    vi.advanceTimersByTime(500);
    expect(opened).toBe(1);
    const up = touch(10, 10);
    on.touchend(up);
    expect(up.preventDefault).toHaveBeenCalled();
  });
  it('stays closed for a tap, a scrolling finger and a page that is still rolling', () => {
    on.touchstart(touch(10, 10));
    vi.advanceTimersByTime(120);
    on.touchend(touch(10, 10));
    on.touchstart(touch(10, 10));
    on.touchmove(touch(10, 30));
    vi.advanceTimersByTime(900);
    on.touchend(touch(10, 30));
    on.touchstart(touch(10, 10));
    on.scroll({});
    vi.advanceTimersByTime(900);
    expect(opened).toBe(0);
  });
});

describe('a page of text on the iPhone', () => {
  const css = readFileSync('src/styles/mobile.css', 'utf8');
  const rule = (sel: string) => css.slice(css.indexOf(`\n${sel} {`)).split('}')[0];
  it('never moves sideways, a wide table scrolls in itself', () => {
    expect(rule('.shell.phone :is(.note-read, .ne-scroll)')).toContain('overflow-x: hidden');
    expect(rule('.shell.phone :is(.note-read, .ne-scroll) table')).toContain('overflow-x: auto');
  });
});
