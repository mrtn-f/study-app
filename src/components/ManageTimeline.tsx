/*
 * "Manage project" as a timeline (ArrangeFiles.tsx): every appointment by its day, the picked one open beside it with its files.
 * It can be moved to another day, cancelled or deleted; files are dragged onto another day, or clicked to choose where they go,
 * and new ones come from "Not sorted" or the computer. Changing a day here doesn't change MyCalendar (lib/projects.ts onDay).
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { Dataset, DocRole, Item, Project, ProjectSession } from '../types';
import { bringBack, everySecondWeek, inOrder, OLD_EXAMS, onDay, otherWeeks, patchSession, sessionStates, UNSORTED, weekdayName, type Bucket, type SessionState } from '../lib/projects';
import { todayKey } from '../lib/ids';
import { itemIcon, Icon } from './Icon';
import { ContextMenu, type MenuItem } from './FolderPicker';
import { confirmDialog } from './Confirm';
import { askRemove } from './ProjectViews';
import { pickFiles } from '../lib/pickFiles';

export const MANAGE_VIEW = 'project.manage';
type Fn = (d: Dataset) => Dataset;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const month = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

interface Props {
  d: Dataset;
  p: Project;
  none: Item[];
  buckets: Bucket[];
  change: (fn: Fn) => void;
  move: (item: string, to: string) => void;
  /** makes an element a place to drop a file on */
  zone: (to: string, role?: DocRole) => object;
  chip: (i: Item, tag?: boolean) => ReactNode;
  /** the categories a file can have in this appointment */
  roles?: (s: ProjectSession) => { id: DocRole; name: string }[];
  over: string;
  onFiles?: (f: File[], to: string) => Promise<void>;
  busy: boolean;
  onSort: () => void;
  /** setup: only the dates, the files come later */
  datesOnly?: boolean;
  /** only these appointments (what was just imported) */
  only?: string[];
}

