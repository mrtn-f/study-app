/*
 * What the study projects have planned (lib/projectPlan.ts): <PlanCard/> with today or the whole week, on Home for all
 * projects and on a project's page for that one; <StepRow/> is one step. A click goes to where it is done, the circle
 * ticks what the app can't see by itself.
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { Dataset, Project } from '../types';
import { useStore, useUi } from '../store';
import { useNav, type StudyPage } from '../nav';
import { useStartSession } from './SideShell';
import { queueFor, reviewMinutes } from '../lib/derived';
import { DUE_SCOPE, lectureScope } from '../lib/examPlan';
import { TERM_DAYS } from '../lib/home';
import { studyDay, todayKey } from '../lib/ids';
import { lectureOfDocs, setRead } from '../lib/lectures';
import { openProjectFiles } from '../lib/projectBus';
import { dayName, docsOf, plusDays, projectOf, setRuled, setSessionDone, setTaskDone, weekdayName } from '../lib/projects';
import { projectPlan, shownSteps, weekPlan, type Step } from '../lib/projectPlan';
import { Icon } from './Icon';
import '../styles/projects.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const hours = (min: number) => (min < 90 ? `${min} min` : `${Math.round((min / 60) * 2) / 2} h`);
export const whenDue = (day: string, today = todayKey()) => (day < today ? `since ${dayName(day)}` : day === today ? 'today' : day === plusDays(today, 1) ? 'tomorrow' : weekdayName(day));

/** done or open again, for what the user ticks */
export function tickStep(d: Dataset, x: Step, on: boolean): Dataset {
  const s = projectOf(d, x.projectId)?.sessions.find((y) => y.id === x.s.id);
  if (!s) return d;
  if (x.rule) return setRuled(d, x.projectId, s, x.rule, on);
  if (x.textId) return { ...d, items: d.items.map((i) => (i.id === x.textId ? { ...i, readAt: on ? Date.now() : undefined } : i)) };
  if (x.task) return setTaskDone(d, x.projectId, s, x.task.id, on);
  const docs = docsOf(d, s);
  if (x.kind === 'read' && docs.length) return setRead(d, lectureOfDocs(d, docs, s.as), on);
  return setSessionDone(d, x.projectId, s, on);
}

export function useOpenStep(back: { page: StudyPage; id: string }) {
  const nav = useNav();
  const start = useStartSession();
  return (x: Step) => {
    // not made yet: on the lecture's page it can be, and without files those come first
    if (x.missing) return x.itemId ? nav.openStudy('lecture', x.itemId) : openProjectFiles(x.projectId, x.s.id);
    if (x.kind === 'cards') return start({ kind: 'review', deckId: lectureScope(x.itemId!), back });
    if (x.kind === 'quiz') return start({ kind: 'quiz', deckId: `qz:${x.quiz!.id}`, back });
    if (x.textId) return nav.openItem(x.textId);
    if (x.kind === 'read' && x.itemId) return nav.openStudy('lecture', x.itemId);
    if (x.kind === 'exercise' && x.itemId) return nav.openItem(x.itemId);
    if (x.kind === 'upload' || x.kind === 'read') return openProjectFiles(x.projectId, x.more ? '' : x.s.id);
    nav.openStudy('project', x.projectId);
  };
}

/** so many steps are listed at first, so Home fits the window */
const ROOM = 8;
const ICON = { text: 'circle', upload: 'upload', cards: 'cards', quiz: 'quiz', read: 'circle', exercise: 'circle', task: 'circle' } as const;
export function StepRow({ x, sub, open, today }: { x: Step; sub?: ReactNode; open: (x: Step) => void; today?: string }) {
  const { update } = useStore();
  const done = x.done !== undefined;
  const byHand = x.kind === 'read' || (x.kind === 'text' && !x.missing) || x.kind === 'exercise' || x.kind === 'task';
  const due = done ? '' : x.due ? `due ${whenDue(x.due, today)}` : x.late ? `overdue ${whenDue(x.late, today)}` : '';
  return (
    <div className={`pj-step ${done ? 'done' : ''}`}>
      {byHand ? (
        <button className="pj-tick" role="checkbox" aria-checked={done} aria-label={x.title} title={done ? 'Not done yet' : x.kind === 'read' || x.kind === 'text' ? 'Mark as read' : 'Done'} onClick={() => update((d) => tickStep(d, x, !done))}>
          {done && <Icon name="check" size={13} stroke={3} />}
        </button>
      ) : (
        <span className="pj-ico">
          <Icon name={done ? 'check' : ICON[x.kind]} size={18} />
        </span>
      )}
      <button className="pj-go" onClick={() => open(x)}>
        <b>{x.title}</b>
        <span>{[sub, !done && x.missing && 'not made yet', due].filter(Boolean).join(', ')}</span>
      </button>
      {!done && x.minutes > 0 && <span className="pj-min">{x.minutes} min</span>}
    </div>
  );
}

