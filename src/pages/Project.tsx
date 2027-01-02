/*
 * One study project (lib/projects.ts, nav page 'project'): what it is made of in order (lectures, papers by theme, units …,
 * words from lib/projectTypes.ts), with what is done, what Claude is writing and what is missing; beside it today's plan, the
 * goal, the exercise points and the texts over everything. Wide enough, the part that is picked is open beside the list, and
 * “Path” shows them as a path (components/ProjectViews.tsx). `<id>#compare` and `<id>#map` are pages of their own
 * (ProjectWhole.tsx). Belongs to Projects (Projects.tsx). Its slides: ProjectWizard.
 */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Project, ProjectNeed, ProjectSession } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { Icon } from '../components/Icon';
import { PlanCard, whenDue } from '../components/ProjectSteps';
import { OVERVIEW, ProjectPath, SessionList, SessionPane, Tasks, useBoxWidth, useSessionMenu, ViewSwitch } from '../components/ProjectViews';
import { useOpenSession } from '../components/Term';
import { useProjectActions } from '../components/ProjectMenu';
import { useShowFolder } from '../components/DocPlace';
import { NeedPick } from '../components/DoneRules';
import { openProjectExport } from '../components/ProjectExport';
import { AcrossCard, WholePage } from '../components/ProjectWhole';
import { SmallWindow } from '../components/SmallWindow';
import { toast } from '../components/Toast';
import { openArrange, openCatchUp, openNames, openProjectFiles, openProjectWizard, sendWhole, WHOLE } from '../lib/projectBus';
import { currentSession, PROJECT_VIEW } from '../lib/projectList';
import { projectPlan } from '../lib/projectPlan';
import { askForAll, needsOf, patchProject, patchSession, projectOf, projectState, sessionNames, setSessionDone, standing, stopWriting, tryAgain, unasked, weekdayName, dayName, type SessionState } from '../lib/projects';
import { daysUntil } from '../lib/examPlan';
import { wholeDocs } from '../lib/projectAcross';
import { setupOf, typeOf, wordsOf } from '../lib/projectTypes';
import { closeLookBack, lookBack, neededPercent, points, reopenProject } from '../lib/projectWeek';
import { todayKey, uid } from '../lib/ids';
import { NATIVE } from '../native/platform';
import '../styles/exam.css';
import '../styles/projects.css';

/** the part that was open beside the list, for each project */
const lastPicked = new Map<string, string>();

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function ProjectPage() {
  const { data } = useStore();
  const nav = useNav();
  const [id, sub] = nav.studyId.split('#');
  const p = projectOf(data, id) ?? data.projects?.[0];
  if (!p)
    return (
      <div className="page xp">
        <div className="page-body xp-empty">
          <p>There is no study project yet.</p>
          <button className="btn primary" onClick={() => openProjectWizard()}>
            New project
          </button>
        </div>
      </div>
    );
  return sub === 'compare' || sub === 'map' ? <WholePage key={p.id + sub} p={p} what={sub} /> : <View key={p.id} p={p} />;
}

