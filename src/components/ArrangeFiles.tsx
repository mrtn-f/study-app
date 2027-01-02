/*
 * Which file belongs to which lecture, sheet or theme (lib/projects.ts "where the files belong"): every place is a row, the
 * files are dragged from one to another, or clicked to choose. New places, other names, and names for the files themselves.
 * The same in the setup slides (on a draft) and for a project that exists ("Manage project", openArrange: changes are saved at once),
 * where it has a second view, the timeline of all appointments (ManageTimeline.tsx).
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { Dataset, DocRole, Project } from '../types';
import { useStore, useUi } from '../store';
import { bringFiles } from '../lib/projectFiles';
import { ARRANGE, NAMES } from '../lib/projectBus';
import { documentsIn, readDrop } from '../lib/readFolder';
import { addSection, buckets, eventBucket, inOrder, moveDocs, placeAs, rolesOf, sessionNames, setRole, OLD_EXAMS, patchProject, projectOf, removeSection, renameSection, unsorted, UNSORTED, type Bucket } from '../lib/projects';
import { roleName, typeOf } from '../lib/projectTypes';
import { ManageTimeline, MANAGE_VIEW } from './ManageTimeline';
import { ViewSwitch } from './ProjectViews';
import { DropZone } from './ProjectWizard';
import { ClaudeFiles } from './ClaudeFiles';
import { SortByName } from './SortByName';
import { Icon, itemIcon } from './Icon';
import { NamesWindow } from './NamesWindow';
import { SmallWindow } from './SmallWindow';
import { toast } from './Toast';
import '../styles/projectSetup.css';

type Apply = (fn: (d: Dataset) => Dataset) => void;
const bare = (t: string) => t.replace(/\.(pdf|md|txt)$/i, '');

export function ArrangeFiles({ d, id, apply, live, sort, item, file, onFiles, onRemove }: { d: Dataset; id: string; apply: Apply; live?: boolean; /** opens with the preview of sorting by name */ sort?: boolean | 'names' | 'places'; /** asks where this file belongs */ item?: string; /** setup: a file that isn't in the Library yet */ file?: (itemId: string) => File | undefined; /** files from the computer go to "Not sorted" */ onFiles?: (f: File[], to: string) => Promise<void>; /** setup: a file is left out altogether */ onRemove?: (itemId: string) => void }) {
  const p = projectOf(d, id)!;
  const t = typeOf(p);
  const rows = useMemo(() => buckets(d, p), [d, p]);
  const none = useMemo(() => unsorted(d, p), [d, p]);
  const { ui, setUi } = useUi();
  const timeline = !!live && ui[MANAGE_VIEW] === 'timeline';
  const [pick, setPick] = useState<string | null>(item || null);
  const [naming, setNaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sorting, setSorting] = useState(sort === true);
  const [claude, setClaude] = useState<'names' | 'places' | null>(typeof sort === 'string' ? sort : null);
  const [files, setFiles] = useState(false);
  const [over, setOver] = useState('');
  const [fresh, setFresh] = useState('');
  const drag = useRef<string | null>(null);
  const undo = useRef<{ p: Pick<Project, 'sessions' | 'groups' | 'oldExams' | 'skip'>; titles?: Map<string, string>; wishes?: Set<string> }[]>([]);
  const change = (fn: (d: Dataset) => Dataset, more: { titles?: Map<string, string>; wishes?: Set<string> } = {}) => {
    undo.current.push({ p: { sessions: p.sessions, groups: p.groups, oldExams: p.oldExams, skip: p.skip }, ...more });
    apply(fn);
  };
  const move = (item: string, to: string) => change((x) => moveDocs(x, id, [item], to));
  const sessionOf = (to: string) => p.sessions.find((s) => s.id === to);
  const home = (itemId: string) => p.sessions.find((s) => s.itemIds?.includes(itemId));
  /** onto a part itself: a document like the others; onto one of its categories: used as that */
  const drop = (itemId: string, to: string, role?: DocRole) => {
    const s = sessionOf(to);
    if (!s) return home(itemId) && rows.some((b) => b.id === to && b.docs.some((i) => i.id === itemId)) ? undefined : move(itemId, to);
    if (home(itemId)?.id === to && s.as?.[itemId] === role) return;
    change((x) => placeAs(x, id, itemId, to, role));
  };
  // appointments with nothing in them are no rows, but a file can go there
  const all = useMemo(() => [...rows, ...(live ? inOrder(p.sessions.filter((s) => s.kind === 'event' && !s.gone && !rows.some((b) => b.id === s.id))).map((s) => eventBucket(d, s)) : [])], [d, p, rows, live]);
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
  const zone = (to: string, role?: DocRole) => ({
    'data-to': to,
    onDragOver: (e: DragEvent) => drag.current && (e.preventDefault(), e.stopPropagation(), setOver(role ? `${to}|${role}` : to)),
    onDragLeave: (e: DragEvent) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setOver(''),
    onDrop: (e: DragEvent) => {
      if (!drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      setOver('');
      drop(drag.current, to, role);
      drag.current = null;
    },
  });
  const chip = (i: Bucket['docs'][number], tag = true) => (
    <button key={i.id} type="button" className="ar-file" draggable title={`${i.title}: drag it, or click to choose where it belongs`} onDragStart={(e) => ((drag.current = i.id), e.dataTransfer.setData('text/plain', i.title), (e.dataTransfer.effectAllowed = 'move'))} onDragEnd={() => ((drag.current = null), setOver(''))} onClick={() => setPick(i.id)}>
      <Icon name={itemIcon(i.kind)} size={15} />
      <span>{bare(i.title)}</span>
      {tag && home(i.id)?.as?.[i.id] && <small>{roleName(t, home(i.id)!.as![i.id])}</small>}
    </button>
  );
  const back = () => {
    const last = undo.current.pop()!;
    apply((x) => {
      const y = patchProject(x, id, last.p);
      return {
        ...y,
        ...(last.titles ? { items: y.items.map((i) => (last.titles!.has(i.id) ? { ...i, title: last.titles!.get(i.id)!, updatedAt: Date.now() } : i)) } : {}),
        // what was asked for because of it is not written
        ...(last.wishes ? { wishes: y.wishes?.filter((w) => w.project?.id !== id || last.wishes!.has(w.id)) } : {}),
      };
    });
  };
  /** files from the computer, to this place (a theme has no place for a file of its own before it is there: not sorted) */
  const bring = async (list: File[], to = UNSORTED) => {
    if (!onFiles || !list.length) return;
    setAdding(false);
    setFiles(true);
    try {
      await onFiles(list, p.sessions.some((s) => s.id === to) || to === OLD_EXAMS ? to : UNSORTED);
    } finally {
      setFiles(false);
    }
  };
  const total = rows.reduce((n, b) => n + b.docs.length, 0) + none.length;
  return (
    <div
      className="ar"
      onDragOver={(e) => onFiles && !drag.current && e.dataTransfer.types.includes('Files') && (e.preventDefault(), setOver(UNSORTED))}
      onDrop={(e) => {
        if (!onFiles || drag.current || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        setOver('');
        const to = (e.target as HTMLElement).closest<HTMLElement>('[data-to]')?.dataset.to;
        void readDrop(e.dataTransfer).then((list) => bring(documentsIn(list).files, to));
      }}
    >
      <div className="ar-acts">
        {live && p.sessions.some((s) => s.date && !s.gone) && <ViewSwitch label="Show it as" value={timeline} names={['List', 'Timeline']} onPick={(on) => setUi(MANAGE_VIEW, on ? 'timeline' : '')} />}
        {onFiles && (
          <button type="button" className="btn primary" disabled={files} onClick={() => setAdding(true)}>
            <Icon name="upload" size={15} /> {files ? 'Adding …' : 'Import'}
          </button>
        )}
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
        {total > 0 && (
          <button type="button" className="btn" onClick={() => setNaming(true)}>
            <Icon name="edit" size={15} /> {t.single ? 'Tidy up file names' : 'Names'}
          </button>
        )}
        {undo.current.length > 0 && (
          <button type="button" className="btn ghost" onClick={back}>
            <Icon name="undo" size={15} /> Undo
          </button>
        )}
      </div>
      {timeline && <ManageTimeline d={d} p={p} none={none} buckets={rows} change={change} move={move} zone={zone} chip={chip} roles={(s) => rolesOf(p, s).map((r) => ({ id: r, name: roleName(t, r) }))} over={over} onFiles={onFiles && bring} busy={files} onSort={() => setSorting(true)} />}
      {!timeline && <div className="ar-rows">
        <div className={`ar-row none ${over === UNSORTED ? 'over' : ''}`} {...zone(UNSORTED)}>
          <div className="ar-name">
            <b>Not sorted</b>
            <small>{none.length ? 'Where do these belong?' : total ? 'Every file has a place' : 'No files yet'}</small>
          </div>
          <div className="ar-files">{none.map((i) => chip(i))}</div>
          {total > 0 ? (
            <button type="button" className="btn small" onClick={() => setSorting(true)}>
              Sort by name
            </button>
          ) : (
            <span />
          )}
        </div>
        {rows.map((b) => (
          <div key={b.id} className={`ar-row ${b.off ? 'off' : ''} ${over === b.id ? 'over' : ''}`} {...zone(b.id)}>
            <div className="ar-name">
              {b.own ? <Name key={b.title} title={b.title} fresh={fresh === b.id} onChange={(name) => change((x) => renameSection(x, id, b.id, name))} /> : <b>{b.title}</b>}
              {(b.topic || b.sub) && <small>{[b.topic, b.sub].filter(Boolean).join(', ')}</small>}
            </div>
            <div className="ar-files">{b.docs.length ? b.docs.map((i) => chip(i)) : <span className="ar-none">{b.id === OLD_EXAMS ? 'None' : 'No files yet'}</span>}</div>
            {b.own && !b.docs.length && !b.sub ? (
              <button type="button" className="icon-btn" aria-label={`Remove ${b.title}`} title="Remove this empty section" onClick={() => change((x) => removeSection(x, id, b.id))}>
                <Icon name="x" size={15} />
              </button>
            ) : (
              <span />
            )}
            {/* over the row, so nothing below it moves while a file is dragged */}
            {(over === b.id || over.startsWith(`${b.id}|`)) && rolesOf(p, sessionOf(b.id)).length > 0 && (
              <div className="ar-slots">
                <small>Use it as</small>
                {rolesOf(p, sessionOf(b.id)).map((r) => (
                  <span key={r} className={over === `${b.id}|${r}` ? 'over' : ''} {...zone(b.id, r)}>
                    {roleName(t, r)}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>}
      {pick && (
        <SmallWindow title={bare(d.items.find((i) => i.id === pick)?.title ?? '')} text={rolesOf(p, home(pick)).length > 0 ? 'What is it used as, and where does it belong?' : 'Where does it belong?'} onClose={() => setPick(null)}>
          {rolesOf(p, home(pick)).length > 0 && (
            <div className="ar-as" role="radiogroup" aria-label="Use it as">
              {[undefined, ...rolesOf(p, home(pick))].map((r) => {
                const on = home(pick)!.as?.[pick] === r;
                return (
                  <button key={r ?? ''} type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => !on && change((x) => setRole(x, id, pick, r))}>
                    {r ? roleName(t, r) : 'No category'}
                  </button>
                );
              })}
            </div>
          )}
          <div className="sl-list ar-pick">
            {[...all, { id: UNSORTED, title: 'Not sorted', sub: live ? 'It stays in the folder' : 'Only into the folder', docs: none, own: false }].map((b) => {
              const here = b.docs.some((i) => i.id === pick);
              return (
                <button key={b.id} type="button" className="sl-line" disabled={here} onClick={() => (move(pick, b.id), setPick(null))}>
                  <span className="sl-grow">
                    <b>{b.title}</b>
                    {(b.topic || b.sub) && <span>{[b.topic, b.sub].filter(Boolean).join(', ')}</span>}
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
      {adding && (
        <SmallWindow title="Import files or a folder" text="They go to “Not sorted” first. From there you sort them by their names, or drag them yourself." onClose={() => setAdding(false)}>
          <div style={{ height: 20 }} />
          <DropZone folder title="Drop files or folders here" text="or click to choose files" onFiles={(f) => void bring(f)} />
        </SmallWindow>
      )}
      {sorting && <SortByName d={d} p={p} files={none} live={live} onClaude={() => (setSorting(false), setClaude('places'))} onClose={() => setSorting(false)} onSort={(fn, titles) => change(fn, { titles, wishes: new Set((d.wishes ?? []).map((w) => w.id)) })} />}
      {claude && <ClaudeFiles d={d} p={p} none={none} places={all.filter((b) => !b.off)} start={claude} live={live} file={file} onClose={() => setClaude(null)} change={(fn, titles) => change(fn, { titles, wishes: new Set((d.wishes ?? []).map((w) => w.id)) })} />}
      {naming && <NamesWindow d={d} p={p} live={live} apply={apply} onClaude={() => (setNaming(false), setClaude('names'))} onClose={() => setNaming(false)} />}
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

/** for a project that exists: changes are saved at once */
export function ArrangeHost() {
  const { data, update } = useStore();
  const [id, setId] = useState<string | null>(null);
  const [sort, setSort] = useState<boolean | 'names' | 'places'>(false);
  const [item, setItem] = useState('');
  const [names, setNames] = useState<string | null>(null);
  useEffect(() => {
    const named = (e: Event) => setNames((e as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener(NAMES, named);
    const on = (e: Event) => {
      const x = (e as CustomEvent<{ id: string; sort?: boolean | 'names' | 'places'; item?: string }>).detail;
      setItem(x.item ?? '');
      setSort(x.sort ?? false);
      setId(x.id);
    };
    window.addEventListener(ARRANGE, on);
    return () => (window.removeEventListener(ARRANGE, on), window.removeEventListener(NAMES, named));
  }, []);
  const p = id ? projectOf(data, id) : undefined;
  const q = names ? projectOf(data, names) : undefined;
  if (q) return <NamesWindow key={q.id} d={data} p={q} live apply={update} onClaude={() => (setNames(null), setItem(''), setSort('names'), setId(q.id))} onClose={() => setNames(null)} />;
  if (!p) return null;
  return (
    <SmallWindow title={`Manage ${p.title}`} text="Drag a file to where it belongs, or click it. Its cards, quizzes and texts come along, and nothing is moved in your Library. Changes are saved at once." onClose={() => setId(null)} className="ar-win">
      <ArrangeFiles
        key={`${p.id}${sort}${item}`}
        d={data}
        id={p.id}
        apply={update}
        live
        sort={sort}
        item={item}
        onFiles={(f, to) => bringFiles(update, p, f, () => to).then(() => toast(`${f.length === 1 ? 'One file is' : `${f.length} files are`} in “${to === UNSORTED ? 'Not sorted' : to === OLD_EXAMS ? 'Old exams' : sessionNames(data, p).get(to)?.label}” now`), (e: Error) => toast(`Could not add every file: ${e.message}`))}
      />
      <div className="sw-acts">
        <span className="flex1" />
        <button type="button" className="btn primary" onClick={() => setId(null)}>
          Done
        </button>
      </div>
    </SmallWindow>
  );
}
