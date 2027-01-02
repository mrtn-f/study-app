/*
 * The two looks of a project's page (pages/Project.tsx) where there is room: the list of its parts with the picked one open
 * beside it (SessionList, SessionPane), and the lectures as a path with the picked one below (ProjectPath). Pure parts:
 * lib/projectList.ts. Styles: projects.css, prefix pz-.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';
import type { Dataset, Project, ProjectSession } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { LectureParts, LectureSteps } from '../pages/Lecture';
import { openProjectFiles } from '../lib/projectBus';
import { bringFiles } from '../lib/projectFiles';
import { currentSession, snake } from '../lib/projectList';
import { dayName, patchSession, projectOf, removeSession, setSessionDone, setTaskDone, weekdayName, type ProjectState, type SessionState } from '../lib/projects';
import { typeOf, wordsOf } from '../lib/projectTypes';
import { lectureOf } from '../lib/lectures';
import { confirmDialog } from './Confirm';
import type { MenuItem } from './FolderPicker';
import { Icon } from './Icon';
import { hours, whenDue } from './ProjectSteps';
import { DropZone } from './ProjectWizard';
import { toast } from './Toast';
import '../styles/projectSetup.css';

/** the first line of the list: today's plan, the goal, points and the texts over everything */
export const OVERVIEW = 'overview';
const num = (n: number) => Number(n.toFixed(2)).toString();
type OnMenu = (e: MouseEvent, items: MenuItem[]) => void;

/** how wide an element is, known before it is painted */
export function useBoxWidth(): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const s = getComputedStyle(el);
      setW(Math.round(el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)));
    };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}

/** the usual look, or the one that draws it */
export function ViewSwitch({ label, value, names, onPick }: { label: string; value: boolean; names: [string, string]; onPick: (graph: boolean) => void }) {
  return (
    <div className="seg-pick pz-switch" role="radiogroup" aria-label={label}>
      {names.map((n, i) => (
        <button key={n} role="radio" aria-checked={value === !!i} className={value === !!i ? 'on' : ''} onClick={() => onPick(!!i)}>
          {n}
        </button>
      ))}
    </div>
  );
}

/** deleting a part asks first; `run` = how it is stored */
export async function askRemove(x: { name: string; s: ProjectSession; files: number }, run: (fn: (d: Dataset) => Dataset) => void, id: string) {
  const body = [x.files ? 'Its files go to “Not sorted” and stay in the Library.' : '', x.s.course ? 'MyCalendar keeps the appointment.' : ''].filter(Boolean).join(' ');
  if (await confirmDialog({ title: `Delete ${x.name}?`, body: body || undefined, ok: 'Delete', danger: true })) run((d) => removeSession(d, id, projectOf(d, id)!.sessions.find((y) => y.id === x.s.id)!));
}
/** what can be done with one lecture or exercise: its ⋯ button, and a right click wherever it is listed */
export function useSessionMenu(p: Project): (x: SessionState, onEdit: () => void, onPoints: () => void) => MenuItem[] {
  const { update } = useStore();
  const nav = useNav();
  return (x, onEdit, onPoints) => {
  const s = x.s;
  return [
    { label: s.kind === 'exercise' && typeOf(p).id === 'course' ? 'Add the sheet' : 'Add documents', icon: 'upload', run: () => openProjectFiles(p.id, s.id) },
    ...x.docs.map((i) => ({ label: `Open ${i.title.replace(/\.(pdf|md)$/i, '')}`, icon: 'file', run: () => nav.openItem(i.id) })),
    ...(s.kind === 'exercise' ? [{ label: s.points ? 'Change the points' : 'Enter points', icon: 'chart', run: onPoints }] : []),
    { label: 'Edit, dates and tasks', icon: 'edit', run: onEdit },
    { label: x.look === 'off' ? 'It takes place' : 'Cancelled', icon: x.look === 'off' ? 'check' : 'x', run: () => update((d) => patchSession(d, p.id, s.id, { off: x.look === 'off' ? undefined : true })) },
    { label: 'Delete', icon: 'trash', danger: true, run: () => void askRemove({ name: x.name, s, files: x.docs.length }, update, p.id) },
  ];
  };
}