export function ManageTimeline({ d, p, none, buckets, change, move, zone, chip, roles, over, onFiles, busy, onSort, datesOnly, only }: Props) {
  const states = useMemo(() => new Map(sessionStates(d, p).map((x) => [x.s.id, x])), [d, p]);
  const dated = useMemo(() => inOrder([...states.values()].filter((x) => x.s.date && (!only || only.includes(x.s.id))).map((x) => x.s)).map((s) => states.get(s.id)!), [states, only]);
  const days = new Set(dated.map((x) => x.s.id));
  const today = todayKey();
  const next = dated.find((x) => x.s.date! >= today) ?? dated[dated.length - 1];
  const [picked, setAt] = useState(next?.s.id ?? UNSORTED);
  // deleted in the meantime: the next appointment
  const at = picked === UNSORTED || states.has(picked) || buckets.some((b) => b.id === picked) ? picked : (next?.s.id ?? UNSORTED);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // opens at the next appointment
    const el = list.current;
    const on = el?.querySelector<HTMLElement>('.on');
    if (el && on) el.scrollTop = on.offsetTop - el.clientHeight / 3;
  }, []);
  const x = states.get(at);
  const day = x?.s.date;
  const last = useRef(day && `${at}${day}`);
  useEffect(() => {
    // moved to another day: it stays in sight
    const el = list.current;
    const on = el?.querySelector<HTMLElement>('.on');
    const was = last.current;
    last.current = day && `${at}${day}`;
    if (el && on && day && was?.startsWith(at) && was !== last.current) el.scrollTo({ top: on.offsetTop - el.clientHeight / 2, behavior: 'smooth' });
  }, [at, day]);
  const rest = buckets.filter((b) => !days.has(b.id) && b.id !== OLD_EXAMS);
  const exams = buckets.find((b) => b.id === OLD_EXAMS);
  const place = at === UNSORTED ? { title: 'Not sorted', docs: none } : buckets.find((b) => b.id === at);
  const gone = p.sessions.filter((s) => s.gone && (!only || only.includes(s.id))).length;
  const slots = (x && roles?.(x.s)) || [];
  const plain = (x?.docs ?? place?.docs ?? []).filter((i) => !slots.some((r) => r.id === x?.s.as?.[i.id]));
  const cancel = (y: SessionState) => change((q) => patchSession(q, p.id, y.s.id, { off: y.s.off ? undefined : true }));
  const remove = (y: SessionState) => void askRemove({ name: y.name, s: y.s, files: y.docs.length }, change, p.id);
  // a weekly series can be thinned out to every second week
  const between = x?.s.date ? otherWeeks(p, x.s) : [];
  const thin = async () => {
    const n = between.length;
    const files = between.some((s) => s.itemIds?.length);
    const ok = await confirmDialog({ title: `Delete the ${plural(n, 'date')} in between?`, body: `${x!.name} on ${weekdayName(x!.s.date!)} and every second week from there stay${n === 1 ? 's' : ''}.${files ? ' Files with a number go to the date that has it then, the others to “Not sorted”.' : ''}`, ok: 'Delete', danger: true });
    if (ok) change((q) => everySecondWeek(q, p.id, x!.s.id));
  };
  const onMenu = (e: MouseEvent, y: SessionState) => {
    e.preventDefault();
    setAt(y.s.id);
    setMenu({ x: e.clientX, y: e.clientY, items: [
      { label: y.s.off ? 'It takes place' : 'Cancelled', icon: y.s.off ? 'check' : 'x', run: () => cancel(y) },
      { label: 'Delete', icon: 'trash', danger: true, run: () => remove(y) },
    ] });
  };
  const fixed = (id: string, title: string, docs: Item[]) => (
    <button key={id} type="button" className={`mt-row plain ${at === id ? 'on' : ''} ${over === id ? 'over' : ''}`} aria-current={at === id || undefined} onClick={() => setAt(id)} {...zone(id)}>
      <b>{title}</b>
      <span>{docs.length ? plural(docs.length, 'file') : ''}</span>
    </button>
  );
  return (
    <div className="mt">
      <div className="mt-list" ref={list}>
        {!datesOnly && fixed(UNSORTED, 'Not sorted', none)}
        {!datesOnly && exams && fixed(exams.id, exams.title, exams.docs)}
        {dated.map((y, i) => (
          <div key={y.s.id}>
            {(!i || month(dated[i - 1].s.date!) !== month(y.s.date!)) && <h3>{month(y.s.date!)}</h3>}
            <button type="button" className={`mt-row ${y.look} ${at === y.s.id ? 'on' : ''} ${over === y.s.id ? 'over' : ''} ${y === next ? 'next' : ''}`} aria-current={at === y.s.id || undefined} onClick={() => setAt(y.s.id)} onContextMenu={(e) => onMenu(e, y)} {...zone(y.s.id)}>
              <time dateTime={y.s.date}>{weekdayName(y.s.date!)}</time>
              <i className={`tm-dot ${y.look} ${y.s.kind === 'exercise' ? 'ex' : ''}`} aria-hidden="true" />
              <b>{y.name}</b>
              <span>{y.s.off ? 'cancelled' : ''}{y.s.off && y.docs.length ? ', ' : ''}{y.docs.length ? plural(y.docs.length, 'file') : ''}</span>
            </button>
          </div>
        ))}
        {!datesOnly && rest.length > 0 && <h3>Without a day</h3>}
        {!datesOnly && rest.map((b) => fixed(b.id, [b.title, b.topic].filter(Boolean).join(': '), b.docs))}
        {gone > 0 && (
          <button type="button" className="btn ghost small mt-back" onClick={() => change((q) => bringBack(q, p.id, Date.now(), only))}>
            Bring back {plural(gone, 'deleted appointment')}
          </button>
        )}
      </div>
      <section className={`mt-pane ${over === at ? 'over' : ''}`} aria-label={x?.name ?? place?.title} {...zone(at)}>
        {x ? (
          <>
            <h3>{x.name}</h3>
            {x.sub && <p className="muted">{x.sub}</p>}
            <Day key={`${x.s.id}${x.s.date}${x.s.time}`} x={x} onSave={(date, time) => change((q) => patchSession(q, p.id, x.s.id, onDay(x.s, date, time)))} />
          </>
        ) : (
          <h3>{place?.title ?? 'Nothing picked'}</h3>
        )}
        {!datesOnly && <p className="sl-k">Files</p>}
        {!datesOnly && <div className="ar-files">{plain.length ? plain.map((i) => chip(i, false)) : <span className="ar-none">{x?.docs.length ? 'All of them have a category.' : 'No files yet. Drop one here.'}</span>}</div>}
        {!datesOnly && x && slots.length > 0 && (x.docs.length > 0 || none.length > 0) && (
          <div className="mt-slots">
            {slots.map((r) => {
              const mine = x.docs.filter((i) => x.s.as?.[i.id] === r.id);
              return (
                <div key={r.id} className={over === `${at}|${r.id}` ? 'over' : ''} {...zone(at, r.id)}>
                  <b>{r.name}</b>
                  <div className="ar-files">{mine.length ? mine.map((i) => chip(i, false)) : <span className="ar-none">Drop a file here</span>}</div>
                </div>
              );
            })}
          </div>
        )}
        {!datesOnly && at !== UNSORTED && none.length > 0 && (
          <>
            <p className="sl-k">Add from “Not sorted”</p>
            <div className="ar-files mt-add">
              {none.map((i) => (
                <button key={i.id} type="button" className="ar-file" title={`Add ${i.title} here`} onClick={() => move(i.id, at)}>
                  <Icon name={itemIcon(i.kind)} size={15} />
                  <span>{i.title.replace(/\.(pdf|md|txt)$/i, '')}</span>
                  <Icon name="plus" size={14} />
                </button>
              ))}
            </div>
          </>
        )}
        <div className="mt-acts">
          {onFiles && !at.startsWith('#g:') && at !== '#own' && (
            <button type="button" className="btn" disabled={busy} onClick={() => void pickFiles('').then((f) => (f.length ? onFiles(f, at) : undefined))}>
              <Icon name="upload" size={15} /> {busy ? 'Adding …' : 'Import files here'}
            </button>
          )}
          {at === UNSORTED && (
            <button type="button" className="btn" onClick={onSort}>
              Sort by name
            </button>
          )}
          {x && (
            <>
              <button type="button" className="btn" onClick={() => cancel(x)}>
                <Icon name={x.s.off ? 'check' : 'x'} size={15} /> {x.s.off ? 'It takes place' : 'Cancel it'}
              </button>
              <button type="button" className="btn" onClick={() => remove(x)}>
                <Icon name="trash" size={15} /> Delete
              </button>
              {between.length > 0 && (
                <button type="button" className="btn" onClick={() => void thin()}>
                  <Icon name="calendar" size={15} /> Only every second week
                </button>
              )}
            </>
          )}
        </div>
      </section>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** its day and time, moved with a button so a half-typed date changes nothing */
function Day({ x, onSave }: { x: SessionState; onSave: (date: string, time: string) => void }) {
  const [date, setDate] = useState(x.s.date ?? '');
  const [time, setTime] = useState(x.s.time ?? '');
  const other = date !== (x.s.date ?? '') || time !== (x.s.time ?? '');
  const was = x.s.moved;
  return (
    <form className="mt-day" onSubmit={(e) => (e.preventDefault(), date && other && onSave(date, time))}>
      <input type="date" aria-label="Day" value={date} onChange={(e) => setDate(e.target.value)} />
      <input type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
      {other && (
        <button className="btn primary" disabled={!date}>
          Move
        </button>
      )}
      {!other && was?.date && (
        <button type="button" className="btn ghost" onClick={() => onSave(was.date!, was.time ?? '')}>
          Back to {weekdayName(was.date)}
        </button>
      )}
      {x.s.course && <small>{was ? `${weekdayName(was.date!)}${was.time ? `, ${was.time}` : ''} in MyCalendar.` : 'Moving it here leaves MyCalendar as it is.'}</small>}
    </form>
  );
}
