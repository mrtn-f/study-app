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
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import type { CardSource, Dataset, Deck, DeckGroup, Item, QuizSet } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { deckStats, groupStats, queueFor, reviewMinutes } from '../lib/derived';
import {
  decksInGroup,
  groupAllInactive,
  groupPath,
  inactiveCrumbs,
  inactiveView,
  moveDeck,
  pathLabel,
  moveGroup,
  newGroup,
  pickedDeckIds,
  PICK_KEY,
  removeGroup,
  setActive,
  wouldLoop,
  type InactiveGroup,
} from '../lib/supersets';
import { docsInFolder, dueLabel, folderPath, lastAttempt, openAttempt, quizDue } from '../lib/quizzes';
import { createQuiz, quizJobs, readContextFile, type QuizContext, type QuizJob } from '../lib/quizJobs';
import { DECK_COLORS } from '../lib/palette';
import { SESSION_EVENT, setRunning, type Session } from '../lib/oneSidebar';
import { transition } from '../lib/transition';
import { api, type ClaudeStatus } from '../lib/api';
import { DEMO } from '../demo';
import { Review, type ReviewStep } from '../components/Review';
import { Md } from '../components/CardView';
import { stripSounds } from '../lib/sounds';
import { openStudyOptions } from '../components/StudyOptions';
import { optionsSummary } from '../lib/studyOptions';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { NoteView } from '../views/NoteView';
import { PdfView } from '../views/PdfViewLazy';
import { resolveWiki, sourceAnchor } from '../components/WindowManager';
import { deleteDeck, isCardFile, timeAgo } from '../lib/actions';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { openCardExport } from '../components/CardExport';
import { pendingImport } from '../components/Workshop';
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

