/*
 * Supersets: card sets grouped into nested groups (Languages › Spanish › sets, Uni › Semester 3 › Algorithms ›
 * one set per lecture). Any level can be studied: a review "scope" names what to study —
 *   ''          every active set ("Review all" with nothing selected)
 *   'sel'       the sets quick-selected on the Flashcards page (settings.ui['cards.pick'], JSON list of deck ids)
 *   'g:<id>'    every set inside that superset and all supersets below it
 *   '<deckId>'  one set
 * Inactive sets are left out of '' and of supersets (unless every set in the superset is inactive); a selected or
 * single inactive set is studied as asked. Pure functions.
 */
import { cardAnswer, cardFace } from './cardFormat';
import type { Dataset, Deck, DeckGroup } from '../types';
import { uid } from './ids';
import { DECK_COLORS } from './palette';

export const PICK_KEY = 'cards.pick';

export function pickedDeckIds(d: Dataset): string[] {
  try {
    const v = JSON.parse(d.settings.ui[PICK_KEY] || '[]');
    return Array.isArray(v) ? v.filter((id) => d.decks.some((k) => k.id === id)) : [];
  } catch {
    return [];
  }
}

/** the superset and every superset below it */
export function subtreeGroupIds(d: Dataset, groupId: string): Set<string> {
  const out = new Set([groupId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of d.deckGroups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true));
  }
  return out;
}

/** every set anywhere inside a superset (active and inactive) */
export function decksInGroup(d: Dataset, groupId: string): Deck[] {
  const ids = subtreeGroupIds(d, groupId);
  return d.decks.filter((k) => k.groupId && ids.has(k.groupId));
}

export function decksInScope(d: Dataset, scope: string): Deck[] {
  if (!scope) return d.decks.filter((k) => !k.inactive);
  if (scope === 'sel') {
    const ids = new Set(pickedDeckIds(d));
    return d.decks.filter((k) => ids.has(k.id));
  }
  if (scope.startsWith('g:')) {
    const all = decksInGroup(d, scope.slice(2));
    const active = all.filter((k) => !k.inactive);
    return active.length ? active : all;
  }
  return d.decks.filter((k) => k.id === scope);
}

/** "Spanish", "Uni › Semester 3 › Algorithms" … */
export function groupPath(d: Dataset, groupId: string | null | undefined): DeckGroup[] {
  const out: DeckGroup[] = [];
  const seen = new Set<string>();
  let g = d.deckGroups.find((x) => x.id === groupId);
  while (g && !seen.has(g.id)) {
    seen.add(g.id);
    out.unshift(g);
    g = d.deckGroups.find((x) => x.id === g!.parentId);
  }
  return out;
}

export const pathLabel = (d: Dataset, groupId: string | null | undefined) =>
  groupPath(d, groupId)
    .map((g) => g.title)
    .join(' › ');

export function scopeTitle(d: Dataset, scope: string): string {
  if (!scope) return 'All active sets';
  if (scope === 'sel') return `${pickedDeckIds(d).length} selected sets`;
  if (scope.startsWith('g:')) return d.deckGroups.find((g) => g.id === scope.slice(2))?.title ?? 'Superset';
  return d.decks.find((k) => k.id === scope)?.title ?? 'Set';
}

/* ------------------------------------------------------------------ changes */

export function newGroup(d: Dataset, title: string, parentId: string | null): DeckGroup {
  const now = Date.now();
  return { id: uid('sg'), title, parentId, color: DECK_COLORS[(d.deckGroups.length + 3) % DECK_COLORS.length], createdAt: now, updatedAt: now };
}

