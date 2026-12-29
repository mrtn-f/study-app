/*
 * Picture cards ("Hide parts of a picture"): boxes over the labels of a picture, one card per box. The cards of one
 * picture carry the same file and boxes; `ask` says which box a card is about and `back` holds its label. Pure
 * (tests/hideParts.test.ts); the window is components/HideParts.tsx, the picture on a card components/HiddenPicture.tsx.
 */
import type { Card, CardSource, HiddenParts, PageRect } from '../types';

export type Box = HiddenParts['boxes'][number];

/** what a picture card asks where only words can be shown */
export const HIDDEN_QUESTION = 'What is hidden here?';
export const hiddenTitle = (c: Pick<Card, 'front' | 'hide'>) => {
  if (c.front.trim() || !c.hide) return c.front;
  const n = c.hide.boxes.findIndex((b) => b.id === c.hide!.ask);
  return n < 0 ? HIDDEN_QUESTION : `${HIDDEN_QUESTION} (${n + 1})`;
};

/* ------------------------------------------------------------------ geometry, picture coordinates 0..1 */

/** smaller than this in either direction was a click, not a box */
export const MIN_BOX = 0.012;
export type Corner = 'nw' | 'ne' | 'sw' | 'se';

const unit = (v: number) => Math.max(0, Math.min(1, v));
const round = (r: PageRect): PageRect => r.map((v) => Math.round(v * 10000) / 10000) as PageRect;

export function rectBetween(a: [number, number], b: [number, number]): PageRect {
  const x = unit(Math.min(a[0], b[0]));
  const y = unit(Math.min(a[1], b[1]));
  return round([x, y, unit(Math.max(a[0], b[0])) - x, unit(Math.max(a[1], b[1])) - y]);
}
export const bigEnough = (r: PageRect) => r[2] >= MIN_BOX && r[3] >= MIN_BOX;
export function moveRect([x, y, w, h]: PageRect, dx: number, dy: number): PageRect {
  return round([Math.max(0, Math.min(1 - w, x + dx)), Math.max(0, Math.min(1 - h, y + dy)), w, h]);
}
/** drag one corner; the opposite one stays, and the box never gets smaller than MIN_BOX */
export function resizeRect([x, y, w, h]: PageRect, corner: Corner, to: [number, number]): PageRect {
  const left = corner[1] === 'w';
  const top = corner[0] === 'n';
  const fx = left ? x + w : x;
  const fy = top ? y + h : y;
  const px = left ? Math.min(unit(to[0]), fx - MIN_BOX) : Math.max(unit(to[0]), fx + MIN_BOX);
  const py = top ? Math.min(unit(to[1]), fy - MIN_BOX) : Math.max(unit(to[1]), fy + MIN_BOX);
  return rectBetween([fx, fy], [px, py]);
}

/* ------------------------------------------------------------------ the cards of one picture */

/** the cards made from the same picture as `card`: same file, sharing a box (moved to another set still counts) */
export function pictureGroup(cards: Card[], card: Card): Card[] {
  if (!card.hide) return [card];
  const { fileId } = card.hide;
  const ids = new Set(card.hide.boxes.map((b) => b.id));
  return cards.filter((c) => c.hide?.fileId === fileId && c.hide.boxes.some((b) => ids.has(b.id)));
}

/** the boxes of a picture for the editor, `first`'s order; a card's answer is its box's label */
export function groupBoxes(group: Card[], first: Card): Box[] {
  const all = new Map<string, Box>();
  for (const c of [first, ...group]) for (const b of c.hide?.boxes ?? []) if (!all.has(b.id)) all.set(b.id, b);
  return [...all.values()].map((b) => {
    const own = group.find((c) => c.hide?.ask === b.id);
    return own ? { ...b, label: own.back ?? '' } : b;
  });
}

export interface PictureDraft {
  fileId: string;
  ratio: number;
  boxes: Box[];
  only: boolean;
  /** where new cards go */
  deckId: string;
  source?: CardSource;
}

export interface PictureSave {
  cards: Card[];
  added: number;
  removed: number;
}

