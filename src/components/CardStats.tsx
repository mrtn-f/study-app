/*
 * Flashcards → Stats: how reviewing goes, for all sets or the open superset (numbers: lib/cardStats.ts). One hue
 * everywhere (the theme's accent, --st), darker / lighter for more / less; pointing at a mark (or tapping it) names it.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Dataset } from '../types';
import { setAside } from '../lib/reviewEnd';
import { openSetAside } from './SetAside';
import { cardStats, dayPlus, rate, type CardStats as Stats, type Stage } from '../lib/cardStats';
import { cardFace } from '../lib/cardFormat';
import { fmtMinutes, type FocusStats } from '../lib/focus';
import { Md } from './CardView';
import { HiddenPicture } from './HiddenPicture';
import '../styles/stats.css';

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
const dateLabel = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const shortDate = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
/** recall from fewer answers than this says little, so it isn't drawn */
const ENOUGH = 5;

export function CardStats({ data, groupId, onSet, onCard }: { data: Dataset; groupId: string; onSet: (id: string) => void; onCard: (deckId: string, cardId: string) => void }) {
  const s = useMemo(() => cardStats(data, groupId), [data, groupId]);
  const aside = useMemo(() => setAside(data, groupId ? `g:${groupId}` : '').length, [data, groupId]);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // starts at the top, wherever the piles were scrolled to; scrolling takes the tooltip away
  useEffect(() => {
    root.current?.scrollIntoView({ block: 'start' });
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [groupId]);
  const total = Object.values(s.stages).reduce((a, b) => a + b, 0);
  const focus = s.focus?.total ? <Focus f={s.focus} /> : null;
  if (!total)
    return (
      <>
        <p className="pl-none">No cards here yet.</p>
        {focus && <div className="st">{focus}</div>}
      </>
    );
  const answered = s.days.some((d) => d.answers) || s.best > 0;
  const now = rate(s.recall);
  const then = rate(s.before);
  const change = now !== null && then !== null && s.before.asked >= ENOUGH ? Math.round((now - then) * 100) : 0;
  // one tooltip for all charts: every mark carries its words in data-tip
  const point = (e: React.PointerEvent) => {
    const m = (e.target as Element).closest<HTMLElement>('[data-tip]');
    if (!m) return setTip(null);
    const r = m.getBoundingClientRect();
    setTip({ x: Math.min(window.innerWidth - 110, Math.max(110, r.left + r.width / 2)), y: r.top, text: m.dataset.tip! });
  };
  return (
    <div className="st" ref={root} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setTip(null)}>
      <dl className="st-figs">
        <Fig label="Remembered" value={pct(now)} note={now === null ? 'after your next reviews' : change ? `${change > 0 ? 'up' : 'down'} ${Math.abs(change)} points in 30 days` : 'in the last 30 days'} />
        <Fig label="Streak" value={n(s.streak, 'day')} note={s.best > s.streak ? `longest ${n(s.best, 'day')}` : s.streak ? 'your longest so far' : 'review a card to start one'} />
        <Fig label="Answered today" value={String(s.today)} note={n(s.ahead[0].cards, 'review') + ' waiting'} />
        <Fig label="Learned" value={pct(s.stages.learned / total)} note={`${s.stages.learned} of ${n(total, 'card')}`} />
      </dl>
      {!answered && <p className="pl-none">Charts fill in once you have reviewed a few cards.</p>}

      <Panel title="How well your cards sit" wide>
        <Stages s={s.stages} total={total} />
      </Panel>
      <Panel title="Activity" sub="Answers per day" wide>
        <HeatMap days={s.days} />
      </Panel>
      <Panel title="Remembered, week by week" sub="First answer of the day to cards you had seen before">
        <Trend weeks={s.weeks} />
      </Panel>
      <Panel title="Coming up" sub="Reviews due in the next two weeks">
        <Bars bars={s.ahead.map((a, i) => ({ v: a.cards, label: i === 0 ? 'Today' : i % 3 === 0 ? shortDate(a.day) : '', tip: `${i === 0 ? 'Today' : dateLabel(a.day)}: ${n(a.cards, 'review')}` }))} />
      </Panel>
      <Panel title="Best time of day" sub="Remembered by hour, last 90 days">
        <Bars
          max={1}
          format={(v) => pct(v)}
          bars={s.hours.map((h, i) => ({
            v: h.asked >= ENOUGH ? rate(h)! : 0,
            label: `${i * 3}`,
            tip: `${i * 3}–${i * 3 + 3} h: ${h.asked >= ENOUGH ? `${pct(rate(h))} of ${n(h.asked, 'answer')} remembered` : h.asked ? `only ${n(h.asked, 'answer')} so far` : 'no reviews'}`,
          }))}
        />
      </Panel>
      <Panel title="Hardest cards" sub="Forgotten most often">
        {aside > 0 && (
          <button className="link st-aside" onClick={() => openSetAside(groupId ? `g:${groupId}` : '')}>
            {n(aside, 'card')} set aside
          </button>
        )}
        {s.hard.length ? (
          <ul className="st-hard">
            {s.hard.map((c) => (
              <li key={c.id}>
                <button onClick={() => onCard(c.deckId, c.id)}>
                  {c.hide && <HiddenPicture hide={c.hide} small />}
                  <Md inline src={cardFace(c)} />
                  <span>{c.srs.lapses}×</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pl-none">No card forgotten more than once.</p>
        )}
      </Panel>
      {focus}
      <Panel title="Sets" sub="The shakiest first, last 90 days" wide>
        <table className="st-sets">
          <thead>
            <tr>
              <th>Set</th>
              <th>Remembered</th>
              <th>Learned</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {s.sets.map((x) => (
              <tr key={x.deck.id} onClick={() => onSet(x.deck.id)}>
                <td>
                  <button>
                    <span className="pl-dot" style={{ background: x.deck.color }} />
                    {x.deck.title}
                  </button>
                </td>
                <td>
                  <Meter v={rate(x.recall)} />
                </td>
                <td>
                  {x.learned} of {x.total}
                </td>
                <td>{x.deck.inactive ? 'inactive' : x.due || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      {tip && (
        <div className="st-tip" role="status" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
    </div>
  );
}

function Focus({ f }: { f: FocusStats }) {
  return (
    <Panel title="Focus time" sub={`${fmtMinutes(f.week)} this week, ${fmtMinutes(f.total)} in all`} wide>
      <div className="st-focus">
        <Bars format={fmtMinutes} bars={f.days.map((d) => ({ v: d.minutes, label: new Date(d.day).toLocaleDateString('en-GB', { weekday: 'short' }), tip: `${dateLabel(d.day)}: ${d.minutes ? fmtMinutes(d.minutes) : 'no focus time'}` }))} />
        <ul className="st-lectures" aria-label="Per lecture">
          {f.lectures.slice(0, 6).map((l) => (
            <li key={l.key}>
              <span>{l.title}</span>
              <b>{fmtMinutes(l.minutes)}</b>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

const Fig = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div>
    <dt>{label}</dt>
    <dd>{value}</dd>
    <dd className="st-note">{note}</dd>
  </div>
);

const Panel = ({ title, sub, wide, children }: { title: string; sub?: string; wide?: boolean; children: ReactNode }) => (
  <section className={`st-panel ${wide ? 'wide' : ''}`} aria-label={title}>
    <h2>{title}</h2>
    {sub && <p className="st-sub">{sub}</p>}
    {children}
  </section>
);

const Meter = ({ v }: { v: number | null }) => (
  <span className="st-meter">
    <i>{v !== null && <b style={{ width: `${v * 100}%` }} />}</i>
    {pct(v)}
  </span>
);

const STAGES: { id: Stage; label: string; tip: string }[] = [
  { id: 'learned', label: 'Learned', tip: 'comes back after 3 weeks or more' },
  { id: 'young', label: 'Getting there', tip: 'comes back within 3 weeks' },
  { id: 'learning', label: 'Learning', tip: 'seen, not remembered for a day yet' },
  { id: 'new', label: 'New', tip: 'not seen yet' },
];
function Stages({ s, total }: { s: Stats['stages']; total: number }) {
  return (
    <>
      <div className="st-stack">
        {STAGES.filter((x) => s[x.id]).map((x) => (
          <i key={x.id} className={`sg-${x.id}`} style={{ flexGrow: s[x.id] }} data-tip={`${x.label}: ${n(s[x.id], 'card')}, ${pct(s[x.id] / total)}`} />
        ))}
      </div>
      <ul className="st-legend">
        {STAGES.map((x) => (
          <li key={x.id} title={x.tip}>
            <i className={`sg-${x.id}`} />
            {x.label} <b>{s[x.id]}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

/** a column per week, Monday on top */
export function HeatMap({ days }: { days: Stats['days'] }) {
  // four steps by quartile of the busy days, so one marathon day doesn't pale the rest
  const busy = days.filter((d) => d.answers).map((d) => d.answers).sort((a, b) => a - b);
  const cut = [0.25, 0.5, 0.75].map((q) => busy[Math.floor(q * (busy.length - 1))] ?? 0);
  const step = (v: number) => (v ? 1 + cut.filter((c) => v > c).length : 0);
  const weeks = Math.ceil(days.length / 7);
  const months = Array.from({ length: weeks }, (_, w) => new Date(days[w * 7].day)).map((d, w, all) => (w && all[w - 1].getMonth() !== d.getMonth() ? d.toLocaleDateString('en-GB', { month: 'short' }) : ''));
  return (
    <div className="st-heat" style={{ '--weeks': weeks } as CSSProperties} role="img" aria-label={`${days.reduce((a, d) => a + d.answers, 0)} answers on ${busy.length} days in the last ${weeks} weeks`}>
      <div className="st-months">
        {months.map((m, w) => (
          <span key={w}>{m}</span>
        ))}
      </div>
      <div className="st-days">
        {days.map((d) => (
          <i key={d.day} data-s={step(d.answers)} data-tip={`${dateLabel(d.day)}: ${d.answers ? n(d.answers, 'answer') : 'no reviews'}${d.asked ? `, ${pct(rate(d))} remembered` : ''}`} />
        ))}
      </div>
    </div>
  );
}

function Bars({ bars, max, format = String }: { bars: { v: number; label: string; tip: string }[]; max?: number; format?: (v: number) => string }) {
  const top = max ?? Math.max(1, ...bars.map((b) => b.v));
  const peak = bars.reduce((a, b, i) => (b.v > bars[a].v ? i : a), 0);
  return (
    <div className="st-bars">
      {bars.map((b, i) => (
        <div key={i} data-tip={b.tip}>
          <span className="st-col">
            {i === peak && b.v > 0 && <em>{format(b.v)}</em>}
            <i style={{ height: `${(b.v / top) * 100}%` }} />
          </span>
          <span className="st-tick">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/** a line over the weeks on a 0–100 % axis; weeks with too few answers leave a gap */
function Trend({ weeks }: { weeks: Stats['weeks'] }) {
  // drawn at its real width, so the labels keep their size
  const [W, setW] = useState(480);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 150;
  const L = 44;
  const x = (i: number) => L + 8 + (i / (weeks.length - 1)) * (W - L - 52);
  const y = (v: number) => 10 + (1 - v) * (H - 20);
  const pts = weeks.map((w, i) => ({ w, i, v: w.asked >= ENOUGH ? rate(w) : null }));
  const line = pts.reduce((p, a, i) => (a.v === null ? p : `${p}${i && pts[i - 1].v !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(a.v).toFixed(1)}`), '');
  const last = [...pts].reverse().find((p) => p.v !== null);
  if (!last) return <p className="pl-none">Needs a few reviews of cards you have seen before.</p>;
  return (
    <svg ref={svg} className="st-trend" style={{ height: H + 22 }} viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label={`Remembered per week, now ${pct(last.v)}`}>
      {[0, 0.5, 1].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - 4} y1={y(v)} y2={y(v)} />
          <text x={L - 8} y={y(v) + 4} textAnchor="end">
            {pct(v)}
          </text>
        </g>
      ))}
      <path d={line} />
      {pts.map((p) => (p.v !== null && (p === last || (pts[p.i - 1]?.v ?? null) === null) ? <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={4.5} /> : null))}
      <text className="st-end" x={x(last.i) + 10} y={y(last.v!) + 4}>
        {pct(last.v)}
      </text>
      {pts.map((p) => (
        <g key={p.i}>
          {(weeks.length - 1 - p.i) % 4 === 0 && (
            <text x={x(p.i)} y={H + 16} textAnchor="middle">
              {p.i === weeks.length - 1 ? 'This week' : shortDate(p.w.from)}
            </text>
          )}
          <rect
            x={x(p.i) - x(1) / 2 + x(0) / 2}
            y={0}
            width={x(1) - x(0)}
            height={H}
            data-tip={`${shortDate(p.w.from)} to ${shortDate(dayPlus(p.w.from, 6))}: ${p.v !== null ? `${pct(p.v)} of ${p.w.asked} remembered` : p.w.asked ? `only ${n(p.w.asked, 'answer')}` : 'no reviews'}`}
          />
        </g>
      ))}
    </svg>
  );
}
