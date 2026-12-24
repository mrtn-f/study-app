import { describe, expect, it } from 'vitest';
import { isBackSwipe } from '../src/native/swipeBack';

describe('edge swipe back', () => {
  it('needs the left edge, enough distance and a mostly sideways path', () => {
    expect(isBackSwipe(10, 120, 20)).toBe(true);
    expect(isBackSwipe(80, 120, 0)).toBe(false);
    expect(isBackSwipe(10, 40, 0)).toBe(false);
    expect(isBackSwipe(10, 100, 90)).toBe(false);
  });
});
