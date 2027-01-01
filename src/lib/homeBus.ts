/* ⌘K → the start screen on show: arrange it, or make a new one (components/HomeGrid.tsx). Waits until Home is there. */
type Ask = 'edit' | 'new';
const ears = new Set<(a: Ask) => void>();
let waiting: Ask | null = null;
export const homeBus = {
  ask(a: Ask) {
    if (ears.size) ears.forEach((f) => f(a));
    else waiting = a;
  },
  listen(f: (a: Ask) => void) {
    ears.add(f);
    if (waiting) {
      const a = waiting;
      waiting = null;
      f(a);
    }
    return () => void ears.delete(f);
  },
};