function View({ p }: { p: Project }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [edit, setEdit] = useState<ProjectSession | null>(null);
  const st = useMemo(() => projectState(data, p, now), [data, p, now]);
  const t = typeOf(p);
  const showFolder = useShowFolder();
  const [score, setScore] = useState<ProjectSession | null>(null);
  const [kindName, setKindName] = useState(false);
  const missing = unasked(data, p);
  const failed = st.sessions.flatMap((x) => x.wishes.filter((w) => w.error));
  const drop = (e: MouseEvent, items: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu ? null : { x: r.left, y: r.bottom + 6, items });
  };
  const writeRest = () => {
    const n = askForAll(data, p.id).n;
    update((d) => askForAll(d, p.id).data);
    toast(NATIVE ? `Your Mac writes ${plural(n, 'text')} as soon as MyStudy is open there` : `Claude writes ${plural(n, 'text')}, one after the other`);
  };
  const { del, finish, state } = useProjectActions();
  const more: MenuItem[] = [
    { label: 'Edit project', icon: 'edit', run: () => openProjectWizard(p.id) },
    { label: 'What Claude writes', icon: 'sparkle', run: () => openProjectWizard(p.id, 'make') },
    ...(t.single ? [] : [{ label: 'Names and topics', icon: 'text', run: () => openNames(p.id) }]),
    { label: 'Dates', icon: 'calendar', run: () => openProjectWizard(p.id, 'dates') },
    { label: `When ${t.unit.many.toLowerCase()} are done`, icon: 'check', run: () => openProjectWizard(p.id, 'done') },
    ...(st.writing ? [{ label: 'Stop writing', icon: 'x', run: () => update((d) => stopWriting(d, p.id)) }] : []),
    { label: 'Export project …', icon: 'download', run: () => openProjectExport(p.id) },
    { label: 'Save as my own kind …', icon: 'plus', run: () => setKindName(true) },
    ...state(p),
    { label: 'Delete project', icon: 'trash', danger: true, run: () => void del(p) },
  ];
  const add = () => {
    const s: ProjectSession = { id: uid('se'), kind: 'lecture' };
    setEdit(s);
  };
  const list = (kind: ProjectSession['kind']) => st.sessions.filter((x) => x.s.kind === kind);
  const group = (name: string, rows: SessionState[]) =>
    rows.length > 0 && (
      <section key={name} className="pg-list" aria-label={name}>
        <h2>{name}</h2>
        {rows.map((x) => (
          <Row key={x.s.id} p={p} x={x} onMenu={drop} onEdit={() => setEdit(x.s)} onPoints={() => setScore(x.s)} />
        ))}
      </section>
    );
  const units = list('lecture');
  // papers and sources under their themes, the others in one row
  const themes = t.single ? [...new Set([...(p.groups ?? []), ...units.flatMap((x) => x.s.group ?? [])])] : [];
  const loose = themes.length ? units.filter((x) => !x.s.group) : units;
  const parts = [...themes.map((g) => ({ name: g, rows: units.filter((x) => x.s.group === g) })), { name: themes.length ? 'Without a theme' : t.unit.many, rows: loose }, { name: t.second.many, rows: list('exercise') }, { name: 'Appointments', rows: list('event') }].filter((g) => g.rows.length);
  const { ui, setUi } = useUi();
  const graph = ui[PROJECT_VIEW] === 'graph' && units.length > 0;
  const [box, width] = useBoxWidth();
  const wide = width >= 820;
  // which part is open beside the list: where one is, until another is picked; it stays picked while the app is open
  const [picked, setPicked] = useState(() => lastPicked.get(p.id));
  const pick = (id: string) => (lastPicked.set(p.id, id), setPicked(id));
  const here = st.sessions.find((x) => x.s.id === picked) ?? currentSession(st.sessions);
  const at = picked === OVERVIEW || !here ? OVERVIEW : here.s.id;
  const plan = !p.paused && !p.finished && <PlanCard project={p} now={now} />;
  const minutes = useMemo(() => (p.paused || p.finished ? 0 : (projectPlan(data, p, now).days[0]?.minutes ?? 0)), [data, p, now]);
  const hidden = wide && !graph && at !== OVERVIEW;
  useEffect(() => {
    // ⌘K asks for a text over everything, which stands on the overview
    const on = (e: Event) => {
      if (!hidden) return;
      const what = (e as CustomEvent<{ id: string }>).detail.id;
      setPicked(OVERVIEW);
      window.setTimeout(() => sendWhole(what), 60);
    };
    window.addEventListener(WHOLE, on);
    return () => window.removeEventListener(WHOLE, on);
  }, [hidden]);
  const addButton = (
    <button className="btn sl-add" onClick={add}>
      <Icon name="plus" size={15} /> {t.unit.one} or {t.second.one.toLowerCase()}
    </button>
  );
  const back = useMemo(() => lookBack(data, p, now), [data, p, now]);
  // everything is through and the goal is over: time to put it away
  const over = !p.finished && !p.paused && st.lectures > 0 && st.done === st.lectures && !goalsOf(data, p, now).length && [...(p.goals ?? []), ...(data.exams ?? []).filter((x) => x.projectId === p.id)].length > 0;
  return (
    <div className="page xp pg">
      <header className="page-head xp-head">
        <div>
          <button className="btn small pg-back" onClick={() => nav.back() || nav.go('projects')} title="Back to the screen before">
            <Icon name="chevronLeft" size={14} /> Back
          </button>
          <h1>{p.title}</h1>
          <p className="xp-sub">
            {standing(p, st)}
            {st.lectures > 0 && (t.id === 'course' || p.paused || p.pace || p.catchUp) && `, ${st.done} of ${st.lectures} ${(st.lectures === 1 ? t.unit.one : t.unit.many).toLowerCase()} ${t.done}`}
          </p>
        </div>
        <div className="lib-acts">
          {units.length > 0 && <ViewSwitch label="Show it as" value={graph} onPick={(on) => setUi(PROJECT_VIEW, on ? 'graph' : '')} names={[t.unit.many, 'Path']} />}
          {data.folders.some((f) => f.id === p.folderId) && (
            <button className="btn icon" aria-label="Show its folder in the Library" title="Show its folder in the Library" onClick={() => showFolder(p.folderId)}>
              <Icon name="folder" size={16} />
            </button>
          )}
          <button className="btn" onClick={() => openArrange(p.id)}>
            <Icon name="columns" size={15} /> Arrange files
          </button>
          {!p.finished && (
            <button className="btn" onClick={() => openCatchUp(p.id)}>
              <Icon name="calendar" size={15} /> {p.catchUp ? 'Change the plan' : 'Plan'}
            </button>
          )}
          <button className="btn primary" onClick={() => openProjectFiles(p.id)}>
            <Icon name="upload" size={15} /> {t.addDocs}
          </button>
          <button className="btn" data-pop-toggle aria-haspopup="menu" title="Edit, dates, export, pause, finish, delete" onClick={(e) => drop(e, more)}>
            <Icon name="more" size={17} stroke={3.4} /> More
          </button>
        </div>
      </header>
      <div className="page-body pz" ref={box}>
        {failed.length > 0 ? (
          <div className="pg-say" role="status">
            <span>
              <b>{plural(failed.length, 'text')} could not be written.</b> {failed[0].error}
            </span>
            <button className="btn small" onClick={() => update((d) => tryAgain(d, p.id))}>
              Try again
            </button>
          </div>
        ) : st.writing > 0 ? (
          <div className="pg-say" role="status">
            <Icon name="sparkle" size={17} className="wr-spin" />
            <span>
              <b>Claude is writing {plural(st.writing, 'text')}</b>
              {NATIVE ? ', on your Mac' : ', one after the other'}
            </span>
          </div>
        ) : (
          missing > 0 && (
            <div className="pg-say">
              <span>{plural(missing, 'text')} could be written for what is here.</span>
              <button className="btn small" onClick={writeRest}>
                Write {missing === 1 ? 'it' : 'them'}
              </button>
            </div>
          )
        )}
        {back && (
          <section className="pg-back7" aria-label="Last week">
            <h2>Last week</h2>
            {back.done.length > 0 && <p><b>Done</b> {back.done.join(', ')}</p>}
            {back.cards > 0 && <p><b>Cards</b> {plural(back.cards, 'new card')} seen</p>}
            {back.slipped.length > 0 && <p><b>Slipped</b> {back.slipped.join(', ')}</p>}
            {back.offer && <p>{back.offer.text}</p>}
            <div className="sl-row">
              {back.offer && (
                <button className="btn small primary" onClick={() => (update((d) => closeLookBack(d, p.id, back.offer!.plan)), toast('The plan is changed'))}>
                  {back.offer.title}
                </button>
              )}
              <button className="btn small" onClick={() => update((d) => closeLookBack(d, p.id))}>
                {back.offer ? 'Leave it as it is' : 'Close'}
              </button>
            </div>
          </section>
        )}
        {(over || p.finished) && (
          <div className="pg-say">
            <span>{p.finished ? 'This project is finished. A few of its cards still come up each day.' : `Everything here is ${t.done} and its last day is over.`}</span>
            <button className="btn small" onClick={() => (p.finished ? update((d) => reopenProject(d, p.id)) : void finish(p))}>
              {p.finished ? 'Open it again' : 'Finish project'}
            </button>
          </div>
        )}
        {graph ? (
          <ProjectPath p={p} st={st} at={here?.s.id} onPick={pick} side={<><Goals p={p} now={now} /><Points p={p} /></>} plan={plan} whole={<AcrossCard p={p} />} onMenu={drop} onEdit={setEdit} onPoints={setScore} />
        ) : wide ? (
          <div className="pz-two">
            <SessionList p={p} parts={parts} at={at} minutes={minutes} onPick={pick} add={addButton} />
            {at === OVERVIEW || !here ? (
              <div className="pz-pane pz-over">
                <div>{plan}</div>
                <div>
                  <Goals p={p} now={now} />
                  <Points p={p} />
                  <AcrossCard p={p} />
                </div>
              </div>
            ) : (
              <SessionPane key={here.s.id} p={p} x={here} onMenu={drop} onEdit={() => setEdit(here.s)} onPoints={() => setScore(here.s)} />
            )}
          </div>
        ) : (
          <div className="xp-body">
            <div className="xp-main">
              {parts.map((g) => group(g.name, g.rows))}
              {!st.sessions.length && <p className="hm-none">Nothing here yet. Use “{t.addDocs}”, or give it dates.</p>}
              {addButton}
            </div>
            <aside className="xp-side">
              {plan}
              <Goals p={p} now={now} />
              <Points p={p} />
              <AcrossCard p={p} />
            </aside>
          </div>
        )}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {edit && <EditSession p={p} s={edit} onClose={() => setEdit(null)} />}
      {score && <PointsWindow p={p} s={score} name={st.sessions.find((x) => x.s.id === score.id)?.name ?? t.second.one} onClose={() => setScore(null)} />}
      {kindName && <OwnKind p={p} onClose={() => setKindName(false)} />}
    </div>
  );
}