/**
 * The dataset's cards after saving a picture. `group` = the cards it had (empty for a new one): each keeps its id,
 * schedule, set, question and explanation; a new box gets a new card, a card whose box is gone goes.
 */
export function savePicture(cards: Card[], group: Card[], d: PictureDraft, newId: () => string, now = Date.now()): PictureSave {
  const hide = (ask: string): HiddenParts => ({ fileId: d.fileId, ratio: d.ratio, boxes: d.boxes.map((b) => ({ ...b, label: b.label.trim() })), ask, ...(d.only ? { only: true } : {}) });
  const mine = new Set(group.map((c) => c.id));
  const kept = new Set<string>();
  const out: Card[] = [];
  for (const c of cards) {
    if (!mine.has(c.id)) out.push(c);
    else {
      const box = d.boxes.find((b) => b.id === c.hide?.ask);
      if (!box) continue;
      kept.add(box.id);
      out.push({ ...c, back: box.label.trim(), hide: hide(box.id) });
    }
  }
  const fresh = d.boxes
    .filter((b) => !kept.has(b.id))
    .map((b, i): Card => ({ id: newId(), deckId: d.deckId, type: 'basic', front: '', back: b.label.trim(), hide: hide(b.id), source: d.source, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: now + i }));
  const had = cards.filter((c) => mine.has(c.id)).length;
  return { cards: [...out, ...fresh], added: fresh.length, removed: had - (out.length - (cards.length - had)) };
}

/** one picture card deleted on its own: its box stops covering the label on the others */
export function deletePictureCard(cards: Card[], card: Card): Card[] {
  const gone = card.hide?.ask;
  const others = new Set(pictureGroup(cards, card).map((c) => c.id));
  return cards
    .filter((c) => c.id !== card.id)
    .map((c) => (gone && others.has(c.id) && c.hide ? { ...c, hide: { ...c.hide, boxes: c.hide.boxes.filter((b) => b.id !== gone) } } : c));
}

/** cards read again from text keep the box ids of the set's cards (same picture, same place), so they stay one group */
export function keepBoxIds(fresh: Card[], old: Card[]): Card[] {
  const key = (fileId: string, r: PageRect) => `${fileId}:${r.map((v) => v.toFixed(3)).join(',')}`;
  const ids = new Map<string, string>();
  for (const c of old) for (const b of c.hide?.boxes ?? []) ids.set(key(c.hide!.fileId, b.r), b.id);
  return fresh.map((c) => {
    if (!c.hide) return c;
    const map = new Map(c.hide.boxes.map((b) => [b.id, ids.get(key(c.hide!.fileId, b.r)) ?? b.id]));
    return { ...c, hide: { ...c.hide, boxes: c.hide.boxes.map((b) => ({ ...b, id: map.get(b.id)! })), ask: map.get(c.hide.ask) ?? c.hide.ask } };
  });
}

/** a picture card from a file someone else wrote: only well-formed data gets in */
export function validHide(h: unknown): h is HiddenParts {
  const x = h as HiddenParts | undefined;
  return (
    !!x && typeof x.fileId === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(x.fileId) && Number.isFinite(x.ratio) && x.ratio > 0 && typeof x.ask === 'string' && Array.isArray(x.boxes) &&
    x.boxes.every((b) => b && typeof b.id === 'string' && typeof b.label === 'string' && Array.isArray(b.r) && b.r.length === 4 && b.r.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) &&
    x.boxes.some((b) => b.id === x.ask)
  );
}

/* ------------------------------------------------------------------ Card Markdown (docs/CARD_FORMAT.md) */

const pct = (v: number) => +(v * 100).toFixed(2);

/** `@hide <file> <height/width> <asked box> [only]`, then one `@box x,y,w,h label` per box, in percent of the picture */
export function hideLines(h: HiddenParts): string[] {
  return [
    `@hide file:${h.fileId} ${h.ratio} ${h.boxes.findIndex((b) => b.id === h.ask) + 1}${h.only ? ' only' : ''}`,
    ...h.boxes.map((b) => `@box ${b.r.map(pct).join(',')} ${b.label.replace(/\s*\n\s*/g, ' ')}`.trimEnd()),
  ];
}

