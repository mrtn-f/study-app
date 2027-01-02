/*
 * What Claude writes over a whole study project (lib/projectAcross.ts): the card that lists it on the project's page, the
 * window that asks for it (which documents, columns, minutes), and the two that are pages of their own, the comparison and
 * the topic map (nav.studyId = `<project>#compare` / `#map`).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Project, ProjectCompare, ProjectWhole } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { uid } from '../lib/ids';
import { askWhole, compareNote, compareTable, DEFAULT_COLS, layoutMap, mapNote, MAP_H, MAP_W, newFor, wholeDocs, wholeNote, wholeWish } from '../lib/projectAcross';
import { attemptPercent } from '../lib/mockExam';
import { WHOLE } from '../lib/projectBus';
import { bringFiles } from '../lib/projectFiles';
import { buckets, OLD_EXAMS, patchProject } from '../lib/projects';
import { makeName, makeOf, typeOf } from '../lib/projectTypes';
import { lastAttempt } from '../lib/quizzes';
import { NATIVE } from '../native/platform';
import { DropZone } from './ProjectWizard';
import { useStartSession } from './SideShell';
import { confirmDialog } from './Confirm';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';
import { toast } from './Toast';
import '../styles/projectSetup.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const bare = (t: string) => t.replace(/\.(pdf|md)$/i, '');
const queued = () => toast(NATIVE ? 'Your Mac writes it as soon as MyStudy is open there' : 'Claude is on it. You can go on meanwhile');

/** the practice exams of a project */
const examsOf = (d: ReturnType<typeof useStore>['data'], p: Project) => {
  const ids = new Set(wholeDocs(d, p).map((i) => i.id));
  return d.quizSets.filter((z) => z.exam && z.sourceItemIds.some((i) => ids.has(i)));
};