/** the days it leads to that are still to come, the next one first */
const goalsOf = (d: ReturnType<typeof useStore>['data'], p: Project, now: number) => {
  const today = todayKey(new Date(now));
  return [...(d.exams ?? []).filter((x) => x.projectId === p.id).map((x) => ({ id: x.id, title: x.title, date: x.date, exam: true })), ...(p.goals ?? []).map((g) => ({ ...g, exam: false }))].filter((g) => g.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1));
};
function Goals({ p, now }: { p: Project; now: number }) {
  const { data } = useStore();
  const nav = useNav();
  const t = typeOf(p);
  const list = goalsOf(data, p, now);
  const words = useMemo(() => {
    if (t.id !== 'language') return null;
    const ids = new Set(wholeDocs(data, p).map((i) => i.id));
    const sets = new Set(data.decks.filter((k) => k.sourceItemId && ids.has(k.sourceItemId)).map((k) => k.id));
    const all = data.cards.filter((c) => sets.has(c.deckId));
    return all.length ? { seen: all.filter((c) => c.seenAt).length, all: all.length } : null;
  }, [data, p, t.id]);
  if (!list.length && !words) return null;
  const go = (g: (typeof list)[number]) => (g.exam ? nav.openStudy('exam', g.id) : openProjectWizard(p.id, 'goal'));
  const n = list[0] && daysUntil(list[0].date);
  return (
    <section className="xp-card pj-exam" aria-label="Goal">
      {words && (
        <div className="pg-num">
          <b>{words.seen}</b>
          <span>of {words.all} words seen{p.level ? `, on the way to ${p.level}` : ''}{p.words ? `, ${p.words} new ones a day` : ''}</span>
        </div>
      )}
      {list[0] && (
        <button className="pg-num" onClick={() => go(list[0])}>
          <b>{n === 0 ? 'Today' : n}</b>
          <span>
            {n === 0 ? list[0].title : `${n === 1 ? 'day' : 'days'} until ${list[0].title}`}, {weekdayName(list[0].date)}
          </span>
        </button>
      )}
      {list.slice(1, 4).map((g) => (
        <button key={g.id} className="pg-goal" onClick={() => go(g)}>
          <span>{g.title}</span>
          <span>{dayName(g.date)}</span>
        </button>
      ))}
    </section>
  );
}

