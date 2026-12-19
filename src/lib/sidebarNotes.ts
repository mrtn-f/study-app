/*
 * Notes pinned to the ⌘N sidebar (components/notes/QuickNote.tsx). Pure, so the connector (mcp/tools.ts) uses it too.
 */
import type { Dataset } from '../types';


/** settings.ui keys: the notes pinned to the ⌘N sidebar (JSON list of ids) and the entry used last ('+' = new note) */
export const SIDEBAR_KEY = 'qn.pinned';
export const SIDEBAR_LAST = 'qn.last';

/** pure: the ids pinned to the ⌘N sidebar that still name a note (deleted / binned ones drop out) */
export function sidebarIds(d: Dataset): string[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(d.settings.ui[SIDEBAR_KEY] || '[]');
  } catch {
    raw = [];
  }
  if (!Array.isArray(raw)) return [];
  const ok = new Set(d.items.filter((i) => i.kind === 'note').map((i) => i.id));
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && ok.has(x)))];
}

/** pure: pin (add) or unpin (remove) a note on the ⌘N sidebar. A quick note (draft) stays a draft while it is on the
 *  sidebar; taking it off keeps it as an ordinary note */
export function setSidebar(d: Dataset, id: string, on: boolean): Dataset {
  const cur = sidebarIds(d);
  const next = on ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id);
  return {
    ...d,
    items: on ? d.items : d.items.map((i) => (i.id === id && i.draft ? { ...i, draft: undefined } : i)),
    settings: { ...d.settings, ui: { ...d.settings.ui, [SIDEBAR_KEY]: JSON.stringify(next) } },
  };
}
