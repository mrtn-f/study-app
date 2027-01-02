/*
 * Home D (lib/home.ts 'projects'): every study project's lectures in one line, by their days (Time) or lined up by their
 * numbers (Sessions); below it today's plan or the week, and what is due. Styles: styles/projects.css.
 */
import { useMemo, type CSSProperties } from 'react';
import type { Dataset } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { daysLeftWords, flipDate, showsDate, TERM_DATES, TERM_VIEW } from '../lib/home';
import { todayKey } from '../lib/ids';
import { openProjectFiles, openProjectWizard } from '../lib/projectBus';
import { activeProjects, dayName, daysBetween, examOf, goalOf, projectOf, projectState, setSessionDone, setTaskDone, standing, weekdayName, type SessionState } from '../lib/projects';
import { dueList, finishFile, termLine, termMarks, type DueEntry } from '../lib/projectPlan';
import { useCalendarExams } from './ExamDialog';
import { Icon } from './Icon';
import { PlanCard, tickStep, useOpenStep } from './ProjectSteps';
import { toggleReview } from './ReviewStatus';
import { toast } from './Toast';

export function useOpenSession() {
  const nav = useNav();
  return (projectId: string, x: SessionState) => {
    if (x.docs.length) return x.s.kind === 'lecture' ? nav.openStudy('lecture', x.docs[0].id) : nav.openItem(x.docs[0].id);
    // an empty lecture asks for its slides
    if (x.look !== 'off' && !x.s.tasks?.length) return openProjectFiles(projectId, x.s.id);
    nav.openStudy('project', projectId);
  };
}
const SAYS = { done: 'worked through', open: 'still open', empty: 'nothing added', soon: 'to come', off: 'cancelled' } as const;
const tip = (x: SessionState) => [x.name, x.s.date && weekdayName(x.s.date), x.look === 'open' && !x.docs.length ? 'add its slides' : SAYS[x.look], x.cards && !x.done ? `${x.seen} of ${x.cards} cards seen` : ''].filter(Boolean).join(', ');