/** the exercise points so far, and what is needed to be allowed into the exam */
function Points({ p }: { p: Project }) {
  const now = points(p);
  if (!now) return null;
  const need = neededPercent(p);
  return (
    <section className="xp-card pj-exam" aria-label={`${typeOf(p).second.one} points`}>
      <div className="pg-num">
        <b>{Math.floor(now.percent)} %</b>
        <span>{num(now.got)} of {num(now.of)} points from {plural(now.sheets, 'sheet')}</span>
      </div>
      <div className="pg-pts" aria-hidden="true">
        <i style={{ width: `${Math.min(100, now.percent)}%` }} />
        {p.admission && <em style={{ left: `${p.admission}%` }} />}
      </div>
      {p.admission && (
        <p>
          {need === undefined ? '' : need === 0 ? `Enough for the exam: you have the ${p.admission} % you need, whatever comes.` : need > 100 ? `The ${p.admission} % for the exam can’t be reached any more with the sheets left.` : `For the ${p.admission} % you need in the end, the sheets left have to bring about ${Math.ceil(need)} %.`}
        </p>
      )}
    </section>
  );
}
const num = (n: number) => Number(n.toFixed(2)).toString();

function PointsWindow({ p, s, name, onClose }: { p: Project; s: ProjectSession; name: string; onClose: () => void }) {
  const { update } = useStore();
  const last = [...p.sessions].reverse().find((x) => x.kind === 'exercise' && x.points)?.points?.of;
  const [got, setGot] = useState(s.points ? num(s.points.got) : '');
  const [of, setOf] = useState(s.points ? num(s.points.of) : last ? num(last) : '');
  const a = Number(got.replace(',', '.'));
  const b = Number(of.replace(',', '.'));
  const ok = got.trim() !== '' && Number.isFinite(a) && a >= 0 && Number.isFinite(b) && b > 0;
  const save = (pts?: { got: number; of: number }) => {
    update((d) => {
      const e = patchSession(d, p.id, s.id, { points: pts });
      return pts && !s.done ? setSessionDone(e, p.id, { ...s, points: pts }, true) : e;
    });
    onClose();
  };
  return (
    <SmallWindow title={`Points for ${name}`} text="The project adds them up and says what you still need." onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), ok && save({ got: a, of: b }))}>
        <div className="pg-of">
          <input data-first type="text" inputMode="decimal" aria-label="Points you got" value={got} onChange={(e) => setGot(e.target.value)} />
          <span>of</span>
          <input type="text" inputMode="decimal" aria-label="Points there were" value={of} onChange={(e) => setOf(e.target.value)} />
        </div>
        <div className="sw-acts">
          {s.points && (
            <button type="button" className="btn ghost" onClick={() => save(undefined)}>
              Remove
            </button>
          )}
          <span className="flex1" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ok}>
            Save
          </button>
        </div>
      </form>
    </SmallWindow>
  );
}

