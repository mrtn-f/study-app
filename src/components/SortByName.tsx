/* Files that are not sorted yet, sorted by their names: where each one would go, to change before anything moves (ArrangeFiles.tsx). */
import { useMemo, useState } from 'react';
import type { Dataset, Item, Project } from '../types';
import { newNames } from '../lib/fileNames';
import { namingOf } from '../lib/lectureNames';
import { bucketOf, buckets, projectOf, sessionNames, setNames, sortByName, UNSORTED } from '../lib/projects';
import { makeName, typeOf } from '../lib/projectTypes';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';

export function SortByName({ d, p, files, live, onSort, onClose }: { d: Dataset; p: Project; files: Item[]; /** not in the setup: Claude gets to work on what arrives */ live?: boolean; onSort: (fn: (d: Dataset) => Dataset, titles: Map<string, string>) => void; onClose: () => void }) {
  const t = typeOf(p);
  const [changes, setChanges] = useState<Map<string, string>>(new Map());
  const [rename, setRename] = useState(false);
  const ids = useMemo(() => files.map((i) => i.id), [files]);
  const after = useMemo(() => sortByName(d, p.id, ids, changes), [d, p.id, ids, changes]);
  const q = projectOf(after, p.id)!;
  // places that only the first proposal made can still be chosen
  const places = useMemo(() => buckets(after, q), [after, q]);
  const before = useMemo(() => new Set(buckets(d, p).map((b) => b.id)), [d, p]);
  const rows = files.map((i) => ({ i, to: bucketOf(after, q, i.id) }));
  const names = useMemo(() => {
    if (!rename) return new Map<string, string>();
    const called = sessionNames(after, q);
    const mine = new Set(ids);
    const list = q.sessions.flatMap((s) => (s.itemIds ?? []).filter((i) => mine.has(i)).map((i) => ({ id: i, title: d.items.find((x) => x.id === i)!.title, ...(t.single ? {} : { label: called.get(s.id)!.label, topic: called.get(s.id)!.topic }) })));
    const there = new Set(q.sessions.flatMap((s) => s.itemIds ?? []));
    return newNames(list, { how: namingOf(p), used: d.items.filter((i) => there.has(i.id) && !mine.has(i.id)).map((i) => i.title) });
  }, [rename, after, q, ids, d, p, t]);
  const moving = rows.filter((r) => r.to !== UNSORTED).length;
  const writes = live && p.auto && !p.paused && p.make.length > 0;
  const run = () => {
    onSort((x) => setNames(sortByName(x, p.id, ids, changes, live), p.id, { files: names }), new Map(files.filter((i) => names.has(i.id)).map((i) => [i.id, i.title])));
    onClose();
  };
  const order = (id: string) => (id === UNSORTED ? -1 : places.findIndex((b) => b.id === id));
  // the order stays while places are changed
  const [first] = useState(() => new Map(rows.map((r) => [r.i.id, order(r.to)])));
  return (
    <SmallWindow title="Sort by name" text="Look where each file goes first. Nothing has moved yet." onClose={onClose} wide>
      <div className="sl-list sbn-list">
        {[...rows].sort((a, b) => first.get(a.i.id)! - first.get(b.i.id)! || a.i.title.localeCompare(b.i.title, undefined, { numeric: true })).map(({ i, to }) => (
          <div key={i.id} className={`sbn-row ${to === UNSORTED ? 'stay' : ''}`}>
            <div>
              <b>{names.get(i.id) ?? i.title}</b>
              {names.has(i.id) && <small>was {i.title}</small>}
            </div>
            <Icon name="chevronRight" size={14} />
            <select className="fp-title" aria-label={`${i.title} goes to`} value={to} onChange={(e) => setChanges(new Map(changes).set(i.id, e.target.value))}>
              <option value={UNSORTED}>Stays in Not sorted</option>
              {places.map((b) => (
                <option key={b.id} value={b.id}>
                  {[b.title, b.topic].filter(Boolean).join(': ')}
                  {before.has(b.id) ? '' : ' (new)'}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <label className="nf-pad">
        <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} /> {t.single ? 'Tidy up their names' : `Name them like their ${t.unit.one.toLowerCase()}`}
      </label>
      <p className="sl-hint">
        {moving === files.length ? '' : `${files.length - moving} ${files.length - moving === 1 ? 'name doesn’t' : 'names don’t'} say where ${files.length - moving === 1 ? 'it belongs' : 'they belong'}. `}
        {writes && moving > 0 ? `Claude then writes the ${p.make.map((m) => makeName(t, m).toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')} by itself.` : ''}
      </p>
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="flex1" />
        <button type="button" className="btn primary" disabled={!moving} onClick={run}>
          Move {moving || ''} {moving === 1 ? 'file' : 'files'}
        </button>
      </div>
    </SmallWindow>
  );
}
