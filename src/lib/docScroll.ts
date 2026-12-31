/* Where the thumb of a document's scroll bar is (components/DocScroll.tsx). Pure. */
export const THUMB_MIN = 40;
/** `room` = pixels the thumb can travel in, `view` of `full` pixels are in sight, scrolled by `top` */
export function thumbAt(room: number, view: number, full: number, top: number): { size: number; at: number } {
  if (full <= view || room <= 0) return { size: Math.max(0, room), at: 0 };
  const size = Math.min(room, Math.max(THUMB_MIN, (view / full) * room));
  const part = Math.min(1, Math.max(0, top / (full - view)));
  return { size, at: part * (room - size) };
}
