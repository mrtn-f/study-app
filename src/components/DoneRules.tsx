/*
 * When something counts as done, and which tasks come with the dates: the slide "When is a lecture done?" of a study project
 * (Project.needs, rules, admission), and the same ticks for a single lecture (ProjectSession.needs).
 */
import type { DueRule, Project, ProjectNeed, ProjectSession } from '../types';
import { todayKey, uid } from '../lib/ids';
import { needNames } from '../lib/projectTypes';
import { typeOf, wordsOf } from '../lib/projectTypes';
import { Icon } from './Icon';

export function NeedPick({ p, value, onChange }: { p: Project; value: ProjectNeed[]; onChange: (needs: ProjectNeed[]) => void }) {
  return (
    <div className="sl-list">
      {needNames(p).map(({ id, name, desc }) => {
        const on = value.includes(id);
        // something has to be left, else it would be done before it began
        const only = on && value.length === 1;
        return (
          <div key={id} className="sl-line">
            <button type="button" className="sl-hit" role="checkbox" aria-checked={on} disabled={only} onClick={() => onChange(on ? value.filter((x) => x !== id) : [...value, id])}>
              <span className="sl-check" role="presentation" aria-checked={on}>{on && <Icon name="check" size={14} stroke={3} />}</span>
              <span>
                <b>{name}</b>
                <span>{desc}</span>
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

const DAYS = [-7, -3, -2, -1, 0, 1, 2, 3, 5, 7, 14];
const when = (n: number) => (n === 0 ? 'on the day of' : `${Math.abs(n)} ${Math.abs(n) === 1 ? 'day' : 'days'} ${n < 0 ? 'before' : 'after'}`);

export function DoneRules({ p, onChange }: { p: Project; onChange: (patch: Partial<Project>) => void }) {
  const t = typeOf(p);
  const rules = p.rules ?? [];
  const put = (id: string, patch: Partial<DueRule>) => onChange({ rules: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const kinds = [...new Set(t.dates.map((x) => x.kind))];
  const wanted = p.needs ?? t.needs;
  // a day can only be given to what has to be done
  const needs = (r: DueRule) => needNames(p).filter((x) => x.id !== 'exercise' && (wanted.includes(x.id) || x.id === r.what));
  return (
    <>
      <NeedPick p={p} value={wanted} onChange={(next) => onChange({ needs: next, ...(rules.length ? { rules: rules.filter((r) => r.what === 'task' || r.what === 'exercise' || next.includes(r.what) || !wanted.includes(r.what)) } : {}) })} />
      <p className="sl-k">When is what due?</p>
      <p className="sl-hint" style={{ marginTop: 0 }}>Only what is ticked above is planned. Each line gives it, or a task of your own, a day for every date from today on.</p>
      <div className="dr-rules">
        {rules.map((r) => (
          <div key={r.id} className="dr-rule">
            <select aria-label="Task" value={r.what} onChange={(e) => put(r.id, { what: e.target.value as DueRule['what'] })}>
              {needs(r).map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              <option value="task">Own task …</option>
            </select>
            {r.what === 'task' && <input type="text" aria-label="Own task" value={r.title ?? ''} placeholder="Ask my question" onChange={(e) => put(r.id, { title: e.target.value })} />}
            <select aria-label="When" value={r.days} onChange={(e) => put(r.id, { days: Number(e.target.value) })}>
              {DAYS.map((n) => <option key={n} value={n}>{when(n)}</option>)}
            </select>
            <select aria-label="Which date" value={r.on} onChange={(e) => put(r.id, { on: e.target.value as ProjectSession['kind'] })}>
              {kinds.map((k) => <option key={k} value={k}>each {wordsOf(t, k).one.toLowerCase()}</option>)}
            </select>
            <button type="button" className="icon-btn" aria-label="Remove this rule" onClick={() => onChange({ rules: rules.filter((x) => x !== r) })}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn sl-add" onClick={() => onChange({ rules: [...rules, { id: uid('ru'), on: kinds[0], what: wanted.find((n) => n !== 'exercise') ?? 'task', days: kinds[0] === 'lecture' ? 2 : 0, from: todayKey() }] })}>
        <Icon name="plus" size={15} /> {rules.length ? 'Another rule' : 'Add a rule'}
      </button>
      {t.id === 'course' && (
        <>
          <p className="sl-k">Points needed for the exam</p>
          <div className="sl-week" role="radiogroup" aria-label="Points needed for the exam">
            {[0, 40, 50, 60, 70].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={(p.admission ?? 0) === n} className={(p.admission ?? 0) === n ? 'on' : ''} onClick={() => onChange({ admission: n || undefined })}>
                {n ? `${n} %` : 'None'}
              </button>
            ))}
          </div>
          <p className="sl-hint">Of all {t.second.many.toLowerCase()}. Enter your points on each sheet, and the project shows how far you are.</p>
        </>
      )}
    </>
  );
}
