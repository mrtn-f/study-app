/*
 * One study project (lib/projects.ts, nav page 'project'): its lectures and exercises in order, with what is done, what
 * Claude is writing and what is missing; beside it today's plan or the week. Belongs to Home. Its slides: ProjectWizard.
 */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Project, ProjectSession } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { confirmDialog } from '../components/Confirm';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { Icon } from '../components/Icon';
import { PlanCard, whenDue } from '../components/ProjectSteps';
import { useOpenSession } from '../components/Term';
import { openWriter } from '../components/Writer';
import { toast } from '../components/Toast';
import { openCatchUp, openProjectFiles, openProjectWizard } from '../lib/projectBus';
import { askForAll, docsOf, examOf, patchProject, patchSession, projectOf, projectState, removeProject, removeSession, setSessionDone, setTaskDone, standing, stopWriting, tryAgain, unasked, weekdayName, type SessionState } from '../lib/projects';
import { daysUntil } from '../lib/examPlan';
import { revealInNavigator } from '../lib/explorer';
import { uid } from '../lib/ids';
import { writable } from '../lib/writer';
import { NATIVE } from '../native/platform';
import '../styles/exam.css';
import '../styles/projects.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function ProjectPage() {
  const { data } = useStore();
  const nav = useNav();
  const p = projectOf(data, nav.studyId) ?? data.projects?.[0];
  if (!p)
    return (
      <div className="page xp">
        <div className="page-body xp-empty">
          <p>There is no study project yet.</p>
          <button className="btn primary" onClick={() => openProjectWizard()}>
            New project
          </button>
        </div>
      </div>
    );
  return <View key={p.id} p={p} />;
}

