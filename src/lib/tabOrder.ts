/* A window's tab bar: reordering by dragging, the back arrow (components/WindowManager.tsx, workspace.tsx). Pure. */

/** `tab` put into `tabs` before the one now at `index`; it may already be in the list */
export function placeAt<T extends { id: string }>(tabs: T[], tab: T, index: number): T[] {
  const from = tabs.findIndex((t) => t.id === tab.id);
  const rest = tabs.filter((t) => t.id !== tab.id);
  const to = from >= 0 && from < index ? index - 1 : index;
  return [...rest.slice(0, to), tab, ...rest.slice(to)];
}

/** the back arrow: `home` (a start page tab) takes the place of the tab `tabId` */
export function swapTab<T extends { id: string }>(tabs: T[], tabId: string, home: T): T[] {
  return tabs.map((t) => (t.id === tabId ? home : t));
}

/** where a drop at `x` lands: before the first tab whose middle is right of it */
export function dropIndex(boxes: { left: number; width: number }[], x: number): number {
  const i = boxes.findIndex((b) => x < b.left + b.width / 2);
  return i < 0 ? boxes.length : i;
}
