/*
 * Own start screens (components/HomeGrid.tsx): up to five profiles, each a set of widgets on a grid of 12 columns on a
 * wide page, 6 on a narrower one (iPad) and 2 on a phone. A width without an arrangement of its own takes the widest
 * one and refits it. Stored per device in settings.ui. Pure (tests/homeGrid.test.ts).
 */
import type { Dataset, Settings } from '../types';
import type { HomeStyle } from './home';
import { uid } from './ids';
import { activeProjects, sessionStates } from './projects';
import { isKnown, lectureCards } from './lectures';
import { groupPath } from './supersets';

/** ui keys: the profiles (JSON list) and the one on screen ('' = one of the four fixed pages, lib/home.ts) */
export const PROFILES = 'home.profiles';
export const PROFILE = 'home.profile';
export const MAX_PROFILES = 5;
export const NAME_LENGTH = 24;

export type Cols = 12 | 6 | 2;
/** a row and the gap below it are 38 px: two are a course's line in the term, so the fixed page fits on the grid as it is */
export const ROW = 22;
export const GAP = 16;
export const MAX_ROWS = 30;
export const colsFor = (width: number): Cols => (width > 820 ? 12 : width > 480 ? 6 : 2);

export type Look = 'box' | 'plain' | 'card';
export const LOOKS: { id: Look; name: string }[] = [
  { id: 'box', name: 'Box' },
  { id: 'plain', name: 'Open' },
  { id: 'card', name: 'Card' },
];
export type WidgetType =
  | 'pages' | 'cards' | 'number' | 'notes' | 'next' | 'day' | 'line' | 'term' | 'plan' | 'due' | 'exams'
  | 'one' | 'folder' | 'streak' | 'know' | 'focus' | 'card' | 'quiz' | 'quick' | 'habits' | 'ask' | 'make' | 'words';
export type WidgetGroup = 'Cards' | 'Files' | 'Courses' | 'Day' | 'Progress' | 'Tools';
export const GROUPS: WidgetGroup[] = ['Cards', 'Files', 'Courses', 'Day', 'Progress', 'Tools'];

export interface Widget {
  id: string;
  t: WidgetType;
  x: number;
  y: number;
  w: number;
  h: number;
  look: Look;
  /** what this one shows: a document, a folder, minutes, columns, its words … */
  opt?: string;
}
interface Kind {
  name: string;
  desc: string;
  icon: string;
  group: WidgetGroup;
  /** columns (of 12) and rows it starts with, and the least it needs */
  size: [number, number];
  min: [number, number];
  look?: Look;
}
const k = (name: string, desc: string, icon: string, group: WidgetGroup, size: [number, number], min: [number, number] = [2, 6], look?: Look): Kind => ({ name, desc, icon, group, size, min, look });
export const WIDGETS: Record<WidgetType, Kind> = {
  pages: k('Continue', 'Your last pages, large', 'page', 'Files', [12, 10]),
  cards: k('Cards due', 'Sets that wait for you', 'cards', 'Cards', [4, 8]),
  number: k('Big number', 'How many cards are due, large', 'cards', 'Cards', [6, 8]),
  notes: k('Notes', 'Pinned or recent notes', 'pin', 'Files', [4, 8]),
  next: k('Up next', 'Open quizzes and reviews', 'layers', 'Cards', [4, 8]),
  day: k('Today', 'Appointments from MyCalendar', 'calendar', 'Day', [4, 8]),
  line: k('Day line', 'Your day as one line', 'calendar', 'Day', [12, 4], [6, 3]),
  term: k('Your term', 'Every course’s lectures in one line', 'chart', 'Courses', [12, 10], [6, 4]),
  plan: k('Today’s plan', 'What your courses need today', 'check', 'Courses', [6, 10], [2, 5], 'card'),
  due: k('Due', 'Sheets and exams by date', 'clock', 'Courses', [4, 8]),
  exams: k('Exams', 'Days left and how ready you are', 'calendar', 'Courses', [12, 4], [2, 3]),
  one: k('One document', 'A page you choose, always there', 'page', 'Files', [3, 10], [2, 6]),
  folder: k('Folder', 'The files of one folder', 'folder', 'Files', [4, 8]),
  streak: k('Review days', 'Your streak and the last weeks', 'chart', 'Progress', [4, 6]),
  know: k('What you know', 'Known cards per course', 'chart', 'Progress', [4, 6], [3, 4]),
  focus: k('Focus timer', 'Start 15, 25 or 45 minutes', 'clock', 'Tools', [3, 6], [2, 4]),
  card: k('One card', 'A due card, click to turn it', 'cards', 'Cards', [4, 8]),
  quiz: k('Quiz for today', 'The one worth taking now', 'quiz', 'Cards', [4, 6], [3, 4]),
  quick: k('Quick note', 'Write at once, saved in Notes', 'edit', 'Tools', [4, 6]),
  habits: k('Habits', 'Today’s habits from MyCalendar', 'check', 'Day', [3, 6]),
  ask: k('Ask your library', 'A question to all your files', 'comment', 'Tools', [6, 2], [3, 2]),
  make: k('Buttons', 'New note, notebook, set or import', 'plus', 'Tools', [4, 4], [3, 2]),
  words: k('Own words', 'A headline or a reminder', 'pen', 'Tools', [6, 2], [2, 2], 'plain'),
};
/**
 * widgets that come in several designs: the bar asks which one, `opt` keeps it. Exams without one are the lines of the fixed
 * pages, so that nothing changes when such a page is customized
 */
