/* How wide the text of notes and pages is: one view setting for all of them on this device (pure; the menu is components/TextWidth.tsx). */

export interface TextWidth {
  /** px of text; none = the design's own column */
  width?: number;
  /** no margins at all */
  wide?: true;
}

/** narrower than this nothing reads well */
export const MIN_TEXT = 360;
/** this close to the default (or the edge) the slider means it; the arrow keys step by 10, so they need less */
const SNAP = 20;
const SNAP_KEYS = 6;

/** in `settings.ui` (per device, never synced): 'full', px, or '' for the default */
export const TEXT_WIDTH = 'text.width';
export function textWidthOf(ui: Record<string, string>): TextWidth {
  const v = ui[TEXT_WIDTH];
  if (v === 'full') return { wide: true };
  const px = Number(v);
  return px >= MIN_TEXT ? { width: px } : {};
}
export const textWidthValue = (w: TextWidth) => (w.wide ? 'full' : w.width ? String(w.width) : '');

/** what a place on the slider stands for: all the way right = full width, at the mark = the default */
export function pickWidth(px: number, max: number, base: number, keys = false): TextWidth {
  const snap = keys ? SNAP_KEYS : SNAP;
  if (px >= max - snap) return { wide: true };
  if (Math.abs(px - base) < snap) return {};
  return { width: Math.max(MIN_TEXT, Math.round(px)) };
}
