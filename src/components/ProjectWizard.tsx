/*
 * A new study project, one question per slide (components/Slides.tsx): name, folder, courses from MyCalendar, own dates
 * with tasks, documents, what Claude writes, the review prompt, notes for Claude, exam, catching up, and all of it once
 * more at the end. The same slides change a project later (openProjectWizard(id, step)). Pure part: lib/projects.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project, ProjectMake } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { api } from '../lib/api';
import { folderFor, longDay } from '../lib/examPlan';
import { HOME_STYLE } from '../lib/home';
import { todayKey } from '../lib/ids';
import { DECK_COLORS } from '../lib/palette';
import { pickFiles } from '../lib/pickFiles';
import { PROJECT_EVENTS } from '../lib/projectBus';
import { bringFiles } from '../lib/projectFiles';
import {
  askForAll, createProject, dayName, daysBetween, DEFAULT_REVIEW_PROMPT, editProject, examOf, kindFor, looseDocs, MAKES, ownSessions, placeAll, plusDays, projectOf, startSessions, thisTerm, unasked, weekdayName,
  type CalendarCourse, type NewProject, type OwnDate,
} from '../lib/projects';
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from '../lib/studyStyle';
import { projectPlan } from '../lib/projectPlan';
import { useCalendarExams } from './ExamDialog';
import { useFolderRows } from './FolderPicker';
import { Icon } from './Icon';
import { hours } from './ProjectSteps';
import { Pick, Slides, SwitchRow, type Slide } from './Slides';
import { toast } from './Toast';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

export function ProjectWizardHost() {
  const [open, setOpen] = useState<{ id: string; step: string; n: number } | null>(null);
  const n = useRef(0);
  useEffect(() => {
    const on = (e: Event) => setOpen({ ...(e as CustomEvent<{ id: string; step: string }>).detail, n: ++n.current });
    window.addEventListener(PROJECT_EVENTS.NEW, on);
    return () => window.removeEventListener(PROJECT_EVENTS.NEW, on);
  }, []);
  return open && <Wizard key={open.n} id={open.id} step={open.step} onClose={() => setOpen(null)} />;
}

/** the courses of MyCalendar's uni tab (nothing on the iPad and iPhone, or while the link is off) */
export function useCourses(): { connected: boolean; courses: CalendarCourse[]; semesterEnd?: string } | null {
  const [r, set] = useState<{ connected: boolean; courses: CalendarCourse[]; semesterEnd?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ connected: boolean; courses: CalendarCourse[]; semesterEnd?: string }>('/api/calendar/courses')
      .then((x) => alive && set(x))
      .catch(() => alive && set({ connected: false, courses: [] }));
    return () => void (alive = false);
  }, []);
  return r;
}

/** the state of the slides; what is left empty is not part of the project */
interface Form extends Omit<NewProject, 'catchUp' | 'courses' | 'own'> {
  courses: NonNullable<NewProject['courses']>;
  own: OwnDate[];
  catchUp: string;
  examTitle: string;
  examDate: string;
}
/** the texts whose prompt can be changed, in the order of their slides */
const PROMPTS = [
  { make: 'review', key: 'reviewPrompt', text: DEFAULT_REVIEW_PROMPT, id: 'prompt', title: 'How should the reviews be written?', hint: 'This is what Claude is told for every lecture review. Change it as you like.', label: 'Prompt for the reviews' },
  { make: 'cards', key: 'cardsPrompt', text: DEFAULT_CARDS_PROMPT, id: 'cards-prompt', title: 'How should the flashcards be?', hint: 'This is what Claude is told for every set. Change it as you like.', label: 'Prompt for the flashcards' },
  { make: 'quiz', key: 'quizPrompt', text: DEFAULT_QUIZ_PROMPT, id: 'quiz-prompt', title: 'How should the quizzes be?', hint: 'This is what Claude is told for every quiz. It also sees what the flashcards ask.', label: 'Prompt for the quizzes' },
] as const;

