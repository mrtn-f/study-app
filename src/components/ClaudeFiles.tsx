/*
 * "Name with Claude" and "Sort with Claude" in Manage project and in the slides for a new one (ArrangeFiles.tsx): which files,
 * what it is doing, and the result to look at and change before anything happens. What Claude is asked: lib/claudeFiles.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dataset, Item, Project } from '../types';
import { api, type ClaudeStatus } from '../lib/api';
import { finishNames, nameFiles, type NameAnswer } from '../lib/claudeFiles';
import { buckets, renameDocs, UNSORTED, type Bucket } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { readPart } from '../lib/readPart';
import { DEMO } from '../demo';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';
import { SortByName } from './SortByName';
import '../styles/writer.css';

interface Props {
  d: Dataset;
  p: Project;
  /** files without a place */
  none: Item[];
  /** where a file can go */
  places: Bucket[];
  start: 'names' | 'places';
  live?: boolean;
  file?: (itemId: string) => File | undefined;
  /** one step that Undo takes back; `titles` = the names before */
  change: (fn: (d: Dataset) => Dataset, titles?: Map<string, string>) => void;
  onClose: () => void;
}
const files = (n: number) => (n === 1 ? 'one file' : `${n} files`);

export function ClaudeFiles({ d, p, none, places, start, live, file, change, onClose }: Props) {
  const t = typeOf(p);
  const [what, setWhat] = useState(start);
  const all = useMemo(() => {
    const ids = new Set<string>();
    return [...none, ...buckets(d, p).flatMap((b) => b.docs)].filter((i) => !ids.has(i.id) && ids.add(i.id));
  }, [d, p, none]);
  const [every, setEvery] = useState(!none.length);
  const [then, setThen] = useState(start === 'names');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  /** file → its name as Claude or the user wrote it, with its ending */
  const [names, setNames] = useState<Map<string, string> | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Map<string, string> | null>(null);
  const run = useRef(0);
  useEffect(() => () => void (run.current = -1), []);
  useEffect(() => {
    void api<ClaudeStatus>('/api/claude/status').then(setStatus, () => setStatus({ available: false, hasKey: false, reason: 'Could not reach the MyStudy server.' }));
  }, []);
  const can = DEMO || !!status?.available;
  // the same files for both steps, whatever moves meanwhile
  const [chosen, setChosen] = useState<string[]>([]);
  const list = busy || names || mapping ? all.filter((i) => chosen.includes(i.id)) : every ? all : none;

  const work = async (fn: (stopped: () => boolean) => Promise<void>) => {
    const me = ++run.current;
    const stopped = () => run.current !== me;
    setError('');
    try {
      await fn(stopped);
    } catch (e) {
      if (!stopped()) setError((e as Error).message);
    }
    if (!stopped()) setBusy('');
  };
  const name = () => {
    const now = list;
    setChosen(now.map((i) => i.id));
    setBusy(`Claude reads the beginning of ${files(now.length)} …`);
    void work(async (stopped) => {
      const r = await nameFiles(now, {
        stopped,
        part: (i, step) => readPart(i, step, file?.(i.id)),
        ask: (parts) => api<{ names: NameAnswer[] }>('/api/claude/names', { method: 'POST', json: { project: p.title, words: [t.unit.one, t.second.one], files: parts } }).then((x) => x.names),
        onStep: ({ step, files: n, done }) => !stopped() && setBusy(`${step ? `For ${files(n)} the beginning wasn’t enough. Claude reads on` : `Claude reads the beginning of ${files(n)}`}${done && done < n ? `, ${done} done` : ''} …`),
      });
      if (stopped()) return;
      const mine = new Set(now.map((i) => i.id));
      setNames(finishNames(now, r.names, d.items.filter((i) => !mine.has(i.id) && all.some((x) => x.id === i.id)).map((i) => i.title)));
      setUnreadable(r.unreadable.map((i) => i.title));
    });
  };
  const sort = (now: Item[], titles: Map<string, string> = new Map()) => {
    setWhat('places');
    setChosen(now.map((i) => i.id));
    setBusy(`Claude matches ${files(now.length)} with the ${t.single ? 'themes' : 'appointments'} …`);
    void work(async (stopped) => {
      const mine = new Set(now.map((i) => i.id));
      const r = await api<{ places: (number | null)[] }>('/api/claude/places', {
        method: 'POST',
        json: {
          project: p.title,
          // with the year: old files carry full dates
          places: places.map((b) => ({ name: [[b.title, b.topic].filter(Boolean).join(': '), b.sub, p.sessions.find((s) => s.id === b.id)?.date].filter(Boolean).join(', '), has: b.docs.filter((i) => !mine.has(i.id)).map((i) => i.title) })),
          files: now.map((i) => titles.get(i.id) ?? i.title),
        },
      });
      if (stopped()) return;
      // a file that has a place and fits nowhere better stays there
      const here = (id: string) => buckets(d, p).find((b) => b.docs.some((i) => i.id === id))?.id ?? UNSORTED;
      setMapping(new Map(now.map((i, k) => [i.id, r.places[k] === null ? here(i.id) : places[r.places[k]!].id])));
    });
  };
  const rename = () => {
    const fresh = new Map([...names!].filter(([id, n]) => !off.has(id) && n.trim()));
    if (fresh.size) change((x) => renameDocs(x, fresh), new Map(all.filter((i) => fresh.has(i.id)).map((i) => [i.id, i.title])));
    if (!then || !places.length) return onClose();
    const now = list;
    setNames(null);
    sort(now, fresh);
  };

  if (mapping) return <SortByName d={d} p={p} files={list} mapping={mapping} live={live} onSort={change} onClose={onClose} />;
  const title = what === 'names' ? 'Name with Claude' : 'Sort with Claude';
  const count = names ? [...names.keys()].filter((i) => !off.has(i)).length : 0;
  const nowhere = what === 'places' && !places.length;
  return (
    <SmallWindow
      title={title}
      text={names ? 'Nothing is renamed yet. You can change every name.' : what === 'names' ? 'Claude reads the beginning of each file to find a fitting name, and reads on only where that isn’t enough.' : `Claude gets the list of ${t.single ? 'themes' : 'appointments'} and the names of the files, not what is in them. What belongs nowhere stays in “Not sorted”.`}
      onClose={onClose}
      wide={!!names}
    >
      {busy ? (
        <div className="cf-busy" role="status">
          <Icon name="sparkle" size={18} className="wr-spin" /> {busy}
        </div>
      ) : names ? (
        <>
          <div className="sl-list nf-list cf-list">
            {list.filter((i) => names.has(i.id)).map((i) => (
              <div key={i.id} className={`sl-line ${off.has(i.id) ? 'off' : ''}`}>
                <input type="checkbox" aria-label={`Rename ${i.title}`} checked={!off.has(i.id)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(i.id)) n.add(i.id); return n; })} />
                <span>{i.title}</span>
                <Icon name="chevronRight" size={14} />
                <input className="fp-title" aria-label={`New name of ${i.title}`} value={names.get(i.id)} disabled={off.has(i.id)} onChange={(e) => setNames(new Map(names).set(i.id, e.target.value))} />
              </div>
            ))}
            {!names.size && <p className="sl-none">Every name fits already, or the files don’t say more.</p>}
          </div>
          {names.size > 0 && names.size < list.length - unreadable.length && <p className="sl-hint">{list.length - unreadable.length - names.size === 1 ? 'One other file keeps its name.' : `${list.length - unreadable.length - names.size} other files keep their names.`}</p>}
          {unreadable.length > 0 && <p className="sl-hint">Nothing to read in {unreadable.slice(0, 3).join(', ')}{unreadable.length > 3 ? ` and ${unreadable.length - 3} more` : ''}. {unreadable.length === 1 ? 'It keeps its name.' : 'They keep their names.'}</p>}
        </>
      ) : (
        none.length > 0 &&
        none.length < all.length && (
          <div className="cf-pick" role="radiogroup" aria-label="Which files">
            {([[false, 'Not sorted', files(none.length)], [true, 'All files', files(all.length)]] as const).map(([v, a, b]) => (
              <button key={a} type="button" role="radio" aria-checked={every === v} className={`nw-how ${every === v ? 'on' : ''}`} onClick={() => setEvery(v)}>
                <b>{a}</b>
                <span>{b[0].toUpperCase() + b.slice(1)}</span>
              </button>
            ))}
          </div>
        )
      )}
      {what === 'names' && !busy && places.length > 0 && (
        <label className="nf-pad">
          <input type="checkbox" checked={then} onChange={(e) => setThen(e.target.checked)} /> Then sort them with Claude
        </label>
      )}
      {error && <p className="sl-hint cf-bad" role="alert">{error}</p>}
      {nowhere && <p className="sl-hint">There are no {t.single ? 'themes' : 'appointments'} yet to sort them into.</p>}
      {!DEMO && status && !status.available && <p className="sl-hint">{status.queue ? 'Claude can’t be reached from this device right now. Do this in MyStudy on your Mac.' : status.reason}</p>}
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="flex1" />
        {names ? (
          <button type="button" className="btn primary" disabled={!count && !(then && places.length)} onClick={rename}>
            {count ? `Rename ${files(count)}` : 'Sort them'}
          </button>
        ) : (
          <button type="button" className="btn primary" data-first disabled={!!busy || !can || !list.length || nowhere} onClick={() => (what === 'names' ? name() : sort(list))}>
            <Icon name="sparkle" size={15} /> {error ? 'Try again' : what === 'names' ? `Read ${files(list.length)}` : `Sort ${files(list.length)}`}
          </button>
        )}
      </div>
    </SmallWindow>
  );
}