export interface DesignOf { id: string; name: string; desc: string; size: [number, number]; mini: number }
export const DESIGNS: Partial<Record<WidgetType, DesignOf[]>> = {
  exams: [
    { id: 'rings', name: 'Rings', desc: 'Days left in a ring that fills with what you know', size: [6, 6], mini: 400 },
    { id: 'glass', name: 'Glasses', desc: 'A glass per exam that fills as you learn', size: [6, 6], mini: 400 },
    { id: 'road', name: 'Road', desc: 'Your exams on one line, with today on it', size: [12, 5], mini: 440 },
  ],
};
const sizeIn = (t: WidgetType, opt?: string) => DESIGNS[t]?.find((d) => d.id === opt)?.size ?? WIDGETS[t].size;
/** how wide a widget is drawn for its small picture in the bar, in px (340 = the rest); wide ones need more to show what they are */
export const MINI_W: Partial<Record<WidgetType, number>> = { pages: 460, line: 620, term: 680, plan: 420, exams: 520, ask: 320, make: 360, focus: 260, one: 250, words: 300, number: 320 };
export const TYPES = Object.keys(WIDGETS) as WidgetType[];

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** columns on another grid: a phone shows small ones in pairs, the rest across */
const fitW = (w: number, c: Cols) => (c === 12 ? w : c === 6 ? (w <= 4 ? 2 : w <= 7 ? 3 : 6) : w <= 3 ? 1 : 2);
export const leastOf = (t: WidgetType, c: Cols): [number, number] => {
  const [w, h] = WIDGETS[t].min;
  return [c === 12 ? w : c === 6 ? Math.max(2, Math.ceil(w / 2)) : w > 3 ? 2 : 1, h];
};
export const sizeOf = (t: WidgetType, c: Cols, opt?: string) => ({ w: Math.max(fitW(sizeIn(t, opt)[0], c), leastOf(t, c)[0]), h: sizeIn(t, opt)[1] });

export const hit = (a: Widget, b: Widget) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** everything moves up as far as it can; the one being moved (`first`) goes before the others in its row */
export function pack(list: Widget[], first?: string): Widget[] {
  const out: Widget[] = [];
  const order = [...list].sort((p, q) => p.y - q.y || Number(q.id === first) - Number(p.id === first) || p.x - q.x);
  for (const w of order) {
    const n = { ...w, y: 0 };
    for (let o; (o = out.find((x) => hit(x, n))); ) n.y = o.y + o.h;
    out.push(n);
  }
  return out;
}
export const rowsOf = (list: Widget[]) => list.reduce((m, w) => Math.max(m, w.y + w.h), 0);