/** its own tasks, to tick */
export function Tasks({ p, x }: { p: Project; x: SessionState }) {
  const { update } = useStore();
  const s = x.s;
  if (x.look === 'off') return null;
  return (
    <>
      {s.tasks?.map((t) => (
        <div key={t.id} className={`pg-task ${t.done || s.done ? 'done' : ''}`}>
          <button className="pg-tick ex" role="checkbox" aria-checked={!!(t.done ?? s.done)} disabled={!!s.done} aria-label={t.title} onClick={() => update((d) => setTaskDone(d, p.id, projectOf(d, p.id)!.sessions.find((y) => y.id === s.id)!, t.id, !t.done))}>
            {!!(t.done ?? s.done) && <Icon name="check" size={12} stroke={3} />}
          </button>
          <span>
            {t.title}
            {t.due && !t.done && <span className="muted">, due {whenDue(t.due)}</span>}
          </span>
        </div>
      ))}
    </>
  );
}

const STATE = { done: 'done', open: 'still open', empty: 'nothing added', soon: 'to come', off: 'cancelled' } as const;

/** every part in one short line; the picked one is open beside it */
export function SessionList({ p, parts, at, minutes, onPick, add, onMenu }: { p: Project; parts: { name: string; rows: SessionState[] }[]; at: string; minutes: number; onPick: (id: string) => void; add: ReactNode; /** right click on a part */ onMenu: (e: MouseEvent, x: SessionState) => void }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    // the one that is open is in sight, without moving the page
    const el = box.current;
    const on = el?.querySelector<HTMLElement>('.on');
    if (el && on && on.offsetTop + on.offsetHeight > el.clientHeight) el.scrollTop = on.offsetTop - el.clientHeight / 2;
  }, []);
  const t = typeOf(p);
  const single = parts.length === 1;
  return (
    <nav className="pz-list" ref={box} aria-label={`Parts of ${p.title}`}>
      <button className={`pz-it ${at === OVERVIEW ? 'on' : ''}`} aria-current={at === OVERVIEW || undefined} onClick={() => onPick(OVERVIEW)}>
        <Icon name="columns" size={15} />
        <b>Overview</b>
        {minutes > 0 && <span>{hours(minutes)} today</span>}
      </button>
      {parts.map((g) => (
        <section key={g.name} aria-label={g.name}>
          {!single && <h2>{g.name}</h2>}
          {g.rows.map((x) => {
            const short = x.no !== undefined && x.topic && p.naming !== 'plain';
            const empty = !x.docs.length && x.look === 'open' && x.s.kind === 'lecture';
            return (
              <button key={x.s.id} className={`pz-it ${x.look} ${at === x.s.id ? 'on' : ''}`} aria-current={at === x.s.id || undefined} title={x.name} onClick={() => onPick(x.s.id)} onContextMenu={(e) => onMenu(e, x)}>
                <i className={`tm-dot ${x.look} ${x.s.kind === 'exercise' ? 'ex' : ''}`} role="img" aria-label={x.look === 'done' ? t.done : STATE[x.look]} />
                {short && <em>{x.no}</em>}
                <b>{short ? x.topic : x.name}</b>
                <span>{x.look === 'off' ? 'cancelled' : empty ? 'empty' : x.look === 'soon' && x.s.date ? dayName(x.s.date) : ''}</span>
              </button>
            );
          })}
        </section>
      ))}
      {!parts.length && <p className="hm-none">Nothing here yet. Use “{t.addDocs}”, or give it dates.</p>}
      {add}
    </nav>
  );
}

/** day, hand-in day, points */
const about = (x: SessionState) =>
  [x.sub, x.s.date && `${weekdayName(x.s.date)}${x.s.time ? `, ${x.s.time}` : ''}`, x.s.due && !x.done && `due ${whenDue(x.s.due)}`, x.look === 'off' && 'cancelled', x.s.points && `${num(x.s.points.got)} of ${num(x.s.points.of)} points`].filter(Boolean).join(', ');

