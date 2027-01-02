/*
 * The review / quiz session itself. A card's "Show in notes" opens the lecture note
 * beside the card (on this page), so the session keeps going.
 * The start pages are pages/Flashcards.tsx and pages/Quizzes.tsx; here is also the window that creates a quiz.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { CardSource, Dataset, Item } from '../types';
import { useStore, useUi } from '../store';
import { DocBody } from '../components/DocLinks';
import { DocLinkCtx } from '../lib/docLinks';
import { useNav } from '../nav';
import { docsInFolder, folderPath } from '../lib/quizzes';
import { createQuiz, readContextFile, type QuizContext } from '../lib/quizJobs';
import { SESSION_EVENT, setRunning, type Session } from '../lib/oneSidebar';
import { api, type ClaudeStatus } from '../lib/api';
import { DEMO } from '../demo';
import { FlashcardsHome } from './Flashcards';
import { QuizzesHome } from './Quizzes';
import { CommentGlyph, useCommentsShown } from '../components/Comments';
import { Review, type ReviewStep } from '../components/Review';
import { Md } from '../components/CardView';
import { HiddenPicture } from '../components/HiddenPicture';
import { cardFace } from '../lib/cardFormat';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { resolveWiki, sourceAnchor } from '../components/WindowManager';

/** set before switching to this page to start a session at once ("Start review" on the start page).
 *  deckId = a review scope ('' / 'sel' / 'g:<superset>' / set id) or, for quizzes, a set id or 'qz:<quiz id>' */
export const pendingSession: {
  v: Session | null;
} = { v: null };

export function PractisePage({ mode }: { mode: 'flashcards' | 'quizzes' }) {
  const nav = useNav();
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
  if (session) return <SessionView session={session} onClose={() => (session.back ? nav.openStudy(session.back.page, session.back.id) : setSession(null))} />;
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
  // the end of a review offers a quiz on the set (four cards at least, so there are answers to choose from)
  const isSet = data.decks.some((k) => k.id === session.deckId) && data.cards.filter((c) => c.deckId === session.deckId).length >= 4;
  const quiz = isSet
    ? () => {
        pendingSession.v = { kind: 'quiz', deckId: session.deckId };
        nav.go('quizzes');
      }
    : undefined;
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
          <Review key={session.deckId} keep={session} deckId={session.deckId} onStep={column ? setStep : undefined} onSource={onSource} onWiki={onWiki} onClose={close} onQuiz={quiz} />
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
            {/* coming back to the page goes on with this session */}
            <button className="btn small" onClick={() => ((pendingSession.v = session), nav.openItem(sideItem.id, shown!.anchor))}>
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
            <DocLinkCtx.Provider value={showSide}>
              <DocBody item={sideItem} anchor={shown!.anchor} nonce={shown!.nonce} onWiki={onWiki} />
            </DocLinkCtx.Provider>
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
                  {c.hide && <HiddenPicture hide={c.hide} small />}
                  <Md inline src={cardFace(c).split('\n')[0]} />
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
export const CREATE_EVENT = 'mystudy:create-quiz';
export const openCreateQuiz = () => window.dispatchEvent(new Event(CREATE_EVENT));

/** set before switching to Quizzes to open the Create quiz window there */
export const pendingCreate = { v: false };

/* ------------------------------------------------------------------ Create quiz */

type LibFolder = Dataset['folders'][number];

export function CreateQuizDialog({ onClose }: { onClose: () => void }) {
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
  const toggled = (id: string) => (s: Set<string>) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  };
  const toggleItem = (id: string) => setItems(toggled(id));
  const toggleFolder = (id: string) => setFolders(toggled(id));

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
    void createQuiz(data, update, { itemIds: chosen, count, language, extra, title: title.trim() || undefined, context }, (z) => toast(z ? `Quiz “${z.title}” is ready` : 'Your Mac writes the quiz as soon as MyStudy is open there'));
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
          status && !status.available && <p className={status.queue ? 'muted small' : 'cq-warn'}>{status.reason}</p>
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
          <button className="btn primary" disabled={!ready || !(DEMO || status?.available || status?.queue)} onClick={go}>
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
export function LibraryPicker({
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