/** `plain`: on the Projects page, which has its own title; there a thin line runs through the dots of each project */
export function TermLines({ now, preview, plain }: { now: number; preview?: boolean; plain?: boolean }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const open = useOpenSession();
  useCalendarExams();
  const projects = useMemo(() => activeProjects(data), [data]);
  const states = useMemo(() => projects.map((p) => ({ p, st: projectState(data, p, now), exam: examOf(data, p, now), goal: goalOf(data, p, now) })), [data, projects, now]);
  const line = useMemo(() => termLine(projects, now), [projects, now]);
  if (!projects.length)
    return (
      <section className="tm-none">
        <h2>No study project yet</h2>
        <p>A project is a course, a thesis, a language or whatever else you work on. You see here what is done, what is open and what comes next.</p>
        <button className="btn primary big" onClick={() => openProjectWizard()}>
          New project
        </button>
      </section>
    );
  const sessions = ui[TERM_VIEW] === 'sessions' || !line;
  const cols = Math.max(1, ...states.flatMap(({ st }) => st.sessions.map((x) => x.no ?? 0)));
  // with many lectures only every other number is written
  const step = cols > 24 ? 5 : cols > 16 ? 2 : 1;
  return (
    <section className={`tm ${states.some((x) => x.exam ?? x.goal) ? 'exams' : ''}`} data-part="term" aria-label="Your term">
      <header>
        {!plain && <h2>Your term</h2>}
        <div className="seg-pick" role="radiogroup" aria-label="Lectures by">
          {(['time', 'sessions'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={sessions === (v === 'sessions')} disabled={!line && v === 'time'} className={sessions === (v === 'sessions') ? 'on' : ''} onClick={() => setUi(TERM_VIEW, v)}>
              {v === 'time' ? 'Time' : 'Sessions'}
            </button>
          ))}
        </div>
        <span className="flex1" />
        <ul className="tm-key" aria-hidden="true">
          <li><i className="tm-dot done" /> worked through</li>
          <li><i className="tm-dot open" /> still open</li>
          <li><i className="tm-dot soon" /> to come</li>
          {states.some(({ st }) => st.sessions.some((x) => x.s.kind === 'exercise')) && <li><i className="tm-dot open ex" /> exercise</li>}
        </ul>
      </header>
      <div className={`tm-box ${sessions ? 'by-no' : ''}`}>
        <div className="tm-top" aria-hidden="true">
          {sessions
            ? Array.from({ length: cols }, (_, i) => i + 1).filter((n) => n === 1 || n % step === 0).map((n) => (
                <span key={n} className="mid" style={{ left: `${((n - 0.5) / cols) * 100}%` }}>{n}</span>
              ))
            : line!.months.map((m, i, all) => <span key={m.label} className={Math.abs(m.left - line!.today!) < 5 ? 'near' : (all[i + 1]?.left ?? 100) - m.left < 13 ? 'tight' : ''} style={{ left: `${m.left}%` }}>{m.label}</span>)}
          {!sessions && <span className="mid now" style={{ left: `${line!.today}%` }}>Today</span>}
        </div>
        {!sessions && <div className="tm-now" aria-hidden="true"><i style={{ left: `${line!.today}%` }} /></div>}
        {states.map(({ p, st, exam, goal }) => {
          const { shown, two } = termMarks(st.sessions, sessions);
          const spot = (x: SessionState) => (sessions ? ((x.no! - 0.5) / cols) * 100 : line!.at(x.s.date!));
          const ends = shown.filter((x) => x.s.kind === 'lecture').map(spot);
          return (
            <div key={p.id} className="tm-row">
              <button className="tm-name" onClick={() => nav.openStudy('project', p.id)}>
                <b>{p.title}</b>
                <span>{st.writing ? `Claude is writing ${st.writing} ${st.writing === 1 ? 'text' : 'texts'}` : standing(p, st)}</span>
              </button>
              <div className={`tm-track ${two ? 'two' : ''}`} style={{ '--cols': cols } as CSSProperties}>
                {plain && ends.length > 1 && <i className="tm-line-through" aria-hidden="true" style={{ left: `${Math.min(...ends)}%`, right: `${100 - Math.max(...ends)}%` }} />}
                {shown.map((x) => (
                  <button key={x.s.id} className={`tm-hit ${x.s.kind === 'exercise' ? 'ex' : ''}`} style={{ left: `${spot(x)}%` }} aria-label={`${p.title}: ${tip(x)}`} title={tip(x)} onClick={() => open(p.id, x)} tabIndex={preview ? -1 : undefined}>
                    <i className={`tm-dot ${x.look} ${x.s.kind === 'exercise' ? 'ex' : ''}`} />
                  </button>
                ))}
                {!shown.length && <span className="tm-free">{st.sessions.length ? 'Nothing in it has a day. Switch to Sessions to see it.' : 'Nothing in it yet'}</span>}
              </div>
              {(exam ?? goal) && <EndPill id={exam?.id ?? `goal_${p.id}`} title={(exam ?? goal)!.title} date={(exam ?? goal)!.date} word={exam ? 'Exam' : 'Due'} now={now} all={states.flatMap((x) => x.exam?.id ?? (x.goal ? `goal_${x.p.id}` : []))} still={preview} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** the exam of a course, or the next goal of a project, all of them in one column at the right: the days left, a click turns it over to its date. Which side is up is remembered for each one */
function EndPill({ id, title, date, word, now, all, still }: { id: string; title: string; date: string; word: string; now: number; all: string[]; still?: boolean }) {
  const { ui, setUi } = useUi();
  const back = showsDate(ui[TERM_DATES], id);
  const [n, left] = daysLeftWords(daysBetween(todayKey(new Date(now)), date));
  return (
    <button
      className={`tm-exam ${back ? 'back' : ''}`}
      aria-label={`${title}: ${back ? weekdayName(date) : n + left}`}
      title={`${title}, ${back ? n + left : weekdayName(date)}`}
      tabIndex={still ? -1 : undefined}
      onClick={() => setUi(TERM_DATES, flipDate(ui[TERM_DATES], id, all))}
    >
      <span>{n}<i>{left}</i></span>
      <span><i>{word} </i>{dayName(date)}</span>
    </button>
  );
}

/** `max`: as many whole rows as a box has room for, the rest is a scroll away as on the fixed page */
export function DueList({ now, max }: { now: number; max?: number }) {
  const { data, update } = useStore();
  const nav = useNav();
  const today = todayKey(new Date(now));
  const due = useMemo(() => dueList(data, now), [data, now]);
  const openStep = useOpenStep({ page: 'start', id: '' });
  const openDue = (x: DueEntry) => {
    if (x.step) return openStep(x.step);
    if (x.item) return nav.openItem(x.item.id);
    if (x.kind === 'exam') return nav.openStudy(x.projectId ? 'project' : 'exam', x.projectId ?? x.exam!.id);
    if (x.projectId) nav.openStudy('project', x.projectId);
  };
  /** what can be finished right here */
  const finish = (d: Dataset, x: DueEntry) =>
    x.step ? tickStep(d, x.step, true) : x.kind === 'file' ? finishFile(d, x.item!.id) : x.task ? setTaskDone(d, x.projectId!, x.s!, x.task.id, true) : x.item ? finishFile(d, x.item.id) : setSessionDone(d, x.projectId!, x.s!, true);
  const done = (x: DueEntry) => {
    const before = data;
    if (x.kind === 'file') return toggleReview(data, update, x.item!);
    update((d) => finish(d, x));
    // back to what it was: only the project and the document it is about
    toast(`“${x.title}” is finished`, { label: 'Undo', run: () => update((d) => ({ ...d, projects: d.projects?.map((p) => (p.id === x.projectId ? { ...p, sessions: p.sessions.map((s) => (s.id === x.s?.id ? (projectOf(before, p.id)?.sessions.find((y) => y.id === s.id) ?? s) : s)) } : p)), items: d.items.map((i) => (x.s?.itemIds?.includes(i.id) || i.id === x.step?.textId ? { ...i, readAt: before.items.find((y) => y.id === i.id)?.readAt } : i)) })) });
  };
  const byHand = (x: DueEntry) => x.kind === 'file' || x.kind === 'task' || x.kind === 'exercise' || (!!x.step && !['cards', 'quiz', 'upload'].includes(x.step.kind));
  return (
    <section className="tm-due" data-part="due" aria-label="Due">
      <h2>Due</h2>
      <div style={max ? { maxHeight: max * 58 + 1 } : undefined}>
        {due.map((x) => (
          <div key={x.key} className="tm-line">
            <b className={x.overdue ? 'late' : ''}>{x.overdue ? dayName(x.date) : x.date === today ? 'Today' : weekdayName(x.date).replace(/ [A-Z][a-z]+$/, x.date.slice(0, 7) === today.slice(0, 7) ? '' : '$&')}</b>
            {x.kind === 'uni' ? (
              <span title="From MyCalendar’s uni tasks"><DueText x={x} /></span>
            ) : (
              <button className="tm-open" onClick={() => openDue(x)}><DueText x={x} /></button>
            )}
            {byHand(x) && (
              <button className="tm-fin" aria-label={`Finished: ${x.title}`} title="Finished" onClick={() => done(x)}>
                <Icon name="check" size={15} stroke={2.4} />
              </button>
            )}
          </div>
        ))}
        {!due.length && <p className="hm-none">Nothing is due in the next three weeks.</p>}
      </div>
    </section>
  );
}
const DueText = ({ x }: { x: DueEntry }) => (
  <>
    <span className="hm-t">{x.title}</span>
    <span className="hm-m">{x.overdue ? [x.of, 'overdue'].filter(Boolean).join(', ') : x.kind === 'exam' ? 'Exam' : x.kind === 'goal' ? 'Deadline' : x.of}</span>
  </>
);

export function Term({ now, preview }: { now: number; preview?: boolean }) {
  const { data } = useStore();
  return (
    <>
      <TermLines now={now} preview={preview} />
      {activeProjects(data).length > 0 && (
        <div className="tm-low">
          <PlanCard now={now} preview={preview} />
          <DueList now={now} />
        </div>
      )}
    </>
  );
}
export const NewProjectButton = () => (
  <button className="btn" onClick={() => openProjectWizard()}>
    <Icon name="plus" size={15} /> New project
  </button>
);