/** finds or creates the supersets of a path like "Uni/Semester 3/Algorithms" (or "Uni › Semester 3"); returns the last id */
export function ensureGroupPath(d: Dataset, path: string): { d: Dataset; id: string | null } {
  const parts = path
    .split(/\s*(?:\/|›|>)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  let parentId: string | null = null;
  let groups = d.deckGroups;
  for (const title of parts) {
    let g = groups.find((x) => x.parentId === parentId && x.title.toLowerCase() === title.toLowerCase());
    if (!g) {
      g = newGroup({ ...d, deckGroups: groups }, title, parentId);
      groups = [...groups, g];
    }
    parentId = g.id;
  }
  return { d: { ...d, deckGroups: groups }, id: parentId };
}

/** would moving `groupId` under `parentId` make a loop? */
export function wouldLoop(d: Dataset, groupId: string, parentId: string | null) {
  return !!parentId && subtreeGroupIds(d, groupId).has(parentId);
}

export function moveGroup(d: Dataset, groupId: string, parentId: string | null): Dataset {
  if (groupId === parentId || wouldLoop(d, groupId, parentId)) return d;
  return { ...d, deckGroups: d.deckGroups.map((g) => (g.id === groupId ? { ...g, parentId, updatedAt: Date.now() } : g)) };
}

export function moveDeck(d: Dataset, deckId: string, groupId: string | null): Dataset {
  return { ...d, decks: d.decks.map((k) => (k.id === deckId ? { ...k, groupId, updatedAt: Date.now() } : k)) };
}

/** removes a superset; what was inside moves up one level (no cards are deleted) */
export function removeGroup(d: Dataset, groupId: string): Dataset {
  const g = d.deckGroups.find((x) => x.id === groupId);
  if (!g) return d;
  const now = Date.now();
  return {
    ...d,
    deckGroups: d.deckGroups.filter((x) => x.id !== groupId).map((x) => (x.parentId === groupId ? { ...x, parentId: g.parentId, updatedAt: now } : x)),
    decks: d.decks.map((k) => (k.groupId === groupId ? { ...k, groupId: g.parentId, updatedAt: now } : k)),
  };
}

export function setActive(d: Dataset, deckIds: string[], active: boolean): Dataset {
  const ids = new Set(deckIds);
  return { ...d, decks: d.decks.map((k) => (ids.has(k.id) ? { ...k, inactive: !active || undefined, updatedAt: Date.now() } : k)) };
}

/** a superset counts as inactive when it has sets and all of them are inactive */
export function groupAllInactive(d: Dataset, groupId: string): boolean {
  const ds = decksInGroup(d, groupId);
  return ds.length > 0 && ds.every((k) => k.inactive);
}

/* ------------------------------------------------------------------ the Flashcards page */
/*
 * Every folder lies open on the page: the sets of all supersets (or of the open one) follow each other superset by
 * superset, each run named by its path. Active and inactive sets are two sections (pages/Flashcards.tsx).
 */

/** the sets lying directly in one superset; `path` = its way down from what is open ([] = the open one itself, or none) */
/** `folded`: the run stands for a whole folder, shown as one tile (`foldRuns`) */
export type PileRun = { group: DeckGroup | null; path: string[]; decks: Deck[]; folded?: boolean };

/** the sets with a card that says `q` (either side), and the first such card's question */
export function cardHits(d: Dataset, q: string): Map<string, string> {
  const needle = q.trim().toLowerCase();
  const hits = new Map<string, string>();
  if (needle.length < 2) return hits;
  for (const c of d.cards) {
    if (hits.has(c.deckId)) continue;
    const face = cardFace(c);
    if (face.toLowerCase().includes(needle) || cardAnswer(c).toLowerCase().includes(needle)) hits.set(c.deckId, face);
  }
  return hits;
}

/** `q` keeps the sets whose own name or the name of a superset above them matches, and those in `also` (cardHits) */
export function pileRuns(d: Dataset, openId: string, inactive: boolean, q = '', also?: Map<string, string>): PileRun[] {
  const needle = q.trim().toLowerCase();
  const known = new Set(d.deckGroups.map((g) => g.id));
  const hit = (t: string) => t.toLowerCase().includes(needle);
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { numeric: true });
  const setsOf = (id: string | null, all: boolean) =>
    d.decks.filter((k) => !!k.inactive === inactive && (id ? k.groupId === id : !k.groupId || !known.has(k.groupId)) && (all || hit(k.title) || !!also?.has(k.id))).sort(byTitle);
  const runs: PileRun[] = [];
  const seen = new Set<string>();
  const walk = (g: DeckGroup, path: string[], above: boolean) => {
    if (seen.has(g.id)) return;
    seen.add(g.id);
    const all = above || !needle || hit(g.title);
    const decks = setsOf(g.id, all);
    const inner = d.deckGroups.filter((x) => x.parentId === g.id).sort(byTitle);
    // a superset with nothing in it still shows among the active ones, as a place to drop sets
    const bare = !needle && !inactive && !inner.length && g.id !== openId && !d.decks.some((k) => k.groupId === g.id);
    if (decks.length || bare) runs.push({ group: g, path, decks });
    for (const x of inner) walk(x, [...path, x.title], all);
  };
  const open = openId ? d.deckGroups.find((g) => g.id === openId) : undefined;
  if (open) {
    walk(open, [], !!needle && groupPath(d, open.parentId).some((p) => hit(p.title)));
    return runs;
  }
  for (const g of d.deckGroups.filter((x) => !x.parentId || !known.has(x.parentId)).sort(byTitle)) walk(g, [g.title], false);
  const loose = setsOf(null, !needle);
  if (loose.length) runs.push({ group: null, path: [], decks: loose });
  return runs;
}

