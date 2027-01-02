/*
 * The link to MyCalendar: its tab in Settings (<CalendarSettings/>, what is linked now and "Change" beside each part) and
 * the slides that set it up or change it (openCalendarSetup, one part per slide). Everything is saved at once and kept on
 * this Mac, where MyCalendar is. What the switches do: server/calendar.ts `linkOn`, lib/habit.ts.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { HabitLink, Settings } from '../types';
import { useStore } from '../store';
import { NATIVE } from '../native/platform';
import { habitLinks, HABIT_RULES, ruleText } from '../lib/habit';
import { uid } from '../lib/ids';
import { useCalendarSetup } from '../lib/useCalendar';
import { REFRESH_COURSES } from '../lib/projectBus';
import { Icon } from './Icon';
import { Pick, Slides, SwitchRow, type Slide } from './Slides';

const EVENT = 'mystudy:calendar-setup';
export type SetupStep = 'link' | 'uni' | 'tasks' | 'habits' | 'dates' | 'exams' | 'focus' | 'end';
export const openCalendarSetup = (step: SetupStep = 'link') => window.dispatchEvent(new CustomEvent(EVENT, { detail: step }));

export function CalendarSetupHost() {
  const [step, setStep] = useState<SetupStep | null>(null);
  useEffect(() => {
    const on = (e: Event) => setStep((e as CustomEvent<SetupStep>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return step && <Setup start={step} onClose={() => setStep(null)} />;
}

type Found = ReturnType<typeof useCalendarSetup>;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** every part of the link as one line: what it does now */
function parts(s: Settings, d: ReturnType<typeof useStore>['data'], found: Found): { id: SetupStep; sid: string; title: string; now: string; on: boolean }[] {
  const links = habitLinks({ ...s, calendarLink: true });
  const habit = (l: HabitLink) => found?.cal.habits.find((h) => h.id === l.habitId)?.name ?? 'A habit';
  return [
    { id: 'uni', sid: 'calendar-uni', title: 'Uni tasks', on: s.calendarUni !== false, now: s.calendarUni === false ? 'Not linked' : s.calendarUniTick === 'hand' ? 'Checked off when you mark a document reviewed' : 'Checked off when a document is reviewed or a lecture is worked through' },
    { id: 'tasks', sid: 'calendar-study', title: 'Study tasks', on: s.calendarStudy !== false, now: s.calendarStudy === false ? 'Not shown in MyCalendar' : 'What your projects have planned stands on MyCalendar’s Today page' },
    { id: 'habits', sid: 'calendar-habit', title: 'Habits', on: links.length > 0, now: !links.length ? 'None linked' : links.length === 1 ? `${habit(links[0])}: when ${ruleText(d, links[0])}` : `${plural(links.length, 'habit')}: ${links.map(habit).join(', ')}` },
    { id: 'dates', sid: 'calendar-dates', title: 'Lectures and appointments', on: s.calendarCourses !== false || s.calendarToday !== false, now: [s.calendarCourses !== false && 'Projects follow your uni timetable', s.calendarToday !== false && 'today’s appointments show on Home'].filter(Boolean).join(', ') || 'Not linked' },
    { id: 'exams', sid: 'calendar-exams', title: 'Exams', on: s.calendarExams !== false, now: s.calendarExams === false ? 'Not linked' : 'Offered for exam plans, and a moved exam moves here too' },
    { id: 'focus', sid: 'focus-calendar', title: 'Focus time', on: s.focusToCalendar !== false, now: s.focusToCalendar === false ? 'Not written' : 'Every finished round becomes an appointment' },
  ];
}

export function CalendarSettings() {
  const { data, update } = useStore();
  const found = useCalendarSetup();
  const s = data.settings;
  const on = s.calendarLink !== false;
  const there = !!found?.cal.connected;
  const row = (sid: string, title: string, text: ReactNode, end: ReactNode) => (
    <div className={`set-row ${sid !== 'calendar-link' && !on ? 'is-off' : ''}`} key={sid} data-sid={sid}>
      <div>
        <b>{title}</b>
        <p className="muted">{text}</p>
      </div>
      {end}
    </div>
  );
  return (
    <section className="set-group" data-sid="mycalendar">
      <h2>MyCalendar</h2>
      <p className="muted">
        {NATIVE
          ? 'MyCalendar is linked on your Mac. What you study here reaches it when your Mac syncs.'
          : found === null
            ? 'Looking for MyCalendar…'
            : there
              ? 'Found on this Mac.'
              : 'MyCalendar’s data file was not found on this Mac (set MYCALENDAR_DATA_FILE if it lives elsewhere).'}
      </p>
      {!NATIVE && (
        <>
          <div className="cal-start">
            <button className="btn primary" onClick={() => openCalendarSetup()}>
              Set up step by step
            </button>
          </div>
          {row('calendar-link', 'Link to MyCalendar', on ? 'Choose below what is linked.' : 'Off: nothing is read from MyCalendar or written to it.', (
            <button role="switch" aria-checked={on} aria-label="Link to MyCalendar" className={`switch ${on ? 'on' : ''}`} onClick={() => update((d) => ({ ...d, settings: { ...d.settings, calendarLink: !on } }))} />
          ))}
          {parts(s, data, found).map((p) =>
            row(p.sid, p.title, p.now, (
              <button className="btn" disabled={!on} onClick={() => openCalendarSetup(p.id)}>
                Change
              </button>
            )),
          )}
        </>
      )}
    </section>
  );
}