/** the first free place for a new widget */
export function place(list: Widget[], w: Widget, c: Cols): Widget {
  for (let y = 0; ; y++)
    for (let x = 0; x <= c - w.w; x++) {
      const n = { ...w, x, y };
      if (!list.some((o) => hit(o, n))) return n;
    }
}
export const newWidget = (t: WidgetType, c: Cols, patch: Partial<Widget> = {}): Widget => ({ id: uid('w'), t, x: 0, y: 0, ...sizeOf(t, c, patch.opt), look: WIDGETS[t].look ?? 'box', ...patch });
export const addWidget = (list: Widget[], w: Widget, c: Cols) => [...list, place(list, w, c)];
export const moveWidget = (list: Widget[], id: string, x: number, y: number, c: Cols) => pack(list.map((w) => (w.id === id ? { ...w, x: clamp(x, 0, c - w.w), y: Math.max(0, y) } : w)), id);
export const resizeWidget = (list: Widget[], id: string, w: number, h: number, c: Cols) =>
  pack(list.map((o) => {
    if (o.id !== id) return o;
    const [mw, mh] = leastOf(o.t, c);
    const width = clamp(w, mw, c);
    return { ...o, w: width, h: clamp(h, mh, MAX_ROWS), x: Math.min(o.x, c - width) };
  }), id);
export const dropWidget = (list: Widget[], id: string) => pack(list.filter((w) => w.id !== id));

/** the same widgets, in the same order, on a grid of another width; the last one in a row takes what is left of it */
export function refit(list: Widget[], from: Cols, c: Cols): Widget[] {
  if (from === c) return list;
  const order = [...list].sort((p, q) => p.y - q.y || p.x - q.x);
  if (c > from) return pack(order.reduce<Widget[]>((out, w) => addWidget(out, { ...w, w: sizeOf(w.t, c, w.opt).w }, c), []));
  const rows: Widget[][] = [[]];
  let x = 0;
  for (const w of order) {
    const width = Math.max(leastOf(w.t, c)[0], fitW(from === 12 ? w.w : w.w * 2, c));
    if (x + width > c) (rows.push([]), (x = 0));
    rows[rows.length - 1].push({ ...w, x, w: width });
    x += width;
  }
  let y = 0;
  return pack(rows.flatMap((r) => {
    const at = y;
    y += Math.max(0, ...r.map((w) => w.h));
    return r.map((w, i) => ({ ...w, y: at, ...(i === r.length - 1 ? { w: c - w.x } : {}) }));
  }));
}

/* ------------------------------------------------------------------ profiles */

export interface Profile {
  id: string;
  name: string;
  layouts: Partial<Record<Cols, Widget[]>>;
}
const WIDTHS: Cols[] = [12, 6, 2];

export function layoutOf(p: Profile, c: Cols): Widget[] {
  const from = p.layouts[c] ? c : WIDTHS.find((n) => p.layouts[n]);
  return from ? refit(p.layouts[from]!, from, c) : [];
}
/** arranged on one width; the other widths that have their own arrangement get what is new, lose what is gone */
export function setLayout(p: Profile, c: Cols, list: Widget[]): Profile {
  const layouts: Profile['layouts'] = { [c]: list };
  for (const n of WIDTHS) {
    const own = p.layouts[n];
    if (n === c || !own) continue;
    const kept = own.flatMap((w) => {
      const now = list.find((o) => o.id === w.id);
      return now ? [{ ...w, look: now.look, opt: now.opt }] : [];
    });
    layouts[n] = list.filter((w) => !own.some((o) => o.id === w.id)).reduce((out, w) => addWidget(out, { ...w, ...sizeOf(w.t, n, w.opt) }, n), pack(kept));
  }
  return { ...p, layouts };
}