const fromProject = (p: Project, x?: { title: string; date: string; eventId?: string }): Form => ({
  title: p.title, color: p.color, folderId: p.folderId, courses: p.courses ?? [], own: [], make: p.make, auto: p.auto, reviewPrompt: p.reviewPrompt ?? '', cardsPrompt: p.cardsPrompt ?? '', quizPrompt: p.quizPrompt ?? '', about: p.about ?? '',
  catchUp: p.catchUp?.until ?? '', restDays: p.restDays ?? [], examTitle: x?.title ?? '', examDate: x?.date ?? '', exam: x,
});

function Wizard({ id, step, onClose }: { id: string; step: string; onClose: () => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const old = projectOf(data, id);
  const [f, setF] = useState<Form>(() =>
    old ? fromProject(old, examOf(data, old)) : { title: '', color: DECK_COLORS[(data.projects?.length ?? 0) % DECK_COLORS.length], courses: [], own: [], make: ['review', 'cards', 'quiz'], auto: true, reviewPrompt: '', cardsPrompt: '', quizPrompt: '', about: '', catchUp: '', restDays: [], examTitle: '', examDate: '' },
  );
  const set = (p: Partial<Form>) => setF((v) => ({ ...v, ...p }));
  const [files, setFiles] = useState<File[]>([]);
  const [writeNow, setWriteNow] = useState(true);
  const cal = useCourses();
  const exams = useCalendarExams();
  const folders = useFolderRows('library');
  const today = todayKey();
  const loose = useMemo(() => (f.folderId && !old ? looseDocs(data, f.folderId) : []), [data, f.folderId, old]);
  const courses = useMemo(() => {
    const words = f.title.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    const fits = (c: CalendarCourse) => words.filter((w) => c.name.toLowerCase().includes(w)).length;
    return [...(cal?.courses ?? [])].sort((a, b) => fits(b) - fits(a) || a.name.localeCompare(b.name));
  }, [cal, f.title]);
  const lectures = useMemo(() => startSessions({ courses: f.courses, calendar: cal?.courses, own: f.own }), [f.courses, f.own, cal]);
  const count = lectures.length + (old?.sessions.filter((s) => !s.course || !f.courses.some((c) => c.id === s.course)).length ?? 0);
  const docs = files.length + loose.length;
  const slideDocs = files.filter((x) => kindFor(x.name) === 'lecture' && /\.(pdf|md|txt)$/i.test(x.name)).length + loose.filter((i) => i.kind !== 'notebook' && kindFor(i.title) === 'lecture').length;

  const own = Object.fromEntries(PROMPTS.map(({ key, text }) => [key, f[key]?.trim() === text ? '' : f[key]]));
  const result = (): NewProject => ({
    title: f.title.trim(), color: f.color, folderId: f.folderId, courses: f.courses, calendar: cal?.courses, own: f.own, make: f.make, auto: f.auto,
    ...own, about: f.about, restDays: f.restDays, catchUp: f.catchUp || undefined,
    exam: f.examDate ? { title: f.examTitle.trim() || `${f.title.trim()} exam`, date: f.examDate, eventId: f.exam?.date === f.examDate ? f.exam.eventId : undefined } : undefined,
  });

  const save = () => {
    const o = result();
    onClose();
    if (old) {
      update((d) => editProject(d, old.id, o));
      const next = editProject(data, old.id, o);
      const missing = unasked(next, projectOf(next, old.id)!);
      if (missing && o.make.some((m) => !old.make.includes(m))) toast(`${plural(missing, 'text')} could be written for the lectures already there`, { label: 'Write them', run: () => update((d) => askForAll(d, old.id).data) });
      return;
    }
    const first = !data.projects?.length;
    const made = createProject(data, o);
    const p = projectOf(made.data, made.id)!;
    update((d) => {
      const r = createProject(d, { ...o, folderId: o.folderId }, Date.now(), made.id).data;
      // the first project brings the Home that shows it
      const out = first ? { ...r, settings: { ...r.settings, ui: { ...r.settings.ui, [HOME_STYLE]: '' } } } : r;
      return placeAll(out, made.id, loose.map((i) => i.id), Date.now(), writeNow);
    });
    let now = p;
    update((d) => ((now = projectOf(d, made.id)!), d));
    nav.openStudy('project', made.id);
    if (files.length) void bringFiles(update, now, files, undefined, writeNow).catch((e: Error) => toast(`Not every file could be added: ${e.message}`));
  };

  /* ------------------------------------------------------------------ the slides */
  const toggle = (m: ProjectMake) => set({ make: MAKES.filter((x) => (x.id === m ? !f.make.includes(m) : f.make.includes(x.id))).map((x) => x.id) });
  const slides: (Slide | false)[] = [
    {
      id: 'name',
      title: old ? 'Name and colour' : 'What is the project called?',
      text: old ? undefined : 'Usually the name of the course.',
      ready: !!f.title.trim(),
      body: (
        <div className="sl-field">
          <input type="text" className="sl-big" data-first value={f.title} aria-label="Name" placeholder="Linear Algebra" onChange={(e) => set({ title: e.target.value })} />
          <div className="sl-colors" role="radiogroup" aria-label="Colour">
            {DECK_COLORS.map((c, i) => (
              <button key={c} type="button" role="radio" aria-checked={f.color === c} aria-label={`Colour ${i + 1}`} style={{ '--c': c } as React.CSSProperties} onClick={() => set({ color: c })} />
            ))}
          </div>
        </div>
      ),
    },
    !old &&
      folders.length > 0 && {
        id: 'folder',
        title: 'Where do its documents live?',
        text: 'A project uses a folder of your Library. What is in it already is taken over.',
        body: (
          <div className="sl-picks" role="radiogroup" aria-label="Folder">
            <Pick on={!f.folderId} icon="folderPlus" title="A new folder" text={`“${f.title.trim()}” in the Library`} onClick={() => set({ folderId: undefined })} />
            {[...folders].sort((a, b) => +(b.f.id === folderFor(data, f.title)) - +(a.f.id === folderFor(data, f.title))).filter(({ f: x }) => !data.projects?.some((p) => p.folderId === x.id)).map(({ f: x, path }) => {
              const n = looseDocs(data, x.id).length;
              return <Pick key={x.id} on={f.folderId === x.id} icon="folder" title={path} text={n ? plural(n, 'document') : 'Empty'} onClick={() => set({ folderId: x.id })} />;
            })}
          </div>
        ),
      },
    courses.length > 0 && {
      id: 'courses',
      title: 'Which appointments belong to it?',
      text: 'From your uni timetable in MyCalendar. Every date becomes a lecture or an exercise, and moves when it moves there.',
      skip: () => set({ courses: old?.courses ?? [] }),
      body: (
        <div className="sl-list">
          {courses.map((c) => {
            const mine = f.courses.find((x) => x.id === c.name);
            const dates = thisTerm(c.dates);
            const next = dates.find((x) => x.date >= today);
            return (
              <div key={c.name} className="sl-line">
                <button type="button" className="sl-hit" role="checkbox" aria-checked={!!mine} onClick={() => set({ courses: mine ? f.courses.filter((x) => x !== mine) : [...f.courses, { id: c.name, kind: c.kind }] })}>
                  <span className="sl-check" role="presentation" aria-checked={!!mine}>{mine && <Icon name="check" size={14} stroke={3} />}</span>
                  <span>
                    <b>{c.name}</b>
                    <span>{plural(dates.length, 'date')}{next ? `, next ${weekdayName(next.date)}` : ''}</span>
                  </span>
                </button>
                {mine && (
                  <select aria-label={`${c.name} is`} value={mine.kind} onChange={(e) => set({ courses: f.courses.map((x) => (x === mine ? { ...x, kind: e.target.value as typeof x.kind } : x)) })}>
                    <option value="lecture">Lectures</option>
                    <option value="exercise">Exercises</option>
                  </select>
                )}
              </div>
            );
          })}
        </div>
      ),
    },
    {
      id: 'own',
      title: courses.length ? 'Any other dates?' : 'When are its lectures?',
      text: 'Once or every week. Tasks you attach come with each of them.',
      skip: () => set({ own: [] }),
      body: <OwnDates own={f.own} end={cal?.semesterEnd} onChange={(own) => set({ own })} />,
    },
    !old && {
      id: 'files',
      title: 'Add what you already have',
      text: count ? 'Slides, notes and exercise sheets. Their names decide which lecture they belong to.' : 'Slides, notes and exercise sheets. Each becomes a lecture or an exercise by its name.',
      skip: () => setFiles([]),
      body: <DropFiles files={files} onChange={setFiles} note={loose.length ? `${plural(loose.length, 'document')} from the folder “${data.folders.find((x) => x.id === f.folderId)?.name}” ${loose.length === 1 ? 'comes' : 'come'} along.` : ''} />,
    },
    {
      id: 'make',
      title: 'What should Claude write for each lecture?',
      text: 'It starts by itself as soon as a lecture has its slides.',
      skip: () => set({ make: old?.make ?? [] }),
      body: (
        <div className="sl-picks">
          {MAKES.map((m) => (
            <Pick key={m.id} multi on={f.make.includes(m.id)} title={m.name} text={m.desc} onClick={() => toggle(m.id)} />
          ))}
          {old && <SwitchRow on={f.auto} title="By itself when slides are added" onChange={(auto) => set({ auto })} />}
        </div>
      ),
    },
    // one slide for each text with a prompt of its own
    ...PROMPTS.map(({ make, key, text, id: slide, title, hint, label }) =>
      f.make.includes(make) && {
        id: slide,
        title,
        text: hint,
        skip: () => set({ [key]: old?.[key] ?? '' }),
        body: (
          <div className="sl-field">
            <textarea aria-label={label} value={f[key] || text} onChange={(e) => set({ [key]: e.target.value || ' ' })} />
            {!!f[key]?.trim() && f[key] !== text && (
              <button type="button" className="btn sl-add" onClick={() => set({ [key]: '' })}>
                Back to the default
              </button>
            )}
          </div>
        ),
      },
    ),
    f.make.length > 0 && {
      id: 'about',
      title: 'Anything Claude should know?',
      text: 'It reads this with every text it writes for the project.',
      skip: () => set({ about: old?.about ?? '' }),
      body: (
        <div className="sl-field">
          <textarea data-first aria-label="About the course" style={{ minHeight: 150 }} value={f.about} placeholder="The exam is written and has no multiple choice. Proofs matter more than calculating. Write in English." onChange={(e) => set({ about: e.target.value })} />
        </div>
      ),
    },
    {
      id: 'exam',
      title: 'When is the exam?',
      text: 'It gets an exam plan with a portion for every day until then.',
      skip: () => (old ? undefined : set({ examDate: '', examTitle: '', exam: undefined })),
      body: (
        <>
          {exams.length > 0 && (
            <div className="sl-picks" role="radiogroup" aria-label="From MyCalendar">
              {exams.filter((e) => e.id === f.exam?.eventId || !data.exams?.some((x) => x.eventId === e.id)).slice(0, 4).map((e) => (
                <Pick key={e.id} on={f.exam?.eventId === e.id && f.examDate === e.date} icon="calendar" title={e.title} text={longDay(e.date)} onClick={() => set({ exam: { title: e.title, date: e.date, eventId: e.id }, examTitle: e.title, examDate: e.date })} />
              ))}
            </div>
          )}
          <p className="sl-k">{exams.length ? 'Or type it in' : 'Day and name'}</p>
          <div className="sl-row">
            <label>
              <input type="date" aria-label="Day" min={today} value={f.examDate} onChange={(e) => set({ examDate: e.target.value })} />
            </label>
            <label style={{ flex: 2 }}>
              <input type="text" aria-label="Name" value={f.examTitle} placeholder={`${f.title.trim() || 'Course'} exam`} onChange={(e) => set({ examTitle: e.target.value })} />
            </label>
          </div>
        </>
      ),
    },
    {
      id: 'catch',
      title: 'Do you have to catch up?',
      text: 'Pick the day everything should be done by. All of the material is then spread over the days until it.',
      skip: () => (old ? undefined : set({ catchUp: '' })),
      body: <CatchUp until={f.catchUp} rest={f.restDays ?? []} exam={f.examDate} onChange={(until, restDays) => set({ catchUp: until, restDays })} />,
    },
    {
      id: 'end',
      title: old ? 'Save the changes?' : `${f.title.trim()} is ready`,
      body: (
        <div className="sl-list sl-sum">
          {(
            [
              ['name', 'Name', f.title],
              ['courses', 'Lectures', [count ? plural(count, 'date') : 'No dates', f.courses.map((c) => c.id).join(', ')].filter(Boolean).join(', ')],
              !old && ['files', 'Documents', docs ? plural(docs, 'document') : 'None yet'],
              ['make', 'Claude writes', f.make.length ? MAKES.filter((m) => f.make.includes(m.id)).map((m) => m.name).join(', ') : 'Nothing'],
              ['exam', 'Exam', f.examDate ? longDay(f.examDate) : 'None'],
              ['catch', 'Catch up', f.catchUp ? `Everything done by ${longDay(f.catchUp)}` : 'Off'],
            ] as (false | [string, string, string])[]
          ).map((x) => x && (
            <div key={x[0]} className="sl-line">
              <b>{x[1]}</b>
              <span>{x[2]}</span>
            </div>
          ))}
          {!old && slideDocs > 0 && f.make.length > 0 && (
            <SwitchRow on={writeNow} title={`Write for the ${plural(slideDocs, 'lecture')} already here`} text={`About ${plural(slideDocs * f.make.length, 'text')}, one after the other. This uses your Claude plan`} onChange={setWriteNow} />
          )}
        </div>
      ),
    },
  ];
  const shown = slides.filter((s): s is Slide => !!s);
  // the calendar answers after the first slide is there: wait when one of its slides was asked for
  if (step && !shown.some((s) => s.id === step) && !cal) return null;
  return <Slides label={old ? `Edit ${old.title}` : 'New project'} slides={shown} start={shown.some((s) => s.id === step) ? step : undefined} free={!!old} done={old ? 'Save' : 'Create project'} onDone={save} onClose={onClose} />;
}

/** a day until which everything is done, the days off, and what that means a day (`plan` = an existing project) */
export function CatchUp({ until, rest, exam, plan, onChange }: { until: string; rest: number[]; exam?: string; plan?: Project; onChange: (until: string, rest: number[]) => void }) {
  const { data } = useStore();
  const today = todayKey();
  const quick = [
    ...(exam && exam > plusDays(today, 8) ? [[plusDays(exam, -7), 'A week before the exam']] : []),
    [plusDays(today, 14), 'In two weeks'],
    [plusDays(today, 28), 'In four weeks'],
  ];
  const p = plan && until ? projectPlan(data, { ...plan, catchUp: { until, from: today }, restDays: rest }) : undefined;
  const days = p?.days.filter((d) => !d.rest).length ?? 0;
  return (
    <>
      <div className="sl-field">
        <div className="sl-week" style={{ marginBottom: 14 }}>
          {quick.map(([day, name]) => (
            <button key={name} type="button" aria-pressed={until === day} className={until === day ? 'on' : ''} style={{ padding: '0 16px' }} onClick={() => onChange(until === day ? '' : day, rest)}>
              {name}
            </button>
          ))}
        </div>
        <input type="date" aria-label="Done by" min={plusDays(today, 1)} value={until} onChange={(e) => onChange(e.target.value, rest)} />
        {until && <span style={{ display: 'inline', marginLeft: 14, fontWeight: 400 }}>{plural(daysBetween(today, until), 'day')} from now</span>}
      </div>
      {until && (
        <>
          <p className="sl-k">Days off</p>
          <div className="sl-week">
            {WEEK.map(([n, label]) => (
              <button key={n} type="button" aria-pressed={rest.includes(n)} className={rest.includes(n) ? 'on' : ''} disabled={!rest.includes(n) && rest.length >= 6} onClick={() => onChange(until, rest.includes(n) ? rest.filter((x) => x !== n) : [...rest, n])}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {p && <p className="sl-hint">{p.open ? `${plural(p.open, 'step')} are open, about ${hours(Math.round(p.minutes / Math.max(1, days)))} a day.` : 'Nothing is open right now.'}</p>}
    </>
  );
}

/** dates typed in: the list and the form for one more */
function OwnDates({ own, end, onChange }: { own: OwnDate[]; end?: string; onChange: (own: OwnDate[]) => void }) {
  const last = end && end > todayKey() ? end : plusDays(todayKey(), 98);
  const [form, setForm] = useState<(OwnDate & { text: string }) | null>(null);
  const fresh = () => setForm({ kind: own.some((o) => o.kind === 'lecture') ? 'exercise' : 'lecture', date: todayKey(), until: last, text: '' });
  const say = (o: OwnDate) => {
    const n = ownSessions(o).length;
    return `${o.until ? `${plural(n, 'week')}, from ${weekdayName(o.date)} to ${dayName(o.until)}` : longDay(o.date)}${o.time ? `, ${o.time}` : ''}${o.tasks?.length ? `. With ${o.tasks.join(', ')}` : ''}`;
  };
  return (
    <>
      {own.length > 0 && (
        <div className="sl-list">
          {own.map((o, i) => (
            <div key={i} className="sl-line">
              <Icon name={o.until ? 'loop' : 'calendar'} size={18} />
              <span className="sl-grow">
                <b>{o.kind === 'lecture' ? 'Lecture' : 'Exercise'}{o.until ? ` every ${new Date(`${o.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}` : ''}</b>
                <span>{say(o)}</span>
              </span>
              <button type="button" className="icon-btn" aria-label="Remove" onClick={() => onChange(own.filter((_, k) => k !== i))}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      {form ? (
        <div className="sl-form">
          <div className="sl-row">
            <label className="sl-field">
              <span>What</span>
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as OwnDate['kind'] })}>
                <option value="lecture">Lecture</option>
                <option value="exercise">Exercise</option>
              </select>
            </label>
            <label className="sl-field">
              <span>{form.until ? 'First day' : 'Day'}</span>
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </label>
            <label className="sl-field">
              <span>Time</span>
              <input type="time" value={form.time ?? ''} onChange={(e) => setForm({ ...form, time: e.target.value || undefined })} />
            </label>
          </div>
          <div className="sl-row">
            <label className="sl-field">
              <span>Repeats</span>
              <select value={form.until ? 'week' : 'once'} onChange={(e) => setForm({ ...form, until: e.target.value === 'week' ? last : undefined })}>
                <option value="week">Every week</option>
                <option value="once">Once</option>
              </select>
            </label>
            {form.until && (
              <label className="sl-field">
                <span>Until</span>
                <input type="date" min={form.date} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value || last })} />
              </label>
            )}
            <span style={{ flex: 1 }} />
          </div>
          <label className="sl-field">
            <span>Tasks that come with it, one per line</span>
            <textarea value={form.text} placeholder={'Hand in the sheet\nRead the next chapter'} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          </label>
          <div className="sl-row">
            <button type="button" className="btn primary" disabled={!form.date || (!!form.until && form.until < form.date)} onClick={() => { const { text, ...o } = form; const tasks = text.split('\n').map((t) => t.trim()).filter(Boolean); onChange([...own, { ...o, ...(tasks.length ? { tasks } : {}) }]); setForm(null); }}>
              Add
            </button>
            <button type="button" className="btn ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn sl-add" onClick={fresh}>
          <Icon name="plus" size={15} /> Add {own.length ? 'another date' : 'a date'}
        </button>
      )}
    </>
  );
}

/** files to drop or pick, with a list of what was chosen */
export function DropFiles({ files, onChange, note }: { files: File[]; onChange: (f: File[]) => void; note?: string }) {
  const add = (more: File[]) => onChange([...files, ...more.filter((x) => !files.some((y) => y.name === x.name && y.size === x.size))]);
  return (
    <>
      <DropZone title="Drop files here" text="or click to choose them" onFiles={add} />
      {note && <p className="sl-hint">{note}</p>}
      {files.length > 0 && (
        <div className="sl-list">
          {[...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((x) => (
            <div key={x.name + x.size} className="sl-line">
              <Icon name={/\.pdf$/i.test(x.name) ? 'pdf' : 'file'} size={18} />
              <span className="sl-grow">
                <b>{x.name}</b>
              </span>
              <span className="muted">{kindFor(x.name) === 'exercise' ? 'Exercise' : 'Lecture'}</span>
              <button type="button" className="icon-btn" aria-label={`Remove ${x.name}`} onClick={() => onChange(files.filter((y) => y !== x))}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
export function DropZone({ title, text, busy, onFiles }: { title: string; text: string; busy?: boolean; onFiles: (f: File[]) => void }) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className={`sl-drop ${over ? 'over' : ''}`}
      disabled={busy}
      onClick={() => void pickFiles('.pdf,.md,.txt,application/pdf').then((f) => f.length && onFiles(f))}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <Icon name="upload" size={22} />
      <b>{title}</b>
      <span>{text}</span>
    </button>
  );
}