function SessionView({ session, onClose }: { session: Session; onClose: () => void }) {
  const { data } = useStore();
  const nav = useNav();
  const [side, setSide] = useState<{
    itemId: string;
    anchor?: string;
    nonce: number;
  } | null>(null);
  const onSource = (s: CardSource) => s.itemId && setSide({ itemId: s.itemId, anchor: sourceAnchor(s), nonce: Date.now() });
  const onWiki = (t: string, from?: string) => {
    const r = resolveWiki(data, t, from);
    if (r) setSide({ itemId: r.itemId, anchor: r.anchor, nonce: Date.now() });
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
  return (
    <div className={`page practise session ${sideItem ? 'with-side' : ''}`}>
      <div className="session-main">
        {session.kind === 'review' ? (
          <Review key={session.deckId} deckId={session.deckId} onStep={column ? setStep : undefined} onSource={onSource} onWiki={onWiki} onClose={close} />
        ) : (
          <Quiz key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={close} />
        )}
      </div>
      {sideItem && (
        <aside className={`session-side ${side ? '' : 'auto'}`}>
          <div className="side-head">
            <span>
              <Icon name="link" size={14} /> {sideItem.title}
            </span>
            <button className="btn small" onClick={() => nav.openItem(sideItem.id, shown!.anchor)}>
              Open in Library
            </button>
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
      {column && !sideItem && step?.card && (
        <aside className="session-next">
          <h2>{step.next.length ? 'Up next' : 'Last card'}</h2>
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
const startDrag = (e: DragEvent, d: Drag) => {
  e.dataTransfer.setData(DRAG_MIME, JSON.stringify(d));
  e.dataTransfer.effectAllowed = 'move';
};

const groupInactive = groupAllInactive;
const dragDeckIds = (d: Dataset, dr: Drag) => (dr.kind === 'deck' ? [dr.id] : decksInGroup(d, dr.id).map((k) => k.id));

/** true for a moment after `deps` change: the cards of a newly opened level fade in */
function useEntering(deps: unknown[]) {
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    setEntering(true);
    const t = window.setTimeout(() => setEntering(false), 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return entering;
}

function FlashcardsHome({ start }: { start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const ui = data.settings.ui;
  const setUiNow = (k: string, v: string) =>
    update((d) => ({
      ...d,
      settings: { ...d.settings, ui: { ...d.settings.ui, [k]: v } },
    }));
  const openId = ui['cards.group'] && data.deckGroups.some((g) => g.id === ui['cards.group']) ? ui['cards.group'] : '';
  const open = (id: string) => setUiNow('cards.group', id);
  const crumbs = groupPath(data, openId || null);
  const current = crumbs[crumbs.length - 1];
  const [picking, setPicking] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** card files (also Anki packages) go to the Workshop's import, where the card layout and the target are chosen */
  const importFiles = (files: File[]) => {
    const f = files.find((x) => isCardFile(x.name) || /\.(txt|md|markdown)$/i.test(x.name));
    if (!f) return toast('That isn’t a card file (.apkg, .cards.md, .csv, .txt)');
    pendingImport.files = [f];
    nav.openWorkshop({ panel: 'import' });
  };
  // the Inactive section browses its own supersets (lib/supersets.ts inactiveView), apart from the one open above
  const inCrumbs = inactiveCrumbs(data, ui['cards.inactiveGroup'] ?? '');
  const inOpenId = inCrumbs.length ? inCrumbs[inCrumbs.length - 1].id : '';
  const openInactive = (id: string) => setUiNow('cards.inactiveGroup', id);
  // cards fade in one after another only right after opening a level (not when one moves between sections)
  const entering = useEntering([openId, picking]);
  const enteringIn = useEntering([inOpenId, picking]);
  const picked = pickedDeckIds(data);
  const pickedSet = new Set(picked);
  const setPicked = (ids: string[]) => setUiNow(PICK_KEY, JSON.stringify([...new Set(ids)]));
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
  const activeGroups = groups.filter((g) => !groupInactive(data, g.id));
  const active = sets.filter((k) => !k.inactive);
  const inView = inactiveView(data, inOpenId);

  /** drop on a superset (card or breadcrumb) = move it there */
  const dropInto = (target: string | null) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropOn(null);
    const dr = readDrag(e);
    if (!dr) return;
    if (dr.kind === 'deck') transition(() => update((d) => moveDeck(d, dr.id, target)));
    else if (dr.id !== target && !wouldLoop(data, dr.id, target)) transition(() => update((d) => moveGroup(d, dr.id, target)));
  };
  /** drop on the Active / Inactive section = switch it (a superset switches every set inside it) */
  const dropState = (activeNow: boolean) => (e: DragEvent) => {
    e.preventDefault();
    setDropOn(null);
    const dr = readDrag(e);
    if (dr) transition(() => update((d) => setActive(d, dragDeckIds(d, dr), activeNow)));
  };
  const dropProps = (key: string, onDrop: (e: DragEvent) => void) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropOn(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn((cur) => (cur === key ? null : cur));
    },
    onDrop,
  });
  const groupDrop = (id: string | null) => dropProps(id ?? 'root', dropInto(id));

  const addGroup = () => {
    const g = newGroup(data, 'New superset', openId || null);
    transition(() =>
      update((d) => ({
        ...d,
        deckGroups: [...d.deckGroups, g],
        settings: {
          ...d.settings,
          ui: { ...d.settings.ui, 'cards.group': g.id },
        },
      })),
    );
  };
  const toggleActive = (ids: string[], on: boolean) => transition(() => update((d) => setActive(d, ids, on)));

  const groupCard = (g: DeckGroup, i: number) => (
    <GroupCard
      key={g.id}
      i={i}
      group={g}
      picking={picking}
      picked={decksInGroup(data, g.id).map((k) => k.id)}
      pickedSet={pickedSet}
      onPick={togglePick}
      onOpen={() => open(g.id)}
      onStudy={() => start({ kind: 'review', deckId: `g:${g.id}` })}
      onToggle={(on) =>
        toggleActive(
          decksInGroup(data, g.id).map((k) => k.id),
          on,
        )
      }
      drop={dropOn === g.id}
      dropProps={groupDrop(g.id)}
      onMenu={(e) => groupMenu(e, g)}
    />
  );
  /** a superset in the Inactive section: opens there; a partial one holds only its inactive sets */
  const inactiveGroupCard = (e: InactiveGroup, i: number) => (
    <GroupCard
      key={e.group.id}
      i={i}
      group={e.group}
      inactiveEntry={e}
      where={inOpenId ? '' : pathLabel(data, e.group.parentId)}
      picking={picking}
      picked={e.sets.map((k) => k.id)}
      pickedSet={pickedSet}
      onPick={togglePick}
      onOpen={() => openInactive(e.group.id)}
      onStudy={e.partial ? undefined : () => start({ kind: 'review', deckId: `g:${e.group.id}` })}
      onToggle={(on) =>
        toggleActive(
          e.sets.map((k) => k.id),
          on,
        )
      }
      drop={dropOn === `in:${e.group.id}`}
      dropProps={dropProps(`in:${e.group.id}`, dropInto(e.group.id))}
      onMenu={(ev) => groupMenu(ev, e.group, true)}
    />
  );
  const deckCard = (k: Deck, i: number) => (
    <DeckCard
      key={k.id}
      i={i}
      deck={k}
      picking={picking}
      picked={pickedSet.has(k.id)}
      onPick={() => togglePick([k.id])}
      start={start}
      onToggle={(on) => toggleActive([k.id], on)}
      onMenu={(e) => deckMenu(e, k)}
    />
  );
  const empty = !data.decks.length && !data.deckGroups.length;

  /** right-click menus: the sets area (the header's actions), a set, a superset */
  const showMenu = (e: React.MouseEvent, items: (MenuItem | false | undefined)[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items: items.filter((m): m is MenuItem => !!m) });
  };
  const pageMenu = (e: React.MouseEvent) =>
    showMenu(e, [
      totalDue > 0 && { label: picked.length ? `Review selected · ${totalDue} due` : `Review all · ${totalDue} due`, icon: 'play', run: () => start({ kind: 'review', deckId: scopeAll }) },
      { label: picking ? 'Done selecting' : 'Select sets…', icon: 'check', run: () => transition(() => setPicking(!picking)) },
      picked.length > 0 && { label: 'Clear selection', icon: 'x', run: () => setPicked([]) },
      { label: 'New superset', icon: 'folderPlus', run: addGroup },
      { label: 'New set…', icon: 'plus', run: () => nav.openWorkshop({ panel: 'new' }) },
      { label: 'Import…', icon: 'upload', run: () => fileInput.current?.click() },
      data.decks.length > 0 && { label: 'Export…', icon: 'download', run: () => openCardExport(current ? decksInGroup(data, current.id).map((k) => k.id) : undefined) },
      { label: 'Flashcard Workshop', icon: 'wand', run: () => nav.openWorkshop({ panel: 'sets' }) },
      { label: 'Review options…', icon: 'sliders', run: () => openStudyOptions(current ? `g:${current.id}` : 'root') },
    ]);
  const deckMenu = (e: React.MouseEvent, k: Deck) => {
    const due = deckStats(data, k).due;
    showMenu(e, [
      due > 0 && { label: `Review · ${due} due`, icon: 'play', run: () => start({ kind: 'review', deckId: k.id }) },
      { label: 'Edit in the Workshop', icon: 'edit', run: () => nav.openWorkshop({ panel: 'sets', deckId: k.id }) },
      { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('review', k.id, { where: 'right' }) },
      { label: 'Review options…', icon: 'sliders', run: () => openStudyOptions(k.id) },
      { label: k.inactive ? 'Make active' : 'Make inactive', icon: 'eye', run: () => toggleActive([k.id], !!k.inactive) },
      { label: pickedSet.has(k.id) ? 'Remove from selection' : 'Add to selection', icon: 'check', run: () => togglePick([k.id]) },
      { label: 'Export…', icon: 'download', run: () => openCardExport([k.id]) },
      {
        label: 'Delete',
        icon: 'trash',
        danger: true,
        run: () =>
          void confirmDialog({ title: `Delete “${k.title}”?`, body: 'The set and its cards go to the Bin for 14 days.', ok: 'Delete', danger: true }).then((ok) => ok && deleteDeck(update, k.id, k.title)),
      },
    ]);
  };
  const groupMenu = (e: React.MouseEvent, g: DeckGroup, inactiveSide = false) => {
    const inside = decksInGroup(data, g.id).map((k) => k.id);
    const s = groupStats(data, g.id);
    const off = groupInactive(data, g.id);
    showMenu(e, [
      { label: 'Open', icon: 'folder', run: () => (inactiveSide ? openInactive(g.id) : open(g.id)) },
      s.due > 0 && { label: `Study all · ${s.due} due`, icon: 'play', run: () => start({ kind: 'review', deckId: `g:${g.id}` }) },
      { label: 'Review options…', icon: 'sliders', run: () => openStudyOptions(`g:${g.id}`) },
      inside.length > 0 && { label: off ? 'Make active' : 'Make inactive', icon: 'eye', run: () => toggleActive(inside, off) },
      inside.length > 0 && { label: inside.every((id) => pickedSet.has(id)) ? 'Remove from selection' : 'Add to selection', icon: 'check', run: () => togglePick(inside) },
      { label: 'New superset inside', icon: 'folderPlus', run: () => transition(() => update((d) => ({ ...d, deckGroups: [...d.deckGroups, newGroup(d, 'New superset', g.id)] }))) },
      inside.length > 0 && { label: 'Export…', icon: 'download', run: () => openCardExport(inside) },
      {
        label: 'Remove superset',
        icon: 'trash',
        danger: true,
        run: () =>
          void confirmDialog({ title: `Remove the superset “${g.title}”?`, body: 'Its sets stay and move up one level.', ok: 'Remove', danger: true }).then((ok) => {
            if (!ok) return;
            update((d) => removeGroup(d, g.id));
            if (openId === g.id) open(g.parentId ?? '');
          }),
      },
    ]);
  };

  return (
    <div
      className="page practise flashcards"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".apkg,.colpkg,.md,.markdown,.txt,.csv,.tsv"
        onChange={(e) => {
          if (e.target.files?.length) importFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <header className="page-head">
        <div>
          <p className="eyebrow">SPACED REPETITION</p>
          <h1 className="fc-crumbs">
            <button className={`fc-crumb ${dropOn === 'root' ? 'drop' : ''}`} onClick={() => open('')} {...groupDrop(null)}>
              Flashcards
            </button>
            {crumbs.map((g) => (
              <span key={g.id} className="fc-crumb-wrap">
                <Icon name="chevronRight" size={18} />
                <button className={`fc-crumb ${dropOn === g.id ? 'drop' : ''}`} onClick={() => open(g.id)} {...groupDrop(g.id)}>
                  {g.title}
                </button>
              </span>
            ))}
          </h1>
        </div>
        <div className="cv-row">
          <button className="btn primary big" disabled={!totalDue} onClick={() => start({ kind: 'review', deckId: scopeAll })}>
            <Icon name="play" size={15} />{' '}
            {totalDue
              ? `${picked.length ? `Review selected (${picked.length})` : 'Review all'} · ${totalDue} due · ~${reviewMinutes(totalDue)} min`
              : picked.length
                ? 'Selection caught up'
                : 'All caught up'}
          </button>
          <button
            className={`btn ${picking ? 'on' : ''}`}
            onClick={() => transition(() => setPicking(!picking))}
            title="Pick the sets “Review all” should study"
          >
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
          <button className="btn" onClick={() => openStudyOptions('root')} title="New cards per day, order, card types, timing — for all sets">
            <Icon name="sliders" size={15} /> Review options
          </button>
          <button className="btn" onClick={() => fileInput.current?.click()} title="Import an Anki deck (.apkg), Card Markdown, CSV or an Anki text export — or drop the file here">
            <Icon name="upload" size={15} /> Import
          </button>
          <button
            className="btn"
            disabled={!data.decks.length}
            onClick={() => openCardExport(current ? decksInGroup(data, current.id).map((k) => k.id) : undefined)}
            title="Export sets as an Anki deck (.apkg), Card Markdown or CSV"
          >
            <Icon name="download" size={15} /> Export
          </button>
        </div>
      </header>
      <div className="page-body" onContextMenu={pageMenu}>
        <div className={entering ? 'entering' : ''} key={`a:${openId}`}>
        {picking && (
          <p className="fc-pick-hint fc-in">
            <Icon name="check" size={14} /> Click sets or supersets to add them to the selection. “Review all” then studies only the selected sets.
          </p>
        )}
        {picking && <PickSearch pickedSet={pickedSet} onPick={togglePick} />}
        {current && <GroupBar group={current} start={start} onRemoved={() => open(current.parentId ?? '')} />}
        {empty ? (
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
            <section className={`fc-section fc-zone ${dropOn === 'active' ? 'drop' : ''}`} {...dropProps('active', dropState(true))}>
              <div className="fc-sec-head">
                <p className="eyebrow">ACTIVE</p>
                <button className="btn ghost small" onClick={addGroup}>
                  <Icon name="folderPlus" size={14} /> New superset
                </button>
              </div>
              {picking ? (
                <div className="fc-trees">
                  {activeGroups.map((g, i) => (
                    <GroupTree key={g.id} group={g} depth={0} i={i} pickedSet={pickedSet} onPick={togglePick} />
                  ))}
                  {active.length > 0 && <div className="deck-grid">{active.map(deckCard)}</div>}
                </div>
              ) : activeGroups.length + active.length ? (
                <div className="deck-grid">
                  {activeGroups.map(groupCard)}
                  {active.map((k, i) => deckCard(k, i + activeGroups.length))}
                </div>
              ) : (
                <p className="muted small fc-empty-line">
                  {current ? `Nothing active in “${current.title}”.` : 'No active sets.'} Drag sets or supersets here to study them again.
                </p>
              )}
              {!picking && !activeGroups.length && active.length > 0 && !current && (
                <p className="muted small fc-empty-line fc-tip">Tip: group sets into supersets with New superset, then drag sets onto them.</p>
              )}
            </section>
          </>
        )}
        </div>
        {!empty && (
          <section
            key={`i:${inOpenId}`}
            className={`fc-section fc-zone inactive ${dropOn === 'inactive' ? 'drop' : ''} ${enteringIn ? 'entering' : ''}`}
            {...dropProps('inactive', dropState(false))}
          >
            <p className="eyebrow fc-in-crumbs">
              <button className="fc-crumb" onClick={() => openInactive('')} disabled={!inCrumbs.length}>
                INACTIVE
              </button>
              {inCrumbs.map((g) => (
                <span key={g.id} className="fc-crumb-wrap">
                  <Icon name="chevronRight" size={12} />
                  <button
                    className={`fc-crumb ${dropOn === `in:${g.id}` ? 'drop' : ''}`}
                    onClick={() => openInactive(g.id)}
                    {...dropProps(`in:${g.id}`, dropInto(g.id))}
                  >
                    {g.title}
                  </button>
                </span>
              ))}
              {!inCrumbs.length && <span> · NOT IN “REVIEW ALL”</span>}
            </p>
            {inView.groups.length + inView.decks.length ? (
              <div className="deck-grid">
                {inView.groups.map(inactiveGroupCard)}
                {inView.decks.map((k, i) => deckCard(k, i + inView.groups.length))}
              </div>
            ) : (
              <p className="muted small fc-empty-line fc-dropline">Drag a set or superset here to pause it.</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/** Select mode: a superset opened up to its full depth (active sets only), every level pickable */
/** select mode: find any set or superset by name (also inactive ones and ones in other supersets) and pick it */
function PickSearch({ pickedSet, onPick }: { pickedSet: Set<string>; onPick: (ids: string[]) => void }) {
  const { data } = useStore();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const hits = !needle
    ? []
    : [
        ...data.deckGroups
          .filter((g) => g.title.toLowerCase().includes(needle))
          .map((g) => ({ kind: 'group' as const, id: g.id, title: g.title, where: pathLabel(data, g.parentId), ids: decksInGroup(data, g.id).map((k) => k.id) })),
        ...data.decks
          .filter((k) => k.title.toLowerCase().includes(needle))
          .map((k) => ({ kind: 'deck' as const, id: k.id, title: k.title, where: pathLabel(data, k.groupId), ids: [k.id], inactive: k.inactive })),
      ]
        .sort((a, b) => Number(!a.title.toLowerCase().startsWith(needle)) - Number(!b.title.toLowerCase().startsWith(needle)) || a.title.localeCompare(b.title))
        .slice(0, 12);
  return (
    <div className="fc-pick-search fc-in">
      <label className="search-field">
        <Icon name="search" size={14} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find sets to select" onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
      </label>
      {needle && (
        <div className="fc-pick-results">
          {!hits.length && <p className="muted small" style={{ padding: '6px 10px' }}>No set or superset matches “{q.trim()}”.</p>}
          {hits.map((h) => {
            const on = h.ids.length > 0 && h.ids.every((id) => pickedSet.has(id));
            return (
              <button key={h.kind + h.id} className={`fc-pick-res ${on ? 'on' : ''}`} disabled={!h.ids.length} onClick={() => onPick(h.ids)}>
                <span className="pick-box">{on ? '✓' : ''}</span>
                <Icon name={h.kind === 'group' ? 'folder' : 'cards'} size={15} />
                <span>
                  <b>{h.title}</b>
                  <span className="muted small">
                    {[h.where || 'Flashcards', h.kind === 'group' ? `${h.ids.length} sets` : '', 'inactive' in h && h.inactive ? 'inactive' : ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function GroupTree({
  group,
  depth,
  i,
  pickedSet,
  onPick,
}: {
  group: DeckGroup;
  depth: number;
  i: number;
  pickedSet: Set<string>;
  onPick: (ids: string[]) => void;
}) {
  const { data } = useStore();
  const all = decksInGroup(data, group.id).filter((k) => !k.inactive);
  const on = all.length > 0 && all.every((k) => pickedSet.has(k.id));
  const some = !on && all.some((k) => pickedSet.has(k.id));
  const subs = data.deckGroups.filter((g) => g.parentId === group.id && !groupInactive(data, g.id)).sort((a, b) => a.title.localeCompare(b.title));
  const decks = data.decks.filter((k) => k.groupId === group.id && !k.inactive);
  if (!all.length && !subs.length) return null;
  return (
    <div
      className={`fc-tree ${on ? 'picked' : some ? 'some' : ''}`}
      style={{
        ['--deck' as string]: group.color,
        ['--i' as string]: i,
        ['--depth' as string]: depth,
      }}
    >
      <button className="fc-tree-head" onClick={() => onPick(all.map((k) => k.id))}>
        <span className="pick-box">{on ? '✓' : some ? '–' : ''}</span>
        <span className="deck-stripe" />
        <b>{group.title}</b>
        <span className="muted small">
          {all.length} active set{all.length === 1 ? '' : 's'}
        </span>
      </button>
      <div className="fc-tree-body">
        {decks.length > 0 && (
          <div className="fc-tree-sets">
            {decks.map((k, j) => {
              const s = deckStats(data, k);
              const p = pickedSet.has(k.id);
              return (
                <button
                  key={k.id}
                  className={`fc-mini ${p ? 'picked' : ''}`}
                  style={{
                    ['--deck' as string]: k.color,
                    ['--i' as string]: j,
                    viewTransitionName: `fcd-${k.id}`,
                  }}
                  onClick={() => onPick([k.id])}
                >
                  <span className="pick-box">{p ? '✓' : ''}</span>
                  <span>
                    <b>{k.title}</b>
                    <span className="muted small">
                      {s.due} due · {s.total} cards
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {subs.map((g, j) => (
          <GroupTree key={g.id} group={g} depth={depth + 1} i={j} pickedSet={pickedSet} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

function GroupBar({ group, start, onRemoved }: { group: DeckGroup; start: (s: Session) => void; onRemoved: () => void }) {
  const { data, update } = useStore();
  const s = groupStats(data, group.id);
  const setGroup = (patch: Partial<DeckGroup>) =>
    update((d) => ({
      ...d,
      deckGroups: d.deckGroups.map((g) => (g.id === group.id ? { ...g, ...patch, updatedAt: Date.now() } : g)),
    }));
  const decks = decksInGroup(data, group.id);
  return (
    <div
      className="fc-groupbar"
      style={{
        ['--deck' as string]: group.color,
      }}
    >
      <span className="deck-stripe" />
      <input className="fc-group-title" value={group.title} onChange={(e) => setGroup({ title: e.target.value })} aria-label="Superset name" />
      <span className="muted">
        {s.sets} sets · {s.total} cards · {s.mature} learned
        {optionsSummary(data, `g:${group.id}`) && <span className="fc-opts"> · {optionsSummary(data, `g:${group.id}`)}</span>}
      </span>
      <span className="de-colors">
        {DECK_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${group.color === c ? 'on' : ''}`}
            style={{ background: c }}
            aria-label={`Colour ${c}`}
            onClick={() => setGroup({ color: c })}
          />
        ))}
      </span>
      <span className="fc-groupbar-acts">
        {decks.length > 0 && (
          <ActiveToggle
            active={!groupInactive(data, group.id)}
            onToggle={(on) =>
              transition(() =>
                update((d) =>
                  setActive(
                    d,
                    decks.map((k) => k.id),
                    on,
                  ),
                ),
              )
            }
            what="superset"
          />
        )}
        <button className="icon-btn" title="Review options for everything in this superset" aria-label="Review options" onClick={() => openStudyOptions(`g:${group.id}`)}>
          <Icon name="sliders" size={15} />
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
        <button className="btn primary" disabled={!s.due || !decks.length} onClick={() => start({ kind: 'review', deckId: `g:${group.id}` })}>
          <Icon name="play" size={14} /> Study all · {s.due} due
        </button>
      </span>
    </div>
  );
}

/** ⚙ review options of a set or superset; tinted when it sets options of its own */
function OptionsButton({ owner, what }: { owner: string; what: string }) {
  const { data } = useStore();
  const summary = optionsSummary(data, owner);
  return (
    <button
      className={`icon-btn so-btn ${summary ? 'has' : ''}`}
      title={summary ? `Review options of this ${what}: ${summary}` : `Review options of this ${what}`}
      aria-label="Review options"
      onClick={(e) => {
        e.stopPropagation();
        openStudyOptions(owner);
      }}
    >
      <Icon name="sliders" size={15} />
    </button>
  );
}

/** the eye that gets crossed out: hovering draws the line in (top right → bottom left) or wipes it away */
function ActiveToggle({ active, onToggle, what }: { active: boolean; onToggle: (on: boolean) => void; what: string }) {
  return (
    <button
      className={`icon-btn eye-toggle ${active ? 'is-on' : 'is-off'}`}
      title={active ? `Make inactive (leave the ${what} out of Review all)` : `Make active (back into Review all)`}
      aria-label={active ? 'Make inactive' : 'Make active'}
      aria-pressed={!active}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!active);
      }}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
        <path className="eye-slash" d="M20.5 3.5 3.5 20.5" pathLength={1} />
      </svg>
    </button>
  );
}

function GroupCard({
  group,
  inactiveEntry,
  where,
  i,
  picking,
  picked,
  pickedSet,
  onPick,
  onOpen,
  onStudy,
  onToggle,
  drop,
  dropProps,
  onMenu,
}: {
  group: DeckGroup;
  /** shown in the Inactive section (a partial one counts only its inactive sets) */
  inactiveEntry?: InactiveGroup;
  /** the superset's place, when it is shown away from it */
  where?: string;
  i: number;
  picking: boolean;
  picked: string[];
  pickedSet: Set<string>;
  onPick: (ids: string[]) => void;
  onOpen: () => void;
  onStudy?: () => void;
  onToggle: (on: boolean) => void;
  drop: boolean;
  dropProps: object;
  onMenu?: (e: React.MouseEvent) => void;
}) {
  const { data } = useStore();
  const partial = !!inactiveEntry?.partial;
  const s = partial ? setsStats(data, inactiveEntry!.sets) : groupStats(data, group.id);
  const subs = partial ? 0 : data.deckGroups.filter((g) => g.parentId === group.id).length;
  const on = picked.length > 0 && picked.every((id) => pickedSet.has(id));
  const some = !on && picked.some((id) => pickedSet.has(id));
  const inactive = partial || groupInactive(data, group.id);
  return (
    <div
      className={`deck-card group-card fc-in ${drop ? 'drop' : ''} ${picking ? 'picking' : ''} ${on ? 'picked' : some ? 'some' : ''}`}
      style={{
        ['--deck' as string]: group.color,
        ['--i' as string]: i,
        // a partial superset shows in both sections, so its inactive card gets a name of its own
        viewTransitionName: `${partial ? 'fcgi' : 'fcg'}-${group.id}`,
      }}
      draggable={!picking}
      onDragStart={(e) => startDrag(e, { kind: 'group', id: group.id })}
      onContextMenu={onMenu}
      {...dropProps}
    >
      <button className="deck-main" onClick={() => (picking ? onPick(picked) : onOpen())}>
        {picking && <span className="pick-box">{on ? '✓' : some ? '–' : ''}</span>}
        <span className="deck-stripe" />
        <b>
          <Icon name="folder" size={16} /> {group.title}
        </b>
        {where && <span className="muted small fc-where">in {where}</span>}
        <span className="muted">
          {partial ? 'inactive here · ' : ''}
          {subs ? `${subs} superset${subs === 1 ? '' : 's'} · ` : ''}
          {s.sets} set{s.sets === 1 ? '' : 's'} · {s.total} cards · {s.due} due
        </span>
        <span className="deck-progress">
          <span style={{ width: `${s.total ? (s.mature / s.total) * 100 : 0}%` }} />
        </span>
      </button>
      <div className="deck-actions">
        {onStudy && (
          <button className="btn small primary" disabled={!s.due} onClick={onStudy}>
            Study all
          </button>
        )}
        <span className="deck-tools">
          {s.sets > 0 && <ActiveToggle active={!inactive} onToggle={onToggle} what="superset" />}
          <OptionsButton owner={`g:${group.id}`} what="superset" />
          <button className="icon-btn" title="Open" aria-label="Open superset" onClick={onOpen}>
            <Icon name="chevronRight" size={16} />
          </button>
        </span>
      </div>
    </div>
  );
}

/** groupStats for a hand-picked list of sets (the inactive sets of a partial superset) */
function setsStats(d: Dataset, decks: Deck[]) {
  const all = decks.map((k) => deckStats(d, k));
  return {
    sets: decks.length,
    total: all.reduce((n, x) => n + x.total, 0),
    due: all.reduce((n, x) => n + x.due, 0),
    mature: all.reduce((n, x) => n + x.mature, 0),
  };
}

function DeckCard({
  deck,
  i,
  picking,
  picked,
  onPick,
  start,
  onToggle,
  onMenu,
}: {
  deck: Deck;
  i: number;
  picking: boolean;
  picked: boolean;
  onPick: () => void;
  start: (s: Session) => void;
  onToggle: (on: boolean) => void;
  onMenu?: (e: React.MouseEvent) => void;
}) {
  const { data } = useStore();
  const nav = useNav();
  const s = deckStats(data, deck);
  return (
    <div
      className={`deck-card fc-in ${picking ? 'picking' : ''} ${picked ? 'picked' : ''} ${deck.inactive ? 'is-inactive' : ''}`}
      style={{
        ['--deck' as string]: deck.color,
        ['--i' as string]: i,
        viewTransitionName: `fcd-${deck.id}`,
      }}
      draggable={!picking}
      onDragStart={(e) => startDrag(e, { kind: 'deck', id: deck.id })}
      onContextMenu={onMenu}
    >
      <button
        className="deck-main"
        onClick={() => (picking ? onPick() : s.due ? start({ kind: 'review', deckId: deck.id }) : nav.openWorkshop({ panel: 'sets', deckId: deck.id }))}
      >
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
          <ActiveToggle active={!deck.inactive} onToggle={onToggle} what="set" />
          <OptionsButton owner={deck.id} what="set" />
          <button
            className="icon-btn"
            title="Open beside your notes in the Library"
            aria-label="Open beside notes"
            onClick={() => nav.openTab('review', deck.id, { where: 'right' })}
          >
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

  // topics = Library folders, browsed like flashcard supersets (ui 'quiz.folder' = the open one)
  const validFolder = (z: { folderId: string | null }) => (z.folderId && data.folders.some((f) => f.id === z.folderId) ? z.folderId : null);
  const topicId = data.settings.ui['quiz.folder'] && data.folders.some((f) => f.id === data.settings.ui['quiz.folder']) ? data.settings.ui['quiz.folder'] : null;
  const openTopic = (id: string | null) =>
    transition(() => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, 'quiz.folder': id ?? '' } } })));
  const topicPath = folderPath(data, topicId);
  const under = (fid: string | null, top: string) => folderPath(data, fid).some((f) => f.id === top);
  const topics = data.folders
    .filter((f) => f.space !== 'pages' && f.parentId === topicId)
    .map((f) => {
      const qs = data.quizSets.filter((z) => under(validFolder(z), f.id));
      return { f, qs, jobs: jobs.filter((j) => under(j.folderId, f.id)), due: qs.filter((z) => quizDue(data, z) <= now).length };
    })
    .filter((t) => t.qs.length || t.jobs.length)
    .sort((a, b) => a.f.name.localeCompare(b.f.name));
  const here = data.quizSets.filter((z) => validFolder(z) === topicId).sort((a, b) => b.createdAt - a.createdAt);
  const hereJobs = jobs.filter((j) => (j.folderId && data.folders.some((f) => f.id === j.folderId) ? j.folderId : null) === topicId);
  const [retake, setRetake] = useState<{ title: string; deckId: string } | null>(null);

  const remove = (z: QuizSet) => {
    if (!window.confirm(`Delete the quiz “${z.title}”? Its results are deleted too.`)) return;
    update((d) => ({
      ...d,
      quizSets: d.quizSets.filter((x) => x.id !== z.id),
      quizzes: d.quizzes.filter((q) => q.quizId !== z.id),
    }));
  };
  const results = data.quizzes
    .filter((q) => q.answered >= q.total && q.total > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, 6);
  const resultTitle = (q: (typeof results)[number]) =>
    q.quizId
      ? (data.quizSets.find((z) => z.id === q.quizId)?.title ?? 'Deleted quiz')
      : `${data.decks.find((d) => d.id === q.deckId)?.title ?? 'Deleted set'} · from cards`;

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
            {z.questions.length} questions ·{' '}
            {openA
              ? `${openA.answered} of ${openA.total} answered`
              : last
                ? `last ${Math.round((last.correct / last.total) * 100)}% · ${timeAgo(last.at)}`
                : 'not taken yet'}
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
            <button
              className="icon-btn"
              title="Open beside your notes in the Library"
              aria-label="Open beside notes"
              onClick={() => nav.openTab('quiz', `qz:${z.id}`, { where: 'right' })}
            >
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
            <section className="fc-section qz-topics" key={topicId ?? 'root'}>
              <div className="fc-sec-head">
                <p className="qz-crumbs">
                  <button className="eyebrow" onClick={() => openTopic(null)}>
                    ALL QUIZZES
                  </button>
                  {topicPath.map((f) => (
                    <span key={f.id}>
                      <Icon name="chevronRight" size={13} />
                      <button onClick={() => openTopic(f.id)}>{f.name}</button>
                    </span>
                  ))}
                </p>
              </div>
              {topics.length > 0 && (
                <div className="deck-grid qz-topic-grid">
                  {topics.map((t, i) => (
                    <button
                      key={t.f.id}
                      className="deck-card group-card qz-topic fc-in"
                      style={{ ['--deck' as string]: t.f.color, ['--i' as string]: i, viewTransitionName: `qzt-${t.f.id}` }}
                      onClick={() => openTopic(t.f.id)}
                    >
                      <span className="deck-main">
                        <span className="deck-stripe" />
                        <b>
                          <Icon name="folder" size={16} /> {t.f.name}
                        </b>
                        <span className="muted">
                          {t.qs.length} quiz{t.qs.length === 1 ? '' : 'zes'}
                          {t.due ? ` · ${t.due} due` : ''}
                          {t.jobs.length ? ' · Claude is writing one' : ''}
                        </span>
                        <span className="qz-topic-titles">
                          {t.qs.slice(0, 3).map((z) => (
                            <span key={z.id}>{z.title}</span>
                          ))}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {here.length + hereJobs.length > 0 ? (
                <div className="deck-grid">
                  {hereJobs.map(jobCard)}
                  {here.map((z) => card(z))}
                </div>
              ) : (
                !topics.length && <p className="muted small fc-empty-line">No quizzes here yet.</p>
              )}
            </section>
          </>
        )}
        {results.length > 0 && (
          <section className="results">
            <p className="eyebrow">RECENT RESULTS</p>
            {results.map((q) => {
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
        <p className="muted small">Pick documents or folders from your Library. Claude reads them and writes the questions; the quiz is filed under their folder.</p>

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

        <div className={`cq-drop ${over ? 'over' : ''} ${context.length ? 'has' : ''}`}>
          <div className="cq-drop-hint">
            <Icon name="upload" size={16} />
            <span>
              <b>Context (optional)</b>
              <span className="muted small">
                Drop example questions, screenshots, PDFs or text here — then say below what to do with them, e.g. “make the questions like the ones in the image”.{' '}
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
            <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. make the questions similar to the attached exam, focus on proofs, only chapter 3" />
          </label>
        </div>
        {DEMO ? (
          <p className="cq-warn">Browser preview: Claude isn’t connected here, so you get a sample quiz. On your Mac, Claude writes it from the documents.</p>
        ) : (
          status && !status.available && <p className="cq-warn">{status.reason}</p>
        )}
        <div className="modal-acts">
          <span className="muted small cq-count">
            {chosen.length ? `${chosen.length} document${chosen.length === 1 ? '' : 's'}` : ''}
            {chosen.length && context.length ? ' · ' : ''}
            {context.length ? `${context.length} context file${context.length === 1 ? '' : 's'}` : ''}
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready || !(DEMO || status?.available)} onClick={go}>
            <Icon name="sparkle" size={14} /> Create with Claude
          </button>
        </div>
        {over && <div className="cq-dropveil">Drop to add as context</div>}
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
