/*
 * The Quizzes page: quizzes Claude made from documents (lib/quizzes.ts), in two views switched in the page head
 * (ui 'quiz.view'); what they show is worked out in lib/quizPage.ts, the looks are in styles/quizzes.css.
 *   - Wheel (default): on top two recommendations, what is due next and the stack of unfinished quizzes; a stack rolls
 *     out when it is pointed at. Below them the folder wheel of the Cards page (components/CardWheel.tsx) with
 *     the Library folders that hold quizzes, and beside it the open folder: its folders, then its quizzes as small sheets
 *     with one line per question (ui 'quiz.folder'). A click on a quiz, also on the wheel, starts it.
 *   - Lectures: folder by folder every quiz and every document without one, in lecture order. A tile is filled up to the
 *     last score; one without a quiz lets Claude write it. Dragging across several quizzes selects them
 *     (components/QuizSelection.tsx), to mix, move, reset or delete them.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { Dataset, Item, QuizResult, QuizSet } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { dueLabel, duplicateQuiz, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { QuizSelectionBar, useQuizSelection, type QuizSelection } from '../components/QuizSelection';
import { attemptMarks, MIX, questionMarks, quizRow, quizTree, quizzesIn, scoreOf, shelfRows, wayToFolder, type QuizFolder, type ShelfRow, type ShelfTile } from '../lib/quizPage';
import { NATIVE } from '../native/platform';
import { dropWish } from '../lib/wishes';
import { createQuiz, quizJobs, wishJobs, type QuizJob } from '../lib/quizJobs';
import { QUIZ_FOLDER, QUIZ_VIEW, QUIZ_WHEEL, quizView, type QuizView } from '../lib/homePrefs';
import type { Session } from '../lib/oneSidebar';
import { transition } from '../lib/transition';
import { timeAgo } from '../lib/actions';
import { CardWheel, type WheelItem, type WheelNode } from '../components/CardWheel';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { Icon } from '../components/Icon';
import { SelectMark } from '../components/notes/Selection';
import { Marks } from '../components/Quiz';
import { toast } from '../components/Toast';
import { CREATE_EVENT, CreateQuizDialog, pendingCreate } from './Practise';
import '../styles/piles.css';
import '../styles/shapes.css';
import '../styles/quizzes.css';

type WheelQuiz = { id: string; title: string; color: string; quiz: QuizSet };
type Menu = (e: MouseEvent, items: () => (MenuItem | false)[]) => void;

/** ends a job's tile: a failed one, or a quiz that waits for the Mac */
const dropJob = { current: (_id: string): void => undefined };
const dismiss = (id: string) => dropJob.current(id);
const waitText = NATIVE ? 'Waits for your Mac' : 'Asked on another device';
const useQuizJobs = (): QuizJob[] => useSyncExternalStore(quizJobs.subscribe, quizJobs.list);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const folderName = (d: Dataset, z: QuizSet) => d.folders.find((f) => f.id === z.folderId)?.name ?? '';

/** what is known about a quiz: its unfinished and its last attempt, when it is due and that in words */
function about(d: Dataset, z: QuizSet, now: number) {
  const open = openAttempt(d, z.id);
  const last = lastAttempt(d, z.id);
  const at = quizDue(d, z);
  const due = at <= now;
  return { open, last, due, score: last && scoreOf(last), marks: questionMarks(z, open ?? last), when: open ? `${open.answered} of ${open.total} answered` : !last ? 'Not taken yet' : dueLabel(at, now) };
}

