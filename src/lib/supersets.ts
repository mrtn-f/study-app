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