/** box ids from text are made from their place, so the cards of one picture get the same ones */
export function parseHideLines(lines: string[]): HiddenParts | null {
  const head = /^@hide\s+(?:file:)?([A-Za-z0-9_-]{4,64})\s+([\d.]+)\s+(\d+)(\s+only)?\s*$/i.exec(lines[0] ?? '');
  if (!head) return null;
  const boxes: Box[] = [];
  for (const l of lines.slice(1)) {
    const m = /^@box\s+([\d.]+),([\d.]+),([\d.]+),([\d.]+)(?:\s+(.*))?$/i.exec(l);
    if (!m) return null;
    const r = round([1, 2, 3, 4].map((i) => unit(Number(m[i]) / 100)) as unknown as PageRect);
    boxes.push({ id: `bx${r.map((v) => Math.round(v * 10000).toString(36)).join('.')}`, r, label: (m[5] ?? '').trim() });
  }
  const ask = boxes[Number(head[3]) - 1];
  const h = { fileId: head[1], ratio: Number(head[2]), boxes, ask: ask?.id ?? '', ...(head[4] ? { only: true } : {}) };
  return validHide(h) ? h : null;
}

/* ------------------------------------------------------------------ showing it */

/** the boxes drawn over the picture: what covers, what is asked, and (turned over) the outline where the answer was */
export function shownBoxes(h: HiddenParts, turned: boolean): { box: Box; n: number; look: 'covered' | 'asked' | 'found' }[] {
  return h.boxes.flatMap((box, i) => {
    const asked = box.id === h.ask;
    if (!asked && h.only) return [];
    return [{ box, n: i + 1, look: asked ? (turned ? ('found' as const) : ('asked' as const)) : ('covered' as const) }];
  });
}

/** the same as plain HTML with inline styles, for Anki: the picture once, the boxes laid over it */
export function hiddenHtml(h: HiddenParts, turned: boolean): string {
  const boxes = shownBoxes(h, turned).map(({ box, look }) => {
    const [x, y, w, hh] = box.r.map(pct);
    const style = look === 'found' ? 'border:3px solid #e8871e;' : look === 'asked' ? 'background:#f0a94f;border:2px solid #1d1d1f;color:#1d1d1f;' : 'background:#2b2b2e;';
    return `<span style="position:absolute;left:${x}%;top:${y}%;width:${w}%;height:${hh}%;box-sizing:border-box;border-radius:4px;display:flex;align-items:center;justify-content:center;font-weight:bold;line-height:1;overflow:hidden;${style}">${look === 'asked' ? '?' : ''}</span>`;
  });
  return `<div style="position:relative;display:inline-block;max-width:100%;line-height:0"><img src="file:${h.fileId}" style="display:block;max-width:100%;max-height:none;height:auto">${boxes.join('')}</div>`;
}

/* ------------------------------------------------------------------ labels from a PDF's text layer */

/** a run of text on the page in page coordinates 0..1 */
export interface TextRun {
  str: string;
  r: PageRect;
}

/** the words under a box: a word counts when its middle lies inside (its place within a run is estimated by letters) */
export function textUnder(runs: TextRun[], [x, y, w, h]: PageRect): string {
  const hits: { x: number; y: number; h: number; word: string }[] = [];
  for (const run of runs) {
    const [rx, ry, rw, rh] = run.r;
    const mid = ry + rh / 2;
    if (mid < y || mid > y + h || !run.str) continue;
    for (const m of run.str.matchAll(/\S+/g)) {
      const cx = rx + (rw * (m.index! + m[0].length / 2)) / run.str.length;
      if (cx >= x && cx <= x + w) hits.push({ x: cx, y: mid, h: rh, word: m[0] });
    }
  }
  hits.sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.6 ? a.y - b.y : a.x - b.x));
  return hits
    .map((t) => t.word)
    .join(' ')
    .replace(/(\p{L})- (\p{Ll})/gu, '$1$2');
}

/** a place on a cut-out picture as a place on its page */
export const onPage = ([x, y, w, h]: PageRect, area: PageRect): PageRect => [area[0] + x * area[2], area[1] + y * area[3], w * area[2], h * area[3]];
