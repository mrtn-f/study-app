/*
 * A new study project, one question per slide (components/Slides.tsx): name, kind, folder, dates, documents and where they
 * belong, what Claude writes, when something counts as done, where it leads, the plan, and all of it once more at the end.
 * The same slides change a project later (openProjectWizard(id, step)). The slides work on a draft project, shown through a
 * copy of the dataset in which the chosen files already are documents. Pure parts: lib/projects.ts, lib/projectTypes.ts.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dataset, Item, Project, ProjectSession } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { api } from '../lib/api';
import { folderFor, longDay } from '../lib/examPlan';
import { renameEntry } from '../lib/explorer';
import { HOME_STYLE } from '../lib/home';
import { todayKey, uid } from '../lib/ids';
import { DECK_COLORS } from '../lib/palette';
import { pickFiles } from '../lib/pickFiles';
import { PROJECT_EVENTS } from '../lib/projectBus';
import { canPickFolder, documentsIn, pathOf, pickFolder, readDrop, withPath, type Staged } from '../lib/readFolder';
import { bringFiles } from '../lib/projectFiles';
import { askForAll, buckets, carrySessions, createProject, docsOf, editProject, looseDocs, OLD_EXAMS, patchProject, projectOf, unasked, unsorted, UNSORTED, type CalendarCourse, type NewProject } from '../lib/projects';
import { guessType, makeName, promptOf, promptsFor, typeOf, TYPES } from '../lib/projectTypes';
import { inLibrary } from '../lib/spaces';
import { ManageTimeline } from './ManageTimeline';
import { ArrangeFiles } from './ArrangeFiles';
import { DoneRules } from './DoneRules';
import { useCalendarExams } from './ExamDialog';
import { useFolderRows } from './FolderPicker';
import { Icon } from './Icon';
import { PlanEditor } from './PlanEditor';
import { ProjectDates, type DatesState } from './ProjectDates';
import { PromptList } from './PromptList';
import { Pick, Slides, SwitchRow, type Slide } from './Slides';
import { SmallWindow } from './SmallWindow';
import { templateText, useDeleteTemplate } from './Templates';
import { toast } from './Toast';
import '../styles/projectSetup.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export interface Calendar {
  connected: boolean;
  courses: CalendarCourse[];
  /** appointments that are no uni courses */
  others?: CalendarCourse[];
  semesterEnd?: string;
}

export function ProjectWizardHost() {
  const [open, setOpen] = useState<{ id: string; step: string; template?: string; n: number } | null>(null);
  const n = useRef(0);
  useEffect(() => {
    const on = (e: Event) => setOpen({ ...(e as CustomEvent<{ id: string; step: string; template?: string }>).detail, n: ++n.current });
    window.addEventListener(PROJECT_EVENTS.NEW, on);
    return () => window.removeEventListener(PROJECT_EVENTS.NEW, on);
  }, []);
  return open && <Wizard key={open.n} id={open.id} step={open.step} template={open.template} onClose={() => setOpen(null)} />;
}

/** the appointments in MyCalendar (nothing on the iPad and iPhone, or while the link is off) */
export function useCourses(): Calendar | null {
  const [r, set] = useState<Calendar | null>(null);
  useEffect(() => {
    let alive = true;
    api<Calendar>('/api/calendar/courses')
      .then((x) => alive && set(x))
      .catch(() => alive && set({ connected: false, courses: [] }));
    return () => void (alive = false);
  }, []);
  return r;
}

/** the folder that is made with the project, until it exists */
const NEW_FOLDER = '#new';
interface Goal {
  key: string;
  id?: string;
  title: string;
  date: string;
  eventId?: string;
  /** an exam (Dataset.exams), not just a day (Project.goals) */
  exam: boolean;
}
interface Draft {
  p: Project;
  folder: { name: string; parentId: string | null };
  files: { id: string; f: File }[];
  /** new names for documents, chosen here */
  names: Record<string, string>;
  dates: DatesState;
  goals: Goal[];
}
const fake = (x: Draft['files'][number], folderId: string): Item => ({ id: x.id, kind: /\.(md|markdown|txt)$/i.test(x.f.name) ? 'note' : 'pdf', title: x.f.name, folderId, pages: 20, createdAt: 0, updatedAt: 0 } as Item);

