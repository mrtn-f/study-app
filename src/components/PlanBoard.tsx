/*
 * The plan of all projects as a picture (tab Plan of pages/Projects.tsx, worked out in lib/projectBoard.ts). All together: today
 * as blocks as high as they take long, the next seven days as columns, the whole plan as a skyline with the goals. Each
 * project: one line per project. A day is picked with a click, a step opens the bar at the bottom. Colours: --pt-* of the theme.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { labelRows, offList, PLAN_OFF, PLAN_SPAN, PLAN_VIEW, planBoard, timed, toggleOff, type Board, type BoardDay, type BoardProject, type BoardStep } from '../lib/projectBoard';
import { dayName, daysBetween, plusDays } from '../lib/projects';
import { byHand, tickStep, type Step } from '../lib/projectPlan';
import { Icon } from './Icon';
import { LeftLine } from './LeftOver';
import { hours, useOpenStep, whenDue } from './ProjectSteps';
import { ViewSwitch } from './ProjectViews';
import '../styles/planBoard.css';

export const STEP_ICON = { read: 'book', text: 'text', cards: 'cards', quiz: 'quiz', exercise: 'pen', task: 'check', upload: 'upload' } as const;
const date = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', o);
const wordOf = (day: string, today: string) => (day === today ? 'Today' : day === plusDays(today, 1) ? 'Tomorrow' : date(day, { weekday: 'long' }));
const isDone = (s: BoardStep) => s.x.done !== undefined;
const sayDay = (d: BoardDay, today: string) => `${wordOf(d.day, today)}, ${dayName(d.day)}: ${d.minutes ? hours(d.minutes) : d.steps.length ? 'done' : 'free'}`;
const noteOf = (x: Step, today: string) => (x.done === undefined ? [x.missing && 'not made yet', x.late ? `overdue ${whenDue(x.late, today)}` : x.due && `due ${whenDue(x.due, today)}`].filter(Boolean).join(', ') : '');

/** how many steps of a day are listed at first */
const ROOM = 7;

