/*
 * Which file belongs to which lecture, sheet or theme (lib/projects.ts "where the files belong"): every place is a row, the
 * files are dragged from one to another, or clicked to choose. New places, other names, and names for the files themselves.
 * The same in the setup slides (on a draft) and for a project that exists (openArrange, changes are saved at once).
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { Dataset, Project } from '../types';
import { useStore } from '../store';
import { ARRANGE } from '../lib/projectBus';
import { about, newNames, type NameMode } from '../lib/fileNames';
import { renameEntry } from '../lib/explorer';
import { addSection, buckets, itemNames, moveDocs, numbers, OLD_EXAMS, patchProject, projectOf, removeSection, renameSection, unsorted, UNSORTED, type Bucket } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { Icon, itemIcon } from './Icon';
import { SmallWindow } from './SmallWindow';
import { toast } from './Toast';
import '../styles/projectSetup.css';

type Apply = (fn: (d: Dataset) => Dataset) => void;
const bare = (t: string) => t.replace(/\.(pdf|md|txt)$/i, '');

export function ArrangeFiles({ d, id, apply, live, onRemove }: { d: Dataset; id: string; apply: Apply; live?: boolean; /** setup: a file is left out altogether */ onRemove?: (itemId: string) => void }) {
  const p = projectOf(d, id)!;
  const t = typeOf(p);
  const rows = useMemo(() => buckets(d, p), [d, p]);
  const none = useMemo(() => unsorted(d, p), [d, p]);
  const [pick, setPick] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [over, setOver] = useState('');
  const [fresh, setFresh] = useState('');
  const drag = useRef<string | null>(null);
  const undo = useRef<Pick<Project, 'sessions' | 'groups' | 'oldExams' | 'skip'>[]>([]);
  const change = (fn: Apply extends (f: infer F) => void ? F : never) => {
    undo.current.push({ sessions: p.sessions, groups: p.groups, oldExams: p.oldExams, skip: p.skip });
    apply(fn);
  };
  const move = (item: string, to: string) => change((x) => moveDocs(x, id, [item], to));
  const add = (kind: 'lecture' | 'exercise', item?: string) => {
    const name = item ? bare(d.items.find((i) => i.id === item)?.title ?? '') : '';
    let made = '';
    change((x) => {
      const r = addSection(x, id, name || (t.single ? 'New theme' : ''), kind);
      made = r.id;
      return item ? moveDocs(r.data, id, [item], r.id) : r.data;
    });
    setFresh(made);
  };
  const zone = (to: string) => ({
    onDragOver: (e: DragEvent) => drag.current && (e.preventDefault(), setOver(to)),
    onDragLeave: (e: DragEvent) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setOver(''),
    onDrop: (e: DragEvent) => {
      if (!drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      setOver('');
      move(drag.current, to);
      drag.current = null;
    },
  });
  const chip = (i: Bucket['docs'][number]) => (
    <button key={i.id} type="button" className="ar-file" draggable title={`${i.title}: drag it, or click to choose where it belongs`} onDragStart={(e) => ((drag.current = i.id), e.dataTransfer.setData('text/plain', i.title), (e.dataTransfer.effectAllowed = 'move'))} onDragEnd={() => ((drag.current = null), setOver(''))} onClick={() => setPick(i.id)}>
      <Icon name={itemIcon(i.kind)} size={15} />
      <span>{bare(i.title)}</span>
    </button>
  );
  const total = rows.reduce((n, b) => n + b.docs.length, 0) + none.length;
  return (
    <div className="ar">
      <div className="ar-acts">
        {total > 0 && (
          <button type="button" className="btn" onClick={() => setNaming(true)}>
            <Icon name="edit" size={15} /> Name the files
          </button>
        )}
        {undo.current.length > 0 && (
          <button type="button" className="btn ghost" onClick={() => { const last = undo.current.pop()!; apply((x) => patchProject(x, id, last)); }}>
            <Icon name="undo" size={15} /> Undo
          </button>
        )}
      </div>
      <div className="ar-rows">
        {rows.map((b) => (
          <div key={b.id} className={`ar-row ${over === b.id ? 'over' : ''}`} {...zone(b.id)}>
            <div className="ar-name">
              {b.own ? <Name key={b.title} title={b.title} fresh={fresh === b.id} onChange={(name) => change((x) => renameSection(x, id, b.id, name))} /> : <b>{b.title}</b>}
              {b.sub && <small>{b.sub}</small>}
            </div>
            <div className="ar-files">{b.docs.length ? b.docs.map(chip) : <span className="ar-none">{b.id === OLD_EXAMS ? 'None' : 'No files yet'}</span>}</div>
            {b.own && !b.docs.length && !b.sub ? (
              <button type="button" className="icon-btn" aria-label={`Remove ${b.title}`} title="Remove this empty section" onClick={() => change((x) => removeSection(x, id, b.id))}>
                <Icon name="x" size={15} />
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        <div className={`ar-row none ${over === UNSORTED ? 'over' : ''}`} {...zone(UNSORTED)}>
          <div className="ar-name">
            <b>Not sorted</b>
            <small>{none.length ? 'Where do these belong?' : total ? 'Every file has a place' : 'No files yet'}</small>
          </div>
          <div className="ar-files">{none.map(chip)}</div>
          <span />
        </div>
      </div>
      <div className="ar-acts">
        {t.single ? (
          <button type="button" className="btn" onClick={() => add('lecture')}>
            <Icon name="plus" size={15} /> New theme
          </button>
        ) : (
          ([['lecture', t.unit.one], ['exercise', t.second.one]] as const).map(([kind, name]) => (
            <button key={kind} type="button" className="btn" onClick={() => add(kind)}>
              <Icon name="plus" size={15} /> {name}
            </button>
          ))
        )}
      </div>
      {pick && (
        <SmallWindow title={bare(d.items.find((i) => i.id === pick)?.title ?? '')} text="Where does it belong?" onClose={() => setPick(null)}>
          <div className="sl-list ar-pick">
            {[...rows, { id: UNSORTED, title: 'Not sorted', sub: live ? 'It stays in the folder' : 'Only into the folder', docs: none, own: false }].map((b) => {
              const here = b.docs.some((i) => i.id === pick);
              return (
                <button key={b.id} type="button" className="sl-line" disabled={here} onClick={() => (move(pick, b.id), setPick(null))}>
                  <span className="sl-grow">
                    <b>{b.title}</b>
                    {b.sub && <span>{b.sub}</span>}
                  </span>
                  {here && <span className="muted">It is here</span>}
                </button>
              );
            })}
          </div>
          <div className="sw-acts">
            {onRemove && (
              <button type="button" className="btn ghost" onClick={() => (onRemove(pick), setPick(null))}>
                Leave it out
              </button>
            )}
            <span className="flex1" />
            <button type="button" className="btn" onClick={() => (add('lecture', pick), setPick(null))}>
              {t.single ? 'A new theme' : `A new ${t.unit.one.toLowerCase()}`}
            </button>
          </div>
        </SmallWindow>
      )}
      {naming && <NameFiles d={d} p={p} live={live} apply={apply} onClose={() => setNaming(false)} />}
    </div>
  );
}

function Name({ title, fresh, onChange }: { title: string; fresh: boolean; onChange: (name: string) => void }) {
  const [v, setV] = useState(title);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) (ref.current?.focus(), ref.current?.select(), ref.current?.scrollIntoView({ block: 'nearest' }));
  }, [fresh]);
  const save = () => v.trim() !== title && onChange(v.trim());
  return <input ref={ref} type="text" aria-label={`Name of ${title}`} value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())} />;
}

/** new names for the files, old and new beside each other before anything changes */
export function NameFiles({ d, p, live, apply, onClose }: { d: Dataset; p: Project; live?: boolean; apply: Apply; onClose: () => void }) {
  const t = typeOf(p);
  const [mode, setMode] = useState<NameMode>(t.single ? 'tidy' : 'front');
  const [pad, setPad] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const files = useMemo(() => {
    const nos = numbers(p, itemNames(d));
    return [
      ...p.sessions.flatMap((s) => (s.itemIds ?? []).flatMap((i) => {
        const item = d.items.find((x) => x.id === i);
        return item ? [{ id: i, title: item.title, no: t.single || (s.title && !s.date) ? undefined : nos.get(s.id), word: s.kind === 'exercise' ? t.second.one : t.unit.one, at: nos.get(s.id) ?? 0, kind: s.kind }] : [];
      })),
      ...unsorted(d, p).map((i) => ({ id: i.id, title: i.title, no: undefined, word: '', at: 999, kind: 'lecture' as const })),
    ].sort((a, b) => b.kind.localeCompare(a.kind) || a.at - b.at || a.title.localeCompare(b.title, undefined, { numeric: true }));
  }, [d, p, t]);
  const names = useMemo(() => newNames(files, { mode, pad }), [files, mode, pad]);
  const chosen = [...names].filter(([id]) => !off.has(id));
  const first = files.find((f) => f.no !== undefined);
  const run = () => {
    const old = files.filter((f) => chosen.some(([id]) => id === f.id)).map((f) => [f.id, f.title] as const);
    const set = (list: readonly (readonly [string, string])[]) => apply((x) => list.reduce((y, [id, name]) => renameEntry(y, 'item', id, name), x));
    set(chosen);
    onClose();
    if (live) toast(`${chosen.length} ${chosen.length === 1 ? 'file has' : 'files have'} a new name`, { label: 'Undo', run: () => set(old) });
  };
  return (
    <SmallWindow title="Name the files" text={live ? 'Look at the new names first. Links to the files keep working.' : 'Look at the new names first. Your original files are not changed.'} onClose={onClose} wide>
      <div className="seg-pick nf-mode" role="radiogroup" aria-label="How">
        {([!t.single && ['front', 'Number in front'], !t.single && ['new', 'Only the number'], ['tidy', 'Tidy up']] as (false | [NameMode, string])[]).map((m) => m && (
          <button key={m[0]} type="button" role="radio" aria-checked={mode === m[0]} className={mode === m[0] ? 'on' : ''} onClick={() => setMode(m[0])}>
            {m[1]}
          </button>
        ))}
      </div>
      <p className="sl-hint">
        {mode === 'front' ? `Each file gets the number of its ${t.unit.one.toLowerCase()} and keeps what it is about${first && about(bare(first.title)) ? `, like “${first.word} ${first.no} ${about(bare(first.title))}”` : ''}.` : mode === 'new' ? `Each file is called by its ${t.unit.one.toLowerCase()}, like “${t.unit.one} 3”.` : 'Underscores, “final”, “copy” and “(1)” go. Nothing else changes.'}
      </p>
      {mode !== 'tidy' && (
        <label className="nf-pad">
          <input type="checkbox" checked={pad} onChange={(e) => setPad(e.target.checked)} /> Two digits (01, 02, 03)
        </label>
      )}
      <div className="sl-list nf-list">
        {files.filter((f) => names.has(f.id)).map((f) => (
          <label key={f.id} className={`sl-line ${off.has(f.id) ? 'off' : ''}`}>
            <input type="checkbox" checked={!off.has(f.id)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(f.id)) n.add(f.id); return n; })} />
            <span>{f.title}</span>
            <Icon name="chevronRight" size={14} />
            <b>{names.get(f.id)}</b>
          </label>
        ))}
        {!names.size && <p className="sl-none">All names fit already.</p>}
      </div>
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="flex1" />
        <button type="button" className="btn primary" disabled={!chosen.length} onClick={run}>
          Rename {chosen.length || ''}
        </button>
      </div>
    </SmallWindow>
  );
}

/** for a project that exists: changes are saved at once */
export function ArrangeHost() {
  const { data, update } = useStore();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setId((e as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener(ARRANGE, on);
    return () => window.removeEventListener(ARRANGE, on);
  }, []);
  const p = id ? projectOf(data, id) : undefined;
  if (!p) return null;
  return (
    <SmallWindow title="Arrange the files" text={`Drag a file to where it belongs, or click it. Changes are saved at once, and its cards, quizzes and texts come along. Nothing is moved in your Library.`} onClose={() => setId(null)} className="ar-win">
      <ArrangeFiles d={data} id={p.id} apply={update} live />
      <div className="sw-acts">
        <span className="flex1" />
        <button type="button" className="btn primary" onClick={() => setId(null)}>
          Done
        </button>
      </div>
    </SmallWindow>
  );
}
