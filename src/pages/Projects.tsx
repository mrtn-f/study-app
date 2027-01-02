/*
 * All study projects (nav page 'projects', between Home and the Library): one row each with how far it is, what is next and
 * the days until its exam or deadline (lib/projectList.ts); paused and finished ones below. A click opens the project's page
 * (pages/Project.tsx). New ones are set up in slides, or come in from a .mystudy file (button, or dropped on the page).
 */
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useStore } from '../store';
import { useNav } from '../nav';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { useCalendarExams } from '../components/ExamDialog';
import { Icon } from '../components/Icon';
import { useProjectActions } from '../components/ProjectMenu';
import { daysLeftWords } from '../lib/home';
import { openProjectWizard } from '../lib/projectBus';
import { importProjects, pickProjects } from '../lib/projectFiles';
import { projectRows, type ListGroup, type ProjectRow } from '../lib/projectList';
import { dayName, standing, weekdayName } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { hours } from '../lib/projectWeek';
import '../styles/projects.css';

const GROUPS: [ListGroup, string][] = [['active', ''], ['paused', 'Paused'], ['finished', 'Finished']];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function ProjectsPage() {
  const { data, update } = useStore();
  const nav = useNav();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  useCalendarExams();
  const rows = useMemo(() => projectRows(data, now), [data, now]);
  const { menu } = useProjectActions();
  const [pop, setPop] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [over, setOver] = useState(false);
  const active = rows.filter((r) => r.group === 'active');
  const steps = active.reduce((n, r) => n + r.today.length, 0);
  const minutes = active.reduce((n, r) => n + r.minutes, 0);
  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const buttons = (
    <>
      <button className="btn" onClick={() => void pickProjects(update, nav)}>
        <Icon name="download" size={15} /> Import project
      </button>
      <button className="btn primary" onClick={() => openProjectWizard()}>
        <Icon name="plus" size={15} /> New project
      </button>
    </>
  );
  return (
    <div
      className={`page xp pa-page ${over ? 'drop' : ''}`}
      onDragOver={(e) => files(e) && (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        setOver(false);
        void importProjects(update, nav, [...e.dataTransfer.files]);
      }}
    >
      <header className="page-head xp-head">
        <div>
          <h1>Projects</h1>
          {rows.length > 0 && <p className="xp-sub">{steps ? `${plural(steps, 'step')} for today, ${hours(minutes)}` : active.length ? 'Nothing open for today' : 'None of them is active'}</p>}
        </div>
        {rows.length > 0 && <div className="lib-acts">{buttons}</div>}
      </header>
      <div className="page-body">
        {!rows.length && (
          <section className="tm-none">
            <h2>No study project yet</h2>
            <p>A project is a course, a thesis, a language or whatever else you work on. It keeps the documents, dates, cards and quizzes together and plans what to do each day. One that was exported from MyStudy can be imported here.</p>
            <div className="lib-acts">{buttons}</div>
          </section>
        )}
        {GROUPS.map(([g, name]) => {
          const list = rows.filter((r) => r.group === g);
          if (!list.length) return null;
          return (
            <section key={g} className={`pa-list ${g}`} aria-label={name || 'Active'}>
              {name && <h2>{name}</h2>}
              {list.map((r) => (
                <Row key={r.p.id} r={r} open={() => nav.openStudy('project', r.p.id)} onMenu={(x, y) => setPop(pop ? null : { x, y, items: menu(r.p) })} />
              ))}
            </section>
          );
        })}
      </div>
      {pop && <ContextMenu {...pop} onClose={() => setPop(null)} />}
    </div>
  );
}

function Row({ r, open, onMenu }: { r: ProjectRow; open: () => void; onMenu: (x: number, y: number) => void }) {
  const { p, st, goal } = r;
  const t = typeOf(p);
  const unit = (st.lectures === 1 ? t.unit.one : t.unit.many).toLowerCase();
  const first = r.today.find((x) => x.kind !== 'upload') ?? r.today[0];
  const more = r.today.length - 1;
  const [n, left] = goal ? daysLeftWords(goal.days) : ['', ''];
  // the bar says how far it is, so the line below the name only says what the bar doesn't
  const how = standing(p, st);
  return (
    <div className="pa-row" onContextMenu={(e) => (e.preventDefault(), onMenu(e.clientX, e.clientY))}>
      <div className="pa-name">
        <button onClick={open}>{p.title}</button>
        <span>{[t.name, st.writing ? `Claude is writing ${plural(st.writing, 'text')}` : st.failed ? `${plural(st.failed, 'text')} could not be written` : r.group === 'active' && !/^\d+ of /.test(how) ? how.replace(/^[A-Z]/, (c) => c.toLowerCase()) : ''].filter(Boolean).join(', ')}</span>
      </div>
      <div className="pa-far">
        {st.lectures > 0 ? <b>{st.done} of {st.lectures} {unit}</b> : <b>{r.files ? plural(r.files, 'file') : 'Empty'}</b>}
        {st.lectures > 0 && <i className="pa-bar" aria-hidden="true"><i style={{ width: `${(st.done / st.lectures) * 100}%` }} /></i>}
        <span>{[st.lectures > 0 && r.files > 0 && plural(r.files, 'file'), r.cards > 0 && `${r.seen} of ${r.cards} cards seen`].filter(Boolean).join(', ')}</span>
      </div>
      {r.group === 'active' ? (
        <div className="pa-next">
          {first ? (
            <>
              <b>{first.title}</b>
              <span>{[more > 0 ? `and ${more} more today` : 'today', r.minutes > 0 && hours(r.minutes)].filter(Boolean).join(', ')}</span>
            </>
          ) : (
            <>
              <b>{r.ready ? 'Done for today' : 'Nothing today'}</b>
              {st.next?.s.date && <span>{st.next.name} on {weekdayName(st.next.s.date)}</span>}
            </>
          )}
        </div>
      ) : (
        <div className="pa-next">{p.finished && <span>Finished {dayName(new Date(p.finished).toLocaleDateString('sv'))}</span>}</div>
      )}
      <div className="pa-goal">
        {goal && (
          <>
            <b>{n}<i>{left}</i></b>
            <span title={goal.title}>{goal.examId ? 'Exam' : goal.title}, {dayName(goal.date)}</span>
          </>
        )}
      </div>
      <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${p.title}`} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMenu(b.right - 200, b.bottom + 6); }}>
        <Icon name="more" size={18} stroke={3.2} />
      </button>
    </div>
  );
}
