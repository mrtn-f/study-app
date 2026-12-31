/*
 * The button box at the top right of a document (components/ToolBox.tsx): which buttons lie in it, in what order, and
 * how it opens. Pure (tests/toolbox.test.ts).
 *   settings.ui['toolbox.<kind>']  {"out":[ids],"box":[ids]}, one arrangement per kind of document
 *   settings.ui['toolbox.<kind>.row'] the same where the buttons share one row with the tabs (iPad, iPhone: `ROW_DEFAULTS`)
 *   settings.ui['toolbox.mode']    'hover' = opens under the pointer, else it stays open / closed when clicked
 *   settings.ui['toolbox.open']    '1' = open (each Library window has its own, lib/windowUi.ts)
 */
export type BarKind = 'note' | 'pdf' | 'page' | 'notebook' | 'file';
export type Area = 'out' | 'box';
export interface BarLayout {
  out: string[];
  box: string[];
}

export const TOOLBOX_MODE = 'toolbox.mode';
export const TOOLBOX_OPEN = 'toolbox.open';
/** notebooks start over with the arrangement for their single row (Dec 30) */
export const toolboxKey = (kind: BarKind) => (kind === 'notebook' ? 'toolbox.notebook.row' : `toolbox.${kind}`);

/** every button of a kind of document ('share' and 'more' come from components/DocButtons.tsx), and where it is until it is dragged: the box starts with what is used least */
export const BAR_DEFAULTS: Record<BarKind, BarLayout> = {
  // Library pages (views/NoteView.tsx)
  note: { out: ['sheet', 'ask', 'comments', 'review', 'outline', 'share', 'more'], box: ['history', 'wide', 'bin'] },
  // PDFs (views/PdfView.tsx)
  pdf: { out: ['squeeze', 'zoom', 'page', 'ask', 'comments', 'workspace', 'share', 'more'], box: ['history', 'help'] },
  // Notes (components/notes/NoteEditor.tsx)
  page: { out: ['pin', 'share', 'ask', 'comments', 'insert'], box: ['temp', 'bin', 'history', 'wide'] },
  // notebooks (views/NotebookView.tsx)
  notebook: { out: ['image', 'paper', 'add', 'share', 'more'], box: ['pages', 'spot', 'comments', 'history'] },
  // pictures and other files (components/DocButtons.tsx)
  file: { out: ['hide', 'comments', 'history', 'share', 'more'], box: [] },
};

/** iPad and iPhone: tabs and buttons are one row, so only what is used all the time stands in it. 'view' = the page's Markdown
 *  switch, 'tools' = the PDF's tools when they aren't floating, 'window' = split and float */
export const ROW_DEFAULTS: Partial<Record<BarKind, BarLayout>> = {
  note: { out: ['comments', 'outline', 'share', 'more'], box: ['review', 'ask', 'view', 'sheet', 'history', 'wide', 'bin', 'window'] },
  pdf: { out: ['tools', 'page', 'comments', 'workspace', 'share', 'more'], box: ['review', 'zoom', 'squeeze', 'ask', 'history', 'help', 'window'] },
  file: { out: ['comments', 'share', 'more'], box: ['review', 'hide', 'history', 'window'] },
  // iPhone only: on the iPad the notebook's row holds pens and buttons
  notebook: { out: ['add', 'share', 'more'], box: ['review', 'image', 'paper', 'pages', 'spot', 'comments', 'history'] },
};
export const rowKey = (kind: BarKind) => `toolbox.${kind}.row`;
/** what goes into the box first when the row is too narrow */
export const FOLD_ORDER = ['tools', 'pages', 'image', 'paper', 'spot', 'zoom', 'page', 'sheet', 'squeeze', 'help', 'history', 'wide', 'bin', 'view', 'window', 'hide', 'review', 'ask', 'outline', 'workspace', 'comments', 'add', 'share', 'more'];

/** the buttons that don't fit into `room` pixels, in the order they are folded away */
export function foldAway(shown: string[], width: (id: string) => number, room: number): string[] {
  let need = shown.reduce((n, id) => n + width(id), 0);
  const gone: string[] = [];
  for (const id of [...shown].sort((a, b) => FOLD_ORDER.indexOf(a) - FOLD_ORDER.indexOf(b))) {
    if (need <= room) break;
    need -= width(id);
    gone.push(id);
  }
  return gone;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** the saved arrangement with every known button in it once (new buttons at their usual place) */
export function barLayout(kind: BarKind, raw: string | undefined, row = false): BarLayout {
  const def = (row && ROW_DEFAULTS[kind]) || BAR_DEFAULTS[kind];
  let saved: BarLayout = { out: [], box: [] };
  try {
    const p = JSON.parse(raw || '{}') as Partial<BarLayout>;
    saved = { out: strings(p.out), box: strings(p.box) };
  } catch {
    /* unreadable: the usual arrangement */
  }
  const known = new Set([...def.out, ...def.box]);
  const seen = new Set<string>();
  const once = (ids: string[]) => ids.filter((id) => known.has(id) && !seen.has(id) && !!seen.add(id));
  const res: BarLayout = { out: once(saved.out), box: once(saved.box) };
  for (const area of ['out', 'box'] as const)
    def[area].forEach((id, i) => {
      if (seen.has(id)) return;
      const before = def[area].slice(0, i).reverse().find((x) => res[area].includes(x));
      res[area].splice(before ? res[area].indexOf(before) + 1 : 0, 0, id);
      seen.add(id);
    });
  return res;
}

/**
 * `id` dropped in `area` at place `index` among the buttons on screen there (`shown`, without the dragged one). Buttons
 * that aren't on screen just now (the outline of a page without headings) keep their place.
 */
export function moveButton(l: BarLayout, id: string, area: Area, index: number, shown: string[]): BarLayout {
  const next: BarLayout = { out: l.out.filter((x) => x !== id), box: l.box.filter((x) => x !== id) };
  const list = next[area];
  const vis = list.filter((x) => shown.includes(x));
  const at = index < vis.length ? list.indexOf(vis[index]) : vis.length ? list.indexOf(vis[vis.length - 1]) + 1 : list.length;
  list.splice(at, 0, id);
  return next;
}

/** where a pointer at `x` would drop: before the first button whose middle lies right of it */
export const dropIndex = (x: number, middles: number[]) => {
  const i = middles.findIndex((m) => x < m);
  return i < 0 ? middles.length : i;
};
