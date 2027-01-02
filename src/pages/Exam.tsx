/*
 * The exam plan (lib/examPlan.ts): every lecture of the exam with what was read, how many of its cards sit and the last
 * quiz; beside it today's portion, below it the cards of the next two weeks. Belongs to Home (nav page 'exam').
 * <ExamLines> are the lines about coming exams on Home.
 */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import type { Exam } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useStartSession } from '../components/SideShell';
import { MainButton } from '../components/Liquid';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { PageTitle } from '../components/PageTitle';
import { openExamDialog, useCalendarExams } from '../components/ExamDialog';
import { comingExams, daysUntil, examPlan, examScope, knownShare, longDay, type ExamPlan, type PlanLecture } from '../lib/examPlan';
import { setRead } from '../lib/lectures';
import '../styles/exam.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const inDays = (n: number) => (n < 0 ? 'over' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/** the plan of the present minute, worked out again when something changes and once a minute */
export function usePlan(x: Exam | undefined): ExamPlan | undefined {
  const { data } = useStore();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (x ? examPlan(data, x, Math.max(now, Date.now())) : undefined), [x, now, data.items, data.cards, data.reviews, data.quizzes, data.quizSets, data.folders, data.decks]);
}

export function ExamPage() {
  const { data, update } = useStore();
  const nav = useNav();
  const exams = [...comingExams(data), ...(data.exams ?? []).filter((e) => daysUntil(e.date) < 0).sort((a, b) => b.date.localeCompare(a.date))];
  const x = exams.find((e) => e.id === nav.studyId) ?? exams[0];
  const plan = usePlan(x);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useCalendarExams();
  if (!x || !plan)
    return (
      <div className="page xp">
        <header className="page-head">
          <h1>Exam plan</h1>
        </header>
        <div className="page-body xp-empty">
          <p>Pick an exam and what it covers. You get a portion for every day until then.</p>
          <MainButton onClick={() => openExamDialog()}>New exam</MainButton>
        </div>
      </div>
    );
  const over = plan.daysLeft < 0;
  const project = data.projects?.find((p) => p.id === x.projectId);
  const del = async () => {
    if (!(await confirmDialog({ title: `Delete the plan for “${x.title}”?`, body: 'Your documents, cards and quizzes stay.', ok: 'Delete', danger: true }))) return;
    update((d) => ({ ...d, exams: d.exams?.filter((e) => e.id !== x.id) }));
    if (exams.length === 1) nav.go('start');
    toast(`Plan for “${x.title}” deleted`, { label: 'Undo', run: () => update((d) => ({ ...d, exams: [...(d.exams ?? []), x] })) });
  };
  const items: MenuItem[] = [
    ...exams.filter((e) => e.id !== x.id).map((e) => ({ label: `${e.title}, ${inDays(daysUntil(e.date))}`, icon: 'calendar', run: () => nav.openStudy('exam', e.id) })),
    { label: 'New exam', icon: 'plus', run: () => openExamDialog() },
    { label: 'Edit', icon: 'edit', run: () => openExamDialog(x.id) },
    { label: 'Delete', icon: 'trash', run: () => void del() },
  ];
  const max = Math.max(1, ...plan.days.map((d) => d.cards));
  return (
    <div className="page xp">
      <header className="page-head xp-head">
        <PageTitle title={x.title} to={project?.title ?? ''} back={project && (() => nav.upTo('project', project.id))}>
          <p className="xp-sub">
            <Icon name="calendar" size={16} /> {longDay(x.date)}
            {x.eventId && ', from MyCalendar'}
            <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label="More" onClick={(e: MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 6 }); }}>
              <Icon name="more" size={16} />
            </button>
          </p>
        </PageTitle>
        <div className="xp-left">
          {plan.daysLeft > 0 ? (
            <>
              <b>{plan.daysLeft}</b>
              <span>{plan.daysLeft === 1 ? 'day left' : 'days left'}</span>
            </>
          ) : (
            <b className="word">{over ? 'Over' : 'Today'}</b>
          )}
        </div>
      </header>
      <div className="page-body xp-body">
        <div className="xp-main">
          <div className="xp-table" role="table" aria-label="Lectures">
            <div className="xp-tr xp-th" role="row">
              <span role="columnheader">Lecture</span>
              <span role="columnheader">Read</span>
              <span role="columnheader">Cards you know</span>
              <span role="columnheader">Last quiz</span>
            </div>
            {plan.lectures.map((l) => (
              <LectureRow key={l.lecture.id} l={l} />
            ))}
            {!plan.lectures.length && <p className="hm-none">Nothing in these folders yet. Lectures you add there show up here.</p>}
          </div>
          {plan.days.length > 1 && (
            <section className="xp-ahead" aria-label="Cards a day">
              <header>
                <span>Cards a day, next {plan.days.length === 14 ? 'two weeks' : `${plan.days.length} days`}</span>
                <span>about {plural(Math.round(plan.days.reduce((n, d) => n + d.cards, 0) / Math.max(1, plan.days.filter((d) => !d.rest).length)), 'card')} a day</span>
              </header>
              <div className="xp-bars">
                {plan.days.map((d, i) => (
                  <div key={d.day} className={i ? '' : 'now'} title={`${new Date(d.day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}: ${d.rest ? 'day off' : plural(d.cards, 'card')}`}>
                    <i style={{ height: d.cards ? `${Math.max(6, (d.cards / max) * 100)}%` : undefined }} />
                    <span>{new Date(d.day).getDate()}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
        <aside className="xp-side">{over ? <Over plan={plan} /> : <Today x={x} plan={plan} />}</aside>
      </div>
      {menu && <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} />}
    </div>
  );
}

function LectureRow({ l }: { l: PlanLecture }) {
  const nav = useNav();
  const { update } = useStore();
  const share = l.cards ? Math.round((l.known / l.cards) * 100) : 0;
  return (
    <div className="xp-tr" role="row">
      <button className="xp-name" onClick={() => nav.openStudy('lecture', l.lecture.id)}>
        {l.lecture.title}
      </button>
      <span role="cell">
        <button className={`xp-read ${l.read ? 'on' : ''}`} aria-pressed={l.read} aria-label={`${l.lecture.title}: ${l.read ? 'read' : 'not read yet'}`} title={l.read ? 'Read. Click to take it back' : 'Mark as read'} onClick={() => update((d) => setRead(d, l.lecture, !l.read))}>
          {l.read ? <Icon name="check" size={17} /> : 'not yet'}
        </button>
      </span>
      <span role="cell" className="xp-known" title={l.cards ? `${l.known} of ${plural(l.cards, 'card')}` : undefined}>
        {l.cards ? (
          <>
            <Bar value={share} />
            {share} %
          </>
        ) : (
          <span className="muted">no cards</span>
        )}
      </span>
      <span role="cell" className={`xp-quiz ${l.quiz === undefined ? 'muted' : ''}`}>{l.quiz !== undefined ? `${l.quiz} %` : l.quizzes.length ? 'not yet' : 'none'}</span>
    </div>
  );
}
export const Bar = ({ value }: { value: number }) => (
  <i className="xp-bar" aria-hidden="true">
    <i style={{ width: `${value}%` }} />
  </i>
);

function Today({ x, plan }: { x: Exam; plan: ExamPlan }) {
  const nav = useNav();
  const start = useStartSession();
  const t = plan.today;
  const back = { page: 'exam' as const, id: x.id };
  const n = t.due.length + t.fresh.length;
  const cards = n > 0 ? () => start({ kind: 'review', deckId: examScope(x.id), back }) : undefined;
  const quiz = t.quiz && !t.quiz.done ? () => start({ kind: 'quiz', deckId: `qz:${t.quiz!.quiz.id}`, back }) : undefined;
  const read = t.read && !t.read.done ? () => nav.openStudy('lecture', t.read!.lecture.lecture.id) : undefined;
  const steps = [
    (n > 0 || t.done > 0) && { key: 'c', icon: 'cards', run: cards, title: n ? plural(n, 'card') : `${plural(t.done, 'card')} done`, sub: n ? (t.fresh.length ? `${t.fresh.length} new from ${t.freshFrom}` : 'all from before') : '' },
    t.quiz && { key: 'q', icon: 'quiz', run: quiz, title: `Quiz on ${t.quiz.lecture.lecture.title}`, sub: `${plural(t.quiz.quiz.questions.length, 'question')}${t.quiz.lecture.quiz !== undefined ? `, ${t.quiz.lecture.quiz} % ${t.quiz.done ? 'today' : 'last time'}` : ''}` },
    t.read && { key: 'r', icon: 'file', run: read, title: `Read ${t.read.lecture.lecture.title}`, sub: t.read.pages ? plural(t.read.pages, 'page') : '' },
  ].filter((s): s is Exclude<typeof s, false | undefined> => !!s);
  const first = cards ?? quiz ?? read;
  if (plan.daysLeft === 0)
    return (
      <div className="xp-card">
        <h2>Good luck today</h2>
        <p>You know {knownShare(plan)} % of the cards.</p>
      </div>
    );
  return (
    <>
      <div className="xp-card">
        <h2>{t.rest ? 'Day off' : t.finished ? 'Done for today' : `Today, about ${t.minutes} min`}</h2>
        <p>{t.rest ? 'The plan goes on tomorrow.' : t.finished ? `You know ${knownShare(plan)} % of the cards.` : plan.weakest ? `${plan.weakest.lecture.title} is the weakest one you have read.` : ''}</p>
        {!t.rest &&
          steps.map((s) => (
            <button key={s.key} className="xp-step" disabled={!s.run} onClick={s.run}>
              <Icon name={s.run ? s.icon : 'check'} size={19} />
              <span>
                <b>{s.title}</b>
                {s.sub && <span>{s.sub}</span>}
              </span>
            </button>
          ))}
        {!t.rest && first && (
          <button className="btn primary xp-start" onClick={first}>
            {t.done > 0 || t.quiz?.done || t.read?.done ? 'Go on' : 'Start'}
          </button>
        )}
      </div>
      <p className="xp-note">Miss a day and the rest is spread again over the days that are left.</p>
    </>
  );
}
const Over = ({ plan }: { plan: ExamPlan }) => (
  <div className="xp-card">
    <h2>This exam is over</h2>
    <p>You knew {knownShare(plan)} % of the cards. They keep coming back on the Cards page.</p>
  </div>
);

/** Home: a line for each of the next two exams; `own` = a project's exam stands on its line already */
export function ExamLines({ own, max = 2 }: { own?: boolean; max?: number }) {
  const { data } = useStore();
  useCalendarExams();
  return (
    <>
      {comingExams(data).filter((x) => !own || !data.projects?.some((p) => p.id === x.projectId)).slice(0, max).map((x) => (
        <ExamLine key={x.id} x={x} />
      ))}
    </>
  );
}
function ExamLine({ x }: { x: Exam }) {
  const nav = useNav();
  const p = usePlan(x)!;
  const t = p.today;
  return (
    <button className="ex-line" onClick={() => nav.openStudy('exam', x.id)}>
      <Icon name="calendar" size={16} />
      <b>{x.title}</b>
      <span>{inDays(p.daysLeft)}</span>
      <Bar value={knownShare(p)} />
      <span>{p.daysLeft === 0 ? 'Good luck' : t.rest ? 'Day off' : t.finished ? 'Done for today' : `about ${t.minutes} min today`}</span>
      <Icon name="chevronRight" size={15} />
    </button>
  );
}