function Wizard({ id, step, template, onClose }: { id: string; step: string; template?: string; onClose: () => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const old = projectOf(data, id);
  // as it was when the slides opened, to know what was changed here
  const [was] = useState(old!);
  const today = todayKey();
  const like = old ? undefined : data.projectTypes?.find((x) => x.id === template);
  const [s, setS] = useState<Draft>(() => {
    const now = Date.now();
    const p: Project = old ?? { id: uid('p'), title: '', color: DECK_COLORS[(data.projects?.length ?? 0) % DECK_COLORS.length], folderId: NEW_FOLDER, type: 'course', sessions: [], make: TYPES[0].on, auto: true, createdAt: now, updatedAt: now, ...like?.setup };
    return {
      p, folder: { name: '', parentId: null }, files: [], names: {}, dates: { added: [] },
      goals: [...(data.exams ?? []).filter((x) => x.projectId === p.id && x.date >= today).map((x) => ({ key: x.id, id: x.id, title: x.title, date: x.date, eventId: x.eventId, exam: true })), ...(p.goals ?? []).map((g) => ({ ...g, key: g.id, exam: false }))],
    };
  });
  const [byHand, setByHand] = useState(!!old || !!like);
  const [writeNow, setWriteNow] = useState(true);
  /* off = Claude writes nothing for this project until it is asked to */
  const [writes, setWrites] = useState(like?.setup.auto ?? true);
  const cal = useCourses();
  const t = typeOf(s.p);
  const title = s.p.title.trim();

  /* the dataset as it would be: with the new folder, the new files and the draft */
  const world = (x: Draft, p: Project): Dataset => ({
    ...data,
    folders: p.folderId === NEW_FOLDER ? [...data.folders, { id: NEW_FOLDER, name: x.folder.name || p.title, parentId: null, color: p.color, createdAt: 0 }] : data.folders,
    items: [...(Object.keys(x.names).length ? data.items.map((i) => (x.names[i.id] ? { ...i, title: x.names[i.id] } : i)) : data.items), ...x.files.map((f) => ({ ...fake(f, p.folderId), ...(x.names[f.id] ? { title: x.names[f.id] } : {}) }))],
    projects: [...(data.projects ?? []).filter((y) => y.id !== p.id), p],
  });
  /* files stay "Not sorted" until they are sorted by name, by Claude or by hand */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const view = useMemo(() => world(s, s.p), [s, data]);
  const p = projectOf(view, s.p.id)!;
  const set = (patch: Partial<Project>) => setS((x) => ({ ...x, p: { ...x.p, ...patch } }));
  /** another folder or kind: every file is to be sorted again */
  const loosen = (q: Project): Project => ({ ...q, sessions: q.sessions.filter((y) => y.date || y.course).map((y) => ({ ...y, itemIds: undefined, group: undefined })), groups: undefined, oldExams: undefined, skip: undefined });
  const arrange = (fn: (d: Dataset) => Dataset) =>
    setS((x) => {
      const d0 = world(x, x.p);
      const d = fn(d0);
      const names = { ...x.names };
      for (const i of d.items) {
        const was = d0.items.find((y) => y.id === i.id);
        if (was && was.title !== i.title) names[i.id] = i.title;
      }
      return { ...x, names, p: projectOf(d, x.p.id)! };
    });
  const [manage, setManage] = useState<{ title: string; ids: string[] } | null>(null);
  const files = view.items.length - data.items.length;
  const loose = useMemo(() => (old || s.p.folderId === NEW_FOLDER ? [] : looseDocs(data, s.p.folderId)), [data, old, s.p.folderId]);
  const units = p.sessions.filter((x) => x.kind === 'lecture' && docsOf(view, x).some((i) => i.kind !== 'notebook'));

  /* --------------------------------------------------------------------- saving */
  const goals = s.goals.filter((g) => g.date);
  const next = [...goals].filter((g) => g.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  const save = () => {
    const calendar = [...(cal?.courses ?? []), ...(cal?.others ?? [])];
    const plan = s.p.catchUp;
    const name = (g: Goal) => g.title.trim() || `${title} ${t.goal.name}`;
    const o: NewProject = {
      ...s.p, title, courses: s.p.courses, calendar, catchUp: plan?.until, plan: plan && { order: plan.order, bars: plan.bars, shares: plan.shares, minutes: plan.minutes },
      exams: goals.filter((g) => g.exam).map((g) => ({ id: g.id, title: name(g), date: g.date, eventId: g.eventId })),
      goals: goals.filter((g) => !g.exam).map((g) => ({ id: g.id ?? g.key, title: name(g), date: g.date })),
      sessions: undefined, auto: old ? s.p.auto : writes, folderId: s.p.folderId === NEW_FOLDER ? undefined : s.p.folderId, folder: { name: s.folder.name.trim() || title, parentId: s.folder.parentId },
    };
    const rename = (d: Dataset) => Object.entries(s.names).reduce((x, [i, n]) => (x.items.some((y) => y.id === i) ? renameEntry(x, 'item', i, n) : x), d);
    onClose();
    if (old) {
      const change = (d: Dataset) => carrySessions(editProject(d, old.id, o), old.id, was, s.p);
      const then = change(data);
      update(change);
      const missing = unasked(then, projectOf(then, old.id)!);
      if (missing && s.p.make.some((m) => !old.make.includes(m))) toast(`${plural(missing, 'text')} could be written for the ${t.unit.many.toLowerCase()} already there`, { label: 'Write them', run: () => update((d) => askForAll(d, old.id).data) });
      return;
    }
    // the files don't exist yet: their places stay free until they are there
    const isNew = new Set(s.files.map((x) => x.id));
    const real = (ids?: string[]) => ids?.filter((i) => !isNew.has(i));
    const place = new Map<string, string>();
    for (const x of p.sessions) for (const i of x.itemIds ?? []) if (isNew.has(i)) place.set(i, x.id);
    for (const i of p.oldExams ?? []) if (isNew.has(i)) place.set(i, OLD_EXAMS);
    const sessions: ProjectSession[] = p.sessions.map((x) => ({ ...x, itemIds: real(x.itemIds) }));
    const first = !data.projects?.length;
    let made: Project | undefined;
    update((d) => {
      let out = createProject(rename(d), { ...o, sessions, groups: p.groups, oldExams: real(p.oldExams), skip: real(p.skip) }, Date.now(), p.id).data;
      // the first project brings the Home that shows it
      if (first) out = { ...out, settings: { ...out.settings, ui: { ...out.settings.ui, [HOME_STYLE]: '' } } };
      if (writes && writeNow) out = askForAll(out, p.id).data;
      made = projectOf(out, p.id);
      return out;
    });
    nav.openStudy('project', p.id);
    if (!s.files.length || !made) return;
    // a file carries its new name from the start
    const list = s.files.map((x) => {
      const n = s.names[x.id];
      const ext = /\.[a-z0-9]{1,8}$/i.exec(x.f.name)?.[0] ?? '';
      return { id: x.id, f: n ? withPath(new File([x.f], n.toLowerCase().endsWith(ext.toLowerCase()) ? n : n + ext, { type: x.f.type, lastModified: x.f.lastModified }), pathOf(x.f)) : x.f };
    });
    void bringFiles(update, made, list.map((x) => x.f), (f) => place.get(list.find((x) => x.f === f)!.id) ?? UNSORTED, writes && writeNow)
      .catch((e: Error) => toast(`Not every file could be added: ${e.message}`))
      // a lecture that only existed for a file that couldn't be read goes again
      .finally(() => update((d) => patchProject(d, p.id, (q) => ({ sessions: q.sessions.filter((x) => x.itemIds?.length || x.date || ![...place.values()].includes(x.id) || !x.id.startsWith('se_')) }))));
  };

  /* ------------------------------------------------------------------ the slides */
  const custom = promptsFor(t).filter((m) => promptOf(s.p, m).own).length;
  const places = buckets(view, p).filter((b) => b.docs.length);
  const left = old ? 0 : unsorted(view, p).length;
  const slides: (Slide | false)[] = [
    {
      id: 'name',
      title: old ? 'Name and colour' : 'What is the project called?',
      ready: !!title,
      body: (
        <div className="sl-field">
          <input type="text" className="sl-big" data-first value={s.p.title} aria-label="Name" placeholder={t.example} onChange={(e) => { const v = e.target.value; setS((x) => { const g = byHand ? undefined : (guessType(v) ?? 'course'); return { ...x, p: { ...x.p, title: v, ...(g && g !== x.p.type ? { type: g, make: TYPES.find((y) => y.id === g)!.on } : {}) } }; }); }} />
          <div className="sl-colors" role="radiogroup" aria-label="Colour">
            {DECK_COLORS.map((c, i) => (
              <button key={c} type="button" role="radio" aria-checked={s.p.color === c} aria-label={`Colour ${i + 1}`} style={{ '--c': c } as CSSProperties} onClick={() => set({ color: c })} />
            ))}
          </div>
        </div>
      ),
    },
    {
      id: 'type',
      title: old ? 'Another kind of project?' : 'What kind of project is it?',
      text: old ? 'Nothing gets lost when you change it. Texts, files and progress stay.' : 'It decides what everything is called, what Claude can write and what counts as done. You can change it later.',
      body: <TypePick p={s.p} guess={!byHand && !old ? guessType(title) : undefined} onPick={(patch) => { setByHand(true); if (patch.auto !== undefined) setWrites(patch.auto); setS((x) => { const q = { ...x.p, ...patch }; return typeOf(q).single !== typeOf(x.p).single && !old ? { ...x, p: loosen(q) } : { ...x, p: q }; }); }} />,
    },
    !old && {
      id: 'folder',
      title: 'Where do its files live?',
      text: 'In a folder of your Library. Files that are in it already come along and stay where they are.',
      body: <FolderPick title={title} folderId={s.p.folderId} folder={s.folder} onChange={(folderId, folder) => setS((x) => (folderId === x.p.folderId ? { ...x, folder } : { ...x, folder, p: { ...loosen(x.p), folderId } }))} />,
    },
    {
      id: 'dates',
      title: old ? 'Dates' : t.datesTitle,
      text: old ? 'New ones are added to the ones it has. “Manage dates” moves, cancels or deletes single ones.' : 'You can also do without dates, or add them later.',
      skip: old ? undefined : () => setS((x) => ({ ...x, dates: { added: [] }, p: { ...x.p, courses: undefined, pace: undefined, sessions: x.p.sessions.filter((y) => y.itemIds?.length).map((y) => ({ ...y, date: undefined, time: undefined, course: undefined, tasks: undefined })) } })),
      body: <ProjectDates p={s.p} sessions={s.p.sessions} state={s.dates} onState={(dates) => setS((x) => ({ ...x, dates }))} calendar={cal} end={cal?.semesterEnd} onChange={(patch) => setS((x) => ({ ...x, p: { ...x.p, ...patch } }))} onManage={(title, ids) => setManage({ title, ids })} live={!!old} />,
    },
    p.sessions.some((x) => x.date) && {
      id: 'appointments',
      title: old ? 'Its appointments' : 'Do all of these take place?',
      text: 'Pick one to move, cancel or delete it. Something that is every second week in truth can be thinned out in one go.',
      body: <ManageTimeline d={view} p={p} none={[]} buckets={[]} change={arrange} move={() => undefined} zone={() => ({})} chip={() => null} over="" busy={false} onSort={() => undefined} datesOnly />,
    },
    !old && {
      id: 'files',
      title: files || loose.length ? 'Where does everything belong?' : 'Add what you already have',
      text: files || loose.length ? `Press “Sort by name”, or drag a file to where it belongs. You can also do it later.${s.p.folderId === NEW_FOLDER ? '' : ' Nothing is moved in your Library.'}` : 'Single files or a whole folder with its subfolders. Nothing is sorted until you say so.',
      body: (
        <>
          <div style={{ height: 22 }} />
          <DropZone folder title="Drop files or folders here" text="or click to choose files" small={files + loose.length > 0} onFiles={(more) => setS((x) => ({ ...x, files: [...x.files, ...more.filter((f) => !x.files.some((y) => y.f.name === f.name && y.f.size === f.size)).map((f) => ({ id: uid('nf'), f }))] }))} />
          {loose.length > 0 && <p className="sl-hint">{plural(loose.length, 'file')} from “{data.folders.find((x) => x.id === s.p.folderId)?.name}” and its subfolders {loose.length === 1 ? 'is' : 'are'} here already.</p>}
          {files + loose.length > 0 && <ArrangeFiles d={view} id={p.id} apply={arrange} file={(i) => s.files.find((y) => y.id === i)?.f} onRemove={(i) => setS((x) => (x.files.some((y) => y.id === i) ? { ...x, files: x.files.filter((y) => y.id !== i), p: { ...x.p, oldExams: x.p.oldExams?.filter((y) => y !== i), sessions: x.p.sessions.map((y) => ({ ...y, itemIds: y.itemIds?.filter((z) => z !== i) })).filter((y) => y.itemIds?.length || y.date || !y.id.startsWith('se_')) } } : { ...x, p: { ...p, sessions: p.sessions.map((y) => ({ ...y, itemIds: y.itemIds?.filter((z) => z !== i) })).filter((y) => y.itemIds?.length || y.date || !y.id.startsWith('se_')), skip: [...(p.skip ?? []), i] } }))} />}
        </>
      ),
    },
    {
      id: 'make',
      title: 'What should Claude write?',
      text: `It starts by itself when a ${t.unit.one.toLowerCase()} gets its files. “Custom” opens the prompt, so you can read and change it.`,
      body: (
        <>
          <PromptList p={s.p} onChange={set} />
          {old && (
            <div className="sl-list" style={{ marginTop: 22 }}>
              <SwitchRow on={s.p.auto} title="By itself when files are added" text="Off: you ask for each text on the project’s page" onChange={(auto) => set({ auto })} />
            </div>
          )}
        </>
      ),
    },
    {
      id: 'done',
      title: `When is a ${t.unit.one.toLowerCase()} ${t.done}?`,
      text: 'Everything you tick has to be done. Progress, today’s plan and “behind” follow from it.',
      body: <DoneRules p={s.p} onChange={set} />,
    },
    {
      id: 'goal',
      title: t.goal.title,
      text: t.goal.text,
      skip: () => (old ? undefined : setS((x) => ({ ...x, goals: [], p: { ...x.p, level: undefined, words: undefined } }))),
      body: <Goals p={s.p} goals={s.goals} onGoals={(g) => setS((x) => ({ ...x, goals: g }))} onChange={set} />,
    },
    {
      id: 'plan',
      title: t.planTitle,
      text: 'You can turn this on at any time.',
      skip: () => (old ? undefined : set({ catchUp: undefined })),
      body: <PlanEditor d={view} p={p} goal={next?.date} onChange={set} />,
    },
    {
      id: 'end',
      title: old ? 'Save the changes?' : `${title} is ready`,
      body: (go) => (
        <div className="sl-list sl-sum">
          {(
            [
              ['name', 'Name', s.p.title],
              ['type', 'Kind', t.name],
              !old && ['folder', 'Folder', s.p.folderId === NEW_FOLDER ? `${s.folder.name.trim() || title}, new` : (data.folders.find((x) => x.id === s.p.folderId)?.name ?? '')],
              !old && ['dates', 'Dates', p.sessions.some((x) => x.date && !x.off) ? plural(p.sessions.filter((x) => x.date && !x.off).length, 'date') : s.p.pace ? `${plural(s.p.pace.n, t.unit.one.toLowerCase())} a week` : 'None'],
              !old && ['files', 'Files', files + loose.length ? `${files + loose.length - left} in ${plural(places.length, 'section')}${left ? `, ${left} not sorted` : ''}` : 'None yet'],
              ['make', 'Claude writes', s.p.make.length && (old || writes) ? `${s.p.make.map((m) => makeName(t, m)).join(', ')}${custom ? `. ${plural(custom, 'own prompt')}` : ''}` : s.p.make.length ? 'Nothing by itself' : 'Nothing'],
              ['goal', t.goal.name[0].toUpperCase() + t.goal.name.slice(1), goals.length ? goals.map((g) => longDay(g.date)).join(', ') : s.p.level || 'None'],
              ['plan', 'Plan', s.p.catchUp ? `Done by ${longDay(s.p.catchUp.until)}${s.p.catchUp.bars ? ', your own timeline' : ''}` : 'Off'],
            ] as (false | [string, string, string])[]
          ).map((x) => x && (
            <div key={x[0]} className="sl-line">
              <b>{x[1]}</b>
              <span>{x[2]}</span>
              <button type="button" className="btn ghost small" aria-label={`Change: ${x[1]}`} onClick={() => go(x[0])}>
                Change
              </button>
            </div>
          ))}
          {!old && s.p.make.length > 0 && (
            <SwitchRow on={writes} title="Claude writes by itself" text={writes ? `As soon as a ${t.unit.one.toLowerCase()} gets its files` : 'Nothing is written until you ask for it on the project’s page'} onChange={setWrites} />
          )}
          {!old && writes && units.length > 0 && s.p.make.length > 0 && (
            <SwitchRow on={writeNow} title={`Write for the ${units.length === 1 ? t.unit.one.toLowerCase() : `${units.length} ${t.unit.many.toLowerCase()}`} already here`} text={`About ${plural(units.length * s.p.make.length, 'text')}, one after the other. This uses your Claude plan`} onChange={setWriteNow} />
          )}
        </div>
      ),
    },
  ];
  const shown = slides.filter((x): x is Slide => !!x);
  return (
    <>
      <Slides wide label={old ? `Edit ${old.title}` : 'New project'} slides={shown} start={shown.some((x) => x.id === step) ? step : undefined} free={!!old} early={!!old} done={old ? 'Save' : 'Create project'} onDone={save} onClose={onClose} />
      {manage && (
        <SmallWindow title={manage.title} text="Pick a date to move, cancel or delete it. One that is every second week in truth can be thinned out in one go." className="ar-win" onClose={() => setManage(null)}>
          <div style={{ height: 20 }} />
          <ManageTimeline d={view} p={p} none={[]} buckets={[]} change={arrange} move={() => undefined} zone={() => ({})} chip={() => null} over="" busy={false} onSort={() => undefined} datesOnly only={manage.ids} />
          <div className="sw-acts">
            <span className="flex1" />
            <button type="button" className="btn primary" onClick={() => setManage(null)}>
              Done
            </button>
          </div>
        </SmallWindow>
      )}
    </>
  );
}

/* ---------------------------------------------------------------------- the kind */
function TypePick({ p, guess, onPick }: { p: Project; guess?: string; onPick: (patch: Partial<Project>) => void }) {
  const { data } = useStore();
  const t = typeOf(p);
  const own = data.projectTypes ?? [];
  const del = useDeleteTemplate();
  return (
    <>
      <div className="ty-grid" role="radiogroup" aria-label="Kind">
        {TYPES.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={t.id === x.id} className={`ty ${t.id === x.id ? 'on' : ''}`} onClick={() => t.id !== x.id && onPick({ type: x.id, make: x.on, school: undefined, needs: undefined })}>
            <Icon name={x.icon} size={26} />
            {guess === x.id && <em>Fits the name</em>}
            <b>{x.name}</b>
            <span>{x.desc}</span>
          </button>
        ))}
      </div>
      {own.length > 0 && (
        <>
          <p className="sl-k">Your templates</p>
          <div className="sl-list">
            {own.map((o) => (
              <div key={o.id} className="sl-line">
                <span className="sl-grow">
                  <b>{o.name}</b>
                  <span>{templateText(o)}</span>
                </span>
                <button type="button" className="btn" onClick={() => (onPick(o.setup), toast(`Set up like “${o.name}”`))}>
                  Use
                </button>
                <button type="button" className="icon-btn" aria-label={`Delete ${o.name}`} onClick={() => del(o)}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      <dl className="ty-what">
        {t.id === 'course' && (
          <div>
            <dt>Where</dt>
            <dd>
              <div className="seg-pick" role="radiogroup" aria-label="Uni or school">
                {([[undefined, 'Uni'], [true, 'School']] as const).map(([v, name]) => (
                  <button key={name} type="button" role="radio" aria-checked={p.school === v} className={p.school === v ? 'on' : ''} onClick={() => onPick({ school: v })}>
                    {name}
                  </button>
                ))}
              </div>
            </dd>
          </div>
        )}
        {([['Made of', t.parts], ['Dates', t.when], ['Leads to', t.goalText], ['Claude can write', [...t.make, ...t.whole].slice(0, 9).map((m) => makeName(t, m)).join(', ')]] as const).map(([a, b]) => (
          <div key={a}>
            <dt>{a}</dt>
            <dd>{b}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/* -------------------------------------------------------------------- the folder */
function FolderPick({ title, folderId, folder, onChange }: { title: string; folderId: string; folder: { name: string; parentId: string | null }; onChange: (folderId: string, folder: { name: string; parentId: string | null }) => void }) {
  const { data } = useStore();
  const rows = useFolderRows('library');
  const fits = folderFor(data, title);
  const [open, setOpen] = useState<Set<string>>(() => {
    // the way to a folder that is chosen or fits is open
    const out = new Set<string>();
    for (let f = data.folders.find((x) => x.id === (folderId === NEW_FOLDER ? fits : folderId)); f; f = data.folders.find((x) => x.id === f!.parentId)) out.add(f.id);
    return out;
  });
  const counts = useMemo(() => {
    const own = new Map<string, number>();
    for (const i of data.items) if (i.folderId && inLibrary(i) && ['pdf', 'note', 'notebook'].includes(i.kind) && !i.made) own.set(i.folderId, (own.get(i.folderId) ?? 0) + 1);
    const sum = new Map<string, number>();
    const walk = (id: string): number => {
      const n = (own.get(id) ?? 0) + data.folders.filter((f) => f.parentId === id).reduce((a, f) => a + walk(f.id), 0);
      sum.set(id, n);
      return n;
    };
    for (const { f } of rows) if (!sum.has(f.id)) walk(f.id);
    return sum;
  }, [data.items, data.folders, rows]);
  const used = new Map((data.projects ?? []).map((p) => [p.folderId, p.title]));
  const fresh = folderId === NEW_FOLDER;
  // inside the chosen folder: these come along
  const inside = new Set<string>();
  if (!fresh) for (const { f } of rows) if (f.parentId && (f.parentId === folderId || inside.has(f.parentId))) inside.add(f.id);
  const shown = rows.filter(({ f }) => {
    for (let x = data.folders.find((y) => y.id === f.parentId); x; x = data.folders.find((y) => y.id === x!.parentId)) if (!open.has(x.id)) return false;
    return true;
  });
  const start = rows.find(({ f }) => f.id === fits && !used.has(f.id)) ?? rows.find(({ f }) => !used.has(f.id));
  return (
    <>
      {rows.length > 0 && (
        <div className="seg-pick pd-from" role="radiogroup" aria-label="Folder">
          <button type="button" role="radio" aria-checked={fresh} className={fresh ? 'on' : ''} onClick={() => onChange(NEW_FOLDER, folder)}>
            A new folder
          </button>
          <button type="button" role="radio" aria-checked={!fresh} className={fresh ? '' : 'on'} disabled={!start} onClick={() => fresh && start && (onChange(start.f.id, folder), setOpen(new Set([...open, start.f.id])))}>
            One that exists
          </button>
        </div>
      )}
      {fresh ? (
        <div className="sl-row" style={{ marginTop: 22 }}>
          <label className="sl-field" style={{ flex: 2 }}>
            <span>Name</span>
            <input type="text" value={folder.name} placeholder={title} onChange={(e) => onChange(NEW_FOLDER, { ...folder, name: e.target.value })} />
          </label>
          <label className="sl-field" style={{ flex: 2 }}>
            <span>In</span>
            <select value={folder.parentId ?? ''} onChange={(e) => onChange(NEW_FOLDER, { ...folder, parentId: e.target.value || null })}>
              <option value="">Library</option>
              {rows.map(({ f, path }) => <option key={f.id} value={f.id}>{path}</option>)}
            </select>
          </label>
        </div>
      ) : (
        <>
          <div className="fo-tree" role="tree" aria-label="Library">
            {shown.map(({ f, depth }) => {
              const kids = rows.some((r) => r.f.parentId === f.id);
              const n = counts.get(f.id) ?? 0;
              const on = f.id === folderId;
              const other = used.get(f.id);
              return (
                <div key={f.id} role="treeitem" aria-selected={on} aria-expanded={kids ? open.has(f.id) : undefined} aria-level={depth + 1} className={`fo-row ${on ? 'on' : inside.has(f.id) ? 'in' : ''}`} style={{ paddingLeft: 6 + depth * 22 }}>
                  {kids ? (
                    <button type="button" className="fo-tw" aria-label={open.has(f.id) ? `Close ${f.name}` : `Open ${f.name}`} onClick={() => setOpen((o) => { const x = new Set(o); if (!x.delete(f.id)) x.add(f.id); return x; })}>
                      <Icon name={open.has(f.id) ? 'chevronDown' : 'chevronRight'} size={14} />
                    </button>
                  ) : (
                    <span className="fo-tw" />
                  )}
                  <button type="button" className="fo-name" disabled={!!other} title={other ? `Belongs to the project ${other}` : undefined} onClick={() => (onChange(f.id, folder), setOpen((o) => new Set([...o, f.id])))}>
                    <Icon name="folder" size={17} />
                    <span>{f.name}</span>
                    <em>{other ? `Project ${other}` : inside.has(f.id) ? `comes along${n ? `, ${n}` : ''}` : n ? plural(n, 'file') : 'Empty'}</em>
                  </button>
                </div>
              );
            })}
          </div>
          <p className="sl-hint">Subfolders come along, and files added to them later. Files in a folder called “Exercises” count as exercises.</p>
        </>
      )}
    </>
  );
}

/* ---------------------------------------------------------------------- the goal */
function Goals({ p, goals, onGoals, onChange }: { p: Project; goals: Goal[]; onGoals: (g: Goal[]) => void; onChange: (patch: Partial<Project>) => void }) {
  const { data } = useStore();
  const t = typeOf(p);
  const course = t.id === 'course';
  const exams = useCalendarExams();
  const free = course ? exams.filter((e) => !goals.some((g) => g.eventId === e.id) && !data.exams?.some((x) => x.eventId === e.id)).slice(0, 4) : [];
  const fresh = (): Goal => ({ key: uid('go'), title: '', date: '', exam: course });
  const list = goals.length ? goals : [{ ...fresh(), key: 'first' }];
  const put = (key: string, patch: Partial<Goal>) => onGoals(list.map((g) => (g.key === key ? { ...g, ...patch, key: key === 'first' ? uid('go') : key } : g)));
  return (
    <>
      {t.id === 'language' && (
        <div className="sl-row" style={{ marginTop: 22 }}>
          <label className="sl-field">
            <span>Level</span>
            <input type="text" list="levels" value={p.level ?? ''} placeholder="B1, HSK 3" onChange={(e) => onChange({ level: e.target.value })} />
            <datalist id="levels">{['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'HSK 1', 'HSK 2', 'HSK 3', 'HSK 4', 'HSK 5', 'HSK 6'].map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label className="sl-field">
            <span>New words a day</span>
            <select value={p.words ?? 0} onChange={(e) => onChange({ words: Number(e.target.value) || undefined })}>
              <option value={0}>As set for all cards</option>
              {[5, 8, 10, 15, 20, 30].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span style={{ flex: 1 }} />
        </div>
      )}
      {free.length > 0 && (
        <div className="sl-picks">
          {free.map((e) => (
            <Pick key={e.id} on={false} icon="calendar" title={e.title} text={`${longDay(e.date)}, from MyCalendar`} onClick={() => onGoals([...goals.filter((g) => g.date || g.title), { key: uid('go'), title: e.title, date: e.date, eventId: e.id, exam: true }])} />
          ))}
        </div>
      )}
      <div className="go-list">
        {list.map((g, i) => (
          <div key={i} className="sl-row">
            <label className="sl-field">
              {i === 0 && <span>Day</span>}
              <input type="date" aria-label="Day" value={g.date} onChange={(e) => put(g.key, { date: e.target.value, eventId: undefined })} />
            </label>
            <label className="sl-field" style={{ flex: 2 }}>
              {i === 0 && <span>Name</span>}
              <input type="text" aria-label="Name" value={g.title} placeholder={`${p.title.trim()} ${t.goal.name}`} onChange={(e) => put(g.key, { title: e.target.value })} />
            </label>
            {goals.length > 0 ? (
              <button type="button" className="icon-btn" aria-label="Remove this day" onClick={() => onGoals(goals.filter((x) => x.key !== g.key))}>
                <Icon name="x" size={16} />
              </button>
            ) : (
              <span style={{ width: 32 }} />
            )}
          </div>
        ))}
      </div>
      {goals.length > 0 && goals.every((g) => g.date) && (
        <button type="button" className="btn sl-add" onClick={() => onGoals([...goals, fresh()])}>
          <Icon name="plus" size={15} /> Another day
        </button>
      )}
    </>
  );
}

/* --------------------------------------------------------------------- the files */
/** takes files and whole folders with everything in them; `folder` = with a button to choose one */
export function DropZone({ title, text, busy, small, folder, onFiles }: { title: string; text: string; busy?: boolean; small?: boolean; folder?: boolean; onFiles: (f: File[]) => void }) {
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const take = async (list: Promise<Staged[]>) => {
    setReading(true);
    try {
      const { files, left } = documentsIn(await list);
      if (files.length) onFiles(files);
      if (!files.length) toast('There are no PDFs or notes in it');
      else if (left) toast(`${plural(left, 'file')} of another kind ${left === 1 ? 'was' : 'were'} left out. A project takes PDFs, Markdown and text`);
    } catch (e) {
      toast(`The folder can’t be read: ${(e as Error).message}`);
    }
    setReading(false);
  };
  return (
    <>
      <button
        type="button"
        className={`sl-drop ${over ? 'over' : ''} ${small ? 'small' : ''}`}
        disabled={busy || reading}
        onClick={() => void pickFiles('.pdf,.md,.txt,application/pdf').then((f) => f.length && onFiles(f))}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          void take(readDrop(e.dataTransfer));
        }}
      >
        <Icon name="upload" size={22} />
        <b>{reading ? 'Reading …' : title}</b>
        <span>{reading ? '' : text}</span>
      </button>
      {folder && canPickFolder() && (
        <button type="button" className="btn sl-dir" disabled={busy || reading} onClick={() => void pickFolder().then((list) => take(Promise.resolve(list)))}>
          <Icon name="folder" size={15} /> Choose a folder
        </button>
      )}
    </>
  );
}
