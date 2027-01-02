/*
 * The app's own tooltip (components/Tooltips.tsx): where the box goes and which parts of a text are keys.
 */

export const TIP_DELAY = 500;
/** space between the element and the box / between the box and the window's edge */
const GAP = 8;
const EDGE = 8;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** centred under the element, above it where there is no room below, and always inside the window */
export function placeTip(at: Box, tip: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const within = (v: number, size: number, room: number) => Math.max(EDGE, Math.min(v, room - size - EDGE));
  const below = at.top + at.height + GAP;
  const above = at.top - GAP - tip.height;
  const top = below + tip.height <= view.height - EDGE || above < EDGE ? below : above;
  return { left: within(at.left + at.width / 2 - tip.width / 2, tip.width, view.width), top: within(top, tip.height, view.height) };
}

/** ⌘⌥M, ⌘↑, ⌫ or Ctrl+K inside a tooltip's text */
const KEYS = /((?:[⌃⌥⇧⌘]+(?:[A-Za-z0-9]+|[↑↓←→↵⌫/\\.,?])?)|(?:(?:Ctrl|Alt|Shift)\+)+(?:[A-Za-z0-9]+|[↑↓←→↵⌫/\\.,?])|[⌫↵])/;

export const tipParts = (text: string): { text: string; key: boolean }[] => text.split(KEYS).map((t, i) => ({ text: t, key: i % 2 === 1 })).filter((p) => p.text);