/** one lecture or exercise, open beside the list: what its own page shows; without documents it asks for them */
export function SessionPane({ p, x, onMenu, onEdit, onPoints }: { p: Project; x: SessionState; onMenu: OnMenu; onEdit: () => void; onPoints: () => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const items = useSessionMenu(p)(x, onEdit, onPoints);
  const s = x.s;
  const l = x.docs.length ? lectureOf(data, x.docs[0].id) : undefined;
  const back = { page: 'project' as const, id: p.id };
  // what it needs is all done by itself, then there is nothing to tick
  const auto = x.done && !s.done;
  return (
    <section className="pz-pane" aria-label={x.name}>
      <header className="pz-head">
        <div>
          <h2>{x.name}</h2>
          <p>{about(x)}</p>
        </div>
        <div className="lib-acts">
          {s.kind === 'exercise' && (
            <button className="btn" onClick={onPoints}>
              {s.points ? 'Change points' : 'Enter points'}
            </button>
          )}
          {!auto && x.look !== 'off' && (
            <button className="btn" aria-pressed={x.done} onClick={() => update((d) => setSessionDone(d, p.id, s, !x.done))}>
              <Icon name={x.done ? 'undo' : 'check'} size={15} /> {x.done ? 'Not done yet' : 'Mark as done'}
            </button>
          )}
          <button className="btn icon" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${x.name}`} title="Add documents, edit, cancel, remove" onClick={(e) => onMenu(e, [...(l ? [{ label: 'Open on its own page', icon: 'expand', run: () => nav.openStudy('lecture', l.id) }] : []), ...items])}>
            <Icon name="more" size={17} stroke={3.4} />
          </button>
        </div>
      </header>
      {l ? (
        <div className="xp-body">
          <LectureParts l={l} back={back} />
          <aside className="xp-side">
            <LectureSteps l={l} back={back} />
          </aside>
        </div>
      ) : (
        <NoDocs p={p} x={x} />
      )}
    </section>
  );
}

function NoDocs({ p, x }: { p: Project; x: SessionState }) {
  const { update } = useStore();
  const t = typeOf(p);
  const [busy, setBusy] = useState(false);
  const what = x.s.kind === 'exercise' && t.id === 'course' ? 'Add the sheet' : t.addDocs;
  const bring = (files: File[]) => {
    setBusy(true);
    bringFiles(update, p, files, () => x.s.id)
      .catch((e: Error) => toast(`Could not add every file: ${e.message}`))
      .finally(() => setBusy(false));
  };
  return (
    <div className="pz-none">
      {x.look !== 'off' && <DropZone title={busy ? 'Adding …' : what} text={`Drop files here or click to choose them. They go to ${x.name}.`} busy={busy} onFiles={bring} />}
      <Tasks p={p} x={x} />
    </div>
  );
}

const ROW = 148;
/** the lectures as a path, the picked one and the rest of the project below */
export function ProjectPath({ p, st, at, onPick, plan, side, whole, onMenu, onEdit, onPoints }: { p: Project; st: ProjectState; at?: string; onPick: (id: string) => void; plan: ReactNode; side: ReactNode; whole: ReactNode; onMenu: OnMenu; onEdit: (s: ProjectSession) => void; onPoints: (s: ProjectSession) => void }) {
  const { data } = useStore();
  const nav = useNav();
  const [box, w] = useBoxWidth();
  const t = typeOf(p);
  const all = st.sessions.filter((x) => x.s.kind === 'lecture' && x.look !== 'off');
  const now = currentSession(all);
  const here = all.find((x) => x.s.id === at) ?? now;
  const narrow = w < 620;
  const cols = Math.max(w < 300 ? 2 : 3, Math.min(all.length, Math.floor((w - 60) / (narrow ? 104 : 150))));
  const rows = Math.ceil(all.length / cols);
  // one row needs no room for turns
  const pad = rows < 2 ? 0 : narrow ? 14 : 42;
  const top = 42;
  const { at: spots, line } = snake(all.length, cols, w, ROW, pad, top);
  // walked as far as everything before it is done
  const walked = all.findIndex((x) => !x.done);
  const col = (w - 2 * pad) / cols;
  const l = here?.docs.length ? lectureOf(data, here.docs[0].id) : undefined;
  const sheets = st.sessions.filter((x) => x.s.kind === 'exercise' && x.look !== 'off');
  const open = sheets.filter((x) => !x.done);
  const word = wordsOf(t, 'exercise');
  const menuOf = useSessionMenu(p);
  return (
    <>
      <div className="pz-path" ref={box} style={{ height: top + (rows - 1) * ROW + 106 }}>
        {w > 0 && (
          <>
            <svg width={w} height={top + (rows - 1) * ROW + 20} aria-hidden="true">
              <path d={line(all.length - 1)} />
              {walked !== 0 && <path className="gone" d={line(walked < 0 ? all.length - 1 : walked)} />}
            </svg>
            {all.map((x, i) => {
              const short = x.no !== undefined && x.topic && p.naming !== 'plain';
              const text = short ? x.topic : x.no !== undefined && !t.single && !x.s.title ? (x.look === 'soon' && x.s.date ? dayName(x.s.date) : !x.docs.length ? 'Empty' : '') : x.name;
              return (
                <button key={x.s.id} className={`pz-stop ${x.look} ${x === here ? 'on' : ''}`} style={{ left: spots[i].x, top: spots[i].y, width: col - (narrow ? 2 : 12), '--n': i } as CSSProperties} aria-current={x === here || undefined} aria-label={`${x.name}, ${x.look === 'done' ? t.done : STATE[x.look]}`} title={x.name} onClick={() => onPick(x.s.id)} onContextMenu={(e) => onMenu(e, menuOf(x, () => onEdit(x.s), () => onPoints(x.s)))}>
                  <i>{x.no ?? i + 1}</i>
                  <b>{text}</b>
                </button>
              );
            })}
          </>
        )}
      </div>
      <div className="pz-low">
        <div>
          {here && l ? (
            <LectureSteps l={l} back={{ page: 'project', id: p.id }} title={here === now && here.look === 'open' ? `You are at ${here.name}` : here.name}>
              <button className="btn primary" onClick={() => nav.openStudy('lecture', l.id)}>
                Open
              </button>
            </LectureSteps>
          ) : (
            here && (
              <section className="pz-pane">
                <header className="pz-head">
                  <div>
                    <h2>{here.name}</h2>
                    <p>{about(here)}</p>
                  </div>
                  <StopMenu p={p} x={here} onMenu={onMenu} onEdit={onEdit} onPoints={onPoints} />
                </header>
                <NoDocs key={here.s.id} p={p} x={here} />
              </section>
            )
          )}
          {plan}
        </div>
        <div className="pz-side">
          {side}
          {sheets.length > 0 && (
            <section className="pw-side" aria-label={word.many}>
              <h2>{open.length ? `${open.length === 1 ? word.one : word.many} to do` : `${word.many} done`}</h2>
              {(open.length ? open.slice(0, 3) : sheets.slice(-1)).map((x) => (
                <Sheet key={x.s.id} p={p} x={x} onMenu={onMenu} onEdit={onEdit} onPoints={onPoints} />
              ))}
              {open.length > 3 && <p className="muted">{open.length - 3} more to come</p>}
            </section>
          )}
          {whole}
        </div>
      </div>
    </>
  );
}

type RowProps = { p: Project; x: SessionState; onMenu: OnMenu; onEdit: (s: ProjectSession) => void; onPoints: (s: ProjectSession) => void };
function StopMenu({ p, x, onMenu, onEdit, onPoints }: RowProps) {
  const items = useSessionMenu(p)(x, () => onEdit(x.s), () => onPoints(x.s));
  return (
    <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${x.name}`} onClick={(e) => onMenu(e, items)}>
      <Icon name="more" size={17} stroke={3} />
    </button>
  );
}
function Sheet(r: RowProps) {
  const { update } = useStore();
  const nav = useNav();
  const { p, x } = r;
  const items = useSessionMenu(p)(x, () => r.onEdit(x.s), () => r.onPoints(x.s));
  return (
    <div className="pz-sheet" onContextMenu={(e) => r.onMenu(e, items)}>
      <button className="pg-tick ex" role="checkbox" aria-checked={x.done} disabled={x.done && !x.s.done} aria-label={`${x.name} done`} onClick={() => update((d) => setSessionDone(d, p.id, x.s, !x.done))}>
        {x.done && <Icon name="check" size={14} stroke={3} />}
      </button>
      <button className="pg-go" onClick={() => (x.docs.length ? nav.openItem(x.docs[0].id) : openProjectFiles(p.id, x.s.id))}>
        <b>{x.name}</b>
        <span>{about(x)}</span>
      </button>
      <StopMenu {...r} />
    </div>
  );
}
