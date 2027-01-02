/*
 * Where a study project's card sets are on the Cards page: in a superset with the project's name, on the same path as its folder in
 * the Library ("Uni / Master / 3. Semester / Algorithms"). The project remembers that superset (Project.cardsAt): when its folder
 * moves, the superset moves along; one the user moved or renamed on the Cards page stays where it is. Pure (tests/projectCards.test.ts).
 */
import type { Dataset, DeckGroup, Folder, Project } from '../types';
import { groupPath, newGroup, subtreeGroupIds } from './supersets';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const clean = (t: string) => t.replace(/[/›>]/g, ' ');
/** the superset is called like the project */
export const cardsName = (p: Pick<Project, 'title'>) => clean(p.title);

/** the folders from the top of the Library down to this one */
function folderPath(d: Dataset, id: string): Folder[] {
  const out: Folder[] = [];
  for (let f = d.folders.find((x) => x.id === id); f && !out.includes(f); f = d.folders.find((x) => x.id === f!.parentId)) out.unshift(f);
  return out;
}

const docIds = (d: Dataset, p: Project) => {
  const ids = new Set(p.sessions.flatMap((s) => s.itemIds ?? []));
  for (const i of d.items) if (i.made?.from.some((x) => ids.has(x))) ids.add(i.id);
  return ids;
};
/** the superset that holds its sets so far: called like the project or its folder, with a set about one of its documents in it */
function found(d: Dataset, p: Project): DeckGroup | undefined {
  const folder = d.folders.find((f) => f.id === p.folderId)?.name;
  const named = d.deckGroups.filter((g) => same(g.title, cardsName(p)) || (folder && same(g.title, folder) && !d.deckGroups.some((x) => x.parentId === g.id)));
  if (!named.length) return undefined;
  const ids = docIds(d, p);
  const others = new Set((d.projects ?? []).flatMap((x) => (x.id !== p.id && x.cardsAt ? [x.cardsAt.group] : [])));
  const about = new Set(d.cards.flatMap((c) => (c.source?.itemId && ids.has(c.source.itemId) ? [c.deckId] : [])));
  const mine = new Set(d.decks.flatMap((k) => (k.groupId && ((k.sourceItemId && ids.has(k.sourceItemId)) || about.has(k.id)) ? [k.groupId] : [])));
  return named.find((g) => mine.has(g.id) && !others.has(g.id));
}
/** the project's own superset, if it has one */
export const cardsGroup = (d: Dataset, p: Project): DeckGroup | undefined => d.deckGroups.find((g) => g.id === p.cardsAt?.group) ?? found(d, p);

/** the folders that become supersets above the project's own: those above its folder, and that folder itself when it holds other courses too */
function above(d: Dataset, p: Project, own?: string): Folder[] {
  const path = folderPath(d, p.folderId);
  const last = path[path.length - 1];
  if (!last || same(clean(last.name), cardsName(p))) return path.slice(0, -1);
  const inside = (id: string) => folderPath(d, id).includes(last);
  const g = groupFor(d, path);
  const shared = d.projects?.some((x) => x.id !== p.id && inside(x.folderId)) || (!!g && g.id !== own && (d.deckGroups.some((x) => x.parentId === g.id && x.id !== own) || d.decks.some((k) => k.groupId === g.id)));
  return shared ? path : path.slice(0, -1);
}
/** the superset on the same path as these folders, if it is there */
function groupFor(d: Dataset, path: Folder[]): DeckGroup | undefined {
  let g: DeckGroup | undefined;
  for (const f of path) if (!(g = d.deckGroups.find((x) => (x.parentId ?? null) === (g?.id ?? null) && same(x.title, clean(f.name))))) return undefined;
  return g;
}
/** the supersets for these folders, made where they are missing; their ids come from the folders, so two devices make the same ones */
function ensure(d: Dataset, path: Folder[]): { d: Dataset; id: string | null } {
  let id: string | null = null;
  for (const f of path) {
    const have = d.deckGroups.find((x) => (x.parentId ?? null) === id && same(x.title, clean(f.name))) ?? d.deckGroups.find((x) => x.id === `sg_${f.id}`);
    const g: DeckGroup = have ?? { ...newGroup(d, clean(f.name), id), id: `sg_${f.id}` };
    if (!have) d = { ...d, deckGroups: [...d.deckGroups, g] };
    id = g.id;
  }
  return { d, id };
}

const where = (d: Dataset, p: Project) => folderPath(d, p.folderId).map((f) => f.id).join('/');

/**
 * The project's superset in its place. `make` = also when it has none yet (a set is about to go in). One that is on the first level
 * from before, or whose project folder has moved since, goes to the folder's path; into the superset of that name when there is one.
 * Gives the same dataset when there is nothing to do.
 */
export function placeCards(d0: Dataset, p: Project, make = false, now = Date.now()): { d: Dataset; id: string | null } {
  const at = where(d0, p);
  const g = cardsGroup(d0, p);
  if ((!g && !make) || !at) return { d: d0, id: g?.id ?? null };
  const keep = g && (p.cardsAt?.group === g.id ? p.cardsAt.at === at : !!g.parentId);
  let d = d0;
  let id = g?.id ?? null;
  if (!keep) {
    const up = ensure(d, above(d, p, g?.id));
    // its folder went below its own superset: it stays
    const loop = g && up.id && subtreeGroupIds(d, g.id).has(up.id);
    if (!loop) {
      d = up.d;
      const there = d.deckGroups.find((x) => x.id !== g?.id && (x.parentId ?? null) === up.id && same(x.title, g?.title ?? cardsName(p)));
      if (!g) {
        id = there?.id ?? `sg_${p.id}`;
        if (!there) d = { ...d, deckGroups: [...d.deckGroups, { ...newGroup(d, cardsName(p), up.id), id }] };
      } else if ((g.parentId ?? null) !== up.id) {
        if (there) {
          // two of the same name in one place become one
          id = there.id;
          d = {
            ...d,
            deckGroups: d.deckGroups.filter((x) => x.id !== g.id).map((x) => (x.parentId === g.id ? { ...x, parentId: there.id, updatedAt: now } : x.id === there.id && !x.study && g.study ? { ...x, study: g.study, updatedAt: now } : x)),
            decks: d.decks.map((k) => (k.groupId === g.id ? { ...k, groupId: there.id, updatedAt: now } : k)),
          };
        } else d = { ...d, deckGroups: d.deckGroups.map((x) => (x.id === g.id ? { ...x, parentId: up.id, updatedAt: now } : x)) };
      }
    }
  }
  if (p.cardsAt?.group === id && p.cardsAt?.at === at) return { d, id };
  return { d: { ...d, projects: d.projects?.map((x) => (x.id === p.id ? { ...x, cardsAt: { group: id!, at }, updatedAt: now } : x)) }, id };
}

/** the superset for a set made from this document, when it belongs to a project (the connector, when no superset is named) */
export function cardsPlaceOf(d: Dataset, itemId: string | undefined): { d: Dataset; id: string | null } {
  const from = d.items.find((i) => i.id === itemId)?.made?.from[0] ?? itemId;
  const p = itemId ? d.projects?.find((x) => x.sessions.some((s) => s.itemIds?.includes(from!))) : undefined;
  return p ? placeCards(d, p, true) : { d, id: null };
}
/** "Uni / Master / Algorithms": where the project's cards are */
export const cardsLabel = (d: Dataset, p: Project) => groupPath(d, cardsGroup(d, p)?.id).map((g) => g.title).join(' / ');
