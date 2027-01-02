/*
 * The plan of a study project until a chosen day (CatchUpPlan): simple = an order, advanced = a timeline with a bar for each
 * track, minutes a day and the shares of a day on which bars overlap. The strip below shows what every day gets; a click on one lists its tasks (a long
 * plan: its week). Used by the
 * setup slides and by "Plan" on a project's page. Pure part: lib/projectPlan.ts.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Press } from 'react';
import type { CatchUpPlan, Dataset, PlanTrack, Project } from '../types';
import { longDay } from '../lib/examPlan';
import { todayKey } from '../lib/ids';
import { firstBars, projectPlan, shownSteps, trackOf, tracksOf, type PlanDay } from '../lib/projectPlan';
import { dayName, daysBetween, plusDays, projectOf, weekdayName } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { SwitchRow } from './Slides';
import '../styles/projectSetup.css';

const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
/** longer plans are shown by weeks */
const WEEKS = 42;
const low = (s: string) => s[0].toLowerCase() + s.slice(1);
export const time = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${Math.round(m % 60)} min` : ''}` : `${Math.round(m)} min`);
const sums = (x: PlanDay) => {
  const out: Record<PlanTrack, number> = { units: 0, second: 0, cards: 0 };
  for (const s of x.steps) if (s.done === undefined) out[trackOf(s)] += s.minutes;
  return out;
};

