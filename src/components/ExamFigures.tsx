/*
 * The Exams widget in its three designs: Rings, Glasses and Road (lib/homeGrid.ts DESIGNS). The number is the days left,
 * what is filled is the share of cards you know. A click opens the exam plan. Measures: lib/examFigures.ts.
 */
import { useContext, type CSSProperties, type ReactNode } from 'react';
import type { Exam } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { comingExams, knownShare } from '../lib/examPlan';
import { examName, ringsFor, roadFor, roadStart, tilesFor, wave, TILE_GAP } from '../lib/examFigures';
import { daysLeftWords } from '../lib/home';
import { daysBetween } from '../lib/projects';
import { todayKey } from '../lib/ids';
import { usePlan } from '../pages/Exam';
import { useCalendarExams } from './ExamDialog';
import { HomeCtx, useBox } from './HomeWidgets';
import '../styles/examFigures.css';

interface One { x: Exam; days: number }

export function ExamFigures({ design }: { design: string }) {
  const { data } = useStore();
  const { now } = useContext(HomeCtx);
  useCalendarExams();
  const [ref, { w, h }] = useBox<HTMLDivElement>();
  const today = todayKey(new Date(now));
  const list = comingExams(data).map((x) => ({ x, days: daysBetween(today, x.date) })).filter((o) => o.days >= 0);
  const Design = design === 'glass' ? Glasses : design === 'road' ? Road : Rings;
  return (
    <div className="xf" ref={ref}>
      {!list.length ? <p className="hm-none">No exam planned yet. New, then Exam plan makes one.</p> : w > 0 && h > 0 && <Design list={list} w={w} h={h} />}
    </div>
  );
}

/** an exam as a button that says everything the picture shows */
function Exam1({ o, className, style, children }: { o: One; className: string; style?: CSSProperties; children: (known: number) => ReactNode }) {
  const nav = useNav();
  const known = knownShare(usePlan(o.x)!);
  const day = new Date(`${o.x.date}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const words = `${o.x.title}, ${day}: ${daysLeftWords(o.days).join('')}, ${known} % of the cards known`;
  return (
    <button className={className} style={style} title={words} aria-label={words} onClick={() => nav.openStudy('exam', o.x.id)}>
      {children(known)}
    </button>
  );
}
const num = (n: number) => (n ? String(n) : 'Today');
const unit = (n: number) => (n ? (n === 1 ? 'day' : 'days') : '');
/** the size of the number: as large as wanted, unless it gets too wide */
const fit = (n: number, size: number, width: number) => Math.min(size, width / (num(n).length * 0.6));

const Ring = ({ known, d, line }: { known: number; d: number; line: number }) => (
  <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden="true">
    <circle className="bg" cx={d / 2} cy={d / 2} r={(d - line) / 2} strokeWidth={line} />
    {known > 0 && <circle className="on" cx={d / 2} cy={d / 2} r={(d - line) / 2} strokeWidth={line} pathLength={100} strokeDasharray={`${known} 100`} transform={`rotate(-90 ${d / 2} ${d / 2})`} />}
  </svg>
);

function Rings({ list, w, h }: { list: One[]; w: number; h: number }) {
  const f = ringsFor(list.length, w, h);
  return (
    <div className={`xf-rings ${f.beside ? 'beside' : ''}`} style={{ gridTemplateColumns: `repeat(${f.cols}, minmax(0, 1fr))` }}>
      {list.slice(0, f.n).map((o) => (
        <Exam1 key={o.x.id} o={o} className="xf-ring">
          {(known) => (
            <>
              <span className="xf-dial" style={{ width: f.d, height: f.d }}>
                <Ring known={known} d={f.d} line={Math.max(4, f.d * 0.085)} />
                <b style={{ fontSize: fit(o.days, f.d * 0.36, f.d * 0.66) }}>{num(o.days)}</b>
                {f.d >= 76 && o.days > 0 && <small>{unit(o.days)}</small>}
              </span>
              <strong>{examName(o.x.title)}</strong>
            </>
          )}
        </Exam1>
      ))}
    </div>
  );
}

function Glasses({ list, w, h }: { list: One[]; w: number; h: number }) {
  const t = tilesFor(list.length, w, h);
  const size = Math.min(t.h * 0.4, t.w * 0.38, 78);
  return (
    <div className={`xf-tiles ${t.h < 84 ? 'low' : ''}`} style={{ gap: TILE_GAP, gridTemplateColumns: `repeat(${t.cols}, minmax(0, 1fr))` }}>
      {list.slice(0, t.n).map((o) => (
        <Exam1 key={o.x.id} o={o} className="xf-tile">
          {(known) => {
            const text = (
              <>
                <span>
                  <b style={{ fontSize: fit(o.days, size, t.w - 28) }}>{num(o.days)}</b>
                  <small>{unit(o.days)}</small>
                </span>
                <strong>{examName(o.x.title)}</strong>
              </>
            );
            return (
              <>
                <span className="xf-in">{text}</span>
                {known > 0 && <span className="xf-in full" aria-hidden="true" style={{ clipPath: `path('${wave(t.w, t.h, known)}')` }}>{text}</span>}
              </>
            );
          }}
        </Exam1>
      ))}
    </div>
  );
}

function Road({ list, w, h }: { list: One[]; w: number; h: number }) {
  const { data } = useStore();
  const now = new Date(useContext(HomeCtx).now);
  const start = roadStart((data.exams ?? []).map((x) => daysBetween(todayKey(now), x.date)));
  const r = roadFor(list.map((o) => o.days), start, now, w, h);
  const top = (r.names ? 26 : 0) + r.pin;
  const line = top + 18;
  return (
    <div className="xf-road" style={{ height: line + 4 + (r.ticks ? 24 : 0) }}>
      <svg width={w} height={line + 16} aria-hidden="true">
        <rect className="way" x={0} y={line - 2} width={w} height={5} rx={2.5} />
        <rect className="next" x={0} y={line - 2} width={r.today} height={5} rx={2.5} />
        {r.stops.map((s, i) => <path key={list[i].x.id} className="stem" d={`M${s.x} ${top - 2}L${s.at} ${line}`} />)}
        <circle className="here" cx={r.today} cy={line + 0.5} r={6} />
      </svg>
      {r.ticks && r.months.map((m) => <small key={m.label} className="xf-day" style={{ left: m.x }}>{m.label}</small>)}
      {r.ticks && <small className="xf-day now" style={{ left: Math.max(18, r.today) }}>Today</small>}
      {r.stops.map((s, i) => (
        <Exam1 key={list[i].x.id} o={list[i]} className="xf-stop" style={{ left: s.x, width: Math.max(r.pin, s.room) }}>
          {(known) => (
            <>
              {r.names && <strong>{examName(list[i].x.title)}</strong>}
              <span className="xf-dial" style={{ width: r.pin, height: r.pin }}>
                <Ring known={known} d={r.pin} line={Math.max(4, r.pin * 0.1)} />
                <b style={{ fontSize: fit(list[i].days, r.pin * 0.38, r.pin * 0.66) }}>{num(list[i].days)}</b>
              </span>
            </>
          )}
        </Exam1>
      ))}
    </div>
  );
}