export function QuizzesHome({ start }: { start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const running = useQuizJobs();
  const jobs = [...running, ...wishJobs(data)];
  dropJob.current = (id) => (running.some((j) => j.id === id) ? quizJobs.dismiss(id) : update((d) => dropWish(d, id)));
  const ui = data.settings.ui;
  const setUi = (k: string, v: string) => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [k]: v } } }));
  const view = quizView(ui);
  const now = Date.now();
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const show = () => setCreating(true);
    window.addEventListener(CREATE_EVENT, show);
    if (pendingCreate.v) {
      pendingCreate.v = false;
      setCreating(true);
    }
    return () => window.removeEventListener(CREATE_EVENT, show);
  }, []);
  const run = (z: QuizSet) => start({ kind: 'quiz', deckId: `qz:${z.id}` });
  const mix = (ids: string[]) => start({ kind: 'quiz', deckId: MIX + ids.join(',') });
  const write = (doc: Item) => void createQuiz(data, update, { itemIds: [doc.id], count: 10, language: '', extra: '', context: [] }, (z) => toast(z ? `Quiz “${z.title}” is ready` : 'Your Mac writes the quiz as soon as MyStudy is open there'));

  /* ---------------------------------------------------------------- menus */
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  // where the menu was opened: the windows it opens (rename, move) appear there too
  const menuAt = useRef({ left: 0, top: 0, bottom: 0 });
  const show: Menu = (e, items) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const { x, y } = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: Math.max(8, r.right - 200), y: r.bottom + 6 };
    menuAt.current = { left: x, top: y, bottom: y };
    setMenu({ x, y, items: items().filter((m): m is MenuItem => !!m) });
  };
  const sel = useQuizSelection();
  /** the menu of a quiz; on one of several selected quizzes it acts on all of them */
  const itemsFor = (z: QuizSet): MenuItem[] => {
    const at = menuAt.current;
    if (sel.has(z.id) && sel.ids.length > 1) {
      const n = sel.ids.length;
      return [
        { label: `Mix ${n} quizzes`, icon: 'layers', run: () => mix(sel.ids) },
        { label: `Move ${n} quizzes to…`, icon: 'folder', run: () => sel.move({ at, ids: sel.ids }) },
        ...(sel.taken(sel.ids) ? [{ label: 'Reset results', icon: 'undo', run: () => void sel.reset(sel.ids) }] : []),
        { label: 'Take out of the selection', icon: 'x', run: () => sel.toggle(z.id) },
        { label: `Delete ${n} quizzes`, icon: 'trash', danger: true, run: () => void sel.remove(sel.ids) },
      ];
    }
    return [
      { label: 'Rename…', icon: 'edit', run: () => sel.rename({ at, quiz: z }) },
      { label: 'Move to…', icon: 'folder', run: () => sel.move({ at, ids: [z.id] }) },
      {
        label: 'Duplicate',
        icon: 'copy',
        run: () => {
          update((d) => duplicateQuiz(d, z.id).data);
          toast(`Made a copy of “${z.title}”`);
        },
      },
      { label: sel.has(z.id) ? 'Take out of the selection' : 'Select', icon: 'check', run: () => sel.toggle(z.id) },
      { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('quiz', `qz:${z.id}`, { where: 'right' }) },
      ...z.sourceItemIds
        .flatMap((id) => data.items.find((i) => i.id === id) ?? [])
        .slice(0, 5)
        .map((i) => ({ label: `Open “${i.title}”`, icon: i.kind === 'pdf' ? 'pdf' : 'page', run: () => nav.openItem(i.id) })),
      ...(sel.taken([z.id]) ? [{ label: 'Reset results', icon: 'undo', run: () => void sel.reset([z.id]) }] : []),
      { label: 'Delete', icon: 'trash', danger: true, run: () => void sel.remove([z.id]) },
    ];
  };

  const empty = !data.quizSets.length && !jobs.length;
  const page = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(page.current!);
    return () => ro.disconnect();
  }, []);
  const narrow = width < 720;
  const shared = { data, now, jobs, run, mix, show, itemsFor, narrow, sel };

  return (
    <div ref={page} className={`page practise flashcards quizzes ${narrow ? 'narrow' : ''} ${sel.active ? 'picking' : ''}`}>
      <header className="page-head">
        <h1>Quizzes</h1>
        {!empty && (
          <div className="cv-row">
            <div className="seg qz-views" role="group" aria-label="Show quizzes as">
              {(['wheel', 'shelf'] as QuizView[]).map((v) => (
                <button key={v} className={`tb-seg ${view === v ? 'on' : ''}`} aria-pressed={view === v} onClick={() => transition(() => setUi(QUIZ_VIEW, v))}>
                  {v === 'wheel' ? 'Wheel' : 'Lectures'}
                </button>
              ))}
            </div>
            <button className={`btn ghost small ${sel.active ? 'on' : ''}`} onClick={() => (sel.active ? sel.clear() : sel.start())} title="Select several quizzes (or ⌘-click / ⇧-click them)">
              <Icon name={sel.active ? 'x' : 'check'} size={13} /> {sel.active ? 'Done' : 'Select'}
            </button>
            <button className="btn" onClick={() => setCreating(true)}>
              <Icon name="plus" size={15} /> New quiz
            </button>
          </div>
        )}
      </header>
      <div className="page-body pl-body" key={view}>
        {empty ? (
          <div className="empty-hero">
            <Icon name="quiz" size={36} />
            <h2>No quizzes yet</h2>
            <p>Pick notes, PDFs or a whole folder, and Claude writes a quiz on them.</p>
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Icon name="sparkle" size={14} /> Create quiz
            </button>
          </div>
        ) : view === 'wheel' ? (
          <WheelView {...shared} ui={ui} setUi={setUi} />
        ) : (
          <LectureShelf {...shared} write={write} />
        )}
        <PastResults data={data} start={start} />
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {sel.windows}
      <QuizSelectionBar sel={sel} mix={mix} />
      {creating && <CreateQuizDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

interface ViewProps {
  data: Dataset;
  now: number;
  jobs: QuizJob[];
  run: (z: QuizSet) => void;
  mix: (ids: string[]) => void;
  show: Menu;
  itemsFor: (z: QuizSet) => MenuItem[];
  narrow: boolean;
  sel: QuizSelection;
}

/* ================================================================== the wheel */

function WheelView({ data, now, jobs, run, mix, show, itemsFor, narrow, sel, ui, setUi }: ViewProps & { ui: Record<string, string>; setUi: (k: string, v: string) => void }) {
  const [q, setQ] = useState('');
  const row = useMemo(() => quizRow(data, now), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const tree = useMemo(() => quizTree(data), [data]);
  const way = wayToFolder(tree.folders, ui[QUIZ_FOLDER] ?? '');
  const here = way[way.length - 1];
  const above = way[way.length - 2];
  const open = (id: string) => {
    setQ('');
    transition(() => setUi(QUIZ_FOLDER, id));
  };

  const wheelNodes = useMemo(() => {
    const node = (n: QuizFolder): WheelNode<WheelItem, WheelQuiz> => ({
      group: { id: n.folder.id, title: n.folder.name, color: n.folder.color },
      folders: n.folders.map(node),
      decks: n.quizzes.map((quiz) => ({ id: quiz.id, title: quiz.title, color: n.folder.color, quiz })),
    });
    return tree.folders.map(node);
  }, [tree]);
  const inFolder = useMemo(() => {
    const out = new Map<string, QuizSet[]>();
    const walk = (l: QuizFolder[]) => l.forEach((n) => (out.set(n.folder.id, quizzesIn(n)), walk(n.folders)));
    walk(tree.folders);
    return out;
  }, [tree]);
  const isDue = (z: QuizSet) => !!openAttempt(data, z.id) || quizDue(data, z) <= now;

  const [popped, setPopped] = useState(false);
  const wide = !narrow;
  const on = tree.folders.length > 0 && (wide ? ui[QUIZ_WHEEL] !== '0' && !q : popped);
  const folderItems = (id: string): (MenuItem | false)[] => {
    const l = inFolder.get(id) ?? [];
    return [{ label: 'Open', icon: 'folder', run: () => open(id) }, l.length > 1 && { label: `Mix its ${l.length} quizzes`, icon: 'layers', run: () => mix(l.map((z) => z.id)) }];
  };

  // searching looks at every quiz and at the names of the folders
  const t = q.trim().toLowerCase();
  const hits = t ? data.quizSets.filter((z) => `${z.title} ${folderName(data, z)}`.toLowerCase().includes(t)) : null;
  const folders = hits ? [] : (here?.folders ?? tree.folders);
  const quizzes = hits ?? (here ? here.quizzes : tree.quizzes);
  const running = hits ? [] : jobs.filter((j) => !here || j.folderId === here.folder.id);

  return (
    <>
      <TopRow data={data} now={now} row={row} run={run} sel={sel} onMenu={(e, z) => show(e, () => itemsFor(z))} />
      <nav className="pl-bar" aria-label="Folders">
        <div className="pl-way">
          {here && (
            <button className="pl-chip tree" onClick={() => open(above?.folder.id ?? '')} aria-label={`Up to ${above?.folder.name ?? 'all quizzes'}`} title={`Up to ${above?.folder.name ?? 'all quizzes'}`}>
              <Icon name="chevronLeft" size={16} stroke={2.2} />
            </button>
          )}
          <b title={way.map((n) => n.folder.name).join(' › ') || undefined}>{here?.folder.name ?? 'All quizzes'}</b>
          {tree.folders.length > 0 && !(wide && q) && (
            <button className={`pl-chip tree ${on ? 'on' : ''}`} onClick={() => (wide ? setUi(QUIZ_WHEEL, on ? '0' : '1') : setPopped(!popped))} aria-pressed={on} aria-label="Folder wheel" title={on ? 'Hide the folder wheel' : 'Show the folder wheel'}>
              <Icon name="layers" size={16} />
            </button>
          )}
        </div>
        <label className={`pl-find ${q ? 'on' : ''}`}>
          <Icon name="search" size={15} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a quiz"
            aria-label="Find a quiz"
            onKeyDown={(e) => {
              if (e.key === 'Escape') (setQ(''), e.currentTarget.blur());
              if (e.key === 'Enter' && hits?.[0]) run(hits[0]);
            }}
          />
        </label>
        <span />
      </nav>
      <div className={`pl-main ${on && wide ? 'wheel' : ''}`}>
        {on && (
          <CardWheel
            folders={wheelNodes}
            openId={here?.folder.id ?? ''}
            total={data.quizSets.filter(isDue).length}
            wide={wide}
            label="Folders with quizzes"
            allLabel="All quizzes"
            dueOf={({ group, deck }) => {
              if (group) return inFolder.get(group.id)?.filter(isDue).length ?? 0;
              const last = lastAttempt(data, deck!.id);
              const begun = openAttempt(data, deck!.id);
              return begun ? `${begun.answered}/${begun.total}` : last ? `${scoreOf(last)}%` : 'New';
            }}
            onOpen={(id) => {
              open(id);
              setPopped(false);
            }}
            onSet={(k) => run(k.quiz)}
            onGroupMenu={(e, g) => show(e, () => folderItems(g.id))}
            onSetMenu={(e, k) => show(e, () => itemsFor(k.quiz))}
          />
        )}
        <div className="pl-sets" key={here?.folder.id ?? ''}>
          <div className="pl-grid qz-grid">
            {folders.map((n) => (
              <FolderTile key={n.folder.id} data={data} node={n} due={inFolder.get(n.folder.id)!.filter(isDue).length} onOpen={() => open(n.folder.id)} onMenu={(e) => show(e, () => folderItems(n.folder.id))} />
            ))}
            {running.map((j) => (
              <JobTile key={j.id} job={j} />
            ))}
            {quizzes.map((z) => {
              const a = about(data, z, now);
              return (
                <button key={z.id} data-quiz={z.id} className={`qz-sheet ${sel.has(z.id) ? 'picked' : ''}`} aria-pressed={sel.active ? sel.has(z.id) : undefined} onClick={(e) => sel.pick(e, z.id) || run(z)} onContextMenu={(e) => show(e, () => itemsFor(z))} title={z.title}>
                  <SheetLines quiz={z} marks={a.marks} />
                  <QuizMark done={!!a.last} open={a.open} />
                  {sel.active && <SelectMark on={sel.has(z.id)} />}
                  <b>{z.title}</b>
                  <small>{[a.score !== undefined && `${a.score}%`, a.open || !a.last ? a.when.toLowerCase() : a.due ? 'due now' : whenWord(a.when)].filter(Boolean).join(', ')}</small>
                </button>
              );
            })}
          </div>
          {hits && !hits.length && <p className="pl-none">No quiz matches “{q.trim()}”.</p>}
        </div>
      </div>
    </>
  );
}

/** "Tomorrow" → "tomorrow", "Friday" → "on Friday" */
const whenWord = (w: string) => (/^(Today|Tomorrow|In )/.test(w) ? w.toLowerCase() : `on ${w}`);

/** where a quiz stands: while an attempt is open a ring that fills with the answers, otherwise a tick once it was finished */
function QuizMark({ done, open }: { done: boolean; open?: QuizResult }) {
  if (!done && !open) return null;
  const label = open ? `${done ? 'Finished before, started again' : 'Started'}: ${open.answered} of ${open.total} answered` : 'Finished';
  // an attempt without an answer yet still shows the start of its arc
  const part = open ? Math.max(0.06, open.answered / Math.max(1, open.total)) : 0;
  return (
    <span className={`qz-mark ${open ? 'going' : 'done'}`} role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {open ? (
          <>
            <circle className="track" cx="12" cy="12" r="8" strokeWidth="4" />
            <circle cx="12" cy="12" r="8" strokeWidth="4" pathLength="1" strokeDasharray={`${part} 1`} transform="rotate(-90 12 12)" />
          </>
        ) : (
          <path d="M6.5 12.4l3.6 3.6 7.4-7.8" strokeWidth="3.2" />
        )}
      </svg>
    </span>
  );
}

/** a quiz as a sheet: one line per question, as long as the question, with its mark */
function SheetLines({ quiz, marks }: { quiz: QuizSet; marks: string }) {
  return (
    <span className="qz-paper" aria-hidden="true">
      {quiz.questions.slice(0, 7).map((x, i) => (
        <span key={x.id} className={`qz-line ${marks[i] === '1' ? 'r' : marks[i] === '0' ? 'w' : 'n'}`}>
          <i />
          <u style={{ width: `${Math.min(88, 24 + x.front.length * 0.8)}%` }} />
        </span>
      ))}
    </span>
  );
}

/** a folder that opens, with the sheets of its quizzes sticking out */
function FolderTile({ data, node, due, onOpen, onMenu }: { data: Dataset; node: QuizFolder; due: number; onOpen: () => void; onMenu: (e: MouseEvent) => void }) {
  const inside = quizzesIn(node);
  const front = inside.slice(0, 3);
  return (
    <button className="qz-folder fx-tile" onClick={onOpen} onContextMenu={onMenu} title={node.folder.name}>
      <span className="qz-fold">
        <span className="fd big" style={{ '--fc': node.folder.color } as CSSProperties} aria-hidden="true">
          <svg viewBox="0 0 120 92" preserveAspectRatio="none">
            <path d="M9 0h27c3 0 5.5 1 7.5 3l4 4.2c2 2 4 2.8 7 2.8H111a9 9 0 0 1 9 9v64a9 9 0 0 1-9 9H9a9 9 0 0 1-9-9V9a9 9 0 0 1 9-9z" />
          </svg>
          <span className={`fd-pages n${front.length}`}>
            {front.map((z) => (
              <span key={z.id} className="fd-page">
                <SheetLines quiz={z} marks={questionMarks(z, openAttempt(data, z.id) ?? lastAttempt(data, z.id))} />
              </span>
            ))}
          </span>
          <span className="fd-front" />
        </span>
      </span>
      <b>{node.folder.name}</b>
      <small>{inside.length === 1 ? '1 quiz' : `${inside.length} quizzes`}{due ? `, ${due} due` : ''}</small>
    </button>
  );
}

function JobTile({ job }: { job: QuizJob }) {
  return (
    <div className={`qz-sheet job ${job.state}`}>
      <span className="qz-paper">
        {job.state === 'error' ? <span className="qz-err">{job.error}</span> : job.state === 'running' && <span className="qz-shimmer" />}
        {job.state !== 'running' && (
          <button className="btn small" onClick={() => dismiss(job.id)}>
            {job.state === 'error' ? 'Dismiss' : 'Take back'}
          </button>
        )}
      </span>
      <b>{job.title}</b>
      <small>{job.state === 'running' ? 'Claude is writing it' : job.state === 'waiting' ? waitText : 'Didn’t work'}</small>
    </div>
  );
}

/* ------------------------------------------------------------------ the row on top */

function TopRow({ data, now, row, run, sel, onMenu }: { data: Dataset; now: number; row: ReturnType<typeof quizRow>; run: (z: QuizSet) => void; sel: QuizSelection; onMenu: (e: MouseEvent, z: QuizSet) => void }) {
  const mark = (z: QuizSet) => <QuizMark done={!!lastAttempt(data, z.id)} open={openAttempt(data, z.id)} />;
  const card = (z: QuizSet, why: string, r?: QuizResult) => (
    <button key={z.id} data-quiz={z.id} className={`qz-card ${sel.has(z.id) ? 'picked' : ''}`} aria-pressed={sel.active ? sel.has(z.id) : undefined} onClick={(e) => sel.pick(e, z.id) || run(z)} onContextMenu={(e) => onMenu(e, z)}>
      <b>{z.title}</b>
      {mark(z)}
      {sel.active && <SelectMark on={sel.has(z.id)} />}
      <span className="qz-why">{why}</span>
      <Marks marks={questionMarks(z, r)} />
      <span className="qz-foot">
        <span>{r && r.answered < r.total ? `${r.answered} of ${r.total} answered` : r ? `${scoreOf(r)}% last time` : plural(z.questions.length, 'question')}</span>
        <span>{r && r.answered < r.total ? 'Continue' : 'Start'}</span>
      </span>
    </button>
  );
  const strip = (z: QuizSet, why: string, n: string) => (
    <button data-quiz={z.id} className={`qz-strip-card ${sel.has(z.id) ? 'picked' : ''}`} aria-pressed={sel.active ? sel.has(z.id) : undefined} onClick={(e) => sel.pick(e, z.id) || run(z)} onContextMenu={(e) => onMenu(e, z)} title={z.title}>
      <span>
        <b>{z.title}</b>
        <small>{why}</small>
      </span>
      {mark(z)}
      <i>{n}</i>
    </button>
  );
  const last = (z: QuizSet) => lastAttempt(data, z.id);
  const slots = row.picks.length + Number(!!row.due.length) + Number(!!row.open.length);
  if (!slots) return null;
  return (
    <div className="qz-top" style={{ '--n': slots } as CSSProperties}>
      {row.picks.length > 0 && (
        <section style={{ '--s': row.picks.length } as CSSProperties}>
          <div className="qz-top-h">
            <h2>Recommended</h2>
          </div>
          <div className="qz-pair">{row.picks.map((p) => card(p.quiz, p.why, last(p.quiz)))}</div>
        </section>
      )}
      <Stack
        title="Due next"
        cards={row.due.map(({ quiz, at }) => {
          const why = [folderName(data, quiz), at <= now ? 'due now' : whenWord(dueLabel(at, now))].filter(Boolean).join(', ');
          return { id: quiz.id, el: card(quiz, why, last(quiz)), strip: strip(quiz, why, `${scoreOf(last(quiz)!)}%`) };
        })}
      />
      <Stack
        title="Unfinished"
        cards={row.open.map(({ quiz, attempt }) => {
          const why = [folderName(data, quiz), timeAgo(attempt.at)].filter(Boolean).join(', ');
          return { id: quiz.id, el: card(quiz, why, attempt), strip: strip(quiz, why, `${attempt.answered}/${attempt.total}`) };
        })}
      />
    </div>
  );
}

/** cards on top of each other. Pointing at them rolls the ones behind out below the front card, over the page; the number
 *  in the heading does the same for fingers and the keyboard */
function Stack({ title, cards }: { title: string; cards: { id: string; el: ReactNode; strip: ReactNode }[] }) {
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState(400);
  const box = useRef<HTMLElement>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const n = cards.length;
  const roll = (v: boolean) => {
    window.clearTimeout(timer.current);
    if (v && box.current) setRoom(Math.max(190, Math.round(box.current.closest('.pl-body')!.getBoundingClientRect().bottom - box.current.getBoundingClientRect().bottom) - 4));
    setOpen(v);
  };
  const soon = (v: boolean) => (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => roll(v), v ? 110 : 220);
  };
  useEffect(() => {
    if (!open) return;
    const down = (e: Event) => !box.current?.contains(e.target as Node) && roll(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && roll(false);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  if (!n) return null;
  return (
    <section ref={box} className={open && n > 1 ? 'rolled' : ''} onPointerLeave={soon(false)}>
      <div className="qz-top-h">
        <h2>{title}</h2>
        {n > 1 && (
          <button className="qz-n" aria-expanded={open} aria-label={`${title}: show all ${n}`} onClick={() => roll(!open)}>
            {n}
          </button>
        )}
      </div>
      <div className={`qz-stack n${Math.min(3, n)}`} onPointerEnter={soon(true)}>
        {cards[0].el}
        {n > 1 && (
          <div className="qz-roll" style={{ maxHeight: room }}>
            {cards.slice(1).map((c, i) => (
              <div key={c.id} style={{ '--i': i } as CSSProperties}>
                {c.strip}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ================================================================== the lecture shelf */

function LectureShelf({ data, now, jobs, run, show, itemsFor, sel, write }: ViewProps & { write: (doc: Item) => void }) {
  const rows = useMemo(() => shelfRows(data), [data]);
  const withQuiz = rows.filter((r) => r.tiles.some((t) => t.quiz));
  const without = rows.filter((r) => !r.tiles.some((t) => t.quiz));
  const [all, setAll] = useState(false);
  // dragging the mouse across tiles picks them; a finger scrolls the row, its way is the menu
  const drag = useRef<{ from: string; on: boolean } | null>(null);
  const swallow = useRef(false);
  const down = (e: PointerEvent) => {
    swallow.current = false;
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-quiz]')?.dataset.quiz;
    drag.current = id && e.pointerType !== 'touch' && e.button === 0 ? { from: id, on: false } : null;
  };
  const move = (e: PointerEvent) => {
    const g = drag.current;
    if (!g || !e.buttons) return;
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-quiz]')?.dataset.quiz;
    if (!id || (id === g.from && !g.on)) return;
    g.on = true;
    swallow.current = true;
    sel.add([g.from, id]);
  };
  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  const tile = (t: ShelfTile) => {
    if (t.doc) {
      const job = jobs.find((j) => j.itemIds.length === 1 && j.itemIds[0] === t.doc.id);
      const failed = job?.state === 'error';
      return (
        <button
          key={t.id}
          className={`qs-tile ${job && !failed ? 'busy' : 'none'}`}
          disabled={!!job && !failed}
          title={failed ? job.error : t.doc.title}
          onClick={() => {
            if (job) dismiss(job.id);
            write(t.doc);
          }}
        >
          <b>{t.doc.title.replace(/\.pdf$/i, '')}</b>
          <strong>{job && !failed ? '' : '+'}</strong>
          <small>{failed ? 'Didn’t work, try again' : job ? (job.state === 'waiting' ? waitText : 'Claude writes it') : 'Write a quiz'}</small>
        </button>
      );
    }
    const z = t.quiz;
    const a = about(data, z, now);
    const on = sel.has(z.id);
    return (
      <button
        key={t.id}
        data-quiz={z.id}
        className={`qs-tile ${on ? 'sel' : ''}`}
        aria-pressed={sel.active ? on : undefined}
        title={z.title}
        style={{ '--h': `${a.score ?? 0}%` } as CSSProperties}
        onClick={(e) => (swallow.current ? (swallow.current = false) : sel.pick(e, z.id) || run(z))}
        onContextMenu={(e) => show(e, () => itemsFor(z))}
      >
        {!!a.score && (
          <span className="qs-fill" aria-hidden="true">
            <svg viewBox="0 0 272 7" preserveAspectRatio="none">
              <path d="M0 7V4C17 -1 51 -1 68 4S119 9 136 4S187 -1 204 4S255 9 272 4V7z" />
            </svg>
          </span>
        )}
        <QuizMark done={!!a.last} open={a.open} />
        <b>{z.title}</b>
        <strong>{a.score !== undefined ? `${a.score}%` : 'New'}</strong>
        <small className={a.open || a.due ? 'now' : ''}>{a.open ? 'Continue' : !a.last ? 'Start' : a.due ? 'Due now' : a.when}</small>
      </button>
    );
  };
  const line = (r: ShelfRow) => (
    <section key={r.folder?.id ?? ''} className="qs-row" style={{ '--c': r.folder?.color ?? 'var(--muted)' } as CSSProperties}>
      <div className="qs-name">
        <h2>
          <span className="pl-dot" style={{ background: 'var(--c)' }} />
          {r.folder?.name ?? 'No folder'}
        </h2>
        {r.docs > 0 && (
          <small>
            {r.covered} of {r.docs} with a quiz
          </small>
        )}
      </div>
      <div className="qs-tiles">{r.tiles.map(tile)}</div>
    </section>
  );
  // jobs that belong to no single tile (several documents, only dropped context)
  const loose = jobs.filter((j) => j.itemIds.length !== 1);

  return (
    <div className="shelf-view" onPointerDown={down} onPointerOver={move}>
      {loose.map((j) => (
        <div key={j.id} className={`qs-job ${j.state}`}>
          <b>{j.title}</b>
          <span>{j.state === 'running' ? 'Claude is writing it, you can keep working' : j.state === 'waiting' ? `${waitText}, you can keep working` : j.error}</span>
          {j.state !== 'running' && (
            <button className="btn small" onClick={() => dismiss(j.id)}>
              {j.state === 'error' ? 'Dismiss' : 'Take back'}
            </button>
          )}
        </div>
      ))}
      {withQuiz.map(line)}
      {without.length > 0 && (
        <button className="more-line" aria-expanded={all} onClick={() => setAll(!all)}>
          <Icon name="chevronRight" size={13} stroke={2.2} /> {plural(without.length, 'folder')} without a quiz
        </button>
      )}
      {all && without.map(line)}
      {!sel.active && <p className="qs-hint">Drag across several quizzes, or ⌘-click them, to mix, move or delete them together.</p>}
    </div>
  );
}

/* ================================================================== past results */

function PastResults({ data, start }: { data: Dataset; start: (s: Session) => void }) {
  const [shown, setShown] = useState(false);
  const [retake, setRetake] = useState<{ title: string; deckId: string } | null>(null);
  const results = data.quizzes
    .filter((q) => q.answered >= q.total && q.total > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  if (!results.length) return null;
  const titleOf = (q: QuizResult) => (q.quizId ? (data.quizSets.find((z) => z.id === q.quizId)?.title ?? 'Deleted quiz') : `${data.decks.find((d) => d.id === q.deckId)?.title ?? 'Deleted set'} · from cards`);
  return (
    <section className="results">
      <button className="more-line" aria-expanded={shown} onClick={() => setShown(!shown)}>
        <Icon name="chevronRight" size={13} stroke={2.2} /> Past results
      </button>
      {shown &&
        results.map((q) => {
          const exists = q.quizId ? data.quizSets.some((z) => z.id === q.quizId) : data.decks.some((d) => d.id === q.deckId);
          return (
            <button key={q.id} className="result-row" disabled={!exists} title={exists ? 'Take this quiz again' : 'This quiz was deleted'} onClick={() => setRetake({ title: titleOf(q), deckId: q.quizId ? `qz:${q.quizId}` : q.deckId })}>
              <b>{titleOf(q)}</b>
              {q.marks && <Marks marks={attemptMarks(q)} />}
              <span className="muted">{timeAgo(q.at)}</span>
              <span className="score">
                {q.correct}/{q.total}
              </span>
              {exists && <Icon name="undo" size={14} />}
            </button>
          );
        })}
      {retake && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setRetake(null)}>
          <div className="modal qz-retake" role="dialog" aria-label="Retake quiz">
            <h2>Take “{retake.title}” again?</h2>
            <p className="muted small">You start a fresh attempt; your earlier results stay in the list.</p>
            <div className="modal-acts">
              <button className="btn" onClick={() => setRetake(null)}>
                Cancel
              </button>
              <button className="btn primary" autoFocus onClick={() => (setRetake(null), start({ kind: 'quiz', deckId: retake.deckId }))}>
                <Icon name="play" size={14} /> Retake
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