function Setup({ start, onClose }: { start: SetupStep; onClose: () => void }) {
  const { data, update } = useStore();
  const found = useCalendarSetup();
  const s = data.settings;
  const set = (p: Partial<Settings>) => update((d) => ({ ...d, settings: { ...d.settings, ...p } }));
  const on = s.calendarLink !== false;
  const close = () => {
    window.dispatchEvent(new Event(REFRESH_COURSES));
    onClose();
  };
  const there = !!found?.cal.connected;
  const open = data.uniTasks?.length ?? 0;
  const term = found?.courses ?? [];

  const link: Slide = {
    id: 'link',
    title: 'Link MyStudy with MyCalendar?',
    text: found && !there ? 'MyCalendar was not found on this Mac. You can set this up now, it starts working once MyCalendar is there.' : 'Your timetable, uni tasks and habits come from MyCalendar. What you have planned here stands on its Today page, and what you finish is checked off there.',
    body: (
      <div className="sl-picks" role="radiogroup" aria-label="Link">
        <Pick on={on} icon="link" title="On" text="You choose each part on the next slides" onClick={() => set({ calendarLink: true })} />
        <Pick on={!on} icon="x" title="Off" text="Nothing is read from MyCalendar or written to it" onClick={() => set({ calendarLink: false })} />
      </div>
    ),
  };
  const slides: Slide[] = on
    ? [
        link,
        {
          id: 'uni',
          title: 'Uni tasks',
          text: open ? `${plural(open, 'task')} open in MyCalendar right now.` : 'The tasks of MyCalendar’s uni tab, like “Rework lecture 5”.',
          body: (
            <div className="sl-picks" role="radiogroup" aria-label="Uni tasks">
              <Pick on={s.calendarUni !== false && s.calendarUniTick !== 'hand'} title="Check them off by themselves" text="When you mark a linked document as reviewed, or a project’s lecture is worked through" onClick={() => set({ calendarUni: true, calendarUniTick: 'worked' })} />
              <Pick on={s.calendarUni !== false && s.calendarUniTick === 'hand'} title="Only when I mark a document reviewed" text="A finished lecture leaves its task open" onClick={() => set({ calendarUni: true, calendarUniTick: 'hand' })} />
              <Pick on={s.calendarUni === false} title="Don’t link uni tasks" onClick={() => set({ calendarUni: false })} />
            </div>
          ),
        },
        {
          id: 'tasks',
          title: 'Study tasks',
          text: 'The tasks your projects have planned for a day, files marked for review and your due cards.',
          body: (
            <div className="sl-list">
              <SwitchRow on={s.calendarStudy !== false} title="Show them on MyCalendar’s Today page" text="Reading, exercises and tasks can be ticked there too, also on the iPhone. Cards and quizzes tick themselves when you have done them here" onChange={(v) => set({ calendarStudy: v })} />
            </div>
          ),
        },
        { id: 'habits', title: 'Habits', text: 'A habit is ticked for the day as soon as you have done what you choose here.', body: <Habits found={found} /> },
        {
          id: 'dates',
          title: 'Lectures and appointments',
          text: term.length ? `${plural(term.length, 'course')} in your uni timetable: ${term.slice(0, 4).map((c) => c.name).join(', ')}${term.length > 4 ? ' and more' : ''}.` : 'MyCalendar’s uni timetable holds the days of your lectures and exercises.',
          body: (
            <div className="sl-list">
              <SwitchRow on={s.calendarCourses !== false} title="Projects follow the timetable" text="A project’s lectures get their days from its courses, also when one is moved" onChange={(v) => set({ calendarCourses: v })} />
              <SwitchRow on={s.calendarToday !== false} title="Show today’s appointments on Home" onChange={(v) => set({ calendarToday: v })} />
            </div>
          ),
        },
        {
          id: 'exams',
          title: 'Exams',
          text: 'Appointments with exam, Klausur, Prüfung or test in their name.',
          body: (
            <div className="sl-list">
              <SwitchRow on={s.calendarExams !== false} title="Take exams from MyCalendar" text="You can pick them for a project or an exam plan. When the exam is moved there, it moves here" onChange={(v) => set({ calendarExams: v })} />
            </div>
          ),
        },
        {
          id: 'focus',
          title: 'Focus time',
          text: 'The focus timer runs in rounds of 25 minutes, or as long as you like.',
          body: (
            <div className="sl-list">
              <SwitchRow on={s.focusToCalendar !== false} title="Write finished rounds to MyCalendar" text="Each one becomes an appointment with the name of what you studied" onChange={(v) => set({ focusToCalendar: v })} />
            </div>
          ),
        },
        {
          id: 'end',
          title: 'This is linked',
          body: (
            <div className="sl-list">
              {parts(s, data, found).map((p) => (
                <div key={p.id} className="sl-line">
                  <Icon name={p.on ? 'check' : 'x'} size={17} />
                  <span className="sl-grow">
                    <b>{p.title}</b>
                    <span>{p.now}</span>
                  </span>
                </div>
              ))}
            </div>
          ),
        },
      ]
    : [link];
  return <Slides label="Set up MyCalendar" slides={slides} start={on ? start : 'link'} free done="Done" onDone={close} onClose={close} />;
}

