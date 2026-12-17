/** runs a state change inside a View Transition (elements with the same view-transition-name morph from their old
 *  to their new place: a set gliding into the Inactive section, a superset card growing into its header bar).
 *  Falls back to a plain change without the API or with reduced motion. */
import { flushSync } from 'react-dom';

type VTDoc = Document & { startViewTransition?: (cb: () => void) => unknown };

export function transition(fn: () => void) {
  const d = document as VTDoc;
  if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return fn();
  d.startViewTransition(() => flushSync(fn));
}
