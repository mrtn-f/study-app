/*
 * Flashcards and Quizzes pages, and the review / quiz session itself. A card's "Show in notes" opens the lecture note
 * beside the card (on this page), so the session keeps going.
 *
 * Flashcards: supersets (lib/supersets.ts) are browsed like folders (ui 'cards.group' = the open one, breadcrumb on
 * top); every level can be studied. Sets are active or inactive (inactive ones sit below and stay out of "Review all").
 * "Select" quick-picks sets (and whole supersets); "Review all" then reviews only those (ui 'cards.pick').
 * Drag a set or superset onto a superset (or a breadcrumb) to move it.
 *
 * Quizzes: quizzes Claude made from documents (lib/quizzes.ts), filed by the Library folder of their documents;
 * Continue / latest on top, "Due next" beside it, "Create quiz" opens the document picker.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type DragEvent } from 'react';
import type { CardSource, Deck, DeckGroup, Item, QuizSet } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { deckStats, groupStats, queueFor, reviewMinutes } from '../lib/derived';
import { decksInGroup, groupPath, moveDeck, moveGroup, newGroup, pickedDeckIds, PICK_KEY, removeGroup, setActive, wouldLoop } from '../lib/supersets';
import { docsInFolder, dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { createQuiz, quizJobs, type QuizJob } from '../lib/quizJobs';
import { DECK_COLORS } from '../lib/palette';
import { api, type ClaudeStatus } from '../lib/api';
import { DEMO } from '../demo';
import { Review } from '../components/Review';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { NoteView } from '../views/NoteView';
import { PdfView } from '../views/PdfView';
import { resolveWiki, sourceAnchor } from '../components/WindowManager';
import { timeAgo } from '../lib/actions';

/** set before switching to this page to start a session at once ("Start review" on the start page).
 *  deckId = a review scope ('' / 'sel' / 'g:<superset>' / set id) or, for quizzes, a set id or 'qz:<quiz id>' */
export const pendingSession: { v: { kind: 'review' | 'quiz'; deckId: string } | null } = { v: null };

type Session = { kind: 'review' | 'quiz'; deckId: string };

export function PractisePage({ mode }: { mode: 'flashcards' | 'quizzes' }) {
  const [session, setSession] = useState<Session | null>(() => pendingSession.v);
  useEffect(() => {
    pendingSession.v = null;
  }, []);
  if (session) return <SessionView session={session} onClose={() => setSession(null)} />;
  return mode === 'flashcards' ? <FlashcardsHome start={setSession} /> : <QuizzesHome start={setSession} />;
}

/* ================================================================== session */

