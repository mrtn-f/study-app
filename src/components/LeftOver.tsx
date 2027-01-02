/*
 * "3 tasks from yesterday are still open": asks whether they go on top of today or the plan is spread anew
 * (lib/projectLeft.ts). The window opens by itself once a day on Home and the project pages; closed without an answer, the plan
 * stays spread and the plan card keeps a line with the question (<LeftLine/>).
 */
import { useEffect, useMemo, useState } from 'react';
import type { Project } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { todayKey } from '../lib/ids';
import { LEFT, openLeftOver } from '../lib/projectBus';
import { answerLeft, leftMinutes, leftOver, sinceDay, type Left, type LeftAnswer } from '../lib/projectLeft';
import { plusDays, weekdayName } from '../lib/projects';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';
import { toast } from './Toast';

const ASKED = 'left-asked';
const hours = (min: number) => (min < 90 ? `${min} min` : `${Math.round((min / 60) * 2) / 2} h`);
const headline = (left: Left[]) => {
  const n = left.reduce((m, x) => m + x.steps.length, 0);
  const days = [...new Set(left.map((x) => x.from))];
  return `${n} ${n === 1 ? 'task' : 'tasks'} from ${days.length === 1 ? sinceDay(days[0]) : 'the last days'} ${n === 1 ? 'is' : 'are'} still open`;
};

export function LeftLine({ project, now }: { project?: Project; now: number }) {
  const { data } = useStore();
  const left = useMemo(() => leftOver(data, now, project?.id), [data, now, project?.id]);
  if (!left.length) return null;
  return (
    <p className="pj-left">
      <span>{headline(left)}.</span>
      <button onClick={() => openLeftOver(project?.id)}>Decide what happens</button>
    </p>
  );
}

export function LeftOverHost({ works, day }: { works: boolean; day: string }) {
  const { data, demo } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const [only, setOnly] = useState<string | null>(null);
  useEffect(() => {
    const open = (e: Event) => setOnly((e as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener(LEFT, open);
    return () => window.removeEventListener(LEFT, open);
  }, []);
  const key = demo ? `${ASKED}-demo` : ASKED;
  const here = ['start', 'projects', 'project'].includes(nav.page);
  const ask = works && here && ui[key] !== day && only === null && !!data.projects?.some((p) => p.leftOver);
  useEffect(() => {
    if (!ask) return;
    const t = window.setTimeout(() => {
      if (document.querySelector('.modal-back') || !leftOver(data).length) return;
      setUi(key, day);
      setOnly('');
    }, 600);
    return () => window.clearTimeout(t);
  }, [ask, data, key, day, setUi]);
  return only === null ? null : <LeftOverWindow only={only || undefined} onClose={() => setOnly(null)} />;
}

function LeftOverWindow({ only, onClose }: { only?: string; onClose: () => void }) {
  const { data, update } = useStore();
  const left = useMemo(() => leftOver(data, Date.now(), only), [data, only]);
  const min = useMemo(() => leftMinutes(data, Date.now(), only), [data, only]);
  const gone = !left.length;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;
  const today = todayKey();
  const day = min.day === today || !min.day ? 'today' : min.day === plusDays(today, 1) ? 'tomorrow' : weekdayName(min.day);
  const takes = (n: number) => `${day[0].toUpperCase()}${day.slice(1)} takes about ${hours(n)}.`;
  const choose = (a: LeftAnswer) => {
    const before = new Map(left.map((x) => [x.project.id, x.project]));
    update((d) => answerLeft(d, a, Date.now(), only));
    onClose();
    toast(a === 'top' ? `They are on top of ${day} now` : 'The plan is spread anew', {
      label: 'Undo',
      run: () => update((d) => ({ ...d, projects: d.projects?.map((p) => (before.has(p.id) ? { ...p, leftOver: before.get(p.id)!.leftOver, onTop: before.get(p.id)!.onTop } : p)) })),
    });
  };
  return (
    <SmallWindow title={headline(left)} onClose={onClose} className="lo">
      <div className="lo-list">
        {left.map((x) => (
          <section key={x.project.id}>
            {(left.length > 1 || !only) && <h3>{x.project.title}</h3>}
            <ul>
              {x.steps.map((s) => (
                <li key={s.key}>
                  <span>{s.title}</span>
                  {s.minutes > 0 && <small>{s.minutes} min</small>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="sl-picks">
        <button type="button" className="sl-pick" data-first onClick={() => choose('top')}>
          <Icon name="plus" size={19} />
          <span>
            <b>Put them on top of {day}</b>
            <span>{takes(min.top)} The days after stay as they are.</span>
          </span>
        </button>
        <button type="button" className="sl-pick" onClick={() => choose('spread')}>
          <Icon name="calendar" size={19} />
          <span>
            <b>Spread them over the plan</b>
            <span>Everything moves along in its order. {takes(min.spread)}</span>
          </span>
        </button>
      </div>
      <div className="sw-acts">
        <button className="btn" onClick={onClose}>
          Decide later
        </button>
      </div>
    </SmallWindow>
  );
}