/** the light card: what is planned for today, or day by day for the week.
 *  `bare`: without the card around it (a widget brings its own); `columns`: at most that many beside each other (fewer where they would get too narrow to read), else as many as fit */
export function PlanCard({ project, now, preview, bare, columns, rows }: { project?: Project; now: number; preview?: boolean; bare?: boolean; columns?: number; /** so many steps are listed at first */ rows?: number }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const start = useStartSession();
  const back = project ? { page: 'project' as const, id: project.id } : { page: 'start' as const, id: '' };
  const open = useOpenStep(back);
  const week = ui[TERM_DAYS] === 'week';
  const today = todayKey(new Date(studyDay(now)));
  const days = useMemo(() => (project ? projectPlan(data, project, now).days.slice(0, 7) : weekPlan(data, now)), [data, project, now]);
  const cards = useMemo(() => (project ? 0 : queueFor(data, DUE_SCOPE, now).length), [data, project, now]);
  const t = days[0];
  const [all, setAll] = useState(false);
  const steps = shownSteps(t.steps);
  const room = (rows ?? ROOM) - (cards ? 1 : 0);
  const shown = all || steps.length <= room ? steps : steps.slice(0, room);
  const left = t.steps.filter((x) => x.done === undefined);
  const min = t.minutes + (cards ? reviewMinutes(cards) : 0);
  const review = () => start({ kind: 'review', deckId: DUE_SCOPE, back });
  const names = new Map(data.projects?.map((p) => [p.id, p.title]));
  const first = left.find((x) => x.kind !== 'upload' && !x.missing) ?? left[0];
  const go = cards ? review : first && (() => open(first));
  const of = (x: Step) => (project ? '' : names.get(x.projectId));
  return (
    <section className={`${bare ? '' : 'xp-card '}pj-card ${week ? 'week' : ''}`} data-part="plan" aria-label="Plan">
      <header>
        <h2>{week ? `This week, ${hours(days.reduce((n, d) => n + d.minutes, cards ? reviewMinutes(cards) : 0))}` : !left.length && !cards ? (t.steps.length ? 'Done for today' : t.rest ? 'Day off' : 'Nothing planned today') : `Today, ${hours(min)}`}</h2>
        <div className="seg-pick" role="radiogroup" aria-label="Plan for">
          {(['today', 'week'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={week === (v === 'week')} className={week === (v === 'week') ? 'on' : ''} onClick={() => setUi(TERM_DAYS, v)}>
              {v === 'today' ? 'Today' : 'Week'}
            </button>
          ))}
        </div>
        {go && !week && (
          <button className="btn primary pj-start" onClick={go} tabIndex={preview ? -1 : undefined}>
            {t.steps.some((x) => x.done !== undefined) ? 'Go on' : 'Start'}
          </button>
        )}
      </header>
      <div className="pj-body">{week ? (
        <ol className="pj-week">
          {days.map((d) => (
            <li key={d.day}>
              <div>
                <b>{d.day === today ? 'Today' : weekdayName(d.day).split(' ')[0].replace(',', '')}</b>
                <span>{d.day === today ? '' : dayName(d.day)}</span>
              </div>
              <ul>
                {d.day === today && cards > 0 && (
                  <li>
                    <button onClick={review}>
                      <b>{plural(cards, 'card')} to review</b>
                    </button>
                  </li>
                )}
                {shownSteps(d.steps).map((x) => (
                  <li key={x.key} className={x.done !== undefined ? 'done' : ''}>
                    <button onClick={() => open(x)}>
                      <b>{x.title}</b>
                      {!project && <span>{of(x)}</span>}
                    </button>
                  </li>
                ))}
                {!d.steps.length && <li className="none">{d.rest ? 'Day off' : 'Free'}</li>}
              </ul>
              <span className="pj-min">{d.minutes ? hours(d === t ? min : d.minutes) : ''}</span>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <div className="pj-steps" style={columns ? { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, max(150px, (100% - ${(columns - 1) * 36}px) / ${columns})), 1fr))` } : undefined}>
            {cards > 0 && (
              <div className="pj-step">
                <span className="pj-ico">
                  <Icon name="cards" size={18} />
                </span>
                <button className="pj-go" onClick={review}>
                  <b>{plural(cards, 'card')} to review</b>
                  <span>from earlier</span>
                </button>
                <span className="pj-min">{reviewMinutes(cards)} min</span>
              </div>
            )}
            {shown.map((x) => (
              <StepRow key={x.key} x={x} sub={of(x)} open={open} today={today} />
            ))}
          </div>
          {shown.length < steps.length && (
            <button className="pj-all" onClick={() => setAll(true)}>
              {steps.length - shown.length} more
            </button>
          )}
        </>
      )}</div>
    </section>
  );
}
