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

/* ------------------------------------------------------------------ the Inactive section */
/*
 * The Inactive section has its own folder view (ui 'cards.inactiveGroup'), independent of the superset open above.
 * An inactive set is shown under the highest superset on its path that holds only inactive sets (its "anchor"). When
 * no superset on its path is all inactive, its own superset still holds it there if that superset has no supersets
 * inside (a "partial" anchor: only its inactive sets are shown); otherwise the set sits loose at the top.
 */

/** a superset counts as inactive when it has sets and all of them are inactive */
export function groupAllInactive(d: Dataset, groupId: string): boolean {
  const ds = decksInGroup(d, groupId);
  return ds.length > 0 && ds.every((k) => k.inactive);
}

/** the superset an inactive set is shown under in the Inactive section (null = top level) */
export function inactiveAnchor(d: Dataset, deck: Deck): string | null {
  const path = groupPath(d, deck.groupId);
  if (!path.length) return null;
  const top = path.find((g) => groupAllInactive(d, g.id));
  if (top) return top.id;
  const own = path[path.length - 1];
  return d.deckGroups.some((g) => g.parentId === own.id) ? null : own.id;
}

/** a superset that holds active sets too and is shown in the Inactive section with only its inactive sets */
export function isPartialAnchor(d: Dataset, groupId: string): boolean {
  return !groupAllInactive(d, groupId) && d.decks.some((k) => k.inactive && k.groupId === groupId && inactiveAnchor(d, k) === groupId);
}

/** can the Inactive section open this superset? (an anchor or anything inside an all-inactive one) */
export function inactiveOpenable(d: Dataset, groupId: string): boolean {
  return groupAllInactive(d, groupId) || isPartialAnchor(d, groupId);
}

/** the Inactive section's breadcrumb: from the anchor down to the open superset */
export function inactiveCrumbs(d: Dataset, groupId: string): DeckGroup[] {
  if (!groupId || !inactiveOpenable(d, groupId)) return [];
  const path = groupPath(d, groupId);
  const from = path.findIndex((g) => g.id === groupId || groupAllInactive(d, g.id));
  return path.slice(Math.max(0, from));
}

export type InactiveGroup = { group: DeckGroup; partial: boolean; sets: Deck[] };

/** what the Inactive section shows at a level ('' = its top level) */
export function inactiveView(d: Dataset, openId: string): { groups: InactiveGroup[]; decks: Deck[] } {
  const inactive = d.decks.filter((k) => k.inactive);
  const entry = (g: DeckGroup): InactiveGroup => {
    const partial = !groupAllInactive(d, g.id);
    const sets = partial ? inactive.filter((k) => k.groupId === g.id) : decksInGroup(d, g.id);
    return { group: g, partial, sets };
  };
  const byTitle = (a: InactiveGroup, b: InactiveGroup) => a.group.title.localeCompare(b.group.title);
  if (!openId || !inactiveOpenable(d, openId)) {
    const anchors = new Map<string | null, Deck[]>();
    for (const k of inactive) {
      const a = inactiveAnchor(d, k);
      anchors.set(a, [...(anchors.get(a) ?? []), k]);
    }
    const groups = [...anchors.keys()]
      .filter((id): id is string => !!id)
      .map((id) => entry(d.deckGroups.find((g) => g.id === id)!))
      .sort(byTitle);
    return { groups, decks: anchors.get(null) ?? [] };
  }
  const groups = groupAllInactive(d, openId)
    ? d.deckGroups.filter((g) => g.parentId === openId && groupAllInactive(d, g.id)).map(entry).sort(byTitle)
    : [];
  return { groups, decks: inactive.filter((k) => k.groupId === openId) };
}
