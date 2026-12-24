/*
 * The Quizzes page, and the review / quiz session itself. A card's "Show in notes" opens the lecture note
 * beside the card (on this page), so the session keeps going.
 * The Flashcards start page is pages/Flashcards.tsx.
 *
 * Quizzes: quizzes Claude made from documents (lib/quizzes.ts): one to take next on top, below it one list of all of
 * them (started, due, later), narrowed by the Library folder of their documents; past results fold out at the end.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import type { CardSource, Dataset, Item, QuizSet } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { docsInFolder, dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { createQuiz, quizJobs, readContextFile, type QuizContext, type QuizJob } from '../lib/quizJobs';
import { SESSION_EVENT, setRunning, type Session } from '../lib/oneSidebar';
import { transition } from '../lib/transition';
import { api, type ClaudeStatus } from '../lib/api';
import { DEMO } from '../demo';
import { FlashcardsHome } from './Flashcards';
import { CommentGlyph, useCommentsShown } from '../components/Comments';
import { Review, type ReviewStep } from '../components/Review';
import { Md } from '../components/CardView';
import { stripSounds } from '../lib/sounds';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { NoteView } from '../views/NoteView';
import { PdfView } from '../views/PdfViewLazy';
import { resolveWiki, sourceAnchor } from '../components/WindowManager';
import { timeAgo } from '../lib/actions';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { confirmDialog } from '../components/Confirm';

/** set before switching to this page to start a session at once ("Start review" on the start page).
 *  deckId = a review scope ('' / 'sel' / 'g:<superset>' / set id) or, for quizzes, a set id or 'qz:<quiz id>' */
export const pendingSession: {
  v: { kind: 'review' | 'quiz'; deckId: string } | null;
} = { v: null };

export function PractisePage({ mode }: { mode: 'flashcards' | 'quizzes' }) {
  const [session, setSession] = useState<Session | null>(() => pendingSession.v);
  useEffect(() => {
    pendingSession.v = null;
  }, []);
  // design C's sidebar marks the running session, starts another one or leads back to the overview
  const kind = mode === 'flashcards' ? 'review' : 'quiz';
  useEffect(() => {
    const on = (e: Event) => {
      const { kind: k, s } = (e as CustomEvent<{ kind: string; s: Session | null }>).detail;
      if (k !== kind) return;
      pendingSession.v = null;
      setSession(s);
    };
    window.addEventListener(SESSION_EVENT, on);
    return () => window.removeEventListener(SESSION_EVENT, on);
  }, [kind]);
  useEffect(() => {
    setRunning(session);
    return () => setRunning(null);
  }, [session]);
  if (session) return <SessionView session={session} onClose={() => setSession(null)} />;
  return mode === 'flashcards' ? <FlashcardsHome start={setSession} /> : <QuizzesHome start={setSession} />;
}

/* ================================================================== session */

/** '0' = the column beside the card is folded */
export const REVIEW_SIDE = 'review.side';

