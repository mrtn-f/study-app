/*
 * One lecture on one page (lib/lectures.ts): its slides and notes, its cards, its quiz, Claude's review, summary and exercises,
 * the pages that link to it, and what it needs to be done: open steps first, finished ones crossed off below (lib/lectureSteps.ts). nav.studyId = any of its documents. Belongs to the Library.
 * Both halves (`LectureParts`, `LectureSteps`) are also shown on the page of its project.
 */
import { startFocus } from '../components/FocusTimer';
import { useRef, useState, useSyncExternalStore, type DragEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import type { DocRole, Item, MadeKind, ProjectMake } from '../types';
import { useStore } from '../store';
import { useNav, type StudyPage } from '../nav';
import { useStartSession } from '../components/SideShell';
import { PagePreview, WhenSeen } from '../components/PagePreview';
import { BacklinkList, useBacklinks } from '../components/Backlinks';
import { openWriter } from '../components/Writer';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { itemDetail, queueFor } from '../lib/derived';
import { lectureScope } from '../lib/examPlan';
import { askAgain, lectureProject, rolesOf, sessionNames, setRole, sourcesOf } from '../lib/projects';
import { makeForm, makeName, roleName, typeOf } from '../lib/projectTypes';
import { useShowFolder } from '../components/DocPlace';
import { lectureSteps, type LectureStep } from '../lib/lectureSteps';
import { lectureCards, lectureIds, lectureOf, lectureQuizzes, lectureState, setRead, type Lecture } from '../lib/lectures';
import { createQuiz, quizJobs, wishJobs } from '../lib/quizJobs';
import { writeJobs } from '../lib/writerJobs';
import { dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { scoreOf } from '../lib/quizPage';
import { toReview } from '../lib/uniLinks';
import { whenDue } from '../components/ProjectSteps';
import { Bar } from './Exam';
import '../styles/exam.css';
import '../styles/projects.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* not inside the page below: there they would be new components on every change, and each preview would be drawn again */
type Attrs = HTMLAttributes<HTMLElement>;
function Sheet({ i, script, attrs }: { i: Item; script?: boolean; attrs?: Attrs }) {
  const nav = useNav();
  return (
    <button className="lec-doc" {...attrs} onClick={() => nav.openItem(i.id)} title={i.title}>
      <WhenSeen className="lec-sheet">
        <PagePreview item={i} />
      </WhenSeen>
      <b>{i.title}</b>
      <span>{[script && 'Script', itemDetail(i)].filter(Boolean).join(', ')}</span>
    </button>
  );
}
function Row({ icon, title, sub, children, run, attrs }: { attrs?: Attrs; icon: string; title: ReactNode; sub?: ReactNode; children?: ReactNode; run?: () => void }) {
  const text = (
    <>
      <b>{title}</b>
      {sub && <span>{sub}</span>}
    </>
  );
  return (
    <div {...attrs} className={`lec-row ${attrs?.className ?? ''}`}>
      <Icon name={icon} size={18} />
      {run ? (
        <button className="lec-t" onClick={run}>
          {text}
        </button>
      ) : (
        <span className="lec-t">{text}</span>
      )}
      {children}
    </div>
  );
}
/** something that isn't there yet, one click away */
const Add = ({ name, run, attrs }: { name: string; run: () => void; attrs?: Attrs }) => (
  <button {...attrs} className={`lec-row lec-add ${attrs?.className ?? ''}`} onClick={run}>
    <Icon name="plus" size={18} />
    <span>Add {name.toLowerCase()}</span>
  </button>
);

export function LecturePage() {
  const { data } = useStore();
  const nav = useNav();
  const l = lectureOf(data, nav.studyId);
  if (!l)
    return (
      <div className="page xp">
        <div className="page-body xp-empty">
          <p>This lecture is no longer in the Library.</p>
          <button className="btn" onClick={() => nav.go('library')}>
            Go to the Library
          </button>
        </div>
      </div>
    );
  return <LectureView key={l.id} l={l} />;
}

function LectureView({ l }: { l: Lecture }) {
  const { data } = useStore();
  const nav = useNav();
  const project = lectureProject(data, l.id);
  const session = project?.sessions.find((x) => x.itemIds?.includes(l.id));
  // in a project it is called the way the project calls its lectures
  const called = project && session ? sessionNames(data, project).get(session.id) : undefined;
  const title = called?.name ?? l.title;
  const showFolder = useShowFolder();
  const back = { page: 'lecture' as const, id: l.id };
  return (
    <div className="page xp lec">
      <header className="page-head xp-head">
        <div>
          {project && (
            <button className="btn small pg-back" onClick={() => nav.upTo('project', project.id)} title={`Back to ${project.title}`}>
              <Icon name="chevronLeft" size={14} /> {project.title}
            </button>
          )}
          <h1>{title}</h1>
          <p className="xp-sub">{called?.sub ? `${called.sub}, in ` : ''}{folderPath(data, l.folderId).map((f) => f.name).join(' › ') || 'Library'}</p>
        </div>
        <div className="lib-acts">
          <button className="btn icon" aria-label="Show in the Library" title="Show in the Library" onClick={() => showFolder(l.id)}>
            <Icon name="folder" size={16} />
          </button>
          <button className="btn" onClick={() => startFocus({ itemId: l.id, title })}>
            <Icon name="clock" size={15} /> Focus
          </button>
        </div>
      </header>
      <div className="page-body xp-body">
        <LectureParts l={l} back={back} />
        <aside className="xp-side">
          <LectureSteps l={l} back={back} />
        </aside>
      </div>
    </div>
  );
}

/** where a review or a quiz that was started here comes back to */
type Back = { page: StudyPage; id: string };

/** what the lecture needs to be done: open steps, finished ones crossed off, and what there is to come back to. Also on the page of its project (ProjectViews.tsx), there with a title of its own */
export function LectureSteps({ l, back, title, children }: { l: Lecture; back: Back; title?: string; children?: ReactNode }) {
  const { data, update } = useStore();
  const nav = useNav();
  const start = useStartSession();
  const s = lectureState(data, l);
  const queue = queueFor(data, lectureScope(l.id));
  const quizzes = lectureQuizzes(data, l);
  const sets = [...new Set(lectureCards(data, l).map((c) => c.deckId))];
  const review = () => start({ kind: 'review', deckId: lectureScope(l.id), back });
  const quiz = (id: string) => start({ kind: 'quiz', deckId: `qz:${id}`, back });
  const comments = l.docs.reduce((n, i) => n + (i.comments?.filter((c) => !c.resolved && !c.ai).length ?? 0), 0);

  const list = lectureSteps(data, l);
  const open = list.steps.filter((x) => !x.done);
  const done = list.steps.filter((x) => x.done);
  const go = (x: LectureStep) => (x.kind === 'cards' ? (queue.length ? review : sets.length ? () => nav.openWorkshop({ deckId: sets[0] }) : undefined) : x.quizId ? () => quiz(x.quizId!) : x.itemId ? () => nav.openItem(x.itemId!) : undefined);
  const step = (x: LectureStep) => {
    const run = go(x);
    const text = (
      <>
        <b>{x.title}</b>
        {(x.sub || x.due) && <span>{x.sub ?? `Due ${whenDue(x.due!)}`}</span>}
      </>
    );
    return (
      <div key={x.key} className={`xp-step lec-step ${x.done ? 'done' : ''}`}>
        {x.tick ? (
          <button className="lec-tick" role="checkbox" aria-checked={x.done} aria-label={x.title} title={x.done ? 'Not done yet' : 'Mark as done'} onClick={() => update((d) => x.tick!(d, !x.done))}>
            {x.done && <Icon name="check" size={13} stroke={3} />}
          </button>
        ) : (
          // follows from the cards and quizzes themselves
          <span className="lec-tick auto" title={x.done ? undefined : 'Done by itself once you have gone through it'}>
            <Icon name={x.done ? 'check' : x.kind === 'cards' ? 'cards' : x.kind === 'quiz' ? 'quiz' : 'text'} size={x.done ? 13 : 17} stroke={x.done ? 3 : undefined} />
          </span>
        )}
        {run ? <button className="lec-t" onClick={run}>{text}</button> : <span className="lec-t">{text}</span>}
      </div>
    );
  };
  // nothing it needs, but there to come back to
  const also: { key: string; icon: string; title: string; run: () => void }[] = [
    ...(queue.length && done.some((x) => x.kind === 'cards') ? [{ key: 'cards', icon: 'cards', title: `${plural(queue.length, 'card')} to review`, run: review }] : []),
    ...quizzes.flatMap((z) => {
      const last = lastAttempt(data, z.id);
      return last && quizDue(data, z) <= Date.now() ? [{ key: z.id, icon: 'quiz', title: `Quiz due again, ${scoreOf(last)} % last time`, run: () => quiz(z.id) }] : [];
    }),
    ...(comments ? [{ key: 'com', icon: 'comment', title: `${plural(comments, 'open comment')}`, run: () => nav.openItem(l.docs.find((i) => i.comments?.some((c) => !c.resolved && !c.ai))!.id) }] : []),
    ...l.docs.filter((i) => toReview(i) && s.read).map((i) => ({ key: `u${i.id}`, icon: 'pin', title: `${i.title} is marked for review`, run: () => nav.openItem(i.id) })),
  ];

  const unit = (list.session?.kind === 'exercise' ? typeOf(list.project).second : typeOf(list.project).unit).one;
  return (
    <section className="xp-card" aria-label={title ?? 'Still open'}>
      <header className="lec-head">
        <h2>{title ?? (open.length ? 'Still open' : `${unit} done`)}</h2>
        {children}
      </header>
      {list.byHand && open.length > 0 && <p>You marked it as done as a whole.</p>}
      {open.map(step)}
      {done.length > 0 && (
        <div className="lec-done">
          {(open.length > 0 || title) && <h3>Done</h3>}
          {done.map(step)}
        </div>
      )}
      {also.length > 0 && (
        <div className="lec-done">
          <h3>To come back to</h3>
          {also.map((o) => (
            <button key={o.key} className="xp-step" onClick={o.run}>
              <Icon name={o.icon} size={19} />
              <span>
                <b>{o.title}</b>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** its documents, and a row for each thing there is to do with it */
export function LectureParts({ l, back }: { l: Lecture; back: Back }) {
  const { data, update } = useStore();
  const nav = useNav();
  const start = useStartSession();
  const mine = (ids: string[]) => ids.some((i) => lectureIds(l).includes(i));
  const jobs = [...useSyncExternalStore(quizJobs.subscribe, quizJobs.list), ...wishJobs(data)];
  const s = lectureState(data, l);
  const main = l.docs[0] ?? l.made[0];
  const links = useBacklinks(main).filter((b) => !lectureIds(l).includes(b.itemId) && !l.made.some((i) => i.id === b.itemId));
  const cards = lectureCards(data, l);
  const queue = queueFor(data, lectureScope(l.id));
  const quizzes = lectureQuizzes(data, l);
  const project = lectureProject(data, l.id);
  const session = project?.sessions.find((x) => x.itemIds?.includes(l.id));
  const t = typeOf(project);
  const unit = (session?.kind === 'exercise' ? t.second : t.unit).one;
  const sets = [...new Set(cards.map((c) => c.deckId))];
  const cardWish = data.wishes?.find((w) => w.cards && w.project?.sessionId === session?.id);
  const review = () => start({ kind: 'review', deckId: lectureScope(l.id), back });
  const quiz = (id: string) => start({ kind: 'quiz', deckId: `qz:${id}`, back });
  const writing = jobs.some((j) => j.state !== 'error' && mine(j.itemIds));
  const written = useSyncExternalStore(writeJobs.subscribe, writeJobs.list);
  const isWriting = (kind: MadeKind) => written.some((j) => !j.error && j.req.kind === kind && mine(j.req.itemIds)) || !!data.wishes?.some((w) => !w.error && w.write?.kind === kind && mine(w.write.itemIds));
  const makeQuiz = () => void createQuiz(data, update, { itemIds: l.docs.filter((i) => i.kind !== 'notebook').map((i) => i.id), count: 10, language: '', extra: '', context: [] }, (z) => toast(z ? `Quiz “${z.title}” is ready` : 'Your Mac writes the quiz as soon as MyStudy is open there'));
  // the user's own ones, and the first that Claude wrote
  const made = (kind: MadeKind) => {
    const all = l.made.filter((i) => i.made?.kind === kind);
    return [...all.filter((i) => l.own.includes(i.id)), ...all.filter((i) => !l.own.includes(i.id)).slice(0, 1)];
  };
  // only a lecture is written about by its project; for an exercise sheet the usual windows open
  const asks = session?.kind === 'lecture' ? project : undefined;
  const canWrite = (asks ? sourcesOf(data, session!) : l.docs).some((i) => i.kind !== 'notebook');

  /* a document is dragged onto one of the rows and used as that, and back among the documents */
  const roles = project ? rolesOf(project, session) : [];
  const drag = useRef<string | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const use = (itemId: string, role: DocRole | undefined) => update((d) => setRole(d, project!.id, itemId, role));
  const end = () => ((drag.current = null), setHeld(null), setOver(''));
  const grab = (i: Item): Attrs =>
    !roles.length || !session?.itemIds?.includes(i.id)
      ? {}
      : {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            drag.current = i.id;
            e.dataTransfer.setData('text/plain', i.title);
            e.dataTransfer.effectAllowed = 'move';
            // the page changes only after the browser has taken its picture
            setTimeout(() => drag.current && setHeld(i.id));
          },
          onDragEnd: end,
          onContextMenu: (e: MouseEvent) => {
            e.preventDefault();
            const now = session.as?.[i.id];
            setMenu({
              x: e.clientX, y: e.clientY,
              items: [
                { label: 'Open', icon: 'file', run: () => nav.openItem(i.id) },
                ...roles.filter((r) => r !== now).map((r) => ({ label: `Use as ${roleName(t, r).toLowerCase()}`, icon: r === 'script' ? 'file' : r === 'exercises' ? 'edit' : 'book', run: () => use(i.id, r) })),
                ...(now ? [{ label: now === 'script' ? 'Not the script' : 'Back to the documents', icon: 'undo', run: () => use(i.id, undefined) }] : []),
              ],
            });
          },
        };
  const zone = (role: DocRole | ''): Attrs => {
    if (role && !roles.includes(role)) return {};
    return {
      className: held && (role || session?.as?.[held]) && session?.as?.[held] !== (role || undefined) ? `can ${over === (role || 'docs') ? 'over' : ''}` : '',
      onDragOver: (e: DragEvent) => drag.current && (e.preventDefault(), setOver(role || 'docs')),
      onDragLeave: (e: DragEvent) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setOver(''),
      onDrop: (e: DragEvent) => {
        if (!drag.current) return;
        e.preventDefault();
        e.stopPropagation();
        use(drag.current, role || undefined);
        end();
      },
    };
  };

  /** a text about it: opened, being written, or a line that asks for it */
  const note = (kind: MadeKind) => {
    const there = made(kind);
    const name = makeName(t, kind as ProjectMake);
    const icon = kind === 'review' ? 'book' : kind === 'exercises' ? 'edit' : 'text';
    if (there.length)
      return there.map((i) => {
        const own = l.own.includes(i.id);
        return (
          <Row key={i.id} icon={icon} title={name} sub={[own && i.title, i.readAt && 'Read'].filter(Boolean).join(', ') || undefined} run={() => nav.openItem(i.id)} attrs={{ ...zone(kind), ...(own ? grab(i) : {}) }}>
            {own && (
              <button className="icon-btn" aria-label={`${i.title}: back to the documents`} title="Back to the documents" onClick={() => use(i.id, undefined)}>
                <Icon name="x" size={15} />
              </button>
            )}
          </Row>
        );
      });
    if (!canWrite) return null;
    if (isWriting(kind)) return <Row key={kind} icon={icon} title={<span className="muted">Claude is writing: {name.toLowerCase()} …</span>} attrs={zone(kind)} />;
    return <Add key={kind} name={name} attrs={zone(kind)} run={() => (asks ? update((d) => askAgain(d, asks.id, session!.id, kind as ProjectMake)) : openWriter({ kind, itemIds: l.docs.filter((d) => d.kind !== 'notebook').map((d) => d.id) }))} />;
  };
  // the texts of this kind of project, and others that are there from before
  const kinds: MadeKind[] = project && session?.kind === 'lecture' ? t.make.filter((m): m is MadeKind & ProjectMake => makeForm(m) === 'note') : ['summary', 'exercises'];
  const notes = [...kinds, ...l.made.flatMap((i) => (i.made && !kinds.includes(i.made.kind) ? [i.made.kind] : []))].filter((k, n, all) => all.indexOf(k) === n);
  const cardMake: ProjectMake = t.make.includes('cards') ? 'cards' : 'vocab';
  const quizMake: ProjectMake = t.make.includes('quiz') ? 'quiz' : 'practice';
  return (
    <div className="xp-main">
      <div {...zone('')} className={`lec-docs ${zone('').className ?? ''}`}>
        {l.docs.map((i) => (
          <Sheet key={i.id} i={i} script={session?.as?.[i.id] === 'script'} attrs={grab(i)} />
        ))}
        {!l.docs.length && <p className="lec-none">Every document is used in one of the rows below. Drag one back here.</p>}
      </div>
      <div className="lec-rows">
        <Row icon="file" title={unit} sub={s.read ? 'Read' : 'Not read yet'} run={() => nav.openItem(main.id)} attrs={zone('script')}>
          {!s.read && (
            <button className="btn small" onClick={() => update((d) => setRead(d, l, true))}>
              Mark as read
            </button>
          )}
        </Row>
        {cards.length > 0 ? (
          <Row icon="cards" title={plural(cards.length, 'card')} sub={`${s.known} you know`} run={() => (sets.length === 1 ? nav.openWorkshop({ deckId: sets[0] }) : review())}>
            <Bar value={(s.known / cards.length) * 100} />
            {queue.length > 0 && (
              <button className="btn small" onClick={review}>
                Review {queue.length}
              </button>
            )}
          </Row>
        ) : cardWish && !cardWish.error ? (
          <Row icon="cards" title={<span className="muted">Claude is writing cards …</span>} />
        ) : (
          asks && canWrite && <Add name={makeName(t, cardMake)} run={() => update((d) => askAgain(d, asks.id, session!.id, cardMake))} />
        )}
        {quizzes.map((z) => {
          const last = lastAttempt(data, z.id);
          return (
            <Row key={z.id} icon="quiz" title={z.title} sub={last ? `${scoreOf(last)} %, ${dueLabel(quizDue(data, z)).toLowerCase()}` : plural(z.questions.length, 'question')}>
              <button className="btn small" onClick={() => quiz(z.id)}>
                {openAttempt(data, z.id) ? 'Go on' : last ? 'Again' : 'Start'}
              </button>
            </Row>
          );
        })}
        {!quizzes.length && canWrite && (writing ? <Row icon="quiz" title={<span className="muted">Claude is writing a quiz …</span>} /> : <Add name={makeName(t, quizMake)} run={() => (asks ? update((d) => askAgain(d, asks.id, session!.id, quizMake)) : makeQuiz())} />)}
        {notes.map(note)}
      </div>
      {links.length > 0 && (
        <section className="lec-links">
          <h2>Linked from</h2>
          <BacklinkList list={links} />
        </section>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
