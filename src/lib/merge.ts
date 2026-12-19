/*
 * Three-way merge of two datasets that both changed since the last sync (server/sync.ts). Every list of things
 * with an `id` is merged item by item against the base (the last synced version):
 *   changed on one side only → that side's version; changed on both → the newer `updatedAt` (else this device's)
 *   added on either side → kept;  deleted on one side and untouched on the other → deleted
 *   deleted on one side but edited on the other → kept (an edit is never lost)
 * Settings: this device's, unless only the other side changed them. Interface state (design, theme, `settings.ui`)
 * is taken out before merging and put back after (src/lib/deviceState.ts), so it never crosses devices. Pure.
 */
type Obj = Record<string, unknown> & { id?: string; updatedAt?: number };
type Doc = Record<string, unknown>;

const key = (o: Obj, i: number) => (typeof o.id === 'string' ? o.id : typeof o.cardId === 'string' ? `${o.cardId}@${o.at}` : `#${i}`);
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeList(base: Obj[] = [], local: Obj[] = [], remote: Obj[] = []): Obj[] {
  const B = new Map(base.map((o, i) => [key(o, i), o]));
  const L = new Map(local.map((o, i) => [key(o, i), o]));
  const R = new Map(remote.map((o, i) => [key(o, i), o]));
  const out: Obj[] = [];
  const order = [...L.keys(), ...[...R.keys()].filter((k) => !L.has(k))];
  for (const k of order) {
    const b = B.get(k);
    const l = L.get(k);
    const r = R.get(k);
    if (l && r) {
      if (eq(l, r) || !b || eq(r, b)) out.push(l);
      else if (eq(l, b)) out.push(r);
      else out.push((r.updatedAt ?? 0) > (l.updatedAt ?? 0) ? r : l);
    } else if (l) {
      // missing remotely: new here (keep), or deleted there (drop unless edited here)
      if (!b || !eq(l, b)) out.push(l);
    } else if (r) {
      if (!b || !eq(r, b)) out.push(r);
    }
  }
  return out;
}

export function merge3<T extends object>(baseDoc: T | undefined, localDoc: T, remoteDoc: T): T {
  const base = baseDoc as Doc | undefined;
  const local = localDoc as Doc;
  const remote = remoteDoc as Doc;
  const out: Doc = { ...remote, ...local };
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[k];
    const r = remote[k];
    const b = base?.[k];
    if (Array.isArray(l) || Array.isArray(r)) out[k] = mergeList(b as Obj[], l as Obj[], r as Obj[]);
    else if (k !== 'rev') out[k] = l === undefined ? r : b !== undefined && eq(l, b) && !eq(r, b) && r !== undefined ? r : l;
  }
  return out as T;
}