/** how this project is set up, kept under a name for the next one */
function OwnKind({ p, onClose }: { p: Project; onClose: () => void }) {
  const { data, update } = useStore();
  const [name, setName] = useState('');
  const same = data.projectTypes?.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  const save = () => {
    const now = Date.now();
    update((d) => ({ ...d, projectTypes: same ? d.projectTypes!.map((x) => (x.id === same.id ? { ...x, setup: setupOf(p), updatedAt: now } : x)) : [...(d.projectTypes ?? []), { id: uid('ty'), name: name.trim(), setup: setupOf(p), createdAt: now, updatedAt: now }] }));
    toast(`Saved. New projects can use “${name.trim()}”`);
    onClose();
  };
  return (
    <SmallWindow title="Save as my own kind" text="Its texts, prompts and rules, without documents and dates. It is then offered when you make a new project." onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), name.trim() && save())}>
        <input data-first type="text" aria-label="Name" placeholder="Lab course" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="sw-acts">
          <span className="flex1" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!name.trim()}>
            {same ? 'Replace the saved one' : 'Save'}
          </button>
        </div>
      </form>
    </SmallWindow>
  );
}

function Row({ p, x, onMenu, onEdit, onPoints }: { p: Project; x: SessionState; onMenu: (e: MouseEvent, items: MenuItem[]) => void; onEdit: () => void; onPoints: () => void }) {
  const { update } = useStore();
  const open = useOpenSession();
  const s = x.s;
  const writing = x.wishes.filter((w) => !w.error).length;
  const t = typeOf(p);
  const empty = !x.docs.length && x.look === 'open' && s.kind === 'lecture';
  // what is still missing, by what counts as done here
  const left = (x.look === 'open' && x.docs.length ? x.needs : []).filter((n) => !n.ok).map((n) => (n.need === 'cards' ? (x.cards ? `${x.seen} of ${plural(x.cards, 'card')} seen` : '') : n.need === 'read' ? 'not read yet' : n.need === 'review' ? 'text not read yet' : n.need === 'quiz' ? 'quiz not done' : `${t.second.one.toLowerCase()} not done`));
  const about = [
    x.sub,
    s.date && `${weekdayName(s.date)}${s.time ? `, ${s.time}` : ''}`,
    s.due && !x.done && `due ${whenDue(s.due)}`,
    x.look === 'off' ? 'cancelled' : writing ? `Claude is writing ${plural(writing, 'text')}` : x.done ? '' : left.filter(Boolean).join(', '),
    s.points && `${num(s.points.got)} of ${num(s.points.of)} points`,
  ].filter(Boolean);
  const items = useSessionMenu(p, x, onEdit, onPoints);
  const auto = x.done && !s.done;
  return (
    <>
      <div className={`pg-row ${x.look}`}>
        <button className={`pg-tick ${s.kind === 'exercise' ? 'ex' : ''}`} role="checkbox" aria-checked={x.done} disabled={auto || x.look === 'off'} aria-label={`${x.name} ${t.done}`} title={auto ? 'Everything it needs is done' : x.done ? 'Not done yet' : 'Mark as done'} onClick={() => update((d) => setSessionDone(d, p.id, s, !x.done))}>
          {x.done && <Icon name="check" size={14} stroke={3} />}
        </button>
        <button className="pg-go" onClick={() => open(p.id, x)}>
          <b>{x.name}</b>
          {about.length > 0 && <span>{about.join(' · ').replace(/ · /g, ', ')}</span>}
        </button>
        {empty && (
          <button className="btn small" onClick={() => openProjectFiles(p.id, s.id)}>
            {t.addDocs}
          </button>
        )}
        {s.kind === 'exercise' && x.done && !s.points && !!p.admission && (
          <button className="btn small" onClick={onPoints}>
            Enter points
          </button>
        )}
        <button className="icon-btn" data-pop-toggle aria-haspopup="menu" aria-label={`More for ${x.name}`} onClick={(e) => onMenu(e, items)}>
          <Icon name="more" size={17} stroke={3} />
        </button>
      </div>
      <Tasks p={p} x={x} />
    </>
  );
}

