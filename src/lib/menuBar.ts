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

/** the edge a bar let go of at (x, y) goes to: the nearest one, measured in shares of the screen so all four are as easy to hit */
export function nearestDock(x: number, y: number, w: number, h: number): Dock {
  const far: Record<Dock, number> = { top: y / h, bottom: 1 - y / h, left: x / w, right: 1 - x / w };
  return DOCKS.reduce((a, d) => (far[d.id] < far[a] ? d.id : a), 'top' as Dock);
}