function View({ p }: { p: Project }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [edit, setEdit] = useState<ProjectSession | null>(null);
  const st = useMemo(() => projectState(data, p, now), [data, p, now]);
  const exam = examOf(data, p, now);
  const missing = unasked(data, p);
  const failed = st.sessions.flatMap((x) => x.wishes.filter((w) => w.error));
  const drop = (e: MouseEvent, items: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu ? null : { x: r.left, y: r.bottom + 6, items });
  };
  const writeRest = () => {
    const n = askForAll(data, p.id).n;
    update((d) => askForAll(d, p.id).data);
    toast(NATIVE ? `Your Mac writes ${plural(n, 'text')} as soon as MyStudy is open there` : `Claude writes ${plural(n, 'text')}, one after the other`);
  };
  const del = async () => {
    if (!(await confirmDialog({ title: `Delete the project “${p.title}”?`, body: 'Its documents, cards, quizzes and the exam plan stay. Its dates and tasks go.', ok: 'Delete', danger: true }))) return;
    const old = data;
    update((d) => removeProject(d, p.id));
    nav.go('start');
    toast(`Project “${p.title}” deleted`, { label: 'Undo', run: () => update((d) => ({ ...d, projects: [...(d.projects ?? []), old.projects!.find((x) => x.id === p.id)!], exams: d.exams?.map((x) => (old.exams?.find((y) => y.id === x.id)?.projectId === p.id ? { ...x, projectId: p.id } : x)) })) });
  };
  const all = () => p.sessions.filter((s) => s.kind === 'lecture').flatMap((s) => docsOf(data, s)).filter(writable).map((i) => i.id);
  const more: MenuItem[] = [
    { label: 'Edit project', icon: 'edit', run: () => openProjectWizard(p.id) },
    { label: 'What Claude writes', icon: 'sparkle', run: () => openProjectWizard(p.id, 'make') },
    ...(all().length ? [{ label: 'Summary of everything', icon: 'text', run: () => openWriter({ kind: 'summary', itemIds: all() }) }, { label: 'Exercises on everything', icon: 'edit', run: () => openWriter({ kind: 'exercises', itemIds: all() }) }] : []),
    ...(all().length ? [{ label: 'Show in the Library', icon: 'folder', run: () => (nav.go('library'), window.setTimeout(() => revealInNavigator(all()[0], true), 60)) }] : []),
    ...(st.writing ? [{ label: 'Stop writing', icon: 'x', run: () => update((d) => stopWriting(d, p.id)) }] : []),
    { label: p.paused ? 'Go on with it' : 'Pause project', icon: p.paused ? 'play' : 'pause', run: () => update((d) => patchProject(d, p.id, { paused: !p.paused || undefined })) },
    ...(data.projects ?? []).filter((x) => x.id !== p.id).slice(0, 6).map((x) => ({ label: x.title, icon: 'layers', run: () => nav.openStudy('project', x.id) })),
    { label: 'Delete project', icon: 'trash', danger: true, run: () => void del() },
  ];
  const add = () => {
    const s: ProjectSession = { id: uid('se'), kind: 'lecture' };
    setEdit(s);
  };
  const list = (kind: ProjectSession['kind']) => st.sessions.filter((x) => x.s.kind === kind);
  const group = (name: string, rows: SessionState[]) =>
    rows.length > 0 && (
      <section className="pg-list" aria-label={name}>
        <h2>{name}</h2>
        {rows.map((x) => (
          <Row key={x.s.id} p={p} x={x} onMenu={drop} onEdit={() => setEdit(x.s)} />
        ))}
      </section>
    );
  return (
    <div className="page xp pg">
      <header className="page-head xp-head">
        <div>
          <button className="btn small pg-back" onClick={() => nav.back() || nav.go('start')} title="Back to the screen before">
            <Icon name="chevronLeft" size={14} /> Back
          </button>
          <h1>{p.title}</h1>
          <p className="xp-sub">
            {standing(p, st)}
            {st.lectures > 0 && `, ${st.done} of ${plural(st.lectures, 'lecture')} worked through`}
            <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label="More" onClick={(e) => drop(e, more)}>
              <Icon name="more" size={16} />
            </button>
          </p>
        </div>
        <div className="lib-acts">
          <button className="btn" onClick={() => openCatchUp(p.id)}>
            <Icon name="calendar" size={15} /> {p.catchUp ? 'Change the plan' : 'Catch up'}
          </button>
          <button className="btn primary" onClick={() => openProjectFiles(p.id)}>
            <Icon name="upload" size={15} /> Add slides
          </button>
        </div>
      </header>
      <div className="page-body xp-body">
        <div className="xp-main">
          {failed.length > 0 ? (
            <div className="pg-say" role="status">
              <span>
                <b>{plural(failed.length, 'text')} could not be written.</b> {failed[0].error}
              </span>
              <button className="btn small" onClick={() => update((d) => tryAgain(d, p.id))}>
                Try again
              </button>
            </div>
          ) : st.writing > 0 ? (
            <div className="pg-say" role="status">
              <Icon name="sparkle" size={17} className="wr-spin" />
              <span>
                <b>Claude is writing {plural(st.writing, 'text')}</b>
                {NATIVE ? ', on your Mac' : ', one after the other'}
              </span>
            </div>
          ) : (
            missing > 0 && (
              <div className="pg-say">
                <span>{plural(missing, 'text')} could be written for the lectures here.</span>
                <button className="btn small" onClick={writeRest}>
                  Write {missing === 1 ? 'it' : 'them'}
                </button>
              </div>
            )
          )}
          {group('Lectures', list('lecture'))}
          {group('Exercises', list('exercise'))}
          {!st.sessions.length && <p className="hm-none">No lectures yet. Add slides, or give it dates under Edit project.</p>}
          <button className="btn sl-add" onClick={add}>
            <Icon name="plus" size={15} /> Lecture or exercise
          </button>
        </div>
        <aside className="xp-side">
          <PlanCard project={p} now={now} />
          {exam && (
            <button className="xp-card pj-exam" style={{ textAlign: 'left', padding: '18px 28px' }} onClick={() => nav.openStudy('exam', exam.id)}>
              <h2>{daysUntil(exam.date) === 0 ? 'Exam today' : `Exam in ${plural(daysUntil(exam.date), 'day')}`}</h2>
              <p>{weekdayName(exam.date)}, see the exam plan</p>
            </button>
          )}
        </aside>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {edit && <EditSession p={p} s={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function Row({ p, x, onMenu, onEdit }: { p: Project; x: SessionState; onMenu: (e: MouseEvent, items: MenuItem[]) => void; onEdit: () => void }) {
  const { data, update } = useStore();
  const open = useOpenSession();
  const nav = useNav();
  const s = x.s;
  const writing = x.wishes.filter((w) => !w.error).length;
  const empty = !x.docs.length && x.look === 'open' && s.kind === 'lecture';
  const about = [
    s.date && `${weekdayName(s.date)}${s.time ? `, ${s.time}` : ''}`,
    s.due && !x.done && `due ${whenDue(s.due)}`,
    x.look === 'off' ? 'cancelled' : writing ? `Claude is writing ${plural(writing, 'text')}` : x.done ? '' : x.docs.length && s.kind === 'lecture' ? [x.read ? 'read' : 'not read yet', x.cards ? `${x.seen} of ${plural(x.cards, 'card')} seen` : ''].filter(Boolean).join(', ') : '',
    x.docs.length > 0 && x.docs.map((i) => i.title.replace(/\.(pdf|md)$/i, '')).join(', '),
  ].filter(Boolean);
  const remove = async () => {
    if (!(await confirmDialog({ title: `Remove ${x.name}?`, body: x.docs.length ? 'Its documents and cards stay in the Library.' : undefined, ok: 'Remove', danger: true }))) return;
    update((d) => removeSession(d, p.id, s));
  };
  const items: MenuItem[] = [
    { label: s.kind === 'exercise' ? 'Add the sheet' : 'Add documents', icon: 'upload', run: () => openProjectFiles(p.id, s.id) },
    ...x.docs.map((i) => ({ label: `Open ${i.title.replace(/\.(pdf|md)$/i, '')}`, icon: 'file', run: () => nav.openItem(i.id) })),
    { label: 'Edit, dates and tasks', icon: 'edit', run: onEdit },
    { label: x.look === 'off' ? 'It takes place' : 'Cancelled', icon: x.look === 'off' ? 'check' : 'x', run: () => update((d) => patchSession(d, p.id, s.id, { off: x.look === 'off' ? undefined : true })) },
    { label: 'Remove', icon: 'trash', danger: true, run: () => void remove() },
  ];
  const auto = x.done && !s.done;
  return (
    <>
      <div className={`pg-row ${x.look}`}>
        <button className={`pg-tick ${s.kind === 'exercise' ? 'ex' : ''}`} role="checkbox" aria-checked={x.done} disabled={auto || x.look === 'off'} aria-label={`${x.name} worked through`} title={auto ? 'Read, and every card seen' : x.done ? 'Not done yet' : 'Mark as done'} onClick={() => update((d) => setSessionDone(d, p.id, s, !x.done))}>
          {x.done && <Icon name="check" size={14} stroke={3} />}
        </button>
        <button className="pg-go" onClick={() => open(p.id, x)}>
          <b>{x.name}</b>
          {about.length > 0 && <span>{about.join(' · ').replace(/ · /g, ', ')}</span>}
        </button>
        {empty && (
          <button className="btn small" onClick={() => openProjectFiles(p.id, s.id)}>
            Add slides
          </button>
        )}
        <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${x.name}`} onClick={(e) => onMenu(e, items)}>
          <Icon name="more" size={16} />
        </button>
      </div>
      {x.look !== 'off' && s.tasks?.map((t) => (
        <div key={t.id} className={`pg-task ${t.done || s.done ? 'done' : ''}`}>
          <button className="pg-tick ex" role="checkbox" aria-checked={!!(t.done ?? s.done)} disabled={!!s.done} aria-label={t.title} onClick={() => update((d) => setTaskDone(d, p.id, projectOf(data, p.id)!.sessions.find((y) => y.id === s.id)!, t.id, !t.done))}>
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

/** name, day and tasks of one lecture or exercise */
function EditSession({ p, s, onClose }: { p: Project; s: ProjectSession; onClose: () => void }) {
  const { update } = useStore();
  const [v, setV] = useState({ kind: s.kind, title: s.title ?? '', date: s.date ?? '', time: s.time ?? '', due: s.due ?? '', tasks: (s.tasks ?? []).map((t) => t.title).join('\n') });
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const fixed = !!s.course;
  const save = () => {
    const lines = v.tasks.split('\n').map((t) => t.trim()).filter(Boolean);
    const left = [...(s.tasks ?? [])];
    const tasks = lines.map((title) => {
      const i = left.findIndex((t) => t.title === title);
      return i >= 0 ? left.splice(i, 1)[0] : { id: uid('tk'), title };
    });
    const next: ProjectSession = { ...s, kind: v.kind, title: v.title.trim() || undefined, date: v.date || undefined, time: v.date && v.time ? v.time : undefined, due: v.due || undefined, tasks: tasks.length ? tasks : undefined };
    update((d) => patchProject(d, p.id, (q) => ({ sessions: q.sessions.some((x) => x.id === s.id) ? q.sessions.map((x) => (x.id === s.id ? { ...x, ...next } : x)) : [...q.sessions, next] })));
    onClose();
  };
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal pg-edit" role="dialog" aria-modal="true" aria-label="Lecture or exercise" onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{s.date || s.title || s.itemIds ? 'Edit' : 'New lecture or exercise'}</h2>
        <div className="seg-pick" role="radiogroup" aria-label="Kind" style={{ justifySelf: 'start' }}>
          {(['lecture', 'exercise'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={v.kind === k} disabled={fixed} className={v.kind === k ? 'on' : ''} onClick={() => setV({ ...v, kind: k })}>
              {k === 'lecture' ? 'Lecture' : 'Exercise'}
            </button>
          ))}
        </div>
        <label>
          <span>Name (empty = its number)</span>
          <input className="fp-title" autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        </label>
        <div className="ex-two" style={{ margin: 0 }}>
          <label>
            <span>{fixed ? 'Day, from MyCalendar' : 'Day'}</span>
            <input className="fp-title" type="date" disabled={fixed} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
          </label>
          <label>
            <span>Time</span>
            <input className="fp-title" type="time" disabled={fixed} value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} />
          </label>
        </div>
        {v.kind === 'exercise' && (
          <label>
            <span>Hand in by (empty = its day)</span>
            <input className="fp-title" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} />
          </label>
        )}
        <label>
          <span>Tasks, one per line</span>
          <textarea className="fp-title" value={v.tasks} onChange={(e) => setV({ ...v, tasks: e.target.value })} />
        </label>
        <div className="modal-acts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary">Save</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