function SessionView({ session, onClose }: { session: Session; onClose: () => void }) {
  const { data } = useStore();
  const nav = useNav();
  const [side, setSide] = useState<{ itemId: string; anchor?: string; nonce: number } | null>(null);
  const onSource = (s: CardSource) => s.itemId && setSide({ itemId: s.itemId, anchor: sourceAnchor(s), nonce: Date.now() });
  const onWiki = (t: string, from?: string) => {
    const r = resolveWiki(data, t, from);
    if (r) setSide({ itemId: r.itemId, anchor: r.anchor, nonce: Date.now() });
  };
  const close = () => (onClose(), setSide(null));
  const sideItem = side ? data.items.find((i) => i.id === side.itemId) : undefined;
  return (
    <div className={`page practise session ${sideItem ? 'with-side' : ''}`}>
      <div className="session-main">
        {session.kind === 'review' ? (
          <Review key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={close} />
        ) : (
          <Quiz key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={close} />
        )}
      </div>
      {sideItem && (
        <aside className="session-side">
          <div className="side-head">
            <span>
              <Icon name="link" size={14} /> {sideItem.title}
            </span>
            <button className="btn small" onClick={() => nav.openItem(sideItem.id, side!.anchor)}>
              Open in Library
            </button>
            <button className="icon-btn" aria-label="Close" onClick={() => setSide(null)}>
              <Icon name="x" size={15} />
            </button>
          </div>
          <div className="side-body">
            {sideItem.kind === 'pdf' ? (
              <PdfView item={sideItem} anchor={side!.anchor} nonce={side!.nonce} active />
            ) : (
              <NoteView item={sideItem} anchor={side!.anchor} nonce={side!.nonce} onWiki={onWiki} narrow />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

/* ================================================================== flashcards */

type Drag = { kind: 'deck' | 'group'; id: string };
const DRAG_MIME = 'application/x-mystudy-cards';
const readDrag = (e: DragEvent): Drag | null => {
  try {
    return JSON.parse(e.dataTransfer.getData(DRAG_MIME)) as Drag;
  } catch {
    return null;
  }
};

function FlashcardsHome({ start }: { start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const ui = data.settings.ui;
  const setUi = (k: string, v: string) => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [k]: v } } }));
  const openId = ui['cards.group'] && data.deckGroups.some((g) => g.id === ui['cards.group']) ? ui['cards.group'] : '';
  const open = (id: string) => setUi('cards.group', id);
  const crumbs = groupPath(data, openId || null);
  const current = crumbs[crumbs.length - 1];
  const [picking, setPicking] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const picked = pickedDeckIds(data);
  const pickedSet = new Set(picked);
  const setPicked = (ids: string[]) => setUi(PICK_KEY, JSON.stringify([...new Set(ids)]));
  const togglePick = (ids: string[]) => {
    const allOn = ids.length > 0 && ids.every((id) => pickedSet.has(id));
    setPicked(allOn ? picked.filter((id) => !ids.includes(id)) : [...picked, ...ids]);
  };

  const scopeAll = picked.length ? 'sel' : '';
  const totalDue = queueFor(data, scopeAll).length;
  const groups = data.deckGroups.filter((g) => (g.parentId ?? '') === openId).sort((a, b) => a.title.localeCompare(b.title));
  const sets = data.decks
    .filter((k) => (k.groupId ?? '') === openId || (!openId && k.groupId && !data.deckGroups.some((g) => g.id === k.groupId)))
    .sort((a, b) => deckStats(data, b).due - deckStats(data, a).due || b.updatedAt - a.updatedAt);
  const active = sets.filter((k) => !k.inactive);
  const inactive = sets.filter((k) => k.inactive);

  const drop = (target: string | null) => (e: DragEvent) => {
    e.preventDefault();
    setDropOn(null);
    const dr = readDrag(e);
    if (!dr) return;
    if (dr.kind === 'deck') update((d) => moveDeck(d, dr.id, target));
    else if (dr.id !== target && !wouldLoop(data, dr.id, target)) update((d) => moveGroup(d, dr.id, target));
  };
  const dropProps = (target: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      setDropOn(target ?? 'root');
    },
    onDragLeave: () => setDropOn((cur) => (cur === (target ?? 'root') ? null : cur)),
    onDrop: drop(target),
  });

  const addGroup = () => {
    const g = newGroup(data, 'New superset', openId || null);
    update((d) => ({ ...d, deckGroups: [...d.deckGroups, g] }));
    open(g.id);
  };

  return (
    <div className="page practise flashcards">
      <header className="page-head">
        <div>
          <p className="eyebrow">SPACED REPETITION</p>
          <h1 className="fc-crumbs">
            <button className={`fc-crumb ${dropOn === 'root' ? 'drop' : ''}`} onClick={() => open('')} {...dropProps(null)}>
              Flashcards
            </button>
            {crumbs.map((g) => (
              <span key={g.id} className="fc-crumb-wrap">
                <Icon name="chevronRight" size={18} />
                <button className={`fc-crumb ${dropOn === g.id ? 'drop' : ''}`} onClick={() => open(g.id)} {...dropProps(g.id)}>
                  {g.title}
                </button>
              </span>
            ))}
          </h1>
        </div>
        <div className="cv-row">
          <button className="btn primary big" disabled={!totalDue} onClick={() => start({ kind: 'review', deckId: scopeAll })}>
            <Icon name="play" size={15} />{' '}
            {totalDue ? `${picked.length ? `Review selected (${picked.length})` : 'Review all'} · ${totalDue} due · ~${reviewMinutes(totalDue)} min` : picked.length ? 'Selection caught up' : 'All caught up'}
          </button>
          <button className={`btn ${picking ? 'on' : ''}`} onClick={() => setPicking(!picking)} title="Pick the sets “Review all” should study">
            <Icon name="check" size={15} /> {picking ? 'Done selecting' : picked.length ? `Selection · ${picked.length}` : 'Select sets'}
          </button>
          {picked.length > 0 && (
            <button className="btn ghost" onClick={() => setPicked([])} title="Review all active sets again">
              Clear selection
            </button>
          )}
          <button className="btn" onClick={() => nav.openWorkshop({ panel: 'sets' })}>
            <Icon name="wand" size={15} /> Flashcard Workshop
          </button>
        </div>
      </header>
      <div className="page-body">
        {picking && (
          <p className="fc-pick-hint">
            <Icon name="check" size={14} /> Click sets or supersets to add them to the selection. “Review all” then studies only the selected sets.
          </p>
        )}
        {current && <GroupBar group={current} start={start} onRemoved={() => open(current.parentId ?? '')} />}
        {!data.decks.length && !data.deckGroups.length ? (
          <div className="empty-hero">
            <Icon name="cards" size={36} />
            <h2>No card sets yet</h2>
            <p>Create or import one in the Flashcard Workshop — or ask Claude to make one with the MyStudy connector.</p>
            <button className="btn primary" onClick={() => nav.openWorkshop({ panel: 'new' })}>
              Create a set
            </button>
          </div>
        ) : (
          <>
            <section className="fc-section">
              <div className="fc-sec-head">
                <p className="eyebrow">{current ? 'INSIDE THIS SUPERSET' : 'SUPERSETS'}</p>
                <button className="btn ghost small" onClick={addGroup}>
                  <Icon name="folderPlus" size={14} /> New superset
                </button>
              </div>
              {groups.length > 0 ? (
                <div className="deck-grid">
                  {groups.map((g) => (
                    <GroupCard
                      key={g.id}
                      group={g}
                      picking={picking}
                      picked={decksInGroup(data, g.id).map((k) => k.id)}
                      pickedSet={pickedSet}
                      onPick={togglePick}
                      onOpen={() => open(g.id)}
                      onStudy={() => start({ kind: 'review', deckId: `g:${g.id}` })}
                      drop={dropOn === g.id}
                      dropProps={dropProps(g.id)}
                    />
                  ))}
                </div>
              ) : current ? (
                <p className="muted small fc-empty-line">No supersets inside “{current.title}”. Add one to nest further (e.g. one per course or lecture).</p>
              ) : (
                <p className="muted small fc-empty-line">
                  Group sets into supersets — “Languages › Spanish” or “Uni › Semester 3 › Algorithms” — and study a whole level at once. Drag sets onto a superset to
                  move them.
                </p>
              )}
            </section>
            <section className="fc-section">
              <p className="eyebrow">{inactive.length ? 'ACTIVE SETS' : 'SETS'}</p>
              {active.length ? (
                <div className="deck-grid">
                  {active.map((k) => (
                    <DeckCard key={k.id} deck={k} picking={picking} picked={pickedSet.has(k.id)} onPick={() => togglePick([k.id])} start={start} />
                  ))}
                </div>
              ) : (
                <p className="muted small fc-empty-line">{sets.length ? 'No active sets here.' : current ? 'No sets directly in this superset yet.' : 'No sets outside supersets.'}</p>
              )}
            </section>
            {inactive.length > 0 && (
              <section className="fc-section inactive">
                <p className="eyebrow">INACTIVE · NOT IN “REVIEW ALL”</p>
                <div className="deck-grid">
                  {inactive.map((k) => (
                    <DeckCard key={k.id} deck={k} picking={picking} picked={pickedSet.has(k.id)} onPick={() => togglePick([k.id])} start={start} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function GroupBar({ group, start, onRemoved }: { group: DeckGroup; start: (s: Session) => void; onRemoved: () => void }) {
  const { data, update } = useStore();
  const s = groupStats(data, group.id);
  const setGroup = (patch: Partial<DeckGroup>) =>
    update((d) => ({ ...d, deckGroups: d.deckGroups.map((g) => (g.id === group.id ? { ...g, ...patch, updatedAt: Date.now() } : g)) }));
  const decks = decksInGroup(data, group.id);
  const allInactive = decks.length > 0 && decks.every((k) => k.inactive);
  return (
    <div className="fc-groupbar" style={{ ['--deck' as string]: group.color }}>
      <span className="deck-stripe" />
      <input className="fc-group-title" value={group.title} onChange={(e) => setGroup({ title: e.target.value })} aria-label="Superset name" />
      <span className="muted">
        {s.sets} sets · {s.total} cards · {s.mature} learned
      </span>
      <span className="de-colors">
        {DECK_COLORS.map((c) => (
          <button key={c} className={`swatch ${group.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => setGroup({ color: c })} />
        ))}
      </span>
      <span className="fc-groupbar-acts">
        <button className="btn small" disabled={!decks.length} onClick={() => update((d) => setActive(d, decks.map((k) => k.id), allInactive))}>
          {allInactive ? 'Make all active' : 'Make all inactive'}
        </button>
        <button
          className="icon-btn"
          title="Remove superset (its sets and supersets move up one level)"
          aria-label="Remove superset"
          onClick={() => {
            if (!window.confirm(`Remove the superset “${group.title}”? Its sets stay and move up one level.`)) return;
            update((d) => removeGroup(d, group.id));
            onRemoved();
          }}
        >
          <Icon name="trash" size={15} />
        </button>
        <button className="btn primary" disabled={!s.due} onClick={() => start({ kind: 'review', deckId: `g:${group.id}` })}>
          <Icon name="play" size={14} /> Study all · {s.due} due
        </button>
      </span>
    </div>
  );
}

function GroupCard({
  group,
  picking,
  picked,
  pickedSet,
  onPick,
  onOpen,
  onStudy,
  drop,
  dropProps,
}: {
  group: DeckGroup;
  picking: boolean;
  picked: string[];
  pickedSet: Set<string>;
  onPick: (ids: string[]) => void;
  onOpen: () => void;
  onStudy: () => void;
  drop: boolean;
  dropProps: object;
}) {
  const { data } = useStore();
  const s = groupStats(data, group.id);
  const subs = data.deckGroups.filter((g) => g.parentId === group.id).length;
  const on = picked.length > 0 && picked.every((id) => pickedSet.has(id));
  const some = !on && picked.some((id) => pickedSet.has(id));
  return (
    <div
      className={`deck-card group-card ${drop ? 'drop' : ''} ${picking ? 'picking' : ''} ${on ? 'picked' : some ? 'some' : ''}`}
      style={{ ['--deck' as string]: group.color }}
      draggable={!picking}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind: 'group', id: group.id }));
        e.dataTransfer.effectAllowed = 'move';
      }}
      {...dropProps}
    >
      <button className="deck-main" onClick={() => (picking ? onPick(picked) : onOpen())}>
        {picking && <span className="pick-box">{on ? '✓' : some ? '–' : ''}</span>}
        <span className="deck-stripe" />
        <b>
          <Icon name="folder" size={16} /> {group.title}
        </b>
        <span className="muted">
          {subs ? `${subs} superset${subs === 1 ? '' : 's'} · ` : ''}
          {s.sets} set{s.sets === 1 ? '' : 's'} · {s.total} cards · {s.due} due
        </span>
        <span className="deck-progress">
          <span style={{ width: `${s.total ? (s.mature / s.total) * 100 : 0}%` }} />
        </span>
      </button>
      <div className="deck-actions">
        <button className="btn small primary" disabled={!s.due} onClick={onStudy}>
          Study all
        </button>
        <span className="deck-tools">
          <button className="icon-btn" title="Open" aria-label="Open superset" onClick={onOpen}>
            <Icon name="chevronRight" size={16} />
          </button>
        </span>
      </div>
    </div>
  );
}

function DeckCard({ deck, picking, picked, onPick, start }: { deck: Deck; picking: boolean; picked: boolean; onPick: () => void; start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const s = deckStats(data, deck);
  return (
    <div
      className={`deck-card ${picking ? 'picking' : ''} ${picked ? 'picked' : ''} ${deck.inactive ? 'is-inactive' : ''}`}
      style={{ ['--deck' as string]: deck.color }}
      draggable={!picking}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind: 'deck', id: deck.id }));
        e.dataTransfer.effectAllowed = 'move';
      }}
    >
      <button className="deck-main" onClick={() => (picking ? onPick() : s.due ? start({ kind: 'review', deckId: deck.id }) : nav.openWorkshop({ panel: 'sets', deckId: deck.id }))}>
        {picking && <span className="pick-box">{picked ? '✓' : ''}</span>}
        {!picking && picked && <span className="pick-dot" title="In the Review all selection" />}
        <span className="deck-stripe" />
        <b>{deck.title}</b>
        <span className="muted">
          {s.due} due · {s.total} cards · {s.mature} learned
        </span>
        <span className="deck-progress">
          <span style={{ width: `${s.total ? (s.mature / s.total) * 100 : 0}%` }} />
        </span>
      </button>
      <div className="deck-actions">
        <button className="btn small primary" disabled={!s.due} onClick={() => start({ kind: 'review', deckId: deck.id })}>
          Review
        </button>
        <span className="deck-tools">
          <button
            className="icon-btn"
            title={deck.inactive ? 'Make active (back into Review all)' : 'Make inactive (leave out of Review all)'}
            aria-label={deck.inactive ? 'Make active' : 'Make inactive'}
            onClick={() => update((d) => setActive(d, [deck.id], !!deck.inactive))}
          >
            <Icon name={deck.inactive ? 'play' : 'eye'} size={15} />
          </button>
          <button className="icon-btn" title="Open beside your notes in the Library" aria-label="Open beside notes" onClick={() => nav.openTab('review', deck.id, { where: 'right' })}>
            <Icon name="columns" size={15} />
          </button>
          <button className="icon-btn" title="Edit in the Workshop" aria-label="Edit" onClick={() => nav.openWorkshop({ panel: 'sets', deckId: deck.id })}>
            <Icon name="edit" size={15} />
          </button>
        </span>
      </div>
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

  // Continue (unfinished) first, then the newest quizzes
  const unfinished = data.quizSets.filter((z) => openAttempt(data, z.id)).sort((a, b) => openAttempt(data, b.id)!.at - openAttempt(data, a.id)!.at);
  const latest = data.quizSets
    .filter((z) => !unfinished.includes(z))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, Math.max(0, 3 - unfinished.length));
  const top = [...unfinished.slice(0, 3), ...latest];
  const dueNext = data.quizSets
    .map((z) => ({ z, at: quizDue(data, z) }))
    .sort((a, b) => a.at - b.at)
    .slice(0, 5);

  // sections by Library folder
  const sections = useMemo(() => {
    const m = new Map<string, QuizSet[]>();
    for (const z of data.quizSets) {
      const k = z.folderId && data.folders.some((f) => f.id === z.folderId) ? z.folderId : '';
      m.set(k, [...(m.get(k) ?? []), z]);
    }
    for (const j of jobs) if (!m.has(j.folderId ?? '')) m.set(j.folderId ?? '', []);
    return [...m.entries()]
      .map(([fid, list]) => ({ fid, path: folderPath(data, fid || null), list: list.sort((a, b) => b.createdAt - a.createdAt) }))
      .sort((a, b) => (a.fid ? 0 : 1) - (b.fid ? 0 : 1) || a.path.map((f) => f.name).join('/').localeCompare(b.path.map((f) => f.name).join('/')));
  }, [data, jobs]);

  const remove = (z: QuizSet) => {
    if (!window.confirm(`Delete the quiz “${z.title}”? Its results are deleted too.`)) return;
    update((d) => ({ ...d, quizSets: d.quizSets.filter((x) => x.id !== z.id), quizzes: d.quizzes.filter((q) => q.quizId !== z.id) }));
  };
  const results = data.quizzes.filter((q) => q.answered >= q.total && q.total > 0).sort((a, b) => b.at - a.at).slice(0, 6);
  const resultTitle = (q: (typeof results)[number]) =>
    q.quizId ? (data.quizSets.find((z) => z.id === q.quizId)?.title ?? 'Deleted quiz') : `${data.decks.find((d) => d.id === q.deckId)?.title ?? 'Deleted set'} · from cards`;

  const card = (z: QuizSet, badge?: string) => {
    const last = lastAttempt(data, z.id);
    const openA = openAttempt(data, z.id);
    const due = quizDue(data, z);
    const docs = z.sourceItemIds.map((id) => data.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
    return (
      <div key={(badge ?? '') + z.id} className="deck-card quiz-card">
        <button className="deck-main" onClick={() => run(z)}>
          {badge && <span className="qz-badge">{badge}</span>}
          <b>{z.title}</b>
          <span className="muted">
            {z.questions.length} questions · {openA ? `${openA.answered} of ${openA.total} answered` : last ? `last ${Math.round((last.correct / last.total) * 100)}% · ${timeAgo(last.at)}` : 'not taken yet'}
          </span>
          {openA && (
            <span className="deck-progress">
              <span style={{ width: `${(openA.answered / openA.total) * 100}%` }} />
            </span>
          )}
        </button>
        {docs.length > 0 && (
          <div className="qz-docs">
            {docs.slice(0, 3).map((i) => (
              <button key={i.id} className="qz-doc" onClick={() => nav.openItem(i.id)} title={`Open ${i.title}`}>
                <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={12} /> {i.title}
              </button>
            ))}
            {docs.length > 3 && <span className="muted small">+{docs.length - 3}</span>}
          </div>
        )}
        <div className="deck-actions">
          <button className="btn small primary" onClick={() => run(z)}>
            {openA ? 'Continue' : last ? 'Retake' : 'Start'}
          </button>
          <span className={`qz-due ${due <= now ? 'now' : ''}`}>{dueLabel(due, now)}</span>
          <span className="deck-tools">
            <button className="icon-btn" title="Open beside your notes in the Library" aria-label="Open beside notes" onClick={() => nav.openTab('quiz', `qz:${z.id}`, { where: 'right' })}>
              <Icon name="columns" size={15} />
            </button>
            <button className="icon-btn" title="Delete quiz" aria-label="Delete quiz" onClick={() => remove(z)}>
              <Icon name="trash" size={15} />
            </button>
          </span>
        </div>
      </div>
    );
  };
  const jobCard = (j: QuizJob) => (
    <div key={j.id} className={`deck-card quiz-card job ${j.state}`}>
      <div className="deck-main">
        <span className="qz-badge">{j.state === 'running' ? 'Claude is writing…' : 'Failed'}</span>
        <b>{j.title}</b>
        <span className="muted">{j.state === 'running' ? 'Reading the documents and writing questions — you can keep working.' : j.error}</span>
        {j.state === 'running' && <span className="qz-shimmer" />}
      </div>
      {j.state === 'error' && (
        <div className="deck-actions">
          <span className="deck-tools">
            <button className="btn small" onClick={() => quizJobs.dismiss(j.id)}>
              Dismiss
            </button>
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className="page practise quizzes">
      <header className="page-head">
        <div>
          <p className="eyebrow">TEST YOURSELF</p>
          <h1>Quizzes</h1>
        </div>
        <div className="cv-row">
          <button className="btn primary big" onClick={() => setCreating(true)}>
            <Icon name="sparkle" size={15} /> Create quiz
          </button>
        </div>
      </header>
      <div className="page-body">
        {!data.quizSets.length && !jobs.length ? (
          <div className="empty-hero">
            <Icon name="quiz" size={36} />
            <h2>No quizzes yet</h2>
            <p>Pick lecture notes, PDFs or a whole folder, and Claude writes a quiz on them. It shows up here, filed under its folder.</p>
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Icon name="sparkle" size={14} /> Create quiz
            </button>
          </div>
        ) : (
          <>
            <div className="qz-top">
              <section>
                <p className="eyebrow">{unfinished.length ? 'CONTINUE · LATEST' : 'LATEST'}</p>
                <div className="qz-top-row">
                  {jobs.filter((j) => j.state === 'running').map(jobCard)}
                  {top.map((z) => card(z, unfinished.includes(z) ? 'Continue' : lastAttempt(data, z.id) ? 'Latest' : 'New'))}
                </div>
              </section>
              <aside className="qz-duenext">
                <p className="eyebrow">DUE NEXT</p>
                {dueNext.length ? (
                  dueNext.map(({ z, at }) => (
                    <button key={z.id} className="qz-due-row" onClick={() => run(z)}>
                      <span>
                        <b>{z.title}</b>
                        <span className={`qz-due ${at <= now ? 'now' : ''}`}>{dueLabel(at, now)}</span>
                      </span>
                      <Icon name="play" size={13} />
                    </button>
                  ))
                ) : (
                  <p className="muted small">Nothing yet.</p>
                )}
              </aside>
            </div>
            {sections.map((sec) => {
              const secJobs = jobs.filter((j) => (j.folderId ?? '') === sec.fid);
              if (!sec.list.length && !secJobs.length) return null;
              const color = sec.path[sec.path.length - 1]?.color;
              return (
                <section key={sec.fid || 'root'} className="fc-section qz-section">
                  <p className="qz-path" style={{ ['--deck' as string]: color ?? 'var(--muted)' }}>
                    <span className="qz-path-dot" />
                    {sec.path.length ? (
                      sec.path.map((f, i) => (
                        <span key={f.id}>
                          {i > 0 && <Icon name="chevronRight" size={13} />}
                          <span>{f.name}</span>
                        </span>
                      ))
                    ) : (
                      <span>Not in a folder</span>
                    )}
                  </p>
                  <div className="deck-grid">
                    {secJobs.map(jobCard)}
                    {sec.list.map((z) => card(z))}
                  </div>
                </section>
              );
            })}
          </>
        )}
        {results.length > 0 && (
          <section className="results">
            <p className="eyebrow">RECENT RESULTS</p>
            {results.map((q) => (
              <div key={q.id} className="result-row">
                <b>{resultTitle(q)}</b>
                <span className="muted">{timeAgo(q.at)}</span>
                <span className="score">
                  {q.correct}/{q.total}
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
      {creating && <CreateQuizDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

/** set before switching to Quizzes to open the Create quiz window there */
export const pendingCreate = { v: false };

/* ------------------------------------------------------------------ Create quiz */

function CreateQuizDialog({ onClose }: { onClose: () => void }) {
  const { data, update } = useStore();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [count, setCount] = useState(10);
  const [language, setLanguage] = useState('');
  const [title, setTitle] = useState('');
  const [extra, setExtra] = useState('');
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status')
      .then(setStatus)
      .catch(() => setStatus({ available: false, hasKey: false, reason: 'Could not reach the MyStudy server.' }));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const libFolders = data.folders.filter((f) => f.space !== 'pages');
  const docs = data.items.filter((i) => i.space !== 'pages' && (i.kind === 'note' || i.kind === 'pdf'));
  const toggle = (ids: string[]) =>
    setPicked((cur) => {
      const n = new Set(cur);
      const allOn = ids.every((id) => n.has(id));
      for (const id of ids) allOn ? n.delete(id) : n.add(id);
      return n;
    });

  const renderFolder = (parentId: string | null, depth: number): JSX.Element[] => {
    const out: JSX.Element[] = [];
    for (const f of libFolders.filter((x) => x.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name))) {
      const inside = docsInFolder(data, f.id).map((i) => i.id);
      const on = inside.length > 0 && inside.every((id) => picked.has(id));
      const some = !on && inside.some((id) => picked.has(id));
      const isOpen = openFolders.has(f.id);
      out.push(
        <div key={f.id} className="cq-row folder" style={{ paddingLeft: 8 + depth * 18 }}>
          <button
            className="cq-twisty"
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            onClick={() => setOpenFolders((s) => (s.has(f.id) ? (s.delete(f.id), new Set(s)) : new Set(s.add(f.id))))}
          >
            <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={13} />
          </button>
          <label>
            <input type="checkbox" disabled={!inside.length} checked={on} ref={(el) => el && (el.indeterminate = some)} onChange={() => toggle(inside)} />
            <Icon name="folder" size={14} /> {f.name} <span className="muted small">{inside.length} documents</span>
          </label>
        </div>,
      );
      if (isOpen) out.push(...renderFolder(f.id, depth + 1));
    }
    for (const i of docs.filter((x) => x.folderId === parentId).sort((a, b) => a.title.localeCompare(b.title))) {
      out.push(
        <div key={i.id} className="cq-row" style={{ paddingLeft: 30 + depth * 18 }}>
          <label>
            <input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle([i.id])} />
            <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={14} /> {i.title}
          </label>
        </div>,
      );
    }
    return out;
  };

  const go = () => {
    void createQuiz(data, update, { itemIds: [...picked], count, language, extra, title: title.trim() || undefined }, (z) => toast(`Quiz “${z.title}” is ready`));
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal cq-modal" role="dialog" aria-label="Create quiz">
        <h2>Create a quiz</h2>
        <p className="muted small">Pick documents or whole folders. Claude reads them and writes the questions; the quiz is filed under their folder.</p>
        <div className="cq-tree">{docs.length ? renderFolder(null, 0) : <p className="muted small">The Library has no notes or PDFs yet.</p>}</div>
        <div className="cq-opts">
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
            Anything else?
            <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. focus on proofs, exam level, only chapter 3" />
          </label>
        </div>
        {DEMO ? (
          <p className="cq-warn">Browser preview: Claude isn’t connected here, so you get a sample quiz. On your Mac, Claude writes it from the documents.</p>
        ) : (
          status && !status.available && <p className="cq-warn">{status.reason}</p>
        )}
        <div className="modal-acts">
          <span className="muted small cq-count">{picked.size ? `${picked.size} document${picked.size === 1 ? '' : 's'} selected` : ''}</span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!picked.size || !(DEMO || status?.available)} onClick={go}>
            <Icon name="sparkle" size={14} /> Create with Claude
          </button>
        </div>
      </div>
    </div>
  );
}

