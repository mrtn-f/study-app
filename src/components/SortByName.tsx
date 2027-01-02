/* Where each file would go, to change before anything moves: by their names (ArrangeFiles.tsx), or as Claude mapped them (ClaudeFiles.tsx). */
import { useMemo, useState } from 'react';
import type { Dataset, Item, Project } from '../types';
import { newNames } from '../lib/fileNames';
import { namingOf } from '../lib/lectureNames';
import { bucketOf, buckets, projectOf, sessionNames, setNames, sortByName, UNSORTED } from '../lib/projects';
import { makeName, typeOf } from '../lib/projectTypes';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';

export function SortByName({ d, p, files, mapping, live, onSort, onClaude, onClose }: { d: Dataset; p: Project; files: Item[]; /** Claude's: a place for each file; the names are then not looked at */ mapping?: Map<string, string>; /** not in the setup: Claude gets to work on what arrives */ live?: boolean; onSort: (fn: (d: Dataset) => Dataset, titles: Map<string, string>) => void; /** Claude matches the names with the appointments instead (ClaudeFiles.tsx) */ onClaude?: () => void; onClose: () => void }) {
  const t = typeOf(p);
  const [changes, setChanges] = useState<Map<string, string>>(mapping ?? new Map());
  const [rename, setRename] = useState(false);
  const ids = useMemo(() => files.map((i) => i.id), [files]);
  const after = useMemo(() => sortByName(d, p.id, ids, changes), [d, p.id, ids, changes]);
  const q = projectOf(after, p.id)!;
  // places that only the first proposal made can still be chosen
  const places = useMemo(() => buckets(after, q), [after, q]);
  const before = useMemo(() => new Set(buckets(d, p).map((b) => b.id)), [d, p]);
  const from = useMemo(() => new Map(files.map((i) => [i.id, bucketOf(d, p, i.id)])), [files, d, p]);
  const rows = files.map((i) => ({ i, to: bucketOf(after, q, i.id) }));
  const names = useMemo(() => {
    if (!rename) return new Map<string, string>();
    const called = sessionNames(after, q);
    const mine = new Set(ids);
    const list = q.sessions.flatMap((s) => (s.itemIds ?? []).filter((i) => mine.has(i)).map((i) => ({ id: i, title: d.items.find((x) => x.id === i)!.title, ...(t.single ? {} : { label: called.get(s.id)!.label, topic: called.get(s.id)!.topic }) })));
    const there = new Set(q.sessions.flatMap((s) => s.itemIds ?? []));
    return newNames(list, { how: namingOf(p), used: d.items.filter((i) => there.has(i.id) && !mine.has(i.id)).map((i) => i.title) });
  }, [rename, after, q, ids, d, p, t]);
  const moves = rows.filter((r) => r.to !== from.get(r.i.id)).map((r) => r.i.id);
  const moving = moves.length;
  const left = rows.filter((r) => r.to === UNSORTED).length;
  const writes = live && p.auto && !p.paused && p.make.length > 0;
  const run = () => {
    onSort((x) => setNames(sortByName(x, p.id, mapping ? moves : ids, changes, live), p.id, { files: names }), new Map(files.filter((i) => names.has(i.id)).map((i) => [i.id, i.title])));
    onClose();
  };
  const order = (id: string) => (id === UNSORTED ? -1 : places.findIndex((b) => b.id === id));
  // the order stays while places are changed
  const [first] = useState(() => new Map(rows.map((r) => [r.i.id, order(r.to)])));
  return (
    <SmallWindow title={mapping ? 'Sort with Claude' : 'Sort by name'} text={files.length ? 'Look where each file goes first. Nothing has moved yet.' : 'Every file has a place already. Claude can check them all again.'} onClose={onClose} wide>
      {onClaude && (
        <button type="button" className="sw-ai" onClick={onClaude}>
          <Icon name="sparkle" size={17} />
          <span>
            <b>AI sort</b>
            <small>Claude matches the names of the files with the appointments</small>
          </span>
          <Icon name="chevronRight" size={15} />
        </button>
      )}
      {files.length > 0 && <div className="sl-list sbn-list">
        {[...rows].sort((a, b) => first.get(a.i.id)! - first.get(b.i.id)! || a.i.title.localeCompare(b.i.title, undefined, { numeric: true })).map(({ i, to }) => (
          <div key={i.id} className={`sbn-row ${to === UNSORTED ? 'stay' : ''}`}>
            <div>
              <b>{names.get(i.id) ?? i.title}</b>
              {names.has(i.id) && <small>was {i.title}</small>}
              {mapping && from.get(i.id) !== UNSORTED && <small>{from.get(i.id) === to ? 'It is there already' : `now in ${places.find((b) => b.id === from.get(i.id))?.title ?? 'another place'}`}</small>}
            </div>
            <Icon name="chevronRight" size={14} />
            <select className="fp-title" aria-label={`${i.title} goes to`} value={to} onChange={(e) => setChanges(new Map(changes).set(i.id, e.target.value))}>
              <option value={UNSORTED}>{from.get(i.id) === UNSORTED ? 'Stays in Not sorted' : 'Not sorted'}</option>
              {places.map((b) => (
                <option key={b.id} value={b.id}>
                  {[b.title, b.topic].filter(Boolean).join(': ')}
                  {before.has(b.id) ? '' : ' (new)'}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>}
      {files.length > 0 && <label className="nf-pad">
        <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} /> {t.single ? 'Tidy up their names' : `Name them like their ${t.unit.one.toLowerCase()}`}
      </label>}
      <p className="sl-hint">
        {!left ? '' : mapping ? `${left === 1 ? 'One file belongs' : `${left} files belong`} to no appointment and ${left === 1 ? 'stays' : 'stay'} in Not sorted. ` : `${left} ${left === 1 ? 'name doesn’t' : 'names don’t'} say where ${left === 1 ? 'it belongs' : 'they belong'}. `}
        {writes && moving > 0 ? `Claude then writes the ${p.make.map((m) => makeName(t, m).toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')} by itself.` : ''}
      </p>
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="flex1" />
        {files.length > 0 && (
          <button type="button" className="btn primary" disabled={!moving} onClick={run}>
            Move {moving || ''} {moving === 1 ? 'file' : 'files'}
          </button>
        )}
      </div>
    </SmallWindow>
  );
}
