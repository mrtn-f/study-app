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
import { lectureCards, lectureOf, lectureQuizzes, lectureState, setRead, type Lecture } from '../lib/lectures';
import { createQuiz, quizJobs, wishJobs } from '../lib/quizJobs';
import { writeJobs } from '../lib/writerJobs';
import { dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { scoreOf } from '../lib/quizPage';
import { toReview } from '../lib/uniLinks';
import { Bar } from './Exam';
import '../styles/exam.css';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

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

  const Sheet = ({ i }: { i: Item }) => (
    <button className="lec-doc" onClick={() => nav.openItem(i.id)} title={i.title}>
      <WhenSeen className="lec-sheet">
        <PagePreview item={i} />
      </WhenSeen>
      <b>{i.title}</b>
      <span>{itemDetail(i)}</span>
    </button>
  );
  const Row = ({ icon, title, sub, children, run }: { icon: string; title: ReactNode; sub?: ReactNode; children?: ReactNode; run?: () => void }) => (
    <div className="lec-row">
      <Icon name={icon} size={18} />
      {run ? (
        <button className="lec-t" onClick={run}>
          <b>{title}</b>
          {sub && <span>{sub}</span>}
        </button>
      ) : (
        <span className="lec-t">
          <b>{title}</b>
          {sub && <span>{sub}</span>}
        </span>
      )}
      {children}
    </div>
  );
  const write = (kind: MadeKind & ProjectMake, name: string, icon: string) => {
    const i = made(kind);
    if (i) return <Row icon={icon} title={name} run={() => nav.openItem(i.id)} />;
    return (
      canWrite && (
        <Row icon={icon} title={<span className="muted">{isWriting(kind) ? 'Claude is writing …' : `No ${name.toLowerCase()} yet`}</span>}>
          {!isWriting(kind) && <button className="btn small" onClick={() => project ? update((d) => askAgain(d, project.id, session!.id, kind)) : openWriter({ kind, itemIds: l.docs.filter((d) => d.kind !== 'notebook').map((d) => d.id) })}>
            Write
          </button>}
        </Row>
      )
    );
  };
  return (
    <div className="page xp lec">
      <header className="page-head xp-head">
        <div>
          <h1>{l.title}</h1>
          <p className="xp-sub">{project ? (
            <button className="hm-link" onClick={() => nav.openStudy('project', project.id)}>
              {project.title}
            </button>
          ) : folderPath(data, l.folderId).map((f) => f.name).join(' › ') || 'Library'}</p>
        </div>
        <div className="lib-acts">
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
            <Row icon="cards" title={cards.length ? plural(cards.length, 'card') : <span className="muted">{cardWish && !cardWish.error ? 'Claude is writing cards …' : 'No cards yet'}</span>} sub={cards.length ? `${s.known} you know` : undefined}>
              {cards.length > 0 && <Bar value={(s.known / cards.length) * 100} />}
              {!cards.length && project && canWrite && !cardWish && (
                <button className="btn small" onClick={() => update((d) => askAgain(d, project.id, session!.id, 'cards'))}>
                  Write
                </button>
              )}
              {queue.length > 0 && (
                <button className="btn small" onClick={review}>
                  Review {queue.length}
                </button>
              )}
            </Row>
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
            {!quizzes.length && canWrite && (
              <Row icon="quiz" title={<span className="muted">{writing ? 'Claude is writing …' : 'No quiz yet'}</span>}>
                {!writing && (
                  <button className="btn small" onClick={makeQuiz}>
                    Write
                  </button>
                )}
              </Row>
            )}
            {(made('review') || project) && write('review', 'Review', 'book')}
            {write('summary', 'Summary', 'text')}
            {write('exercises', 'Exercises', 'edit')}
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