/** name, day and tasks of one lecture or exercise */
function EditSession({ p, s, onClose }: { p: Project; s: ProjectSession; onClose: () => void }) {
  const { update } = useStore();
  const t = typeOf(p);
  const [needs, setNeeds] = useState<ProjectNeed[] | undefined>(s.needs);
  const [theme, setTheme] = useState(s.group ?? '');
  const { data } = useStore();
  // what its documents say it is about
  const found = sessionNames(data, { ...p, sessions: [{ ...s, topic: undefined }] }).get(s.id)!.topic;
  const [v, setV] = useState({ kind: s.kind, title: s.title ?? '', topic: s.topic ?? found, date: s.date ?? '', time: s.time ?? '', due: s.due ?? '', tasks: (s.tasks ?? []).map((t) => t.title).join('\n') });
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const fixed = !!s.course;
  const save = () => {
    const lines = v.tasks.split('\n').map((t) => t.trim()).filter(Boolean);
    const left = [...(s.tasks ?? [])];
    const tasks = lines.map((title) => {
      const i = left.findIndex((t) => t.title === title);
      return i >= 0 ? left.splice(i, 1)[0] : { id: uid('tk'), title };
    });
    const next: ProjectSession = { ...s, kind: v.kind, title: v.title.trim() || undefined, topic: v.topic.trim() === found ? undefined : v.topic.trim(), date: v.date || undefined, time: v.date && v.time ? v.time : undefined, due: v.due || undefined, tasks: tasks.length ? tasks : undefined, needs: v.kind === 'lecture' ? needs : undefined, group: v.kind === 'lecture' ? theme.trim() || undefined : undefined };
    update((d) => patchProject(d, p.id, (q) => ({ ...(next.group && !q.groups?.includes(next.group) ? { groups: [...(q.groups ?? []), next.group] } : {}), sessions: q.sessions.some((x) => x.id === s.id) ? q.sessions.map((x) => (x.id === s.id ? { ...x, ...next } : x)) : [...q.sessions, next] })));
    onClose();
  };
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal pg-edit" role="dialog" aria-modal="true" aria-label="Edit" onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{s.date || s.title || s.itemIds ? 'Edit' : `New ${t.unit.one.toLowerCase()}`}</h2>
        <div className="seg-pick" role="radiogroup" aria-label="Kind" style={{ justifySelf: 'start' }}>
          {(['lecture', 'exercise', 'event'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={v.kind === k} disabled={fixed} className={v.kind === k ? 'on' : ''} onClick={() => setV({ ...v, kind: k })}>
              {wordsOf(t, k).one}
            </button>
          ))}
        </div>
        <label>
          <span>Name (empty = its number)</span>
          <input className="fp-title" autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        </label>
        {v.kind !== 'event' && !t.single && !v.title.trim() && (
          <label>
            <span>Topic</span>
            <input className="fp-title" value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} />
          </label>
        )}
        <div className="ex-two" style={{ margin: 0 }}>
          <label>
            <span>{fixed ? 'Day, from MyCalendar' : 'Day'}</span>
            <input className="fp-title" type="date" disabled={fixed} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
          </label>
          <label>
            <span>Time</span>
            <input className="fp-title" type="time" disabled={fixed} value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} />
          </label>
        </div>
        {v.kind === 'exercise' && (
          <label>
            <span>Hand in by (empty = its day)</span>
            <input className="fp-title" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} />
          </label>
        )}
        {v.kind === 'lecture' && t.single && (
          <label>
            <span>Theme</span>
            <input className="fp-title" list="pg-themes" value={theme} onChange={(e) => setTheme(e.target.value)} />
            <datalist id="pg-themes">{p.groups?.map((g) => <option key={g} value={g} />)}</datalist>
          </label>
        )}
        {v.kind === 'lecture' && (
          <div>
            <div className="seg-pick" role="radiogroup" aria-label="What it needs to be done">
              <button type="button" role="radio" aria-checked={!needs} className={needs ? '' : 'on'} onClick={() => setNeeds(undefined)}>
                Done like the others
              </button>
              <button type="button" role="radio" aria-checked={!!needs} className={needs ? 'on' : ''} onClick={() => setNeeds(needs ?? needsOf(p, s))}>
                Needs something else
              </button>
            </div>
            {needs && <NeedPick p={p} value={needs} onChange={setNeeds} />}
          </div>
        )}
        <label>
          <span>Tasks, one per line</span>
          <textarea className="fp-title" value={v.tasks} onChange={(e) => setV({ ...v, tasks: e.target.value })} />
        </label>
        <div className="modal-acts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary">Save</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
