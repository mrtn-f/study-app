/*
 * All study projects (nav page 'projects', between Home and the Library): the one that needs work the most large with today's
 * plan, the others as small cards (lib/projectList.ts), or the whole term as lines (TermLines in components/Term.tsx); paused
 * and finished ones in rows below. A click opens the project's page (pages/Project.tsx). New ones are set up in slides, or come in from a .mystudy file (button, or dropped on the page).
 */
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { useCalendarExams } from '../components/ExamDialog';
import { Icon } from '../components/Icon';
import { useProjectActions } from '../components/ProjectMenu';
import { hours, PlanCard, useOpenStep } from '../components/ProjectSteps';
import { ViewSwitch } from '../components/ProjectViews';
import { TermLines } from '../components/Term';
import { daysLeftWords } from '../lib/home';
import { openProjectWizard, openTemplates } from '../lib/projectBus';
import { importProjects, pickProjects } from '../lib/projectFiles';
import { neediest, projectRows, PROJECTS_VIEW, type ListGroup, type ProjectRow } from '../lib/projectList';
import { dayName, standing, weekdayName } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import '../styles/projects.css';

const GROUPS: [ListGroup, string][] = [['paused', 'Paused'], ['finished', 'Finished']];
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
  const first = useMemo(() => neediest(rows), [rows]);
  const { ui, setUi } = useUi();
  const graph = ui[PROJECTS_VIEW] === 'graph';
  const more = (r: ProjectRow) => (x: number, y: number) => setPop(pop ? null : { x, y, items: menu(r.p) });
  const open = (r: ProjectRow) => nav.openStudy('project', r.p.id);
  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const buttons = (
    <>
      <button className="btn" title="How projects are set up: edit, make or delete templates" onClick={() => openTemplates()}>
        <Icon name="copy" size={15} /> Templates
      </button>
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
        {rows.length > 0 && (
          <div className="lib-acts">
            {active.length > 0 && <ViewSwitch label="Show them as" value={graph} onPick={(on) => setUi(PROJECTS_VIEW, on ? 'graph' : '')} names={['Cards', 'Timeline']} />}
            {buttons}
          </div>
        )}
      </header>
      <div className="page-body">
        {!rows.length && (
          <section className="tm-none">
            <h2>No study project yet</h2>
            <p>A project is a course, a thesis, a language or whatever else you work on. It keeps the documents, dates, cards and quizzes together and plans what to do each day. One that was exported from MyStudy can be imported here.</p>
            <div className="lib-acts">{buttons}</div>
          </section>
        )}
        {first &&
          (graph ? (
            <div className="hm pa-term">
              <TermLines now={now} plain />
              <Today rows={active} />
            </div>
          ) : (
            <>
              <Big r={first} now={now} alone={active.length === 1} open={() => open(first)} onMenu={more(first)} />
              {active.length > 1 && (
                <section className="pa-grid" aria-label="The others">
                  {active.filter((r) => r !== first).map((r) => (
                    <Small key={r.p.id} r={r} open={() => open(r)} onMenu={more(r)} />
                  ))}
                </section>
              )}
            </>
          ))}
        {GROUPS.map(([g, name]) => {
          const list = rows.filter((r) => r.group === g);
          if (!list.length) return null;
          return (
            <section key={g} className={`pa-list ${g}`} aria-label={name}>
              <h2>{name}</h2>
              {list.map((r) => (
                <Row key={r.p.id} r={r} open={() => open(r)} onMenu={more(r)} />
              ))}
            </section>
          );
        })}
      </div>
      {pop && <ContextMenu {...pop} onClose={() => setPop(null)} />}
    </div>
  );
}