export function AcrossCard({ p }: { p: Project }) {
  const { data, update } = useStore();
  const nav = useNav();
  const start = useStartSession();
  const t = typeOf(p);
  const [ask, setAsk] = useState<ProjectWhole | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      box.current?.scrollIntoView({ block: 'center' });
      const what = (e as CustomEvent<{ id: string }>).detail.id as ProjectWhole | '';
      if (what) setAsk(what);
    };
    window.addEventListener(WHOLE, on);
    return () => window.removeEventListener(WHOLE, on);
  }, []);
  const docs = wholeDocs(data, p);
  const wishOf = (w: ProjectWhole) => data.wishes?.find((x) => x.project?.id === p.id && (x.id === wholeWish(p, w) || x.id.startsWith(`${wholeWish(p, w)}_`)));
  const have: ProjectWhole[] = [...t.whole, ...(['compare', 'map', 'gaps', 'outline', 'notes', 'questions', 'sheet', 'glossary'] as const).filter((w) => !t.whole.includes(w) && (w === 'compare' ? p.compare : w === 'map' ? p.map : wholeNote(data, p, w)))];
  if (!have.length || !docs.length) return null;
  return (
    <section ref={box} className="pw-side" aria-label="Across everything">
      <h2>Across everything</h2>
      {have.map((w) => {
        const wish = wishOf(w);
        const note = wholeNote(data, p, w);
        const more = w === 'compare' || w === 'map' ? newFor(data, p, w).length : 0;
        const made = w === 'compare' ? p.compare && `${plural(p.compare.rows.length, 'document')}${more ? `, ${more} new` : ''}` : w === 'map' ? p.map && `${plural(p.map.topics.length, 'topic')}${more ? `, ${more} new` : ''}` : note && (p.keep?.includes(w as 'sheet') ? 'Grows by itself' : 'Written');
        const open = () => (w === 'compare' || w === 'map' ? nav.openStudy('project', `${p.id}#${w}`) : note && nav.openItem(note.id));
        const name = makeName(t, w);
        const line = wish?.error ? (
          <div key={w} className="pw-line">
            <span>
              <b>{name}</b>
              <span>{wish.error}</span>
            </span>
            <button className="btn small" onClick={() => update((d) => ({ ...d, wishes: d.wishes?.map((x) => (x.id === wish.id ? { ...x, error: undefined } : x)) }))}>
              Try again
            </button>
          </div>
        ) : wish ? (
          <div key={w} className="pw-line">
            <span>
              <b>{name}</b>
              <span>Claude is writing …</span>
            </span>
          </div>
        ) : made ? (
          <button key={w} className="pw-line" onClick={open}>
            <span>
              <b>{name}</b>
              <span>{made}</span>
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
        ) : (
          <button key={w} className="pw-line add" title={makeOf(w).desc} onClick={() => setAsk(w)}>
            <Icon name="plus" size={17} />
            <span>Add {name.toLowerCase()}</span>
          </button>
        );
        return w !== 'mock' ? line : [
          ...examsOf(data, p).map((z) => {
            const last = lastAttempt(data, z.id);
            return (
              <button key={z.id} className="pw-line" onClick={() => start({ kind: 'quiz', deckId: `qz:${z.id}`, back: { page: 'project', id: p.id } })}>
                <span>
                  <b>{z.title}</b>
                  <span>{z.exam!.minutes} minutes, {plural(z.questions.length, 'question')}{last ? `, last time ${attemptPercent(last)} %` : ''}</span>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            );
          }),
          line,
        ];
      })}
      {ask && <AskWindow p={p} what={ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

/** which documents, and what else there is to choose, before Claude starts */
export function AskWindow({ p, what, onClose }: { p: Project; what: ProjectWhole; onClose: () => void }) {
  const { data, update } = useStore();
  const t = typeOf(p);
  const all = useMemo(() => wholeDocs(data, p), [data, p]);
  const places = useMemo(() => buckets(data, p), [data, p]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [cols, setCols] = useState<ProjectCompare['cols']>(p.compare?.cols ?? DEFAULT_COLS);
  const [minutes, setMinutes] = useState(60);
  // every old exam is a model, also one brought in just now, until it is taken off
  const [unlike, setUnlike] = useState<string[]>([]);
  const like = (p.oldExams ?? []).filter((i) => !unlike.includes(i));
  const [busy, setBusy] = useState(false);
  const bring = (files: File[]) => {
    setBusy(true);
    bringFiles(update, p, files, () => OLD_EXAMS)
      .then(() => toast(`${files.length === 1 ? `“${bare(files[0].name)}” is` : `${files.length} files are`} in “Old exams” now`), (e: Error) => toast(`Could not add every file: ${e.message}`))
      .finally(() => setBusy(false));
  };
  const ids = all.filter((i) => !off.has(i.id)).map((i) => i.id);
  const sure = cols.filter((c) => c.name.trim());
  const write = () => {
    update((d) => askWhole(d, p.id, what, { itemIds: ids, ...(what === 'compare' ? { cols: sure.map((c) => ({ ...c, name: c.name.trim() })) } : {}), ...(what === 'mock' ? { minutes, like } : {}) }));
    queued();
    onClose();
  };
  const flip = (id: string) => setOff((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });
  const place = (id: string) => places.find((b) => b.docs.some((i) => i.id === id))?.title;
  return (
    <SmallWindow title={makeName(t, what)} text={makeOf(what).desc} onClose={onClose}>
      {what === 'mock' && (
        <>
          <p className="sl-k">Time</p>
          <div className="sl-week" role="radiogroup" aria-label="Time">
            {[20, 45, 60, 90, 120].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={minutes === m} className={minutes === m ? 'on' : ''} onClick={() => setMinutes(m)}>
                {m} min
              </button>
            ))}
          </div>
          <p className="sl-k">Like these old exams</p>
          {(p.oldExams ?? []).length > 0 && (
            <div className="sl-list pw-docs">
              {p.oldExams!.flatMap((id) => data.items.find((i) => i.id === id) ?? []).map((i) => (
                <Tick key={i.id} on={like.includes(i.id)} title={bare(i.title)} onClick={() => setUnlike(like.includes(i.id) ? [...unlike, i.id] : unlike.filter((x) => x !== i.id))} />
              ))}
            </div>
          )}
          <DropZone small busy={busy} title={busy ? 'Adding …' : 'Import old exams'} text={busy ? '' : 'Drop them here or click. Claude follows their style'} onFiles={bring} />
        </>
      )}
      {what === 'compare' && (
        <>
          <p className="sl-k">Columns</p>
          <div className="pw-cols">
            {cols.map((c) => (
              <span key={c.id}>
                <input type="text" aria-label="Column" value={c.name} onChange={(e) => setCols(cols.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))} />
                <button type="button" className="icon-btn" aria-label={`Remove ${c.name}`} disabled={cols.length < 2} onClick={() => setCols(cols.filter((x) => x.id !== c.id))}>
                  <Icon name="x" size={13} />
                </button>
              </span>
            ))}
            {cols.length < 8 && (
              <button type="button" className="btn small" onClick={() => setCols([...cols, { id: uid('co'), name: '' }])}>
                <Icon name="plus" size={13} /> Column
              </button>
            )}
          </div>
        </>
      )}
      <p className="sl-k">{t.single ? 'Documents' : 'What it covers'}</p>
      <div className="sl-list pw-docs">
        {all.map((i) => <Tick key={i.id} on={!off.has(i.id)} title={bare(i.title)} sub={place(i.id) !== bare(i.title) ? place(i.id) : undefined} onClick={() => flip(i.id)} />)}
      </div>
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={() => setOff(off.size ? new Set() : new Set(all.map((i) => i.id)))}>
          {off.size ? 'All' : 'None'}
        </button>
        <span className="flex1">{ids.length > 12 && <span className="muted">Uses more of your Claude plan</span>}</span>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={!ids.length || (what === 'compare' && (!sure.length || ids.length < 2))} onClick={write}>
          Write, from {plural(ids.length, 'document')}
        </button>
      </div>
    </SmallWindow>
  );
}
const Tick = ({ on, title, sub, onClick }: { on: boolean; title: string; sub?: string; onClick: () => void }) => (
  <div className="sl-line">
    <button type="button" className="sl-hit" role="checkbox" aria-checked={on} onClick={onClick}>
      <span className="sl-check" role="presentation" aria-checked={on}>{on && <Icon name="check" size={14} stroke={3} />}</span>
      <span>
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
    </button>
  </div>
);

/* ---------------------------------------------------------------------- the two pages */

export function WholePage({ p, what }: { p: Project; what: 'compare' | 'map' }) {
  const { data, update } = useStore();
  const nav = useNav();
  const t = typeOf(p);
  const [ask, setAsk] = useState(false);
  const fresh = newFor(data, p, what);
  const wish = data.wishes?.find((x) => x.id === wholeWish(p, what));
  const has = what === 'compare' ? p.compare : p.map;
  const save = () => {
    const id = uid('i');
    const title = `${makeName(t, what)}: ${p.title}`;
    const now = Date.now();
    update((d) => {
      const q = d.projects!.find((x) => x.id === p.id)!;
      return { ...d, items: [...d.items, { id, kind: 'note', title, folderId: q.folderId, createdAt: now, updatedAt: now, content: what === 'compare' ? compareNote(d, q.compare!) : mapNote(d, q.map!), made: undefined }], projects: d.projects!.map((x) => (x.id === p.id ? { ...x, skip: [...(x.skip ?? []), id] } : x)) };
    });
    toast(`Saved as “${title}” in the project’s folder`, { label: 'Open', run: () => nav.openItem(id) });
  };
  const copy = () => void navigator.clipboard.writeText(compareTable(data, p.compare!)).then(() => toast('Copied. It pastes into Excel, Numbers or Word as a table'), () => toast('Could not copy'));
  const drop = async () => {
    if (!(await confirmDialog({ title: what === 'compare' ? 'Delete the comparison?' : 'Delete the topic map?', body: 'Your documents stay. Notes you saved from it stay too.', ok: 'Delete', danger: true }))) return;
    const old = p[what];
    update((d) => patchProject(d, p.id, { [what]: undefined }));
    nav.upTo('project', p.id);
    toast('Deleted', { label: 'Undo', run: () => update((d) => patchProject(d, p.id, { [what]: old })) });
  };
  return (
    <div className="page xp pg pw">
      <header className="page-head xp-head">
        <div>
          <button className="btn small pg-back" onClick={() => nav.upTo('project', p.id)}>
            <Icon name="chevronLeft" size={14} /> {p.title}
          </button>
          <h1>{makeName(t, what)}</h1>
        </div>
        <div className="lib-acts">
          {has && (
            <>
              <button className="btn icon" aria-label="Delete" title="Delete" onClick={() => void drop()}>
                <Icon name="trash" size={16} />
              </button>
              {what === 'compare' && <button className="btn" onClick={copy}>Copy table</button>}
              <button className="btn" onClick={save}>Save as a note</button>
            </>
          )}
          <button className="btn primary" disabled={!!wish && !wish.error} onClick={() => setAsk(true)}>
            {wish && !wish.error ? 'Claude is writing …' : has ? 'Write again' : 'Write it'}
          </button>
        </div>
      </header>
      <div className="page-body">
        {wish?.error && <p className="sl-hint warn" role="alert">{wish.error}</p>}
        {has && fresh.length > 0 && !wish && (
          <div className="pg-say">
            <span>{fresh.length === 1 ? `“${bare(fresh[0].title)}” isn’t in it yet.` : `${fresh.length} documents aren’t in it yet.`} Only {fresh.length === 1 ? 'this one is' : 'these are'} read, the rest stays as it is.</span>
            <button className="btn small" onClick={() => (update((d) => askWhole(d, p.id, what, { ...(p.compare ? { cols: p.compare.cols } : {}) })), queued())}>
              Add {fresh.length === 1 ? 'it' : 'them'}
            </button>
          </div>
        )}
        {what === 'compare' && p.compare && <Compare p={p} c={p.compare} />}
        {what === 'map' && p.map && <TopicMap p={p} />}
        {!has && <p className="hm-none">{makeOf(what).desc}. Nothing is written yet.</p>}
      </div>
      {ask && <AskWindow p={p} what={what} onClose={() => setAsk(false)} />}
    </div>
  );
}

function Compare({ p, c }: { p: Project; c: ProjectCompare }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [sort, setSort] = useState('');
  const title = (id: string) => bare(data.items.find((i) => i.id === id)?.title ?? '');
  const rows = c.rows.filter((r) => data.items.some((i) => i.id === r.itemId));
  const sorted = sort ? [...rows].sort((a, b) => (sort === '#' ? title(a.itemId).localeCompare(title(b.itemId), undefined, { numeric: true }) : (a.cells[sort]?.text ?? '￿').localeCompare(b.cells[sort]?.text ?? '￿', undefined, { numeric: true }))) : rows;
  const set = (itemId: string, col: string, text: string) =>
    update((d) => patchProject(d, p.id, (q) => ({ compare: { ...q.compare!, rows: q.compare!.rows.map((r) => (r.itemId === itemId ? { ...r, cells: { ...r.cells, [col]: { ...r.cells[col], text } } } : r)) } })));
  return (
    <>
      <div className="pw-table">
        <table>
          <thead>
            <tr>
              {[{ id: '#', name: 'Document' }, ...c.cols].map((x) => (
                <th key={x.id} aria-sort={sort === x.id ? 'ascending' : undefined}>
                  <button onClick={() => setSort(sort === x.id ? '' : x.id)} title="Sort by it">{x.name}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.itemId}>
                <th scope="row">
                  <button className="pw-open" onClick={() => nav.openItem(r.itemId)}>{title(r.itemId)}</button>
                </th>
                {c.cols.map((x) => {
                  const v = r.cells[x.id];
                  return (
                    <td key={x.id}>
                      <Cell text={v?.text ?? ''} label={`${x.name}, ${title(r.itemId)}`} onChange={(text) => set(r.itemId, x.id, text)} />
                      {v?.page && (
                        <button className="pw-page" onClick={() => nav.openItem(r.itemId, `p${v.page}`)} title={`Open page ${v.page}`}>
                          p. {v.page}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pw-two">
        {([['They agree', c.agree], ['They contradict each other', c.differ]] as const).map(([name, text]) => text && (
          <section key={name}>
            <h2>{name}</h2>
            {text.split(/\n+/).map((l, i) => <p key={i}>{l.replace(/^[-*]\s*/, '')}</p>)}
          </section>
        ))}
      </div>
    </>
  );
}
/** a click changes the words, leaving the field saves them */
function Cell({ text, label, onChange }: { text: string; label: string; onChange: (t: string) => void }) {
  const [v, setV] = useState<string | null>(null);
  if (v === null)
    return (
      <button className={`pw-cell ${text ? '' : 'muted'}`} aria-label={`${label}: ${text || 'not stated'}. Change`} onClick={() => setV(text)}>
        {text || 'not stated'}
      </button>
    );
  const done = () => (v.trim() !== text && onChange(v.trim()), setV(null));
  return <textarea autoFocus aria-label={label} value={v} rows={4} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => (e.key === 'Escape' ? setV(null) : e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), done()))} />;
}

/** topics as circles: the more documents, the larger; a dashed one is in no document */
function TopicMap({ p }: { p: Project }) {
  const { data } = useStore();
  const nav = useNav();
  const m = p.map!;
  const spots = useMemo(() => new Map(layoutMap(m).map((s) => [s.id, s])), [m]);
  // only as much of the paper as the topics use, so that they are as large as they can be
  const view = useMemo(() => {
    const all = [...spots.values()];
    if (!all.length) return `0 0 ${MAP_W} ${MAP_H}`;
    const [x0, y0] = [Math.min(...all.map((s) => s.x - s.r)) - 12, Math.min(...all.map((s) => s.y - s.r)) - 12];
    const [w, h] = [Math.max(...all.map((s) => s.x + s.r)) + 12 - x0, Math.max(...all.map((s) => s.y + s.r)) + 12 - y0];
    return `${x0} ${y0} ${w} ${h}`;
  }, [spots]);
  const [on, setOn] = useState(m.topics.find((t) => t.main)?.id ?? m.topics[0]?.id);
  const t = m.topics.find((x) => x.id === on);
  const near = new Set(m.links.flatMap((l) => (l.a === on ? [l.b] : l.b === on ? [l.a] : [])));
  const name = (id: string) => m.topics.find((x) => x.id === id)?.name ?? '';
  const files = [...new Map((t?.items ?? []).map((x) => [`${x.itemId}${x.page ?? ''}`, x])).values()].filter((x) => data.items.some((i) => i.id === x.itemId));
  return (
    <div className="pw-map">
      <svg viewBox={view} role="group" aria-label="Topic map" style={{ '--pc': p.color } as CSSProperties}>
        {m.links.map((l, i) => {
          const [a, b] = [spots.get(l.a), spots.get(l.b)];
          if (!a || !b) return null;
          const live = l.a === on || l.b === on;
          return (
            <g key={i} className={live ? 'on' : ''}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            </g>
          );
        })}
        {m.links.map((l, i) => {
          const [a, b] = [spots.get(l.a), spots.get(l.b)];
          if (!a || !b || !l.label || (l.a !== on && l.b !== on)) return null;
          // in the middle of the part of the line that is seen
          const far = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const k = (a.r + (far - a.r - b.r) / 2) / far;
          // only where it has room, the list beside it has them all
          if (l.label.length * 7.5 > far - a.r - b.r) return null;
          return <g key={`l${i}`} className="on"><text x={a.x + (b.x - a.x) * k} y={a.y + (b.y - a.y) * k} dominantBaseline="central">{l.label}</text></g>;
        })}
        {m.topics.map((x) => {
          const s = spots.get(x.id)!;
          const lines = wrap(x.name, x.main ? 15 : 12);
          return (
            <g key={x.id} role="button" tabIndex={0} aria-pressed={x.id === on} aria-label={x.name} className={`tp ${x.main ? 'main' : ''} ${x.id === on ? 'sel' : near.has(x.id) ? 'near' : ''} ${x.items.length ? '' : 'none'}`} onClick={() => setOn(x.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOn(x.id))}>
              <circle cx={s.x} cy={s.y} r={s.r} />
              {lines.map((w, i) => <text key={i} x={s.x} y={s.y + (i - (lines.length - 1) / 2) * (x.main ? 19 : 16)} dominantBaseline="central">{w}</text>)}
            </g>
          );
        })}
      </svg>
      {t && (
        <aside>
          <h2>{t.name}</h2>
          <p>{t.text}</p>
          <h3>{files.length ? 'In' : 'In none of your documents'}</h3>
          {files.map((x, i) => (
            <button key={i} className="pw-line" onClick={() => nav.openItem(x.itemId, x.page ? `p${x.page}` : undefined)}>
              <span>
                <b>{bare(data.items.find((y) => y.id === x.itemId)!.title)}</b>
                {x.page && <span>Page {x.page}</span>}
              </span>
            </button>
          ))}
          {near.size > 0 && <h3>Related to</h3>}
          {m.links.filter((l) => l.a === on || l.b === on).map((l, i) => {
            const other = l.a === on ? l.b : l.a;
            return (
              <button key={i} className="pw-line" onClick={() => setOn(other)}>
                <span>
                  <b>{name(other)}</b>
                  {l.label && <span>{l.label}</span>}
                </span>
              </button>
            );
          })}
        </aside>
      )}
    </div>
  );
}
function wrap(name: string, max: number): string[] {
  const out: string[] = [];
  for (const w of name.split(/\s+/)) {
    const last = out[out.length - 1];
    if (last !== undefined && (last + ' ' + w).length <= max) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out.length > 3 ? [...out.slice(0, 2), `${out[2]}…`] : out;
}
