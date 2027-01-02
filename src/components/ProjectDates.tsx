/*
 * All dates of a study project on one page (setup slides): typed in, from a calendar file (lib/ics.ts) or from MyCalendar. Each
 * becomes a session of the draft project at once. What was imported or linked has "Manage dates" beside it: its appointments
 * in a window, to move, cancel, delete or thin out (ManageTimeline.tsx).
 */
import { useState } from 'react';
import type { Project, ProjectSession } from '../types';
import { readIcs, type IcsEntry } from '../lib/ics';
import { todayKey, uid } from '../lib/ids';
import { pickFiles } from '../lib/pickFiles';
import { followDates, kindFor, ownSessions, plusDays, thisTerm, weekdayName, dayName, type CalendarCourse, type OwnDate } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { Icon } from './Icon';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** dates typed in or taken from a file during the setup: what they are called on the list, and their sessions */
export interface Added {
  key: string;
  title: string;
  text: string;
  ids: string[];
}
export interface DatesState {
  added: Added[];
  file?: { name: string; entries: IcsEntry[] };
}
/** the kinds of dates: "lecture", "exercise", or an appointment with a name */
const kindsOf = (p: Project) => {
  const t = typeOf(p);
  return t.dates.map((k, i) => ({ value: `${k.kind}:${i}`, kind: k.kind, name: k.name, title: k.kind === 'event' || (t.single && k.kind === 'exercise') ? k.name : undefined }));
};

