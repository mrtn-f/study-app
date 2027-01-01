/*
 * The iPad's menu bar (native/TabletShell.tsx): it floats over a window that fills the screen and docks at one of its four
 * edges. Dragged there, or picked in Settings → Appearance and with ⌘K. Kept per device. Pure, tested in tests/menuBar.test.ts.
 */
export type Dock = 'top' | 'bottom' | 'left' | 'right';
export const DOCKS: { id: Dock; label: string }[] = [
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
];
export const DOCK_KEY = 'tablet.dock';
/** '1' = the sections as a sidebar with labels instead of the bar */
export const SIDE_KEY = 'tablet.sidebar';

export const dockOf = (ui: Record<string, string | undefined>): Dock => DOCKS.find((d) => d.id === ui[DOCK_KEY])?.id ?? 'top';

/** where the bar goes when it is let go of at (x, y) with this speed: the edge it was brought to, else where it was flicked */
export function dropDock(from: Dock, x: number, y: number, vx: number, vy: number, w: number, h: number): Dock {
  const near = nearestDock(x, y, w, h);
  const left = { top: y / h, bottom: 1 - y / h, left: x / w, right: 1 - x / w }[near];
  return near !== from && left < 0.15 ? near : (flickDock(from, vx, vy) ?? near);
}

/** a flick: faster than this when the finger lifts (px per ms) */
const FLICK = 0.2;
/**
 * The edge a flicked bar flies on to, null when it was moved slowly (then `nearestDock`). `from` = the edge it came from.
 * Away from that edge wins as soon as the finger went that way at all clearly, so a short swipe from the top towards the
 * bottom right gets it out of the way to the bottom; a swipe along the edge goes to the side it points to.
 */
export function flickDock(from: Dock, vx: number, vy: number): Dock | null {
  if (Math.hypot(vx, vy) < FLICK) return null;
  const upright = from === 'left' || from === 'right';
  const [away, along] = upright ? [from === 'left' ? vx : -vx, vy] : [from === 'top' ? vy : -vy, vx];
  if (away > 0 && away >= Math.abs(along) * 0.5) return ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[from];
  if (Math.abs(along) < Math.abs(away)) return from; // back into its own edge
  return upright ? (along > 0 ? 'bottom' : 'top') : along > 0 ? 'right' : 'left';
}

/** the edge a bar let go of at (x, y) goes to: the nearest one, measured in shares of the screen so all four are as easy to hit */
export function nearestDock(x: number, y: number, w: number, h: number): Dock {
  const far: Record<Dock, number> = { top: y / h, bottom: 1 - y / h, left: x / w, right: 1 - x / w };
  return DOCKS.reduce((a, d) => (far[d.id] < far[a] ? d.id : a), 'top' as Dock);
}

/** ms between two points of `springPath` */
export const SPRING_STEP = 1000 / 60;
/**
 * The way home of something let go of `dx`, `dy` away with a speed (px per ms): a spring that goes on in the direction
 * the finger had and settles with hardly any overshoot. One point every SPRING_STEP, the last one is [0, 0].
 */
export function springPath(dx: number, dy: number, vx: number, vy: number): [number, number][] {
  const W = 13.5, Z = 0.88; // per second; damping
  const cap = (v: number) => Math.max(-3.2, Math.min(3.2, v)) * 1000;
  let [x, y, a, b] = [dx, dy, cap(vx), cap(vy)];
  const out: [number, number][] = [[x, y]];
  const h = SPRING_STEP / 1000 / 8;
  for (let n = 0; n < 60; n++) {
    for (let k = 0; k < 8; k++) {
      a += (-W * W * x - 2 * Z * W * a) * h;
      b += (-W * W * y - 2 * Z * W * b) * h;
      x += a * h;
      y += b * h;
    }
    if (Math.hypot(x, y) < 0.4 && Math.hypot(a, b) < 12) break;
    out.push([x, y]);
  }
  out.push([0, 0]);
  return out;
}