export function PlanBoard({ now, onMenu }: { now: number; onMenu: (b: BoardProject, x: number, y: number) => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const off = ui[PLAN_OFF];
  const board = useMemo(() => planBoard(data, now, offList(off)), [data, now, off]);
  const each = ui[PLAN_VIEW] === 'each';
  const [day, setDay] = useState(board.today);
  const [pick, setPick] = useState<string | null>(null);
  const shown = board.days.find((d) => d.day === day) ?? board.days[0];
  const picked = pick ? board.days.flatMap((d) => d.steps.map((s) => ({ s, day: d.day }))).find((x) => x.s.key === pick) : undefined;
  const choose = (d: string) => (setDay(d), setPick(null));
  const step = (s: BoardStep, d: string) => (setPick(pick === s.key ? null : s.key), setDay(d));
  useEffect(() => {
    if (!pick) return;
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal-back') && setPick(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [pick]);
  const open = (p: BoardProject) => nav.openStudy('project', p.p.id);
  const flip = (p: BoardProject) => setUi(PLAN_OFF, toggleOff(off, p.p.id));
  const [hot, setHot] = useState<string | null>(null);
  /** hot: its project is pointed at; lit: open today, which only shows without colours */
  const lit = (s: BoardStep, d: string) => (isDone(s) ? '' : hot ? (s.of.p.id === hot ? 'hot' : '') : d === board.today ? 'lit' : '');
  const props = { board, shown, pick, choose, step, open, flip, onMenu, lit };
  return (
    <div className="pb" onPointerOver={(e) => e.pointerType === 'mouse' && setHot((e.target as HTMLElement).closest<HTMLElement>('[data-of]')?.dataset.of ?? null)} onPointerLeave={() => setHot(null)}>
      <LeftLine now={now} />
      {each ? <Lanes {...props} all={ui[PLAN_SPAN] === 'all'} setAll={(on) => setUi(PLAN_SPAN, on ? 'all' : '')} /> : <Skyline {...props} showAll={() => setUi(PLAN_OFF, '')} />}
      {picked && <StepBar s={picked.s} day={picked.day} today={board.today} close={() => setPick(null)} open={() => open(picked.s.of)} />}
    </div>
  );
}

interface View {
  board: Board;
  shown: BoardDay;
  pick: string | null;
  choose: (day: string) => void;
  step: (s: BoardStep, day: string) => void;
  open: (p: BoardProject) => void;
  flip: (p: BoardProject) => void;
  onMenu: (b: BoardProject, x: number, y: number) => void;
  lit: (s: BoardStep, day: string) => string;
}
const Dot = ({ p, flip }: { p: BoardProject; flip: () => void }) => (
  <button className={`pb-dot ${p.off ? 'off' : ''}`} data-tone={p.tone} aria-pressed={!p.off} aria-label={`${p.p.title} in the plan`} title={p.off ? 'Show in the plan' : 'Hide in the plan'} onClick={flip}>
    <i />
  </button>
);
/** left and right move through the days; only one of them is in the tab order */
function arrows(e: KeyboardEvent<HTMLElement>) {
  const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-day]')];
  const to = by && all[all.indexOf(document.activeElement as HTMLButtonElement) + by];
  if (to) e.preventDefault(), to.focus(), to.click();
}

/* ------------------------------------------------------------------ all together */

function Skyline({ board, shown, pick, choose, step, open, flip, onMenu, showAll, lit }: View & { showAll: () => void }) {
  const week = board.days.slice(0, 7);
  const most = Math.max(60, ...week.map((d) => timed(d).reduce((n, s) => n + s.x.minutes, 0)));
  const left = week.reduce((n, d) => n + d.minutes, 0);
  return (
    <>
      <div className="pb-chips" role="group" aria-label="Projects in the plan">
        {board.projects.map((p) => (
          <span key={p.p.id} className={`pb-chip ${p.off ? 'off' : ''}`} data-of={p.p.id} onContextMenu={(e) => (e.preventDefault(), onMenu(p, e.clientX, e.clientY))}>
            <Dot p={p} flip={() => flip(p)} />
            <button title={`Open ${p.p.title}`} onClick={() => open(p)}>
              {p.p.title} <Icon name="chevronRight" size={13} stroke={2} />
            </button>
          </span>
        ))}
        {board.projects.some((p) => p.off) && <button className="pb-link" onClick={showAll}>Show all</button>}
      </div>
      <div className="pb-top">
        <DayCard key={shown.day} d={shown} today={board.today} pick={pick} step={step} lit={lit} back={() => choose(board.today)} />
        <section className="pb-box pb-week" aria-label="The next seven days">
          <header>
            <h2>Next 7 days</h2>
            <span>{left ? `${hours(left)} left` : 'Nothing left'}</span>
          </header>
          <div className="pb-cols" onKeyDown={arrows}>
            {week.map((d) => (
              <div key={d.day} className={`pb-col ${d.day === shown.day ? 'on' : ''}`}>
                <div className="pb-stack">
                  {timed(d).map((s) => (
                    <button key={s.key} className={`pb-block ${lit(s, d.day)} ${isDone(s) ? 'done' : ''} ${pick === s.key ? 'on' : ''}`} data-tone={s.of.tone} data-of={s.of.p.id} style={{ height: `${(s.x.minutes / most) * 100}%` }} title={`${s.x.title}, ${s.of.p.title}, ${s.x.minutes} min`} aria-label={`${s.x.title}, ${s.of.p.title}`} onClick={() => step(s, d.day)}>
                      <Icon name={STEP_ICON[s.x.kind]} size={15} />
                    </button>
                  ))}
                </div>
                <button className="pb-day" data-day={d.day} tabIndex={d.day === shown.day || (d.day === board.today && !week.includes(shown)) ? 0 : -1} aria-pressed={d.day === shown.day} title={sayDay(d, board.today)} onClick={() => choose(d.day)}>
                  <b>{date(d.day, { weekday: 'short' })}</b>
                  {d.day === board.today ? 'Today' : date(d.day, { day: 'numeric' })}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
      <Whole board={board} shown={shown} choose={choose} lit={lit} />
    </>
  );
}

/** the day that is looked at: each step as high as it takes long */
function DayCard({ d, today, pick, step, back, lit }: { d: BoardDay; today: string; pick: string | null; step: View['step']; lit: View['lit']; back: () => void }) {
  const [all, setAll] = useState(false);
  const list = all || d.steps.length <= ROOM ? d.steps : d.steps.slice(0, ROOM - 1);
  return (
    <section className="xp-card pb-today" aria-label={wordOf(d.day, today)}>
      <header>
        <div>
          <h2>{wordOf(d.day, today)}</h2>
          <p>
            {date(d.day, { weekday: d.day === today ? 'long' : undefined, day: 'numeric', month: 'long' })}
            {d.day !== today && <button onClick={back}>Back to today</button>}
          </p>
        </div>
        <span>{d.minutes ? hours(d.minutes) : d.steps.length ? 'Done' : 'Free'}</span>
      </header>
      {!d.steps.length && <p className="pb-none">{d.day === today ? 'Nothing is planned for today.' : 'Nothing is planned for this day.'}</p>}
      {list.map((s) => (
        <StepBlock key={s.key} s={s} hot={lit(s, '')} on={pick === s.key} today={today} pick={() => step(s, d.day)} style={{ minHeight: Math.min(96, Math.max(46, s.x.minutes * 1.5)) }} />
      ))}
      {list.length < d.steps.length && <button className="pb-more" onClick={() => setAll(true)}>{d.steps.length - list.length} more</button>}
    </section>
  );
}

function StepBlock({ s, hot, on, today, pick, style }: { s: BoardStep; hot: string; on: boolean; today: string; pick: () => void; style: CSSProperties }) {
  const { update } = useStore();
  const done = isDone(s);
  const note = noteOf(s.x, today);
  return (
    <div className={`pb-step ${hot} ${done ? 'done' : ''} ${on ? 'on' : ''}`} data-tone={s.of.tone} data-of={s.of.p.id} style={style}>
      {byHand(s.x) ? (
        <button className="pb-tick" role="checkbox" aria-checked={done} aria-label={s.x.title} title={done ? 'Not done yet' : 'Done'} onClick={() => update((d) => tickStep(d, s.x, !done))}>
          <i>{done && <Icon name="check" size={13} stroke={3} />}</i>
        </button>
      ) : (
        <span className="pb-tick">
          <Icon name={done ? 'check' : STEP_ICON[s.x.kind]} size={19} />
        </span>
      )}
      <button className="pb-go" aria-expanded={on} title={`${s.x.title}, ${s.of.p.title}`} onClick={pick}>
        <b>{s.x.title}</b>
        {note && <small>{note}</small>}
      </button>
      {s.x.minutes > 0 && <span className="pb-min">{s.x.minutes} min</span>}
    </div>
  );
}

/** every day until the last goal: as high as it takes long, with a line where something ends */
function Whole({ board, shown, choose, lit }: Pick<View, 'board' | 'shown' | 'choose' | 'lit'>) {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const see = new ResizeObserver(() => setWide(Math.max(1, el.clientWidth)));
    see.observe(el);
    return () => see.disconnect();
  }, []);
  const n = board.days.length;
  const most = Math.max(60, ...board.days.map((d) => timed(d).reduce((m, s) => m + s.x.minutes, 0)));
  const goals = board.projects.filter((p) => !p.off).flatMap((p) => p.goals.map((g) => ({ p, g, i: daysBetween(board.today, g.date) }))).filter((x) => x.i < n).sort((a, b) => a.i - b.i);
  const rows = labelRows(goals.map((x) => ({ at: (x.i + 0.5) / n, w: Math.min(0.6, (x.p.p.title.length * 6.7 + 58) / wide) })));
  const top = rows.length ? (Math.max(...rows.map((r) => r.row)) + 1) * 19 + 8 : 0;
  // a date below each week, every second or fourth one when they get too narrow
  const every = [1, 2, 4, 8].find((k) => (k * 7 * wide) / n > 56) ?? 8;
  const monday = (new Date(`${board.today}T12:00:00`).getDay() + 6) % 7;
  return (
    <section className="pb-box pb-whole" aria-label="The whole plan">
      <header>
        <h2>The whole plan</h2>
        <span>Until {date(board.days[n - 1].day, { day: 'numeric', month: 'long' })}</span>
      </header>
      <div className="pb-scroll">
        <div className="pb-sky" ref={ref} style={{ paddingTop: top, '--n': n } as CSSProperties} onKeyDown={arrows}>
          {board.days.map((d, i) => (
            <button key={d.day} className={`pb-thin ${d.day === shown.day ? 'on' : ''}`} data-day={d.day} tabIndex={d.day === shown.day ? 0 : -1} aria-pressed={d.day === shown.day} aria-label={sayDay(d, board.today)} title={sayDay(d, board.today)} onClick={() => choose(d.day)}>
              {timed(d).map((s) => (
                <i key={s.key} className={isDone(s) ? 'done' : lit(s, d.day)} data-tone={s.of.tone} data-of={s.of.p.id} style={{ height: `${(s.x.minutes / most) * 100}%` }} />
              ))}
              {(i + monday) % (7 * every) === 0 || (i === 0 && monday % (7 * every) < 4) ? <span>{dayName(d.day)}</span> : null}
            </button>
          ))}
          {goals.map(({ p, g, i }, k) => (
            <span key={`${p.p.id}${g.id}`} data-of={p.p.id} className={`pb-goal ${rows[k].left ? '' : 'right'}`} data-tone={p.tone} title={`${p.p.title}: ${g.title}, ${dayName(g.date)}`} style={{ left: `${((i + 0.5) / n) * 100}%`, top: rows[k].row * 19 }}>
              <em>{p.p.title}, {dayName(g.date)}</em>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ each project on a line of its own */

function Lanes({ board, shown, pick, choose, step, open, flip, onMenu, all, setAll, lit }: View & { all: boolean; setAll: (on: boolean) => void }) {
  const days = all ? board.days : board.days.slice(0, 7);
  const most = Math.max(45, ...days.flatMap((d) => board.projects.map((p) => timed(d).reduce((n, s) => n + (s.of.p.id === p.p.id ? s.x.minutes : 0), 0))));
  const list = timed(shown);
  return (
    <>
      <section className="xp-card pb-today pb-strip" aria-label={wordOf(shown.day, board.today)}>
        <header>
          <div>
            <h2>{wordOf(shown.day, board.today)}</h2>
            <p>
              {date(shown.day, { weekday: shown.day === board.today ? 'long' : undefined, day: 'numeric', month: 'long' })}
              {shown.day !== board.today && <button onClick={() => choose(board.today)}>Back to today</button>}
            </p>
          </div>
          <span>{shown.minutes ? hours(shown.minutes) : shown.steps.length ? 'Done' : 'Free'}</span>
        </header>
        {list.length ? (
          <div className="pb-flow">
            {list.map((s) => (
              <StepBlock key={s.key} s={s} hot={lit(s, '')} on={pick === s.key} today={board.today} pick={() => step(s, shown.day)} style={{ flexGrow: s.x.minutes }} />
            ))}
          </div>
        ) : (
          <p className="pb-none">Nothing is planned for this day.</p>
        )}
      </section>
      <section className="pb-box pb-lanes" aria-label="Each project">
        <header>
          <h2>{all ? 'The whole plan' : 'Next 7 days'}</h2>
          <ViewSwitch label="How far" value={all} onPick={setAll} names={['Week', 'Whole plan']} />
        </header>
        <div className={`pb-scroll ${all ? 'all' : ''}`} style={{ '--n': days.length } as CSSProperties} onKeyDown={arrows}>
          <div className="pb-lane pb-heads">
            <span />
            <div>
              {days.map((d, i) => (
                <button key={d.day} data-day={d.day} className={d.day === shown.day ? 'on' : ''} tabIndex={d.day === shown.day || (!i && !days.includes(shown)) ? 0 : -1} aria-pressed={d.day === shown.day} aria-label={sayDay(d, board.today)} title={sayDay(d, board.today)} onClick={() => choose(d.day)}>
                  {all ? (i % 7 ? '' : <em>{dayName(d.day)}</em>) : <><b>{date(d.day, { weekday: 'short' })}</b> {date(d.day, { day: 'numeric' })}</>}
                </button>
              ))}
            </div>
            <span />
          </div>
          {board.projects.map((p) => {
            const g = p.goals[0];
            return (
              <div key={p.p.id} className={`pb-lane ${p.off ? 'off' : ''}`} data-of={p.p.id} onContextMenu={(e) => (e.preventDefault(), onMenu(p, e.clientX, e.clientY))}>
                <div className="pb-who">
                  <Dot p={p} flip={() => flip(p)} />
                  <button title={`Open ${p.p.title}`} onClick={() => open(p)}>
                    <b>{p.p.title}</b>
                    {g && <span>{g.exam ? 'Exam' : g.title}, {dayName(g.date)}</span>}
                  </button>
                </div>
                <div className="pb-line">
                  {days.map((d) => (
                    <span key={d.day} className={d.day === shown.day ? 'on' : ''}>
                      {timed(d).filter((s) => s.of.p.id === p.p.id).map((s) => (
                        <button key={s.key} className={`pb-block ${lit(s, d.day)} ${isDone(s) ? 'done' : ''} ${pick === s.key ? 'on' : ''}`} tabIndex={all ? -1 : undefined} data-tone={p.tone} style={{ height: `${(s.x.minutes / most) * 100}%` }} title={`${s.x.title}, ${s.x.minutes} min`} aria-label={s.x.title} onClick={() => step(s, d.day)}>
                          {!all && <Icon name={STEP_ICON[s.x.kind]} size={15} />}
                        </button>
                      ))}
                    </span>
                  ))}
                </div>
                {g ? <span className="pb-left" title={`${g.title}, ${dayName(g.date)}`}><b>{daysBetween(board.today, g.date)}</b>days</span> : <span />}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ the step that was picked */

function StepBar({ s, day, today, close, open }: { s: BoardStep; day: string; today: string; close: () => void; open: () => void }) {
  const { update } = useStore();
  const go = useOpenStep({ page: 'projects', id: '' });
  const done = isDone(s);
  return (
    <section className="pb-bar" aria-label={s.x.title}>
      <span className="pb-ico" data-tone={s.of.tone} data-of={s.of.p.id}><Icon name={STEP_ICON[s.x.kind]} size={20} /></span>
      <div>
        <b>{s.x.title}</b>
        <span>{[s.of.p.title, wordOf(day, today), s.x.minutes > 0 && `${s.x.minutes} min`, noteOf(s.x, today)].filter(Boolean).join(', ')}</span>
      </div>
      <p>
        <button className="btn" onClick={open}>Open project</button>
        {byHand(s.x) && <button className="btn" onClick={() => update((d) => tickStep(d, s.x, !done))}>{done ? 'Not done yet' : 'Mark as done'}</button>}
        <button className="btn primary" onClick={() => go(s.x)}>{s.x.kind === 'upload' ? 'Add slides' : s.x.missing ? 'Make it' : done ? 'Open' : 'Start'}</button>
        <button className="icon-btn" aria-label="Close" title="Close" onClick={close}><Icon name="x" size={18} /></button>
      </p>
    </section>
  );
}