export function ProjectDates({ p, state, onState, sessions, calendar, end, onChange, onManage, live }: { p: Project; state: DatesState; onState: (s: DatesState) => void; /** the project's sessions now */ sessions: ProjectSession[]; calendar: { connected: boolean; courses: CalendarCourse[]; others?: CalendarCourse[] } | null; end?: string; onChange: (patch: Partial<Project>) => void; /** shows these appointments to change them one by one */ onManage: (title: string, ids: string[]) => void; /** the project exists: what was done with a date stays when its course goes */ live?: boolean }) {
  const t = typeOf(p);
  const linked = !!calendar?.connected && (calendar.courses.length > 0 || !!calendar.others?.length);
  const [from, setFrom] = useState<'own' | 'file' | 'cal'>(p.courses?.length ? 'cal' : 'own');
  const drop = (ids: string[]) => onChange({ sessions: sessions.filter((s) => !ids.includes(s.id)) });
  const add = (a: Omit<Added, 'key'>, list: ProjectSession[], file: DatesState['file'] | null = state.file) => {
    onState({ file: file ?? undefined, added: [...state.added, { ...a, key: uid('d') }] });
    onChange({ sessions: [...sessions, ...list] });
  };
  const remove = (key: string) => {
    const a = state.added.find((x) => x.key === key);
    if (!a) return;
    onState({ ...state, added: state.added.filter((x) => x !== a) });
    drop(a.ids);
  };
  return (
    <>
      {t.id === 'book' && (
        <div className="sl-row pd-pace">
          <label className="sl-field">
            <span>Chapters a week</span>
            <select value={p.pace?.n ?? 0} onChange={(e) => onChange({ pace: Number(e.target.value) ? { n: Number(e.target.value), from: p.pace?.from ?? todayKey() } : undefined })}>
              <option value={0}>No fixed pace</option>
              {[1, 2, 3, 4, 5, 7].map((n) => <option key={n} value={n}>{n === 7 ? 'One a day' : n}</option>)}
            </select>
          </label>
          {p.pace && (
            <label className="sl-field">
              <span>Starting on</span>
              <input type="date" value={p.pace.from} onChange={(e) => e.target.value && onChange({ pace: { ...p.pace!, from: e.target.value } })} />
            </label>
          )}
          <span style={{ flex: 1 }} />
        </div>
      )}
      <div className="seg-pick pd-from" role="radiogroup" aria-label="Where the dates come from">
        {([['own', 'Add yourself'], ['file', 'Calendar file'], linked && ['cal', 'MyCalendar']] as (false | ['own' | 'file' | 'cal', string])[]).map((x) => x && (
          <button key={x[0]} type="button" role="radio" aria-checked={from === x[0]} className={from === x[0] ? 'on' : ''} onClick={() => setFrom(x[0])}>
            {x[1]}
          </button>
        ))}
      </div>
      {state.added.length > 0 && from !== 'cal' && (
        <div className="sl-list pd-added">
          {state.added.map((a) => (
            <div key={a.key} className="sl-line">
              <Icon name={a.ids.length > 1 ? 'loop' : 'calendar'} size={18} />
              <span className="sl-grow">
                <b>{a.title}</b>
                <span>{a.text}{a.ids.every((i) => sessions.some((s) => s.id === i)) ? '' : `. ${a.ids.filter((i) => sessions.some((s) => s.id === i)).length} of them kept`}</span>
              </span>
              {a.ids.length > 1 && (
                <button type="button" className="btn small" onClick={() => onManage(a.title, a.ids)}>
                  Manage dates
                </button>
              )}
              <button type="button" className="icon-btn" aria-label={`Remove ${a.title}`} onClick={() => remove(a.key)}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      {from === 'own' && <Own p={p} end={end} first={!state.added.length} onAdd={add} />}
      {from === 'file' && <FromFile p={p} state={state} onState={onState} onAdd={add} />}
      {from === 'cal' && calendar && <FromCalendar p={p} sessions={sessions} calendar={calendar} onChange={onChange} onManage={onManage} live={live} />}
    </>
  );
}

function Own({ p, end, first, onAdd }: { p: Project; end?: string; first: boolean; onAdd: (a: Omit<Added, 'key'>, list: ProjectSession[]) => void }) {
  const kinds = kindsOf(p);
  const last = end && end > todayKey() ? end : plusDays(todayKey(), 98);
  const [form, setForm] = useState<{ kind: string; name: string; date: string; time: string; every: number; until: string; text: string } | null>(null);
  const fresh = () => setForm({ kind: (!first && kinds[1]?.value) || kinds[0].value, name: '', date: todayKey(), time: '', every: typeOf(p).id === 'course' || typeOf(p).id === 'language' ? 1 : 0, until: last, text: '' });
  if (!form)
    return (
      <button type="button" className="btn sl-add" onClick={fresh}>
        <Icon name="plus" size={15} /> {first ? 'Add a date' : 'Add another date'}
      </button>
    );
  const k = kinds.find((x) => x.value === form.kind);
  const own = form.kind === 'own';
  const ok = !!form.date && (!form.every || form.until >= form.date) && (!own || !!form.name.trim());
  const add = () => {
    const tasks = form.text.split('\n').map((x) => x.trim()).filter(Boolean);
    const title = own ? form.name.trim() : k?.title;
    const o: OwnDate = { kind: own ? 'event' : k!.kind, date: form.date, ...(form.time ? { time: form.time } : {}), ...(form.every ? { until: form.until, every: form.every } : {}), ...(title ? { title } : {}), ...(tasks.length ? { tasks } : {}) };
    const list = ownSessions(o);
    const day = new Date(`${o.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long' });
    onAdd(
      {
        title: `${own ? title : k!.name}${form.every === 1 ? ` every ${day}` : form.every === 2 ? ` every other ${day}` : ''}${form.time ? `, ${form.time}` : ''}`,
        text: `${form.every ? `${plural(list.length, 'date')}, ${dayName(o.date)} to ${dayName(list[list.length - 1].date!)}` : weekdayName(o.date)}${tasks.length ? `. Comes with: ${tasks.join(', ')}` : ''}`,
        ids: list.map((s) => s.id),
      },
      list,
    );
    setForm(null);
  };
  return (
    <div className="sl-form">
      <div className="sl-row">
        <label className="sl-field">
          <span>What</span>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            {kinds.map((x) => <option key={x.value} value={x.value}>{x.name}</option>)}
            <option value="own">Own name …</option>
          </select>
        </label>
        {own && (
          <label className="sl-field">
            <span>Name</span>
            <input type="text" autoFocus value={form.name} placeholder="Study group" onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
        )}
        <label className="sl-field">
          <span>{form.every ? 'First day' : 'Day'}</span>
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </label>
        <label className="sl-field">
          <span>Time</span>
          <input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
        </label>
      </div>
      <div className="sl-row">
        <label className="sl-field">
          <span>Repeats</span>
          <select value={form.every} onChange={(e) => setForm({ ...form, every: Number(e.target.value) })}>
            <option value={1}>Every week</option>
            <option value={2}>Every two weeks</option>
            <option value={0}>Once</option>
          </select>
        </label>
        {form.every > 0 && (
          <label className="sl-field">
            <span>Until</span>
            <input type="date" min={form.date} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value || last })} />
          </label>
        )}
        <span style={{ flex: 1 }} />
      </div>
      <label className="sl-field">
        <span>To-dos that come with each date (optional, one per line)</span>
        <textarea value={form.text} placeholder={'Read the slides\nHand in the sheet'} onChange={(e) => setForm({ ...form, text: e.target.value })} />
      </label>
      <p className="sl-hint" style={{ margin: 0 }}>
        <b>What this does:</b> each line becomes a to-do on every one of these dates, to tick off in the project and in today’s plan. Claude doesn’t read it.
      </p>
      <div className="sl-row">
        <button type="button" className="btn primary" disabled={!ok} onClick={add}>
          Add
        </button>
        <button type="button" className="btn ghost" onClick={() => setForm(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** the sessions of an entry of the file, once its kind is chosen; single dates can be left out */
function FromFile({ p, state, onState, onAdd }: { p: Project; state: DatesState; onState: (s: DatesState) => void; onAdd: (a: Omit<Added, 'key'>, list: ProjectSession[], file?: DatesState['file'] | null) => void }) {
  const kinds = kindsOf(p);
  const [error, setError] = useState('');
  const [pick, setPick] = useState<Record<string, { kind: string; off: string[]; open?: boolean }>>({});
  const read = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const entries = f.size > 8_000_000 ? [] : readIcs(await f.text());
    setError(entries.length ? '' : `There are no appointments of the last or next months in “${f.name}”. A calendar file ends in .ics.`);
    setPick({});
    if (entries.length) onState({ ...state, file: { name: f.name, entries } });
  };
  const guess = (e: IcsEntry) => {
    const k = kindFor(e.name);
    const unit = typeOf(p).id === 'course' ? k : 'event';
    return (kinds.find((x) => x.kind === unit) ?? kinds[0]).value;
  };
  const chosen = state.file?.entries.filter((e) => pick[e.name]) ?? [];
  const take = () => {
    const list: ProjectSession[] = [];
    for (const e of chosen) {
      const { kind, off } = pick[e.name];
      const k = kinds.find((x) => x.value === kind)!;
      for (const x of e.dates) if (!off.includes(x.date + (x.time ?? ''))) list.push({ id: uid('se'), kind: k.kind, date: x.date, ...(x.time ? { time: x.time } : {}), ...(k.kind === 'event' || typeOf(p).single ? { title: e.name } : {}) });
    }
    // what was taken leaves the list, the rest can still be added
    const left = state.file!.entries.filter((e) => !chosen.includes(e));
    onAdd({ title: chosen.map((e) => e.name).join(', '), text: `${plural(list.length, 'date')} from ${state.file!.name}`, ids: list.map((s) => s.id) }, list, left.length ? { ...state.file!, entries: left } : null);
    setPick({});
  };
  return (
    <>
      <button type="button" className="btn sl-add" onClick={() => void pickFiles('.ics,text/calendar').then(read)}>
        <Icon name="upload" size={15} /> {state.file ? 'Another file' : 'Choose a calendar file (.ics)'}
      </button>
      {error && <p className="sl-hint warn" role="alert">{error}</p>}
      {state.file && (
        <>
          <p className="sl-hint">{state.file.name}, {state.file.entries.length} {state.file.entries.length === 1 ? 'entry' : 'entries'}. Tick what belongs to this project.</p>
          <div className="sl-list pd-entries">
            {state.file.entries.map((e) => {
              const on = pick[e.name];
              const n = e.dates.length - (on?.off.length ?? 0);
              const set = (x: Partial<NonNullable<typeof on>>) => setPick({ ...pick, [e.name]: { ...on!, ...x } });
              return (
                <div key={e.name} className="pd-entry">
                  <div className="sl-line">
                    <button type="button" className="sl-hit" role="checkbox" aria-checked={!!on} onClick={() => { const { [e.name]: _, ...others } = pick; setPick(on ? others : { ...pick, [e.name]: { kind: guess(e), off: [] } }); }}>
                      <span className="sl-check" role="presentation" aria-checked={!!on}>{on && <Icon name="check" size={14} stroke={3} />}</span>
                      <span>
                        <b>{e.name}</b>
                        <span>{on && n !== e.dates.length ? `${n} of ${plural(e.dates.length, 'date')}` : plural(e.dates.length, 'date')}, {e.dates.length > 1 ? `${dayName(e.dates[0].date)} to ${dayName(e.dates[e.dates.length - 1].date)}` : weekdayName(e.dates[0].date)}</span>
                      </span>
                    </button>
                    {on && (
                      <>
                        <select aria-label={`${e.name} is`} value={on.kind} onChange={(x) => set({ kind: x.target.value })}>
                          {kinds.map((k) => <option key={k.value} value={k.value}>{k.name}</option>)}
                        </select>
                        {e.dates.length > 1 && (
                          <button type="button" className="btn small" aria-expanded={!!on.open} onClick={() => set({ open: !on.open })}>
                            Dates
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {on?.open && (
                    <div className="pd-dates">
                      {e.dates.map((x) => {
                        const key = x.date + (x.time ?? '');
                        const has = !on.off.includes(key);
                        return (
                          <button key={key} type="button" aria-pressed={has} className={has ? 'on' : ''} onClick={() => set({ off: has ? [...on.off, key] : on.off.filter((y) => y !== key) })}>
                            {weekdayName(x.date)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="pd-take">
            <button type="button" className="btn primary" disabled={!chosen.length} onClick={take}>
              Add {chosen.length ? plural(chosen.reduce((n, e) => n + e.dates.length - pick[e.name].off.length, 0), 'date') : ''}
            </button>
            <p className="sl-hint">The file is read once. Once added, “Manage dates” moves, cancels or deletes single ones.</p>
          </div>
        </>
      )}
    </>
  );
}

function FromCalendar({ p, sessions, calendar, onChange, onManage, live }: { p: Project; sessions: ProjectSession[]; calendar: { courses: CalendarCourse[]; others?: CalendarCourse[] }; onChange: (patch: Partial<Project>) => void; onManage: (title: string, ids: string[]) => void; live?: boolean }) {
  const [q, setQ] = useState('');
  const today = todayKey();
  const all = [...calendar.courses, ...(calendar.others ?? [])];
  const words = p.title.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const fits = (c: CalendarCourse) => words.filter((w) => c.name.toLowerCase().includes(w)).length;
  const on = (c: CalendarCourse) => p.courses?.find((x) => x.id === c.name);
  const list = (from: CalendarCourse[]) => from.filter((c) => on(c) || !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(!!on(b)) - Number(!!on(a)) || fits(b) - fits(a) || a.name.localeCompare(b.name));
  const change = (courses: NonNullable<Project['courses']>) => {
    const kept = sessions.filter((s) => !s.course || courses.some((c) => c.id === s.course) || (live && (s.itemIds?.length || s.tasks?.length || s.done)));
    onChange({ courses: courses.length ? courses : undefined, sessions: followDates({ ...p, courses, sessions: kept }, all) });
  };
  const toggle = (c: CalendarCourse) => change(on(c) ? p.courses!.filter((x) => x.id !== c.name) : [...(p.courses ?? []), { id: c.name, kind: typeOf(p).id === 'course' ? c.kind : 'event' }]);
  const row = (c: CalendarCourse) => {
    const mine = on(c);
    const dates = thisTerm(c.dates);
    const next = dates.find((x) => x.date >= today);
    const own = mine ? sessions.filter((s) => s.course === c.name) : [];
    const said = ([['moved', (s) => !!s.moved && !s.gone], ['cancelled', (s) => !!s.off && !s.gone], ['deleted', (s) => !!s.gone]] as [string, (s: ProjectSession) => boolean][]).flatMap(([w, f]) => { const n = own.filter(f).length; return n ? [`${n} ${w}`] : []; });
    return (
      <div key={c.name} className="sl-line">
        <button type="button" className="sl-hit" role="checkbox" aria-checked={!!mine} onClick={() => toggle(c)}>
          <span className="sl-check" role="presentation" aria-checked={!!mine}>{mine && <Icon name="check" size={14} stroke={3} />}</span>
          <span>
            <b>{c.name}</b>
            <span>{plural(dates.length, 'date')}{said.length ? `, ${said.join(', ')}` : next ? `, next ${weekdayName(next.date)}` : ''}</span>
          </span>
        </button>
        {own.length > 1 && (
          <button type="button" className="btn small" onClick={() => onManage(c.name, own.map((s) => s.id))}>
            Manage dates
          </button>
        )}
        {mine && (
          <select aria-label={`${c.name} is`} value={mine.kind} onChange={(e) => change(p.courses!.map((x) => (x === mine ? { ...x, kind: e.target.value as ProjectSession['kind'] } : x)))}>
            <option value="lecture">{typeOf(p).unit.many}</option>
            <option value="exercise">{typeOf(p).second.many}</option>
            <option value="event">Appointments</option>
          </select>
        )}
      </div>
    );
  };
  const others = list(calendar.others ?? []);
  return (
    <>
      <p className="sl-hint">Linked: a date moves here when it moves in MyCalendar. What you change under “Manage dates” only counts here.</p>
      {all.length > 8 && <input type="text" className="pd-search" aria-label="Search appointments" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
      {calendar.courses.length > 0 && <p className="sl-k">Uni timetable</p>}
      {calendar.courses.length > 0 && <div className="sl-list">{list(calendar.courses).map(row)}</div>}
      {others.length > 0 && <p className="sl-k">Other appointments</p>}
      {others.length > 0 && <div className="sl-list">{others.slice(0, q.trim() ? 40 : 12).map(row)}</div>}
      {others.length > 12 && !q.trim() && <p className="sl-hint">{others.length - 12} more. Search for them above.</p>}
    </>
  );
}
