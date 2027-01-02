/*
 * One lecture on one page (lib/lectures.ts): its slides and notes, its cards, its quiz, Claude's review, summary and exercises,
 * the pages that link to it, and what is still open. nav.studyId = any of its documents. Belongs to the Library.
 */
import { startFocus } from '../components/FocusTimer';
import { useSyncExternalStore, type ReactNode } from 'react';
import type { Item, MadeKind, ProjectMake } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useStartSession } from '../components/SideShell';
import { PagePreview, WhenSeen } from '../components/PagePreview';
import { BacklinkList, useBacklinks } from '../components/Backlinks';
import { openWriter } from '../components/Writer';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { itemDetail, queueFor } from '../lib/derived';
import { lectureScope } from '../lib/examPlan';
import { askAgain, lectureProject } from '../lib/projects';
import { makeForm, makeName, typeOf } from '../lib/projectTypes';
import { useShowFolder } from '../components/DocPlace';
import { lectureCards, lectureOf, lectureQuizzes, lectureState, setRead, type Lecture } from '../lib/lectures';
import { createQuiz, quizJobs, wishJobs } from '../lib/quizJobs';
import { writeJobs } from '../lib/writerJobs';
import { dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { scoreOf } from '../lib/quizPage';
import { toReview } from '../lib/uniLinks';
import { Bar } from './Exam';
import '../styles/exam.css';
import '../styles/projects.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* not inside the page below: there they would be new components on every change, and each preview would be drawn again */
function Sheet({ i }: { i: Item }) {
  const nav = useNav();
  return (
    <button className="lec-doc" onClick={() => nav.openItem(i.id)} title={i.title}>
      <WhenSeen className="lec-sheet">
        <PagePreview item={i} />
      </WhenSeen>
      <b>{i.title}</b>
      <span>{itemDetail(i)}</span>
    </button>
  );
}
function Row({ icon, title, sub, children, run }: { icon: string; title: ReactNode; sub?: ReactNode; children?: ReactNode; run?: () => void }) {
  const text = (
    <>
      <b>{title}</b>
      {sub && <span>{sub}</span>}
    </>
  );
  return (
    <div className="lec-row">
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
const Add = ({ name, run }: { name: string; run: () => void }) => (
  <button className="lec-row lec-add" onClick={run}>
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
  const { data, update } = useStore();
  const nav = useNav();
  const start = useStartSession();
  const jobs = [...useSyncExternalStore(quizJobs.subscribe, quizJobs.list), ...wishJobs(data)];
  const s = lectureState(data, l);
  const main = l.docs[0];
  const links = useBacklinks(main).filter((b) => !l.docs.some((i) => i.id === b.itemId) && !l.made.some((i) => i.id === b.itemId));
  const cards = lectureCards(data, l);
  const queue = queueFor(data, lectureScope(l.id));
  const quizzes = lectureQuizzes(data, l);
  const back = { page: 'lecture' as const, id: l.id };
  const project = lectureProject(data, l.id);
  const session = project?.sessions.find((x) => x.itemIds?.includes(l.id));
  const t = typeOf(project);
  const showFolder = useShowFolder();
  const sets = [...new Set(cards.map((c) => c.deckId))];
  const cardWish = data.wishes?.find((w) => w.cards && w.project?.sessionId === session?.id);
  const review = () => start({ kind: 'review', deckId: lectureScope(l.id), back });
  const quiz = (id: string) => start({ kind: 'quiz', deckId: `qz:${id}`, back });
  const writing = jobs.some((j) => j.state !== 'error' && l.docs.some((x) => j.itemIds.includes(x.id)));
  const mine = (ids: string[]) => ids.some((i) => l.docs.some((x) => x.id === i));
  const written = useSyncExternalStore(writeJobs.subscribe, writeJobs.list);
  const isWriting = (kind: MadeKind) => written.some((j) => !j.error && j.req.kind === kind && mine(j.req.itemIds)) || !!data.wishes?.some((w) => !w.error && w.write?.kind === kind && mine(w.write.itemIds));
  const makeQuiz = () => void createQuiz(data, update, { itemIds: l.docs.filter((i) => i.kind !== 'notebook').map((i) => i.id), count: 10, language: '', extra: '', context: [] }, (z) => toast(z ? `Quiz “${z.title}” is ready` : 'Your Mac writes the quiz as soon as MyStudy is open there'));
  const comments = l.docs.reduce((n, i) => n + (i.comments?.filter((c) => !c.resolved && !c.ai).length ?? 0), 0);
  const made = (kind: MadeKind) => l.made.find((i) => i.made?.kind === kind);
  const canWrite = l.docs.some((i) => i.kind !== 'notebook');

  const open: { key: string; icon: string; title: string; run: () => void }[] = [
    ...(!s.read ? [{ key: 'read', icon: 'file', title: 'Not read yet', run: () => nav.openItem(main.id) }] : []),
    ...(queue.length ? [{ key: 'cards', icon: 'cards', title: `${plural(queue.length, 'card')} to review`, run: review }] : []),
    ...quizzes.flatMap((z) => {
      const o = openAttempt(data, z.id);
      const last = lastAttempt(data, z.id);
      if (o) return [{ key: z.id, icon: 'quiz', title: `Quiz stopped at question ${o.answered + 1}`, run: () => quiz(z.id) }];
      if (!last) return [{ key: z.id, icon: 'quiz', title: 'Quiz not taken yet', run: () => quiz(z.id) }];
      return quizDue(data, z) <= Date.now() ? [{ key: z.id, icon: 'quiz', title: `Quiz due again, ${scoreOf(last)} % last time`, run: () => quiz(z.id) }] : [];
    }),
    ...(comments ? [{ key: 'com', icon: 'comment', title: `${plural(comments, 'open comment')}`, run: () => nav.openItem(l.docs.find((i) => i.comments?.some((c) => !c.resolved && !c.ai))!.id) }] : []),
    ...l.docs.filter((i) => toReview(i) && s.read).map((i) => ({ key: `u${i.id}`, icon: 'pin', title: `${i.title} is marked for review`, run: () => nav.openItem(i.id) })),
  ];

  /** a text about it: opened, being written, or a line that asks for it */
  const note = (kind: MadeKind) => {
    const i = made(kind);
    const name = makeName(t, kind as ProjectMake);
    const icon = kind === 'review' ? 'book' : kind === 'exercises' ? 'edit' : 'text';
    if (i) return <Row key={kind} icon={icon} title={name} sub={i.readAt ? 'Read' : undefined} run={() => nav.openItem(i.id)} />;
    if (!canWrite) return null;
    if (isWriting(kind)) return <Row key={kind} icon={icon} title={<span className="muted">Claude is writing: {name.toLowerCase()} …</span>} />;
    return <Add key={kind} name={name} run={() => (project ? update((d) => askAgain(d, project.id, session!.id, kind as ProjectMake)) : openWriter({ kind, itemIds: l.docs.filter((d) => d.kind !== 'notebook').map((d) => d.id) }))} />;
  };
  // the texts of this kind of project, and others that are there from before
  const kinds: MadeKind[] = project ? t.make.filter((m): m is MadeKind & ProjectMake => makeForm(m) === 'note') : ['summary', 'exercises'];
  const notes = [...kinds, ...l.made.flatMap((i) => (i.made && !kinds.includes(i.made.kind) ? [i.made.kind] : []))].filter((k, n, all) => all.indexOf(k) === n);
  const cardMake: ProjectMake = t.make.includes('cards') ? 'cards' : 'vocab';
  const quizMake: ProjectMake = t.make.includes('quiz') ? 'quiz' : 'practice';
  return (
    <div className="page xp lec">
      <header className="page-head xp-head">
        <div>
          {project && (
            <button className="btn small pg-back" onClick={() => nav.upTo('project', project.id)} title={`Back to ${project.title}`}>
              <Icon name="chevronLeft" size={14} /> {project.title}
            </button>
          )}
          <h1>{l.title}</h1>
          <p className="xp-sub">{folderPath(data, l.folderId).map((f) => f.name).join(' › ') || 'Library'}</p>
        </div>
        <div className="lib-acts">
          <button className="btn icon" aria-label="Show in the Library" title="Show in the Library" onClick={() => showFolder(l.id)}>
            <Icon name="folder" size={16} />
          </button>
          <button className="btn" onClick={() => startFocus({ itemId: l.id, title: l.title })}>
            <Icon name="clock" size={15} /> Focus
          </button>
          <button className={`btn ${s.read ? 'on' : ''}`} aria-pressed={s.read} onClick={() => update((d) => setRead(d, l, !s.read))}>
            <Icon name="check" size={15} /> {s.read ? 'Read' : 'Mark as read'}
          </button>
        </div>
      </header>
      <div className="page-body xp-body">
        <div className="xp-main">
          <div className="lec-docs">
            {l.docs.map((i) => (
              <Sheet key={i.id} i={i} />
            ))}
          </div>
          <div className="lec-rows">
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
              project && canWrite && <Add name={makeName(t, cardMake)} run={() => update((d) => askAgain(d, project.id, session!.id, cardMake))} />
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
            {!quizzes.length && canWrite && (writing ? <Row icon="quiz" title={<span className="muted">Claude is writing a quiz …</span>} /> : <Add name={makeName(t, quizMake)} run={() => (project ? update((d) => askAgain(d, project.id, session!.id, quizMake)) : makeQuiz())} />)}
            {notes.map(note)}
          </div>
          {links.length > 0 && (
            <section className="lec-links">
              <h2>Linked from</h2>
              <BacklinkList list={links} />
            </section>
          )}
        </div>
        <aside className="xp-side">
          <div className="xp-card">
            <h2>{open.length ? 'Still open' : 'Nothing open'}</h2>
            {!open.length && <p>Read, reviewed and quizzed.</p>}
            {open.map((o) => (
              <button key={o.key} className="xp-step" onClick={o.run}>
                <Icon name={o.icon} size={19} />
                <span>
                  <b>{o.title}</b>
                </span>
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