/** `d` holds the project `p` as it is being changed; `goal` = the day it all leads to */
export function PlanEditor({ d, p, goal, onChange }: { d: Dataset; p: Project; goal?: string; onChange: (patch: Pick<Partial<Project>, 'catchUp' | 'restDays'>) => void }) {
  const today = todayKey();
  const t = typeOf(p);
  const c = p.catchUp;
  const rest = p.restDays ?? [];
  const [day, setDay] = useState('');
  // the tasks of a clicked day come into sight
  const [seen, setSeen] = useState(0);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => void (seen && detail.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })), [seen]);
  const [last, setLast] = useState<CatchUpPlan | undefined>(c);
  const q = projectOf(d, p.id)!;
  const plan = useMemo(() => (c ? projectPlan(d, q, Date.now(), true) : undefined), [d, q, c]);
  const tracks = useMemo(() => (c ? tracksOf(d, q) : []), [d, q, c]);
  const set = (x: Partial<CatchUpPlan>) => {
    const next = { ...(c ?? { until: '', from: today }), ...x };
    setLast(next);
    onChange({ catchUp: next });
  };
  const first = goal && goal > plusDays(today, 8) ? plusDays(goal, -7) : plusDays(today, 14);
  const quick = [...(goal && goal > plusDays(today, 8) ? [[plusDays(goal, -7), `A week before the ${t.goal.name}`]] : []), [plusDays(today, 14), 'In two weeks'], [plusDays(today, 28), 'In four weeks']];
  const own = !!c?.bars;
  // what is still held until then is in the plan already
  const coming = useMemo(() => {
    const ahead = (kind: 'lecture' | 'exercise') => (c ? q.sessions.filter((s) => s.kind === kind && !s.off && !s.done && s.date && s.date > today && s.date <= c.until).length : 0);
    const parts = ([['lecture', t.unit], ['exercise', t.second]] as const).flatMap(([k, w]) => { const n = ahead(k); return n ? [`${n} ${low(n === 1 ? w.one : w.many)}`] : []; });
    return parts.length ? `With the ${parts.join(' and ')} still to come until ${dayName(c!.until)}, each from its day on.` : '';
  }, [q, c, t, today]);
  const shown = plan?.days.find((x) => x.day === day) ?? plan?.days[0];
  const first7 = plan && shown ? Math.floor(plan.days.indexOf(shown) / 7) * 7 : 0;
  const open = !plan || !shown ? [] : plan.days.length > WEEKS ? plan.days.slice(first7, first7 + 7) : [shown];
  const total = open.reduce((n, x) => n + x.minutes, 0);
  const busy = shown ? tracks.filter((k) => c?.bars?.some((b) => b.track === k && b.from <= shown!.day && shown!.day <= b.to)) : [];
  const days = plan?.days.filter((x) => !x.rest).length ?? 1;
  return (
    <div style={{ '--pe-c': p.color } as CSSProperties}>
      <div className="sl-list" style={{ marginTop: 22 }}>
        <SwitchRow on={!!c} title="Spread everything that is open" text="A portion for each day until the day you choose. A missed day spreads over the rest." onChange={(on) => onChange({ catchUp: on ? (last ?? { until: first, from: today }) : undefined })} />
      </div>
      {c && plan && (
        <>
          <p className="sl-k">Done by</p>
          <div className="sl-week pe-until">
            <input type="date" aria-label="Done by" min={plusDays(today, 1)} value={c.until} onChange={(e) => e.target.value && set({ until: e.target.value, ...(c.bars ? { bars: fit(c.bars, c.until, e.target.value) } : {}) })} />
            {quick.map(([k, name]) => (
              <button key={name} type="button" aria-pressed={c.until === k} className={c.until === k ? 'on' : ''} onClick={() => set({ until: k, ...(c.bars ? { bars: fit(c.bars, c.until, k) } : {}) })}>
                {name}
              </button>
            ))}
          </div>
          <div className="pe-mode">
            <div className="seg-pick" role="radiogroup" aria-label="Kind of plan">
              <button type="button" role="radio" aria-checked={!own} className={own ? '' : 'on'} onClick={() => own && set({ bars: undefined, shares: undefined, minutes: undefined })}>
                Simple
              </button>
              <button type="button" role="radio" aria-checked={own} className={own ? 'on' : ''} onClick={() => !own && set({ bars: firstBars(tracks, today, c.until) })}>
                Advanced
              </button>
            </div>
            <span>{own ? 'When you do what, day by day' : 'In which order you do it'}</span>
          </div>
          {!own ? (
            <div className="pe-orders" role="radiogroup" aria-label="Order">
              {(
                [
                  ['together', 'At the same time', `Each ${low(t.unit.one)} with what belongs to it, no ${low(t.second.one)} before its ${low(t.unit.many)}`],
                  ['seq', 'One after the other', `First all ${low(t.unit.many)}, then all ${low(t.second.many)}`],
                  ['rev', 'The other way round', `First all ${low(t.second.many)}, then all ${low(t.unit.many)}`],
                  ['new', 'Keep up first', 'New material on its day, the old in between'],
                ] as [NonNullable<CatchUpPlan['order']>, string, string][]
              ).map(([id, name, text]) => (
                <button key={id} type="button" role="radio" aria-checked={(c.order ?? 'together') === id} className={`sl-pick ${(c.order ?? 'together') === id ? 'on' : ''}`} onClick={() => set({ order: id })}>
                  <span>
                    <b>{name}</b>
                    <span>{text}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="pe-lanes" role="group" aria-label="When you do what. Move a bar, or pull its ends">
              {tracks.map((k) => (
                <Lane key={k} track={k} name={t.tracks[k]} bar={c.bars!.find((b) => b.track === k)} from={today} until={c.until} onChange={(b) => set({ bars: [...c.bars!.filter((x) => x.track !== k), ...(b ? [{ ...b, track: k }] : [])] })} />
              ))}
            </div>
          )}
          {coming && <p className="sl-hint">{coming}</p>}
          <Strip days={plan.days} tracks={tracks} names={t.tracks} on={shown?.day} onPick={(k) => (setDay(k), setSeen((n) => n + 1))} />
          {shown && (
            <div className="pe-day" ref={detail}>
              <div>
                <b>{open.length > 1 ? `${dayName(open[0].day)} to ${dayName(open[open.length - 1].day)}` : shown.day === today ? 'Today' : longDay(shown.day)}</b>
                <span>{total ? time(total) : open.every((x) => x.rest) ? 'A day off' : 'Nothing planned'}</span>
              </div>
              {own && busy.length > 1 && !shown.rest && (
                <div className="pe-shares">
                  {busy.map((k) => {
                    const all = busy.reduce((n, x) => n + (c.shares?.[shown.day]?.[x] ?? 1), 0);
                    const mine = c.shares?.[shown.day]?.[k] ?? 1;
                    return (
                      <label key={k}>
                        <span>{t.tracks[k]} <b>{Math.round((mine / all) * 100)} %</b></span>
                        <input type="range" min={5} max={95} step={5} value={Math.round((mine / all) * 100)} aria-label={`Share of ${t.tracks[k]}`} onChange={(e) => {
                          // the others keep their proportion among themselves
                          const v = Number(e.target.value);
                          const others = all - mine || 1;
                          set({ shares: { ...c.shares, [shown.day]: Object.fromEntries(busy.map((x) => [x, x === k ? v : ((c.shares?.[shown.day]?.[x] ?? 1) / others) * (100 - v)])) as Record<PlanTrack, number> } });
                        }} />
                      </label>
                    );
                  })}
                </div>
              )}
              {open.some((x) => x.steps.length) && (
                <div className="pe-steps" aria-live="polite">
                  {open.filter((x) => x.steps.length).map((x) => (
                    <section key={x.day} aria-label={longDay(x.day)}>
                      {open.length > 1 && <h4>{x.day === today ? 'Today' : weekdayName(x.day)}</h4>}
                      <ul>
                        {shownSteps(x.steps).map((s) => (
                          <li key={s.key} className={s.done === undefined ? '' : 'done'}>
                            <i className={trackOf(s)} aria-hidden="true" />
                            <span>{s.title}{s.kind === 'exercise' && s.handIn && s.due ? <small>hand in {weekdayName(s.due)}</small> : null}</span>
                            <em>{s.done !== undefined ? 'done' : s.minutes ? time(s.minutes) : ''}</em>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}
          {own && (
            <div className="pe-min">
              <label>
                <span>Time a day</span>
                <select value={c.minutes ?? 0} onChange={(e) => set({ minutes: Number(e.target.value) || undefined })}>
                  <option value={0}>As much as it takes</option>
                  {[30, 45, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{time(m)}</option>)}
                </select>
              </label>
              <p className={`sl-hint ${plan.later ? 'warn' : ''}`}>
                {plan.later ? `Not enough time: ${tracks.filter((k) => plan.missing?.[k]).map((k) => `${t.tracks[k]} ${time(plan.missing![k]!)}`).join(', ')} without a place.` : 'Enough time for everything.'}
              </p>
            </div>
          )}
          {!own && <p className="sl-hint">{plan.open ? `About ${time(Math.max(5, Math.round(plan.minutes / days / 5) * 5))} a day on ${days} ${days === 1 ? 'day' : 'days'}, for ${plan.open} ${plan.open === 1 ? 'step' : 'steps'}.` : 'Nothing is open right now.'}</p>}
          <p className="sl-k">Days off</p>
          <div className="sl-week">
            {WEEK.map(([n, label]) => (
              <button key={n} type="button" aria-pressed={rest.includes(n)} className={rest.includes(n) ? 'on' : ''} disabled={!rest.includes(n) && rest.length >= 6} onClick={() => onChange({ restDays: rest.includes(n) ? rest.filter((x) => x !== n) : [...rest, n] })}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** bars that went to the end still do when the end moves */
const fit = (bars: NonNullable<CatchUpPlan['bars']>, was: string, until: string) => bars.map((b) => ({ ...b, from: b.from > until ? until : b.from, to: b.to >= was || b.to > until ? until : b.to }));

/** what each day gets, the tracks above each other; a long plan is put together by weeks */
function Strip({ days, tracks, names, on, onPick }: { days: PlanDay[]; tracks: PlanTrack[]; names: Record<PlanTrack, string>; on?: string; onPick: (day: string) => void }) {
  const weeks = days.length > WEEKS;
  const cols = weeks ? Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => days.slice(i * 7, i * 7 + 7)) : days.map((x) => [x]);
  const all = cols.map((list) => list.map(sums).reduce((a, b) => ({ units: a.units + b.units, second: a.second + b.second, cards: a.cards + b.cards })));
  const max = Math.max(weeks ? 200 : 60, ...all.map((x) => x.units + x.second + x.cards));
  const each = cols.length > 21 ? 7 : cols.length > 15 ? 2 : 1;
  return (
    <>
      <div className="pe-strip" style={{ '--n': cols.length } as CSSProperties}>
        {cols.map((list, i) => {
          const x = list[0];
          const sum = all[i].units + all[i].second + all[i].cards;
          const label = `${weeks ? 'Week from ' : ''}${longDay(x.day)}: ${x.rest && !weeks ? 'day off' : time(sum)}`;
          const mark = weeks ? i % 2 === 0 : i % each === 0;
          return (
            <button key={x.day} type="button" className={`${on && list.some((y) => y.day === on) ? 'on' : ''} ${x.rest && !weeks ? 'rest' : ''}`} aria-pressed={!!on && list.some((y) => y.day === on)} aria-label={label} title={label} onClick={() => onPick(x.day)}>
              <span className="pe-col">{tracks.map((k) => <i key={k} className={k} style={{ height: `${(all[i][k] / max) * 100}%` }} />)}</span>
              <span className="pe-d">{mark ? (i === 0 || weeks || x.day.endsWith('-01') ? dayName(x.day) : Number(x.day.slice(8))) : ''}</span>
            </button>
          );
        })}
      </div>
      <div className="pe-key" aria-hidden="true">{tracks.map((k) => <span key={k}><i className={k} /> {names[k]}</span>)}</div>
    </>
  );
}

/** one track: its bar is moved, or pulled at its ends; ← → move it by a day, with ⇧ its end */
function Lane({ track, name, bar, from, until, onChange }: { track: PlanTrack; name: string; bar?: { from: string; to: string }; from: string; until: string; onChange: (b: { from: string; to: string } | undefined) => void }) {
  const lane = useRef<HTMLDivElement>(null);
  const n = Math.max(1, daysBetween(from, until) + 1);
  if (!bar)
    return (
      <button type="button" className="pe-lane empty" onClick={() => onChange({ from, to: until })}>
        {name}: not planned. Click to add it
      </button>
    );
  const a = Math.min(n - 1, Math.max(0, daysBetween(from, bar.from)));
  const b = Math.min(n - 1, Math.max(a, daysBetween(from, bar.to)));
  const put = (x: number, y: number) => onChange({ from: plusDays(from, x), to: plusDays(from, y) });
  const grab = (e: Press, what: 'move' | 'start' | 'end') => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget.closest('.pe-bar') as HTMLElement).focus();
    const w = lane.current!.clientWidth / n;
    const x0 = e.clientX;
    let at = 0;
    const move = (ev: PointerEvent) => {
      const k = Math.round((ev.clientX - x0) / w);
      if (k === at) return;
      at = k;
      if (what === 'start') put(Math.max(0, Math.min(b, a + k)), b);
      else if (what === 'end') put(a, Math.min(n - 1, Math.max(a, b + k)));
      else {
        const s = Math.max(-a, Math.min(n - 1 - b, k));
        put(a + s, b + s);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return (
    <div className="pe-lane" ref={lane}>
      <div
        className={`pe-bar ${track}`}
        role="slider"
        tabIndex={0}
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={n - 1}
        aria-valuenow={a}
        aria-valuetext={`${dayName(bar.from)} to ${dayName(bar.to)}`}
        title={`${name}, ${dayName(plusDays(from, a))} to ${dayName(plusDays(from, b))}`}
        style={{ left: `${(a / n) * 100}%`, width: `${((b - a + 1) / n) * 100}%` }}
        onPointerDown={(e) => grab(e, 'move')}
        onKeyDown={(e) => {
          const k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (!k) return;
          e.preventDefault();
          if (e.shiftKey) put(a, Math.min(n - 1, Math.max(a, b + k)));
          else if (a + k >= 0 && b + k < n) put(a + k, b + k);
        }}
      >
        <i onPointerDown={(e) => grab(e, 'start')} />
        <span>{name}</span>
        <i onPointerDown={(e) => grab(e, 'end')} />
      </div>
    </div>
  );
}