type CardProps = { r: ProjectRow; open: () => void; onMenu: (x: number, y: number) => void };
/** what is going on in it, in a few words */
const says = ({ p, st, ready }: ProjectRow) => (st.writing ? `Claude is writing ${plural(st.writing, 'text')}` : st.failed ? `${plural(st.failed, 'text')} could not be written` : ready && !st.behind ? 'Done for today' : standing(p, st));
const far = ({ p, st, files }: ProjectRow) => {
  const t = typeOf(p);
  return st.lectures > 0 ? `${st.done} of ${st.lectures} ${(st.lectures === 1 ? t.unit.one : t.unit.many).toLowerCase()} ${t.done}` : files ? plural(files, 'file') : 'Nothing in it yet';
};
const More = ({ r, onMenu }: Pick<CardProps, 'r' | 'onMenu'>) => (
  <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${r.p.title}`} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMenu(b.right - 200, b.bottom + 6); }}>
    <Icon name="more" size={18} stroke={3.2} />
  </button>
);

/** the one that needs work the most, with its plan for today */
function Big({ r, now, alone, open, onMenu }: CardProps & { now: number; alone: boolean }) {
  const { st, goal } = r;
  const how = says(r);
  const done = far(r);
  const [n, left] = goal ? daysLeftWords(goal.days) : ['', ''];
  return (
    <section className="xp-card pa-big" aria-label={r.p.title} onContextMenu={(e) => (e.preventDefault(), onMenu(e.clientX, e.clientY))}>
      <div className="pa-lead">
        <div className="pa-top">
          <p>{alone ? typeOf(r.p).name : r.today.length ? 'Needs you most' : 'Next'}</p>
          <More r={r} onMenu={onMenu} />
        </div>
        <h2><button onClick={open}>{r.p.title}</button></h2>
        {/* "2 of 4 papers read" says it twice */}
        <p>{/^\d+ of /.test(how) ? how : `${how}, ${done}`}</p>
        {st.lectures > 0 && <i className="pa-bar" aria-hidden="true"><i style={{ width: `${(st.done / st.lectures) * 100}%` }} /></i>}
        {goal && (
          <div className="pa-days">
            <b>{goal.days > 1 ? goal.days : n}</b>
            <span>
              {goal.days > 1 ? `days until ${goal.examId ? 'the exam' : goal.title}` : left || goal.title}
              <br />
              {weekdayName(goal.date)}
            </span>
          </div>
        )}
      </div>
      <PlanCard project={r.p} now={now} bare columns={1} rows={4} />
    </section>
  );
}

function Small({ r, open, onMenu }: CardProps) {
  const { st, goal } = r;
  const next = r.today.find((x) => x.kind !== 'upload' && !x.missing) ?? r.today[0];
  const [n] = goal ? daysLeftWords(goal.days) : [''];
  return (
    <article className="pa-card" onContextMenu={(e) => (e.preventDefault(), onMenu(e.clientX, e.clientY))}>
      <div className="pa-top">
        <h2><button onClick={open}>{r.p.title}</button></h2>
        <More r={r} onMenu={onMenu} />
      </div>
      <p>{[says(r), goal && `${goal.examId ? 'exam' : goal.title} ${goal.days > 1 ? `in ${n}` : n.toLowerCase()}`].filter(Boolean).join(', ')}</p>
      <p className="pa-then">{next ? <>{next.title}<span>{r.minutes > 0 ? `${hours(r.minutes)} today` : ''}</span></> : st.next?.s.date ? <>{st.next.name}<span>{weekdayName(st.next.s.date)}</span></> : 'Nothing planned'}</p>
      <i className="pa-bar" title={far(r)} aria-label={far(r)} role="img"><i style={{ width: `${st.lectures ? (st.done / st.lectures) * 100 : 0}%` }} /></i>
    </article>
  );
}

/** below the lines: today's minutes, project by project */
function Today({ rows }: { rows: ProjectRow[] }) {
  const nav = useNav();
  const openStep = useOpenStep({ page: 'projects', id: '' });
  const busy = rows.filter((r) => r.today.length).sort((a, b) => b.minutes - a.minutes);
  const first = neediest(rows);
  const step = first?.today.find((x) => x.kind !== 'upload' && !x.missing) ?? first?.today[0];
  return (
    <section className="xp-card pa-today" aria-label="Today">
      <h2>{busy.length ? `Today, ${hours(busy.reduce((n, r) => n + r.minutes, 0))}` : 'Done for today'}</h2>
      <div>
        {busy.map((r) => (
          <button key={r.p.id} onClick={() => nav.openStudy('project', r.p.id)}>
            <b>{r.minutes ? hours(r.minutes) : plural(r.today.length, 'step')}</b> {r.p.title}
          </button>
        ))}
      </div>
      {step && (
        <button className="btn primary pj-start" title={step.title} onClick={() => openStep(step)}>
          Start
        </button>
      )}
    </section>
  );
}

/** a paused or finished one */
function Row({ r, open, onMenu }: CardProps) {
  return (
    <div className="pa-row" onContextMenu={(e) => (e.preventDefault(), onMenu(e.clientX, e.clientY))}>
      <div className="pa-name">
        <button onClick={open}>{r.p.title}</button>
      </div>
      <span>{[far(r), r.cards > 0 && `${r.seen} of ${r.cards} cards seen`].filter(Boolean).join(', ')}</span>
      <span>{r.p.finished ? `Finished ${dayName(new Date(r.p.finished).toLocaleDateString('sv'))}` : r.goal ? `${r.goal.examId ? 'Exam' : r.goal.title}, ${dayName(r.goal.date)}` : ''}</span>
      <More r={r} onMenu={onMenu} />
    </div>
  );
}