function Habits({ found }: { found: Found }) {
  const { data, update } = useStore();
  const links = habitLinks(data.settings);
  const save = (next: HabitLink[]) => update((d) => ({ ...d, settings: { ...d.settings, habitLinks: next } }));
  const patch = (id: string, p: Partial<HabitLink>) => save(links.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const habits = found?.cal.habits ?? [];
  const free = habits.filter((h) => !links.some((l) => l.habitId === h.id));
  const projects = data.projects ?? [];
  const decks = [...data.decks].sort((a, b) => a.title.localeCompare(b.title));
  if (found && !habits.length && !links.length) return <p className="sl-hint">MyCalendar has no habits you could link. Add one there first.</p>;
  return (
    <>
      <div className="sl-list">
        {links.map((l) => (
          <div key={l.id} className="sl-line hab">
            <select value={l.habitId} aria-label="Habit" onChange={(e) => patch(l.id, { habitId: e.target.value })}>
              {!habits.some((h) => h.id === l.habitId) && <option value={l.habitId}>{found ? 'No longer in MyCalendar' : '…'}</option>}
              {habits.map((h) => (
                <option key={h.id} value={h.id} disabled={links.some((x) => x.id !== l.id && x.habitId === h.id)}>
                  {h.emoji ? `${h.emoji} ` : ''}
                  {h.name}
                </option>
              ))}
            </select>
            <span className="hab-when">when</span>
            <select value={l.when} aria-label="What ticks it" onChange={(e) => { const when = e.target.value as HabitLink['when']; patch(l.id, { when, ref: when === 'deck' ? decks[0]?.id : when === 'project' ? projects[0]?.id : undefined }); }}>
              {HABIT_RULES.filter((r) => l.when === r.id || ((r.id !== 'deck' || decks.length) && ((r.id !== 'project' && r.id !== 'projects') || projects.length))).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {l.when === 'deck' && (
              <select value={l.ref ?? ''} aria-label="Card set" onChange={(e) => patch(l.id, { ref: e.target.value })}>
                {!decks.some((k) => k.id === l.ref) && <option value={l.ref ?? ''}>Deleted set</option>}
                {decks.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.title}
                  </option>
                ))}
              </select>
            )}
            {l.when === 'project' && (
              <select value={l.ref ?? ''} aria-label="Project" onChange={(e) => patch(l.id, { ref: e.target.value })}>
                {!projects.some((p) => p.id === l.ref) && <option value={l.ref ?? ''}>Deleted project</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="icon-btn" aria-label="Unlink this habit" title="Unlink" onClick={() => save(links.filter((x) => x.id !== l.id))}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
        {!links.length && <p className="sl-hint sl-none">No habit linked yet.</p>}
      </div>
      <button type="button" className="btn sl-add" disabled={!free.length} onClick={() => save([...links, { id: uid('hl'), habitId: free[0].id, when: 'cards' }])}>
        <Icon name="plus" size={15} /> Link {links.length ? 'another' : 'a'} habit
      </button>
      {!projects.length && <p className="sl-hint">Once you have a study project, a habit can also stand for today’s work on it.</p>}
    </>
  );
}