function SessionView({ session, onClose }: { session: Session; onClose: () => void }) {
  const { data } = useStore();
  const nav = useNav();
  const [side, setSide] = useState<{
    itemId: string;
    anchor?: string;
    nonce: number;
  } | null>(null);
  // the column on the right folds to a slim button and stays that way (ui 'review.side'); asking for a source opens it
  const { ui, setUi } = useUi();
  const folded = ui[REVIEW_SIDE] === '0';
  const fold = (off: boolean) => setUi(REVIEW_SIDE, off ? '0' : '1');
  const [comments, showComments] = useCommentsShown();
  const showSide = (itemId: string, anchor?: string) => {
    setSide({ itemId, anchor, nonce: Date.now() });
    if (folded) fold(false);
  };
  const onSource = (s: CardSource) => s.itemId && showSide(s.itemId, sourceAnchor(s));
  const onWiki = (t: string, from?: string) => {
    const r = resolveWiki(data, t, from);
    if (r) showSide(r.itemId, r.anchor);
  };
  const close = () => (onClose(), setSide(null));
  // design C: a column beside the card. Before the answer the next cards, after it the passage the card comes from
  const column = data.settings.design === 'ribbed' && session.kind === 'review';
  const [step, setStep] = useState<ReviewStep | null>(null);
  const src = step?.answered ? step.card?.source : undefined;
  const auto = useMemo(
    () => (column && src?.itemId ? { itemId: src.itemId, anchor: sourceAnchor(src), nonce: Date.now() } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [column, src],
  );
  const shown = side ?? auto;
  const sideItem = shown ? data.items.find((i) => i.id === shown.itemId) : undefined;
  const nextUp = column && !sideItem && !!step?.card;
  const foldBtn = (
    <button className="icon-btn side-fold" aria-label="Hide this column" title="Hide this column" onClick={() => fold(true)}>
      <Icon name="chevronRight" size={16} />
    </button>
  );
  return (
    <div className={`page practise session ${sideItem && !folded ? 'with-side' : ''}`}>
      <div className="session-main">
        {session.kind === 'review' ? (
          <Review key={session.deckId} deckId={session.deckId} onStep={column ? setStep : undefined} onSource={onSource} onWiki={onWiki} onClose={close} />
        ) : (
          <Quiz key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={close} />
        )}
      </div>
      {folded && (sideItem || nextUp) && (
        <button className={`side-unfold ${side ? '' : 'auto'}`} onClick={() => fold(false)} aria-label={sideItem ? `Show “${sideItem.title}”` : 'Show the next cards'} title={sideItem ? `Show “${sideItem.title}”` : 'Show the next cards'}>
          <Icon name="chevronLeft" size={16} />
          <Icon name={sideItem ? 'page' : 'cards'} size={16} />
        </button>
      )}
      {sideItem && !folded && (
        <aside className={`session-side ${comments ? '' : 'quiet'} ${side ? '' : 'auto'}`}>
          <div className="side-head">
            <span>
              <Icon name="link" size={14} /> {sideItem.title}
            </span>
            <button className="btn small" onClick={() => nav.openItem(sideItem.id, shown!.anchor)}>
              Open in Library
            </button>
            {!!sideItem.comments?.length && (
              <button
                className={`icon-btn side-comments ${comments ? 'on' : ''}`}
                aria-pressed={comments}
                aria-label={comments ? 'Hide comments' : 'Show comments'}
                title={comments ? 'Hide comments (in all documents)' : 'Show comments (in all documents)'}
                onClick={() => showComments(!comments)}
              >
                <CommentGlyph size={16} />
              </button>
            )}
            {foldBtn}
            {side && (
              <button className="icon-btn" aria-label="Close" onClick={() => setSide(null)}>
                <Icon name="x" size={15} />
              </button>
            )}
          </div>
          <div className="side-body">
            {sideItem.kind === 'pdf' ? (
              <PdfView item={sideItem} anchor={shown!.anchor} nonce={shown!.nonce} active />
            ) : (
              <NoteView item={sideItem} anchor={shown!.anchor} nonce={shown!.nonce} onWiki={onWiki} narrow leftOff={false} />
            )}
          </div>
        </aside>
      )}
      {nextUp && step && !folded && (
        <aside className="session-next">
          <div className="sn-head">
            <h2>{step.next.length ? 'Up next' : 'Last card'}</h2>
            {foldBtn}
          </div>
          {step.next.slice(0, 8).map((id, n) => {
            const c = data.cards.find((x) => x.id === id);
            return (
              c && (
                <div key={id + n} className="sn-row">
                  <Md inline src={stripSounds(c.front).replace(/\{\{.*?\}\}/g, '…').split('\n')[0]} />
                  <span>{data.decks.find((k) => k.id === c.deckId)?.title}</span>
                </div>
              )
            );
          })}
        </aside>
      )}
    </div>
  );
}

/* ================================================================== quizzes */

/** opens the Create quiz window from anywhere (search action) */
const CREATE_EVENT = 'mystudy:create-quiz';
export const openCreateQuiz = () => window.dispatchEvent(new Event(CREATE_EVENT));

function useQuizJobs(): QuizJob[] {
  return useSyncExternalStore(quizJobs.subscribe, quizJobs.list);
}

function QuizzesHome({ start }: { start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const jobs = useQuizJobs();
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
  const now = Date.now();
  const run = (z: QuizSet) => start({ kind: 'quiz', deckId: `qz:${z.id}` });

  // topics = Library folders of the documents; one narrows the list (ui 'quiz.folder')
  const validFolder = (z: { folderId: string | null }) => (z.folderId && data.folders.some((f) => f.id === z.folderId) ? z.folderId : null);
  const topicId = data.settings.ui['quiz.folder'] && data.folders.some((f) => f.id === data.settings.ui['quiz.folder']) ? data.settings.ui['quiz.folder'] : null;
  const openTopic = (id: string | null) =>
    transition(() => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, 'quiz.folder': id ?? '' } } })));
  const topicPath = folderPath(data, topicId);
  const under = (fid: string | null, top: string) => folderPath(data, fid).some((f) => f.id === top);
  const topics = data.folders
    .filter((f) => f.space !== 'pages' && f.parentId === topicId)
    .map((f) => ({ f, n: data.quizSets.filter((z) => under(validFolder(z), f.id)).length + jobs.filter((j) => under(j.folderId, f.id)).length }))
    .filter((t) => t.n)
    .sort((a, b) => a.f.name.localeCompare(b.f.name));
  // one list, everything below the topic: started first, then by when it is due
  const list = data.quizSets
    .filter((z) => !topicId || under(validFolder(z), topicId))
    .map((z) => ({ z, at: quizDue(data, z), open: openAttempt(data, z.id) }))
    .sort((a, b) => Number(!!b.open) - Number(!!a.open) || a.at - b.at || b.z.createdAt - a.z.createdAt);
  const shownJobs = jobs.filter((j) => !topicId || under(j.folderId, topicId));
  const next = list[0] && (list[0].open || list[0].at <= now) ? list[0] : undefined;
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [retake, setRetake] = useState<{ title: string; deckId: string } | null>(null);

  const remove = (z: QuizSet) => {
    void confirmDialog({ title: `Delete the quiz “${z.title}”?`, body: 'Its results are deleted too.', ok: 'Delete', danger: true }).then(
      (ok) =>
        ok &&
        update((d) => ({
          ...d,
          quizSets: d.quizSets.filter((x) => x.id !== z.id),
          quizzes: d.quizzes.filter((q) => q.quizId !== z.id),
        })),
    );
  };
  const results = data.quizzes
    .filter((q) => q.answered >= q.total && q.total > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, 6);
  const resultTitle = (q: (typeof results)[number]) =>
    q.quizId
      ? (data.quizSets.find((z) => z.id === q.quizId)?.title ?? 'Deleted quiz')
      : `${data.decks.find((d) => d.id === q.deckId)?.title ?? 'Deleted set'} · from cards`;

  const quizMenu = (e: React.MouseEvent, z: QuizSet) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const docs = z.sourceItemIds.map((id) => data.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
    setMenu({
      ...(e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: r.right - 200, y: r.bottom + 6 }),
      items: [
        { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('quiz', `qz:${z.id}`, { where: 'right' }) },
        ...docs.slice(0, 5).map((i) => ({ label: `Open “${i.title}”`, icon: i.kind === 'pdf' ? 'pdf' : 'page', run: () => nav.openItem(i.id) })),
        { label: 'Delete', icon: 'trash', danger: true, run: () => remove(z) },
      ],
    });
  };
  const state = (z: QuizSet, open: (typeof list)[number]['open']) => {
    if (open) return `${open.answered} of ${open.total} answered`;
    const last = lastAttempt(data, z.id);
    return last ? `${Math.round((last.correct / last.total) * 100)}% last time` : 'New';
  };
  const row = ({ z, at, open }: (typeof list)[number]) => (
    <div key={z.id} className="qz-row" onContextMenu={(e) => quizMenu(e, z)}>
      <button className="qz-open" onClick={() => run(z)}>
        <b>{z.title}</b>
        <span className="qz-count">
          {z.questions.length} question{z.questions.length === 1 ? '' : 's'}
        </span>
        <span className="qz-state">{state(z, open)}</span>
        <span className={`qz-when ${open || at <= now ? 'now' : ''}`}>{open ? 'Continue' : at <= now ? 'Due' : dueLabel(at, now)}</span>
      </button>
      <button className="icon-btn" aria-label={`More for ${z.title}`} title="More" onClick={(e) => quizMenu(e, z)}>
        <Icon name="more" size={17} stroke={2.4} />
      </button>
    </div>
  );
  const jobRow = (j: QuizJob) => (
    <div key={j.id} className={`qz-row job ${j.state}`}>
      <span className="qz-open">
        <b>{j.title}</b>
        <span className="qz-state">{j.state === 'running' ? 'Claude is writing it, you can keep working' : j.error}</span>
      </span>
      {j.state === 'error' && (
        <button className="btn small" onClick={() => quizJobs.dismiss(j.id)}>
          Dismiss
        </button>
      )}
      {j.state === 'running' && <span className="qz-shimmer" />}
    </div>
  );

  return (
    <div className="page practise quizzes">
      <header className="page-head">
        <div>
          <h1>Quizzes</h1>
        </div>
        {data.quizSets.length + jobs.length > 0 && (
          <button className="btn" onClick={() => setCreating(true)}>
            <Icon name="plus" size={15} /> New quiz
          </button>
        )}
      </header>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <div className="page-body">
        {!data.quizSets.length && !jobs.length ? (
          <div className="empty-hero">
            <Icon name="quiz" size={36} />
            <h2>No quizzes yet</h2>
            <p>Pick notes, PDFs or a whole folder, and Claude writes a quiz on them.</p>
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Icon name="sparkle" size={14} /> Create quiz
            </button>
          </div>
        ) : (
          <>
            {next && (
              <section className="qz-next">
                <div>
                  <h2>{next.z.title}</h2>
                  <p>
                    {next.z.questions.length} question{next.z.questions.length === 1 ? '' : 's'}, {state(next.z, next.open).replace('New', 'not taken yet')}
                  </p>
                </div>
                <span className="qz-next-acts">
                  <button className="icon-btn" aria-label={`More for ${next.z.title}`} title="More" onClick={(e) => quizMenu(e, next.z)}>
                    <Icon name="more" size={18} stroke={2.4} />
                  </button>
                  <button className="btn primary big" onClick={() => run(next.z)}>
                    <Icon name="play" size={15} /> {next.open ? 'Continue' : 'Start'}
                  </button>
                </span>
              </section>
            )}
            {(topicId || topics.length > 1) && (
              <nav className="qz-chips" aria-label="Folders">
                <button className={topicId ? '' : 'on'} onClick={() => openTopic(null)}>
                  All
                </button>
                {topicPath.map((f) => (
                  <button key={f.id} className="on" onClick={() => openTopic(f.id)}>
                    {f.name}
                  </button>
                ))}
                {topics.map((t) => (
                  <button key={t.f.id} onClick={() => openTopic(t.f.id)}>
                    <span className="dot" style={{ background: t.f.color }} /> {t.f.name}
                  </button>
                ))}
              </nav>
            )}
            <section className="qz-list">
              {shownJobs.map(jobRow)}
              {list.filter((x) => x !== next).map(row)}
              {!list.length && !shownJobs.length && <p className="muted">No quizzes in this folder.</p>}
            </section>
          </>
        )}
        {results.length > 0 && (
          <section className="results">
            <button className="more-line" aria-expanded={showResults} onClick={() => setShowResults(!showResults)}>
              <Icon name="chevronRight" size={13} stroke={2.2} /> Past results
            </button>
            {showResults && results.map((q) => {
              const exists = q.quizId ? data.quizSets.some((z) => z.id === q.quizId) : data.decks.some((d) => d.id === q.deckId);
              return (
                <button
                  key={q.id}
                  className="result-row"
                  disabled={!exists}
                  title={exists ? 'Take this quiz again' : 'This quiz was deleted'}
                  onClick={() => setRetake({ title: resultTitle(q), deckId: q.quizId ? `qz:${q.quizId}` : q.deckId })}
                >
                  <b>{resultTitle(q)}</b>
                  <span className="muted">{timeAgo(q.at)}</span>
                  <span className="score">
                    {q.correct}/{q.total}
                  </span>
                  {exists && <Icon name="undo" size={14} />}
                </button>
              );
            })}
          </section>
        )}
      </div>
      {creating && <CreateQuizDialog onClose={() => setCreating(false)} />}
      {retake && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setRetake(null)}>
          <div className="modal qz-retake" role="dialog" aria-label="Retake quiz">
            <h2>Take “{retake.title}” again?</h2>
            <p className="muted small">You start a fresh attempt; your earlier results stay in the list.</p>
            <div className="modal-acts">
              <button className="btn" onClick={() => setRetake(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                autoFocus
                onClick={() => {
                  const r = retake;
                  setRetake(null);
                  start({ kind: 'quiz', deckId: r.deckId });
                }}
              >
                <Icon name="play" size={14} /> Retake
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** set before switching to Quizzes to open the Create quiz window there */
export const pendingCreate = { v: false };

/* ------------------------------------------------------------------ Create quiz */

type LibFolder = Dataset['folders'][number];

function CreateQuizDialog({ onClose }: { onClose: () => void }) {
  const { data, update } = useStore();
  const [items, setItems] = useState<Set<string>>(new Set());
  const [folders, setFolders] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [explore, setExplore] = useState<{ folderId: string | null; focus?: string } | null>(null);
  const [count, setCount] = useState(10);
  const [language, setLanguage] = useState('');
  const [title, setTitle] = useState('');
  const [extra, setExtra] = useState('');
  const [context, setContext] = useState<QuizContext[]>([]);
  const [pasting, setPasting] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  // language, title, wishes and examples stay folded until asked for (or something is dropped)
  const [wide, setWide] = useState(false);
  const [ctxError, setCtxError] = useState('');
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status')
      .then(setStatus)
      .catch(() => setStatus({ available: false, hasKey: false, reason: 'Could not reach the MyStudy server.' }));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !explore && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose, explore]);

  const libFolders = data.folders.filter((f) => f.space !== 'pages');
  const docs = data.items.filter((i) => i.space !== 'pages' && (i.kind === 'note' || i.kind === 'pdf'));
  const pathOf = (fid: string | null) =>
    folderPath(data, fid)
      .map((f) => f.name)
      .join(' › ');
  const chosen = useMemo(() => {
    const ids = new Set(items);
    for (const f of folders) for (const i of docsInFolder(data, f)) ids.add(i.id);
    return [...ids];
  }, [items, folders, data]);
  const inPickedFolder = (i: Item) => [...folders].some((f) => docsInFolder(data, f).some((x) => x.id === i.id));
  const toggleItem = (id: string) => setItems((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));
  const toggleFolder = (id: string) => setFolders((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));

  // search: folders and documents of the Library, best match first
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    const rank = (name: string) => {
      const n = name.toLowerCase();
      return n.startsWith(t) ? 3 : n.split(/[\s_\-–]+/).some((w) => w.startsWith(t)) ? 2 : n.includes(t) ? 1 : 0;
    };
    const fs = libFolders.map((f) => ({ kind: 'folder' as const, f, r: rank(f.name) })).filter((x) => x.r);
    const is = docs.map((i) => ({ kind: 'item' as const, i, r: rank(i.title) })).filter((x) => x.r);
    return [...fs, ...is].sort((a, b) => b.r - a.r).slice(0, 8);
  }, [q, libFolders, docs]);

  const addFiles = async (files: File[]) => {
    setCtxError('');
    const errs: string[] = [];
    for (const f of files.slice(0, 12)) {
      const r = await readContextFile(f);
      if ('error' in r) errs.push(r.error);
      else setContext((c) => [...c, r]);
    }
    if (errs.length) setCtxError(errs.join(' · '));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    setWide(true);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void addFiles(files);
    else {
      const t = e.dataTransfer.getData('text/plain');
      if (t.trim()) setContext((c) => [...c, { id: `ctx${Date.now()}`, name: 'Dropped text', kind: 'text', text: t.slice(0, 40_000) }]);
    }
  };

  const go = () => {
    void createQuiz(data, update, { itemIds: chosen, count, language, extra, title: title.trim() || undefined, context }, (z) => toast(`Quiz “${z.title}” is ready`));
    onClose();
  };
  const ready = chosen.length > 0 || context.length > 0;

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`modal cq-modal ${over ? 'drag-over' : ''}`}
        role="dialog"
        aria-label="Create quiz"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('text/plain')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={(e) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setOver(false)}
        onDrop={onDrop}
      >
        <h2>Create a quiz</h2>
        <p className="muted">What should it be about? Pick notes, PDFs or whole folders.</p>

        <div className="cq-search">
          <label className="search-field">
            <Icon name="search" size={14} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the Library" />
          </label>
          <button className="btn" onClick={() => setExplore({ folderId: null })}>
            <Icon name="folder" size={14} /> Browse…
          </button>
          {results.length > 0 && (
            <div className="cq-results">
              {results.map((r) =>
                r.kind === 'folder' ? (
                  <div key={r.f.id} className={`cq-res ${folders.has(r.f.id) ? 'on' : ''}`}>
                    <button className="cq-res-main" onClick={() => toggleFolder(r.f.id)}>
                      <span className="pick-box">{folders.has(r.f.id) ? '✓' : ''}</span>
                      <Icon name="folder" size={15} />
                      <span>
                        <b>{r.f.name}</b>
                        <span className="muted small">
                          {pathOf(r.f.parentId) || 'Library'} · {docsInFolder(data, r.f.id).length} documents
                        </span>
                      </span>
                    </button>
                    <button className="icon-btn" title="Open this folder" aria-label="Open this folder" onClick={() => setExplore({ folderId: r.f.id })}>
                      <Icon name="chevronRight" size={16} />
                    </button>
                  </div>
                ) : (
                  <div key={r.i.id} className={`cq-res ${items.has(r.i.id) || inPickedFolder(r.i) ? 'on' : ''}`}>
                    <button className="cq-res-main" onClick={() => toggleItem(r.i.id)} disabled={inPickedFolder(r.i)}>
                      <span className="pick-box">{items.has(r.i.id) || inPickedFolder(r.i) ? '✓' : ''}</span>
                      <Icon name={r.i.kind === 'pdf' ? 'pdf' : 'page'} size={15} />
                      <span>
                        <b>{r.i.title}</b>
                        <span className="muted small">{pathOf(r.i.folderId) || 'Library'}</span>
                      </span>
                    </button>
                    <button className="icon-btn" title="Show where it is" aria-label="Show where it is" onClick={() => setExplore({ folderId: r.i.folderId, focus: r.i.id })}>
                      <Icon name="chevronRight" size={16} />
                    </button>
                  </div>
                ),
              )}
            </div>
          )}
          {q.trim() && !results.length && <p className="muted small cq-nores">Nothing in the Library matches “{q.trim()}”.</p>}
        </div>

        {(folders.size > 0 || items.size > 0) && (
          <div className="cq-chips">
            {[...folders].map((id) => {
              const f = libFolders.find((x) => x.id === id);
              return f ? (
                <span key={id} className="cq-chip">
                  <Icon name="folder" size={13} /> {f.name} <span className="muted">· {docsInFolder(data, id).length}</span>
                  <button aria-label={`Remove ${f.name}`} onClick={() => toggleFolder(id)}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ) : null;
            })}
            {[...items].map((id) => {
              const i = docs.find((x) => x.id === id);
              return i ? (
                <span key={id} className="cq-chip">
                  <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={13} /> {i.title}
                  <button aria-label={`Remove ${i.title}`} onClick={() => toggleItem(id)}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ) : null;
            })}
          </div>
        )}

        <div className="cq-count-row">
          <label>
            Questions
            <span className="seg">
              {[5, 10, 15, 20].map((n) => (
                <button key={n} className={count === n ? 'on' : ''} onClick={() => setCount(n)}>
                  {n}
                </button>
              ))}
            </span>
          </label>
        </div>
        <button className="more-line" aria-expanded={wide} onClick={() => setWide(!wide)}>
          <Icon name="chevronRight" size={13} stroke={2.2} /> Language, title, wishes and examples
        </button>
        {wide && (
          <>
        <div className="cq-opts">
          <label>
            Language
            <input value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="Same as the documents" list="cq-langs" />
            <datalist id="cq-langs">
              {['English', 'German', 'Spanish', 'French', 'Italian'].map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </label>
          <label>
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Claude picks one" />
          </label>
          <label className="wide">
            Wishes
            <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. make the questions similar to the attached exam, focus on proofs, only chapter 3" />
          </label>
        </div>
        <div className={`cq-drop ${over ? 'over' : ''} ${context.length ? 'has' : ''}`}>
          <div className="cq-drop-hint">
            <Icon name="upload" size={16} />
            <span>
              <b>Examples</b>
              <span className="muted small">
                Drop old exams, screenshots or text here, and say above what Claude should do with them.{' '}
                <button className="link" onClick={() => fileIn.current?.click()}>
                  Choose files
                </button>{' '}
                ·{' '}
                <button className="link" onClick={() => setPasting('')}>
                  Paste text
                </button>
              </span>
            </span>
          </div>
          <input ref={fileIn} type="file" multiple hidden accept="image/*,.pdf,.md,.txt,.csv,.tsv,.json,.tex" onChange={(e) => (void addFiles(Array.from(e.target.files ?? [])), (e.target.value = ''))} />
          {pasting !== null && (
            <div className="cq-paste">
              <textarea autoFocus rows={4} value={pasting} onChange={(e) => setPasting(e.target.value)} placeholder="Paste the information or example questions" />
              <div className="cv-row">
                <button className="btn small ghost" onClick={() => setPasting(null)}>
                  Cancel
                </button>
                <button
                  className="btn small primary"
                  disabled={!pasting.trim()}
                  onClick={() => {
                    setContext((c) => [...c, { id: `ctx${Date.now()}`, name: pasting.trim().split('\n')[0].slice(0, 40) || 'Pasted text', kind: 'text', text: pasting.slice(0, 40_000) }]);
                    setPasting(null);
                  }}
                >
                  Add
                </button>
              </div>
            </div>
          )}
          {context.length > 0 && (
            <div className="cq-ctx">
              {context.map((c) => (
                <span key={c.id} className="cq-ctx-item">
                  {c.preview ? <img src={c.preview} alt="" /> : <Icon name="file" size={16} />}
                  <span className="cq-ctx-name">{c.name}</span>
                  <button aria-label={`Remove ${c.name}`} onClick={() => setContext((cs) => cs.filter((x) => x.id !== c.id))}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {ctxError && <p className="cq-warn">{ctxError}</p>}
        </div>

          </>
        )}
        {DEMO ? (
          <p className="cq-warn">Browser preview: Claude isn’t connected here, so you get a sample quiz. On your Mac, Claude writes it from the documents.</p>
        ) : (
          status && !status.available && <p className="cq-warn">{status.reason}</p>
        )}
        <div className="modal-acts">
          <span className="muted small cq-count">
            {chosen.length ? `${chosen.length} document${chosen.length === 1 ? '' : 's'}` : ''}
            {chosen.length && context.length ? ' · ' : ''}
            {context.length ? `${context.length} example${context.length === 1 ? '' : 's'}` : ''}
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready || !(DEMO || status?.available)} onClick={go}>
            <Icon name="sparkle" size={14} /> Create with Claude
          </button>
        </div>
        {over && <div className="cq-dropveil">Drop to add as an example</div>}
      </div>
      {explore && (
        <LibraryPicker
          start={explore.folderId}
          focus={explore.focus}
          items={items}
          folders={folders}
          onItem={toggleItem}
          onFolder={toggleFolder}
          onClose={() => setExplore(null)}
        />
      )}
    </div>
  );
}

/** a small file explorer over the Library (like the system's file picker): open folders, tick folders or documents */
function LibraryPicker({
  start,
  focus,
  items,
  folders,
  onItem,
  onFolder,
  onClose,
}: {
  start: string | null;
  focus?: string;
  items: Set<string>;
  folders: Set<string>;
  onItem: (id: string) => void;
  onFolder: (id: string) => void;
  onClose: () => void;
}) {
  const { data } = useStore();
  const [at, setAt] = useState<string | null>(start);
  const [dir, setDir] = useState(1);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  useEffect(() => {
    if (focus) document.getElementById(`lp-${focus}`)?.scrollIntoView({ block: 'nearest' });
  }, [focus]);
  const go = (id: string | null, d: number) => (setDir(d), setAt(id));
  const path = folderPath(data, at);
  const subs: LibFolder[] = data.folders.filter((f) => f.space !== 'pages' && f.parentId === at).sort((a, b) => a.name.localeCompare(b.name));
  const docs = data.items.filter((i) => i.space !== 'pages' && (i.kind === 'note' || i.kind === 'pdf') && i.folderId === at).sort((a, b) => a.title.localeCompare(b.title));
  const covered = (fid: string | null) => folderPath(data, fid).some((f) => folders.has(f.id));
  return (
    <div className="modal-back lp-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal lp-modal" role="dialog" aria-label="Choose from the Library">
        <div className="lp-head">
          <button className="icon-btn" disabled={at === null} aria-label="Up one folder" onClick={() => go(path[path.length - 2]?.id ?? null, -1)}>
            <Icon name="chevronLeft" size={16} />
          </button>
          <div className="lp-crumbs">
            <button onClick={() => go(null, -1)}>Library</button>
            {path.map((f) => (
              <span key={f.id}>
                <Icon name="chevronRight" size={12} />
                <button onClick={() => go(f.id, -1)}>{f.name}</button>
              </span>
            ))}
          </div>
          <button className="icon-btn lp-close" title="Close" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className={`lp-list ${dir > 0 ? 'fwd' : 'back'}`} key={at ?? 'root'}>
          {!subs.length && !docs.length && <p className="muted small lp-empty">This folder has no notes or PDFs.</p>}
          {subs.map((f) => {
            const on = folders.has(f.id) || covered(f.parentId);
            return (
              <div key={f.id} className={`lp-row ${on ? 'on' : ''}`} onDoubleClick={() => go(f.id, 1)}>
                <button className="lp-check" aria-label={`Select ${f.name}`} disabled={covered(f.parentId)} onClick={() => onFolder(f.id)}>
                  <span className="pick-box">{on ? '✓' : ''}</span>
                </button>
                <button className="lp-name" onClick={() => go(f.id, 1)}>
                  <Icon name="folder" size={16} /> {f.name}
                  <span className="muted small">{docsInFolder(data, f.id).length} documents</span>
                </button>
                <button className="icon-btn lp-into" title="Open this folder" aria-label={`Open ${f.name}`} onClick={() => go(f.id, 1)}>
                  <Icon name="chevronRight" size={14} />
                </button>
              </div>
            );
          })}
          {docs.map((i) => {
            const inFolder = covered(i.folderId);
            const on = items.has(i.id) || inFolder;
            return (
              <div key={i.id} id={`lp-${i.id}`} className={`lp-row ${on ? 'on' : ''} ${focus === i.id ? 'focus' : ''}`}>
                <button className="lp-check" aria-label={`Select ${i.title}`} disabled={inFolder} onClick={() => onItem(i.id)}>
                  <span className="pick-box">{on ? '✓' : ''}</span>
                </button>
                <button className="lp-name" disabled={inFolder} onClick={() => onItem(i.id)}>
                  <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={16} /> {i.title}
                </button>
              </div>
            );
          })}
        </div>
        <div className="modal-acts">
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