/**
 * The Inactive section's smart grouping: the runs of a superset whose sets are all inactive become one folder, the deepest
 * one that still holds everything (a superset that only wraps one other is passed over). The open superset itself stays
 * laid out, and so does a folder with a single set.
 */
export function foldRuns(d: Dataset, runs: PileRun[], openId: string): PileRun[] {
  const holding = (id: string) => d.deckGroups.filter((g) => g.parentId === id && decksInGroup(d, g.id).length);
  const folderOf = (g: DeckGroup) => {
    const path = groupPath(d, g.id);
    const below = path.slice(path.findIndex((p) => p.id === openId) + 1);
    let top = below.find((p) => groupAllInactive(d, p.id));
    while (top && !d.decks.some((k) => k.groupId === top!.id) && holding(top.id).length === 1) top = holding(top.id)[0];
    return top && decksInGroup(d, top.id).length > 1 ? top : undefined;
  };
  const out: PileRun[] = [];
  const folders = new Map<string, PileRun>();
  for (const r of runs) {
    const g = r.group && r.group.id !== openId ? folderOf(r.group) : undefined;
    if (!g) {
      out.push(r);
      continue;
    }
    let f = folders.get(g.id);
    if (!f) {
      f = { group: g, path: groupPath(d, g.id).map((p) => p.title), decks: [], folded: true };
      folders.set(g.id, f);
      out.push(f);
    }
    f.decks.push(...r.decks);
  }
  return out;
}

/* ------------------------------------------------------------------ the folder wheel (components/CardWheel.tsx) */
export type FolderNode = { group: DeckGroup & { off: boolean }; folders: FolderNode[]; decks: (Deck & { off: boolean })[] };

/**
 * The supersets as the wheel shows them, with their sets, the active ones first. `off` marks what is inactive (a superset:
 * all of its sets), which is drawn greyed out. With `smart` (the Smart filter) a superset that mixes active and inactive
 * sets and has supersets inside is skipped and what is in it moves up, so the wheel starts at the highest superset that is
 * wholly one or the other. Without it every superset is there. `loose` are the sets that lie in none shown.
 */
export function folderTree(d: Dataset, smart = false): { folders: FolderNode[]; loose: Deck[] } {
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { numeric: true });
  const known = new Set(d.deckGroups.map((g) => g.id));
  const seen = new Set<string>();
  const setsOf = (id: string) =>
    d.decks
      .filter((k) => k.groupId === id)
      .sort((a, b) => Number(!!a.inactive) - Number(!!b.inactive) || byTitle(a, b))
      .map((k) => ({ ...k, off: !!k.inactive }));
  const node = (g: DeckGroup): FolderNode => {
    seen.add(g.id);
    const folders = d.deckGroups.filter((x) => x.parentId === g.id && !seen.has(x.id)).sort(byTitle).map(node);
    return { group: { ...g, off: groupAllInactive(d, g.id) }, folders, decks: setsOf(g.id) };
  };
  const folders: FolderNode[] = [];
  const loose = d.decks.filter((k) => !k.groupId || !known.has(k.groupId));
  const walk = (g: DeckGroup) => {
    const below = d.deckGroups.filter((x) => x.parentId === g.id && !seen.has(x.id));
    const all = decksInGroup(d, g.id);
    const mixed = all.some((k) => k.inactive) && all.some((k) => !k.inactive);
    if (!smart || !below.length || !mixed) return void folders.push(node(g));
    seen.add(g.id);
    loose.push(...d.decks.filter((k) => k.groupId === g.id));
    below.forEach(walk);
  };
  d.deckGroups.filter((g) => !g.parentId || !known.has(g.parentId)).forEach(walk);
  return { folders: folders.sort((a, b) => byTitle(a.group, b.group)), loose: loose.sort(byTitle) };
}