const int = (v: unknown, a: number, b: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), a, b) : or);
/** what is stored, made safe: widgets this version doesn't know are left out, nothing overlaps or hangs over the edge */
function readLayout(v: unknown, c: Cols): Widget[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const ids = new Set<string>();
  const list = v.flatMap((raw): Widget[] => {
    const o = raw as Partial<Widget> | null;
    if (!o || typeof o.id !== 'string' || ids.has(o.id) || !Object.hasOwn(WIDGETS, String(o.t))) return [];
    ids.add(o.id);
    const t = o.t as WidgetType;
    const s = sizeOf(t, c);
    const w = int(o.w, leastOf(t, c)[0], c, s.w);
    return [{ id: o.id, t, w, h: int(o.h, leastOf(t, c)[1], MAX_ROWS, s.h), x: int(o.x, 0, c - w, 0), y: int(o.y, 0, 9999, 0), look: LOOKS.some((l) => l.id === o.look) ? o.look! : 'box', ...(typeof o.opt === 'string' && o.opt ? { opt: o.opt } : {}) }];
  });
  return pack(list);
}
export function profilesOf(ui: Record<string, string>): Profile[] {
  let raw: unknown;
  try {
    raw = JSON.parse(ui[PROFILES] || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((v): Profile[] => {
    const p = v as Partial<Profile> | null;
    if (!p || typeof p.id !== 'string' || seen.has(p.id)) return [];
    seen.add(p.id);
    const layouts: Profile['layouts'] = {};
    for (const c of WIDTHS) {
      const l = readLayout(p.layouts?.[c], c);
      if (l) layouts[c] = l;
    }
    return [{ id: p.id, name: (typeof p.name === 'string' && p.name.trim().slice(0, NAME_LENGTH)) || 'My screen', layouts }];
  }).slice(0, MAX_PROFILES);
}
export const activeProfile = (ui: Record<string, string>): Profile | undefined => profilesOf(ui).find((p) => p.id === ui[PROFILE]);

const withUi = (s: Settings, ui: Record<string, string>): Settings => ({ ...s, ui: { ...s.ui, ...ui } });
/** show a profile, or with '' the fixed page */
export const pickProfile = (s: Settings, id: string): Settings => withUi(s, { [PROFILE]: id });
/** save a profile (a new one goes to the end) and show it; a sixth one is refused */
export function saveProfile(s: Settings, p: Profile): Settings {
  const all = profilesOf(s.ui);
  const known = all.some((x) => x.id === p.id);
  if (!known && all.length >= MAX_PROFILES) return s;
  const clean = { ...p, name: p.name.trim().slice(0, NAME_LENGTH) || freeName(all.filter((x) => x.id !== p.id)) };
  return withUi(s, { [PROFILES]: JSON.stringify(known ? all.map((x) => (x.id === p.id ? clean : x)) : [...all, clean]), [PROFILE]: p.id });
}
export const dropProfile = (s: Settings, id: string): Settings =>
  withUi(s, { [PROFILES]: JSON.stringify(profilesOf(s.ui).filter((p) => p.id !== id)), ...(s.ui[PROFILE] === id ? { [PROFILE]: '' } : {}) });
/** the next screen in the row: the fixed page, then the profiles, then from the start */
export function nextProfile(s: Settings): Settings {
  const ids = ['', ...profilesOf(s.ui).map((p) => p.id)];
  return pickProfile(s, ids[(Math.max(0, ids.indexOf(s.ui[PROFILE] ?? '')) + 1) % ids.length]);
}
export function freeName(all: Profile[], base = 'My screen'): string {
  const has = (n: string) => all.some((p) => p.name === n);
  if (!has(base)) return base;
  for (let n = 2; ; n++) if (!has(`${base} ${n}`)) return `${base} ${n}`;
}
/** a fixed page picked in Settings or ⌘K takes the place of the profile on screen */
export const showFixed = (s: Settings): Settings => (s.ui[PROFILE] ? pickProfile(s, '') : s);

/* ------------------------------------------------------------------ layouts to start from */

type Spot = [WidgetType, number, number, number, number, Look?];
export const PRESETS: { id: HomeStyle | 'mix' | 'empty'; name: string; spots: Spot[] }[] = [
  { id: 'mix', name: 'Mix', spots: [['term', 0, 0, 12, 10, 'plain'], ['plan', 0, 10, 5, 11, 'card'], ['pages', 5, 10, 7, 11], ['streak', 0, 21, 4, 8], ['focus', 4, 21, 3, 8], ['card', 7, 21, 5, 8]] },
  { id: 'panels', name: 'Panels', spots: [['exams', 0, 0, 12, 4, 'plain'], ['pages', 0, 4, 12, 10, 'plain'], ['cards', 0, 14, 4, 8], ['notes', 4, 14, 4, 8], ['next', 8, 14, 4, 8]] },
  { id: 'number', name: 'Big number', spots: [['number', 0, 0, 7, 8, 'plain'], ['day', 7, 0, 5, 8, 'plain'], ['pages', 0, 8, 12, 10]] },
  { id: 'timeline', name: 'Day line', spots: [['line', 0, 0, 12, 4, 'plain'], ['pages', 0, 4, 12, 10, 'plain'], ['cards', 0, 14, 6, 8, 'plain'], ['next', 6, 14, 6, 8, 'plain']] },
  { id: 'projects', name: 'Your term', spots: [['term', 0, 0, 12, 10, 'plain'], ['plan', 0, 10, 7, 12, 'card'], ['due', 7, 10, 5, 12, 'plain']] },
  { id: 'empty', name: 'Empty', spots: [] },
];
export const presetLayout = (id: (typeof PRESETS)[number]['id']): Widget[] =>
  PRESETS.find((p) => p.id === id)!.spots.map(([t, x, y, w, h, look]) => newWidget(t, 12, { x, y, w, h, look: look ?? WIDGETS[t].look ?? 'box' }));
export const newProfile = (s: Settings, from: (typeof PRESETS)[number]['id']): Profile => ({ id: uid('h'), name: freeName(profilesOf(s.ui)), layouts: { 12: presetLayout(from) } });

/** the layout gets the heights its parts have on the fixed page right now (px), so that nothing jumps when arranging starts */
export function fitted(p: Profile, c: Cols, px: Partial<Record<WidgetType, number>>): Profile {
  const rows = new Map<number, Widget[]>();
  // exams stand on top of every fixed page, as long as there are some
  const has = layoutOf(p, c).filter((w) => w.t !== 'exams' || px.exams !== 0);
  const all = px.exams && !has.some((w) => w.t === 'exams') ? [newWidget('exams', c, { y: -1, w: c, look: 'plain' }), ...has] : has;
  for (const w of all) rows.set(w.y, [...(rows.get(w.y) ?? []), w]);
  let y = 0;
  const list = [...rows].sort((a, b) => a[0] - b[0]).flatMap(([, row]) => {
    const h = Math.max(...row.map((w) => clamp(px[w.t] ? Math.ceil((px[w.t]! + GAP - 1) / (ROW + GAP)) : w.h, leastOf(w.t, c)[1], MAX_ROWS)));
    y += h;
    return row.map((w) => ({ ...w, y: y - h, h }));
  });
  // the widest one is where other widths get their widgets from
  return c === 12 ? { ...p, layouts: { 12: pack(list) } } : setLayout(p, c, pack(list));
}

/* ------------------------------------------------------------------ what you know */

/** per study project, else per superset: how many of its cards are known (an interval of a week or more) */
export function knownByCourse(d: Dataset, now = Date.now()): { key: string; title: string; known: number; cards: number; projectId?: string }[] {
  const projects = activeProjects(d).map((p) => {
    const cards = new Map(sessionStates(d, p, now).flatMap((x) => (x.lecture ? lectureCards(d, x.lecture) : [])).map((c) => [c.id, c]));
    return { key: p.id, projectId: p.id, title: p.title, cards: cards.size, known: [...cards.values()].filter(isKnown).length };
  }).filter((x) => x.cards);
  if (projects.length) return projects;
  const rows = new Map<string, { key: string; title: string; known: number; cards: number }>();
  const of = new Map(d.decks.filter((x) => !x.inactive).map((x) => [x.id, groupPath(d, x.groupId)[0] ?? x]));
  for (const c of d.cards) {
    const g = of.get(c.deckId);
    if (!g) continue;
    const r = rows.get(g.id) ?? { key: g.id, title: g.title, known: 0, cards: 0 };
    r.cards++;
    if (isKnown(c)) r.known++;
    rows.set(g.id, r);
  }
  return [...rows.values()].sort((a, b) => b.cards - a.cards);
}


/** the sizes the menu offers; on a phone only half or full width */
export function sizesFor(t: WidgetType, c: Cols, h: number, opt?: string): { name: string; w: number; h: number }[] {
  const [mw, mh] = leastOf(t, c);
  const rows = sizeIn(t, opt)[1];
  const all =
    c === 12
      ? [{ name: 'Small', w: Math.max(mw, 3), h: Math.max(mh, Math.min(rows, 6)) }, { name: 'Medium', w: 6, h: Math.max(mh, Math.min(rows, 8)) }, { name: 'Large', w: 12, h: rows }]
      : c === 6
        ? [{ name: 'Small', w: mw, h }, { name: 'Medium', w: 3, h }, { name: 'Large', w: 6, h }]
        : [{ name: 'Half', w: 1, h }, { name: 'Full', w: 2, h }];
  return all.filter((s, i) => s.w >= mw && !all.slice(i + 1).some((o) => o.w === s.w));
}
