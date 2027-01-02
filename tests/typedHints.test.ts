// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { pinRow } from '../src/components/TypedHints';

describe('pinRow', () => {
  it('moves the scroll box back so the hovered row stays where it was', () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(f: () => void) { observers.push(f); } observe() {} disconnect() {} });
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    const host = document.createElement('div');
    scroller.appendChild(host);
    document.body.appendChild(scroller);
    let top = 200;
    host.getBoundingClientRect = () => ({ top }) as DOMRect;
    scroller.scrollTop = 100;
    const stop = pinRow(host, document.createElement('span'));
    // the browser scrolls the list by 11 px as the hint's line appears: the row moves up
    top = 189;
    observers[0]();
    expect(scroller.scrollTop).toBe(89);
    stop();
    vi.unstubAllGlobals();
  });
});
