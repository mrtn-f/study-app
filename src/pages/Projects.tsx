/*
 * All study projects (nav page 'projects', between Home and the Library) in two tabs. Projects: a card for each active one
 * with its days left, its next weeks and what is next today; paused and finished ones in rows below. Plan: all of them together
 * as a picture (components/PlanBoard.tsx). A click opens the project's page (pages/Project.tsx), a right click its menu. New ones are
 * set up in slides, or come in from a .mystudy file (button, or dropped on the page).
 */
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { useCalendarExams } from '../components/ExamDialog';
import { Icon } from '../components/Icon';
import { useProjectActions } from '../components/ProjectMenu';
import { PlanBoard, STEP_ICON } from '../components/PlanBoard';
import { useOpenStep } from '../components/ProjectSteps';
import { ViewSwitch } from '../components/ProjectViews';
import { openProjectWizard, openTemplates } from '../lib/projectBus';
import { importProjects, pickProjects } from '../lib/projectFiles';
import { PLAN_VIEW, planBoard, PROJECTS_TAB, type BoardDay, type BoardProject } from '../lib/projectBoard';
import { projectRows, type ListGroup, type ProjectRow } from '../lib/projectList';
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
  const { ui, setUi } = useUi();
  const plan = ui[PROJECTS_TAB] === 'plan' && active.length > 0;
  const board = useMemo(() => (plan || !data.projects?.length ? null : planBoard(data, now)), [data, now, plan]);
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
      {!active.length && (
        <button className="btn primary" onClick={() => openProjectWizard()}>
          <Icon name="plus" size={15} /> New project
        </button>
      )}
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
        {active.length > 0 ? (
          <h1 className="pa-tabs">
            <button aria-current={plan ? undefined : 'page'} onClick={() => setUi(PROJECTS_TAB, '')}>Projects</button>
            <button aria-current={plan ? 'page' : undefined} onClick={() => setUi(PROJECTS_TAB, 'plan')}>Plan</button>
          </h1>
        ) : (
          <div>
            <h1>Projects</h1>
            {rows.length > 0 && <p className="xp-sub">None of them is active</p>}
          </div>
        )}
        {rows.length > 0 && (
          <div className="lib-acts">{plan ? <ViewSwitch label="How the plan is shown" value={ui[PLAN_VIEW] === 'each'} onPick={(on) => setUi(PLAN_VIEW, on ? 'each' : '')} names={['All together', 'Each project']} /> : buttons}</div>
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
        {plan && <PlanBoard now={now} onMenu={(b, x, y) => setPop({ x, y, items: menu(b.p) })} />}
        {board && active.length > 0 && (
          <section className="pa-grid" aria-label="Active projects">
            {active.map((r) => (
              <Card key={r.p.id} r={r} b={board.projects.find((b) => b.p.id === r.p.id)!} days={board.days} open={() => open(r)} onMenu={more(r)} />
            ))}
            <button className="pa-card pa-new" onClick={() => openProjectWizard()}>
              <Icon name="plus" size={28} stroke={1.6} /> New project
            </button>
          </section>
        )}
        {!plan && GROUPS.map(([g, name]) => {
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

/** one that is worked on: the days left, what its next four weeks look like, and a button that starts what is next today */
function Card({ r, b, days, open, onMenu }: CardProps & { b: BoardProject; days: BoardDay[] }) {
  const openStep = useOpenStep({ page: 'projects', id: '' });
  const { st, goal } = r;
  const next = r.today.find((x) => x.kind !== 'upload' && !x.missing) ?? r.today[0];
  const bars = days.slice(0, 28).map((d) => d.steps.reduce((n, s) => n + (s.of.p.id === r.p.id ? s.x.minutes : 0), 0));
  const most = Math.max(60, ...bars);
  return (
    <article className="pa-card" data-tone={b.tone} onContextMenu={(e) => (e.preventDefault(), onMenu(e.clientX, e.clientY))}>
      <div className="pa-top">
        <div>
          <h2><button onClick={open}>{r.p.title}</button></h2>
          <p>{[goal ? `${goal.examId ? 'Exam' : goal.title}, ${dayName(goal.date)}` : far(r), (st.writing || st.failed || (goal && st.behind)) && says(r)].filter(Boolean).join(' · ')}</p>
        </div>
        {goal && <span className="pa-left"><b>{goal.days}</b>{goal.days === 1 ? 'day' : 'days'}</span>}
      </div>
      <div className="pa-bars" role="img" aria-label={`The next four weeks: ${bars.filter(Boolean).length} days with something to do`}>
        {bars.map((m, i) => <i key={i} className={!m ? 'none' : i || !next ? '' : 'lit'} style={m ? { height: `${12 + (m / most) * 88}%` } : undefined} />)}
      </div>
      {next ? (
        <button className="pa-next" title={`Start: ${next.title}`} onClick={() => openStep(next)}>
          <Icon name={STEP_ICON[next.kind]} size={19} />
          <b>{next.title}</b>
          {next.minutes > 0 && <span>{next.minutes} min</span>}
        </button>
      ) : (
        <p className="pa-next free"><Icon name={r.ready ? 'check' : 'calendar'} size={18} />{r.ready ? 'Done for today' : st.next?.s.date ? `${weekdayName(st.next.s.date)}: ${st.next.name}` : 'Nothing planned today'}</p>
      )}
    </article>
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
