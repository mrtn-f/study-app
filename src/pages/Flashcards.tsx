/*
 * The Flashcards start page: every set is a pile of cards. On top the sets that are due (a click reviews one), then
 * Active and Inactive, each two rows or, with the knob, a two-row box that scrolls (the shelf of the Notes screen,
 * components/notes/Shelf.tsx). All folders (supersets, lib/supersets.ts) lie open: the sets follow each other folder by
 * folder and the first of each carries the folder's path. To get somewhere fast:
 *   - the folder bar: the way to the open folder and the folders inside it (ui 'cards.group' narrows the page to one)
 *   - its tree button: every folder at once, any depth in one click
 *   - the search: narrows the piles while typing (also "/"), ↵ opens the first
 * Folder names, the bar and the tree take dropped sets and folders; dropping on Active / Inactive switches them.
 * A pile opens with its cards laid out (DeckEditor in components/Workshop.tsx), its play button starts the review.
 * "Select" picks sets and whole folders for "Review" (ui 'cards.pick'). Stats: components/CardStats.tsx.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import type { Dataset, Deck, DeckGroup } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { groupStats, queueFor, reviewMinutes } from '../lib/derived';
import {
  decksInGroup,
  groupAllInactive,
  groupPath,
  moveDeck,
  moveGroup,
  newGroup,
  pathLabel,
  pickedDeckIds,
  PICK_KEY,
  pileRuns,
  removeGroup,
  setActive,
  wouldLoop,
  type PileRun,
} from '../lib/supersets';
import type { Session } from '../lib/oneSidebar';
import { DECK_COLORS } from '../lib/palette';
import { transition } from '../lib/transition';
import { cardFace } from '../lib/cardFormat';
import { deleteDeck, isCardFile } from '../lib/actions';
import { Md } from '../components/CardView';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { confirmDialog } from '../components/Confirm';
import { ContextMenu, Popover, type MenuItem } from '../components/FolderPicker';
import { openCardExport } from '../components/CardExport';
import { openStudyOptions } from '../components/StudyOptions';
import { CardStats } from '../components/CardStats';
import { ShelfBox, ShelfKnob, useShelf } from '../components/notes/Shelf';
import { editCardIn, newSetIn, pendingImport } from '../components/Workshop';
import '../styles/piles.css';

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

/** ⌘K "Flashcard stats": the page opens on them */
export const pendingStats = { v: false };
export const openCardStats = () => {
  pendingStats.v = true;
  window.dispatchEvent(new Event('mystudy-card-stats'));
};
const coarse = () => window.matchMedia('(hover: none)').matches;

/** a drop target: a folder (null = top level, undefined = keeps its folder) and / or a section (active or not) */
type DropProps = (id: string | null | undefined, inactive?: boolean) => { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void };

export function FlashcardsHome({ start }: { start: (s: Session) => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const ui = data.settings.ui;
  const setUi = (k: string, v: string) => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [k]: v } } }));

  const openId = data.deckGroups.some((g) => g.id === ui['cards.group']) ? ui['cards.group'] : '';
  const current = data.deckGroups.find((g) => g.id === openId);
  const [q, setQ] = useState('');
  const open = (id: string) => {
    setQ('');
    setUi('cards.group', id);
  };
  const [picking, setPicking] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  // the superset whose name is being edited (it is the open one)
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [allActive, setAllActive] = useShelf('cards.active');
  const [allInactive, setAllInactive] = useShelf('cards.inactive');
  const [allDue, setAllDue] = useShelf('cards.due');
  const [stats, setStats] = useState(pendingStats.v);
  useEffect(() => {
    const show = () => {
      pendingStats.v = false;
      setStats(true);
    };
    if (pendingStats.v) show();
    window.addEventListener('mystudy-card-stats', show);
    return () => window.removeEventListener('mystudy-card-stats', show);
  }, []);

  const picked = pickedDeckIds(data);
  const pickedSet = new Set(picked);
  const setPicked = (ids: string[]) => setUi(PICK_KEY, JSON.stringify([...new Set(ids)]));
  const togglePick = (ids: string[]) => {
    const allOn = ids.length > 0 && ids.every((id) => pickedSet.has(id));
    setPicked(allOn ? picked.filter((id) => !ids.includes(id)) : [...picked, ...ids]);
  };

  // what "Review" studies: the selection, else the open folder, else every active set
  const scope = picked.length ? 'sel' : openId ? `g:${openId}` : '';
  const due = queueFor(data, scope).length;
  const active = useMemo(() => pileRuns(data, openId, false, q), [data, openId, q]);
  const inactive = useMemo(() => pileRuns(data, openId, true, q), [data, openId, q]);
  /** per set: how many are due and the card on top (the next one to review) */
  const tops = useMemo(() => {
    const first = new Map<string, { face: string; total: number }>();
    for (const c of data.cards) {
      const t = first.get(c.deckId);
      if (t) t.total++;
      else first.set(c.deckId, { face: cardFace(c), total: 1 });
    }
    return new Map(
      data.decks.map((k) => {
        const queue = queueFor(data, k.id);
        const t = first.get(k.id);
        return [k.id, { due: queue.length, total: t?.total ?? 0, face: queue[0] ? cardFace(queue[0]) : (t?.face ?? '') }];
      }),
    );
  }, [data]);
  /** the sets that are due now, the fullest first */
  const dueSets = active
    .flatMap((r) => r.decks)
    .filter((k) => tops.get(k.id)!.due > 0)
    .sort((a, b) => tops.get(b.id)!.due - tops.get(a.id)!.due);

  // more than two rows of them (one column on phones)
  const manyDue = dueSets.length > (window.matchMedia('(max-width: 760px)').matches ? 2 : 4);

  // "/" jumps into the search
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  /* ---------------------------------------------------------------- moving */
  const drop: DropProps = (id, off) => {
    const k = id === undefined ? (off ? 'inactive' : 'active') : `${id ?? 'root'}${off === undefined ? '' : off ? '-off' : '-on'}`;
    return {
      onDragOver: (e) => {
        if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropOn(k);
      },
      onDragLeave: (e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn((cur) => (cur === k ? null : cur));
      },
      onDrop: (e) => {
        const dr = readDrag(e);
        setDropOn(null);
        if (!dr) return;
        e.preventDefault();
        e.stopPropagation();
        const moves = id !== undefined && (dr.kind === 'deck' || (dr.id !== id && !wouldLoop(data, dr.id, id)));
        const ids = dr.kind === 'deck' ? [dr.id] : decksInGroup(data, dr.id).map((x) => x.id);
        transition(() =>
          update((d) => {
            const n = !moves ? d : dr.kind === 'deck' ? moveDeck(d, dr.id, id) : moveGroup(d, dr.id, id);
            return off === undefined ? n : setActive(n, ids, !off);
          }),
        );
      },
    };
  };

  /* ---------------------------------------------------------------- menus */
  const review = (deckId: string) => start({ kind: 'review', deckId });
  const addGroup = (parent: string | null) => {
    const g = newGroup(data, 'New superset', parent);
    transition(() => update((d) => ({ ...d, deckGroups: [...d.deckGroups, g] })));
    editName(g);
  };
  /** a superset opens to get its name and colour edited in the page's heading */
  const editName = (g: DeckGroup) => {
    open(g.id);
    setNaming(g.id);
  };
  const addSet = (groupId: string) => {
    newSetIn.v = groupId;
    nav.openWorkshop({ panel: 'new' });
  };
  const toggleActive = (ids: string[], on: boolean) => transition(() => update((d) => setActive(d, ids, on)));
  const show = (at: { x: number; y: number }, items: (MenuItem | false | undefined)[]) => setMenu({ ...at, items: items.filter((m): m is MenuItem => !!m) });
  const atPointer = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    return { x: e.clientX, y: e.clientY };
  };
  const under = (e: MouseEvent) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(8, r.right - 200), y: r.bottom + 6 };
  };
  const newItems: MenuItem[] = [
    { label: 'Write a set', icon: 'edit', run: () => addSet(openId) },
    { label: 'Import a file', icon: 'upload', run: () => nav.openWorkshop({ panel: 'import' }) },
    { label: 'Make cards with Claude', icon: 'sparkle', run: () => nav.openWorkshop({ panel: 'tailor' }) },
    { label: 'Superset', icon: 'folderPlus', run: () => addGroup(openId || null) },
  ];
  const moreItems: (MenuItem | false)[] = [
    { label: picking ? 'Done selecting' : 'Select sets', icon: 'check', run: () => setPicking(!picking) },
    picked.length > 0 && { label: 'Clear the selection', icon: 'x', run: () => setPicked([]) },
    { label: 'Review options', icon: 'sliders', run: () => openStudyOptions(openId ? `g:${openId}` : 'root') },
    data.decks.length > 0 && { label: 'Export', icon: 'download', run: () => openCardExport(openId ? decksInGroup(data, openId).map((k) => k.id) : undefined) },
    { label: 'Card format', icon: 'book', run: () => nav.openWorkshop({ panel: 'guide' }) },
  ];
  const deckItems = (k: Deck): (MenuItem | false)[] => [
    !!tops.get(k.id)?.due && { label: `Review ${tops.get(k.id)!.due}`, icon: 'play', run: () => review(k.id) },
    { label: 'Open', icon: 'cards', run: () => nav.openWorkshop({ panel: 'sets', deckId: k.id }) },
    { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('review', k.id, { where: 'right' }) },
    { label: 'Review options', icon: 'sliders', run: () => openStudyOptions(k.id) },
    { label: k.inactive ? 'Make active' : 'Make inactive', icon: 'eye', run: () => toggleActive([k.id], !!k.inactive) },
    { label: pickedSet.has(k.id) ? 'Remove from selection' : 'Add to selection', icon: 'check', run: () => togglePick([k.id]) },
    { label: 'Export', icon: 'download', run: () => openCardExport([k.id]) },
    {
      label: 'Delete',
      icon: 'trash',
      danger: true,
      run: () => void confirmDialog({ title: `Delete “${k.title}”?`, body: 'The set and its cards go to the Bin for 14 days.', ok: 'Delete', danger: true }).then((ok) => ok && deleteDeck(update, k.id, k.title)),
    },
  ];
  const groupItems = (g: DeckGroup): (MenuItem | false)[] => {
    const inside = decksInGroup(data, g.id).map((k) => k.id);
    const off = groupAllInactive(data, g.id);
    const n = groupStats(data, g.id).due;
    return [
      n > 0 && { label: `Review ${n}`, icon: 'play', run: () => review(`g:${g.id}`) },
      g.id !== openId && { label: 'Show only this', icon: 'folder', run: () => open(g.id) },
      { label: 'New set', icon: 'plus', run: () => addSet(g.id) },
      { label: 'New superset inside', icon: 'folderPlus', run: () => addGroup(g.id) },
      { label: 'Name and colour', icon: 'edit', run: () => editName(g) },
      { label: 'Review options', icon: 'sliders', run: () => openStudyOptions(`g:${g.id}`) },
      inside.length > 0 && { label: off ? 'Make active' : 'Make inactive', icon: 'eye', run: () => toggleActive(inside, off) },
      inside.length > 0 && { label: 'Export', icon: 'download', run: () => openCardExport(inside) },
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
    ];
  };

  /** card files (also Anki packages) go to New cards → Import, where the card layout and the target are chosen */
  const importFiles = (files: File[]) => {
    const f = files.find((x) => isCardFile(x.name) || /\.(txt|md|markdown)$/i.test(x.name));
    if (!f) return toast('That isn’t a card file (.apkg, .cards.md, .csv, .txt)');
    pendingImport.files = [f];
    nav.openWorkshop({ panel: 'import' });
  };

  /* ---------------------------------------------------------------- pieces */
  const pile = (k: Deck) => (
    <Pile
      key={k.id}
      deck={k}
      {...tops.get(k.id)!}
      picking={picking}
      picked={pickedSet.has(k.id)}
      onClick={() => (picking ? togglePick([k.id]) : nav.openWorkshop({ panel: 'sets', deckId: k.id }))}
      onPlay={() => review(k.id)}
      onMenu={(e) => show(atPointer(e), deckItems(k))}
    />
  );
  const pickBox = (ids: string[]) => {
    const n = ids.filter((id) => pickedSet.has(id)).length;
    return <span className={`pick-box ${n ? 'on' : ''}`}>{!n ? '' : n === ids.length ? '✓' : '–'}</span>;
  };
  const groupIds = (g: DeckGroup) => decksInGroup(data, g.id).map((k) => k.id);

  /** the piles of a section, folder by folder; the first of each folder carries its path */
  const cells = (runs: PileRun[], off: boolean) =>
    runs.flatMap((r, at) => {
      const g = r.group;
      const label = g && r.path.length ? (
        <button
          className="pl-path"
          draggable={!picking}
          onDragStart={(e) => startDrag(e, { kind: 'group', id: g.id })}
          onContextMenu={(e) => show(atPointer(e), groupItems(g))}
          onClick={() => (picking ? togglePick(groupIds(g)) : open(g.id))}
          title={r.path.join(' › ')}
        >
          {picking && pickBox(groupIds(g))}
          <span className="pl-dot" style={{ background: g.color }} />
          <span>{r.path.join(' › ')}</span>
        </button>
      ) : at ? (
        // after a folder's sets a pile without a label would read as one of them
        <span className="pl-path plain">{g ? g.title : 'No superset'}</span>
      ) : null;
      const over = `${g?.id ?? 'root'}${off ? '-off' : '-on'}`;
      const cell = (key: string, first: boolean, child: ReactNode) => (
        <div key={key} className={`pl-cell ${dropOn === over ? 'drop' : ''}`} {...drop(g?.id ?? null, off)}>
          <div className="pl-cap">{first && label}</div>
          {child}
        </div>
      );
      if (!r.decks.length) return [cell(g!.id, true, <p className="pile-none">Empty. Drop a set here.</p>)];
      return r.decks.map((k, i) => cell(k.id, i === 0, pile(k)));
    });
  const count = (runs: PileRun[]) => runs.reduce((n, r) => n + r.decks.length, 0);

  const section = (off: boolean, runs: PileRun[], on: boolean, setOn: (on: boolean) => void) => {
    const n = count(runs);
    if (!runs.length && (q || off)) return null;
    const key = off ? 'inactive' : 'active';
    return (
      <section className={`pl-sec ${dropOn === key ? 'drop' : ''}`} {...drop(undefined, off)} aria-label={off ? 'Inactive sets' : 'Active sets'}>
        <div className="pl-head">
          <h2>{off ? 'Inactive' : 'Active'}</h2>
          <span className="pl-sum">{n} set{n === 1 ? '' : 's'}</span>
          <span className="flex1" />
          {n > 0 && !q && <ShelfKnob on={on} onChange={setOn} label={off ? 'Inactive sets' : 'Active sets'} />}
        </div>
        <ShelfBox
          on={on && !q}
          className="pl-grid"
          rows={q ? undefined : 2}
          tail={
            !off && !q && !picking ? (
              <div className="pl-cell">
                <div className="pl-cap" />
                <button className="pile-new" onClick={() => addSet(openId)}>
                  <Icon name="plus" size={17} /> New set
                </button>
              </div>
            ) : undefined
          }
        >
          {cells(runs, off)}
        </ShelfBox>
      </section>
    );
  };

  const dueCard = (k: Deck) => (
    <button key={k.id} className={`due-set ${pickedSet.has(k.id) ? 'picked' : ''}`} style={{ ['--deck' as string]: k.color } as CSSProperties} onClick={() => (picking ? togglePick([k.id]) : review(k.id))} onContextMenu={(e) => show(atPointer(e), deckItems(k))} title={picking ? undefined : `Review ${tops.get(k.id)!.due}`}>
      <span className="due-n">{tops.get(k.id)!.due}</span>
      <span className="due-t">
        <b>{k.title}</b>
        <span>{pathLabel(data, k.groupId) || 'No superset'}</span>
      </span>
      <Icon name="play" size={14} />
    </button>
  );

  const empty = !data.decks.length && !data.deckGroups.length;
  const firstHit = [...active, ...inactive].find((r) => r.decks.length)?.decks[0];

  return (
    <div
      className="page practise flashcards"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <header className="page-head">
        {stats ? (
          <div className="set-name">
            <button className="icon-btn" onClick={() => setStats(false)} aria-label="Back to the sets" title="Back to the sets">
              <Icon name="chevronLeft" size={22} />
            </button>
            <h1>Stats</h1>
          </div>
        ) : (
          <h1>Flashcards</h1>
        )}
        <div className="cv-row">
          <button className="btn primary big" disabled={!due} onClick={() => review(scope)} title={due ? `About ${reviewMinutes(due)} min` : undefined}>
            <Icon name="play" size={15} /> {due ? `Review ${due}${picked.length ? ' selected' : ''}` : picked.length ? 'Selection caught up' : 'All caught up'}
          </button>
          {(picking || picked.length > 0) && (
            <button className={`btn ${picking ? 'on' : ''}`} onClick={() => setPicking(!picking)} title="Pick the sets “Review” should study">
              <Icon name="check" size={15} /> {picking ? 'Done selecting' : `Selection (${picked.length})`}
            </button>
          )}
          {!stats && (
            <>
              <button className="btn" onClick={(e) => show(under(e), newItems)} aria-haspopup="menu">
                <Icon name="plus" size={15} /> New
              </button>
              <button className="btn" onClick={() => setStats(true)}>
                <Icon name="chart" size={15} /> Stats
              </button>
            </>
          )}
          <button className="icon-btn head-more" onClick={(e) => show(under(e), moreItems)} aria-haspopup="menu" aria-label="More" title="More">
            <Icon name="more" size={19} stroke={2.4} />
          </button>
        </div>
      </header>
      {!empty && (
        <FolderBar data={data} openId={openId} pickBox={picking && !stats ? (g) => pickBox(groupIds(g)) : undefined} onPick={(g) => togglePick(groupIds(g))} onOpen={open} onMenu={(e, g) => show(atPointer(e), groupItems(g))} drop={drop} dropOn={dropOn}>
          {!stats && (<label className={`pl-find ${q ? 'on' : ''}`}>
            <Icon name="search" size={15} />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a set"
              aria-label="Find a set or superset"
              onKeyDown={(e) => {
                if (e.key === 'Escape') (setQ(''), e.currentTarget.blur());
                if (e.key === 'Enter' && q && firstHit) picking ? togglePick([firstHit.id]) : nav.openWorkshop({ panel: 'sets', deckId: firstHit.id });
              }}
            />
            {!q && !coarse() && <kbd>/</kbd>}
          </label>)}
        </FolderBar>
      )}
      <div
        className="page-body pl-body"
        key={openId}
        onContextMenu={(e) => show(atPointer(e), [due > 0 && { label: `Review ${due}`, icon: 'play', run: () => review(scope) }, ...newItems, ...moreItems])}
      >
        {empty ? (
          <div className="empty-hero">
            <Icon name="cards" size={36} />
            <h2>No card sets yet</h2>
            <p>Write one, import a file, or let Claude make the cards from your notes.</p>
            <button className="btn primary" onClick={() => addSet('')}>
              Create a set
            </button>
          </div>
        ) : stats ? (
          <CardStats
            data={data}
            groupId={openId}
            onSet={(id) => nav.openWorkshop({ panel: 'sets', deckId: id })}
            onCard={(deckId, id) => {
              editCardIn.v = id;
              nav.openWorkshop({ panel: 'sets', deckId });
            }}
          />
        ) : (
          <>
            {picking && <p className="pl-hint">Click sets or supersets. “Review” then studies only these.</p>}
            {current &&
              (naming === current.id ? (
                <GroupName key={current.id} group={current} onDone={() => setNaming(null)} />
              ) : (
                <div className="pl-head pl-open" onContextMenu={(e) => show(atPointer(e), groupItems(current))}>
                  <span className="pl-dot" style={{ background: current.color }} />
                  <h2>{current.title}</h2>
                  <button className="pl-round quiet" onClick={(e) => show(under(e), groupItems(current))} aria-haspopup="menu" aria-label={`More for ${current.title}`} title="More">
                    <Icon name="more" size={16} stroke={2.4} />
                  </button>
                </div>
              ))}
            {dueSets.length > 0 && (
              <section className="pl-sec" aria-label="Sets due now">
                <div className="pl-head">
                  <h2>Due now</h2>
                  <span className="pl-sum">{dueSets.length} set{dueSets.length === 1 ? '' : 's'}</span>
                  <span className="flex1" />
                  {!q && manyDue && <ShelfKnob on={allDue} onChange={setAllDue} label="Sets due now" />}
                </div>
                <ShelfBox on={allDue && !q && manyDue} className="due-grid" rows={q ? undefined : 2} scrollRows={3}>
                  {dueSets.map(dueCard)}
                </ShelfBox>
              </section>
            )}
            {section(false, active, allActive, setAllActive)}
            {section(true, inactive, allInactive, setAllInactive)}
            {q && !active.length && !inactive.length && <p className="pl-none">No set matches “{q.trim()}”.</p>}
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ folders */

/** where you are and where you can go: all › the folders above › the folders inside, and every folder in the tree */
function FolderBar({ data, openId, pickBox, onPick, onOpen, onMenu, drop, dropOn, children }: { data: Dataset; openId: string; pickBox?: (g: DeckGroup) => ReactNode; onPick: (g: DeckGroup) => void; onOpen: (id: string) => void; onMenu: (e: MouseEvent, g: DeckGroup) => void; drop: DropProps; dropOn: string | null; children: ReactNode }) {
  const [tree, setTree] = useState<DOMRect | null>(null);
  const path = groupPath(data, openId || null);
  const inside = data.deckGroups.filter((g) => (g.parentId ?? '') === openId).sort((a, b) => a.title.localeCompare(b.title));
  // at the end of a branch its neighbours are offered instead, so the next folder is still one click away
  const last = path[path.length - 1];
  const chips = inside.length || !last ? inside : data.deckGroups.filter((g) => (g.parentId ?? '') === (last.parentId ?? '')).sort((a, b) => a.title.localeCompare(b.title));
  const steps = inside.length ? path : path.slice(0, -1);
  const cls = (id: string, on: boolean) => `pl-chip ${on ? 'on' : ''} ${dropOn === (id || 'root') ? 'drop' : ''}`;
  return (
    <nav className="pl-bar" aria-label="Supersets">
      {data.deckGroups.length > 0 && (
        <div className="pl-way">
          <button className="pl-chip tree" data-pop-toggle onClick={(e) => setTree(tree ? null : e.currentTarget.getBoundingClientRect())} aria-expanded={!!tree} aria-label="All supersets" title="All supersets">
            <Icon name="layers" size={16} />
          </button>
          <button className={cls('', !openId)} aria-current={!openId ? 'page' : undefined} onClick={() => onOpen('')} {...drop(null)}>
            All
          </button>
          {steps.map((g) => (
            <span key={g.id} className="pl-step">
              <Icon name="chevronRight" size={13} />
              <button className={cls(g.id, g.id === openId)} aria-current={g.id === openId ? 'page' : undefined} onClick={() => onOpen(g.id)} onContextMenu={(e) => onMenu(e, g)} {...drop(g.id)}>
                {g.title}
              </button>
            </span>
          ))}
          {chips.length > 0 && <span className="pl-sep">{steps.length > 0 && <Icon name="chevronRight" size={13} />}</span>}
          {chips.map((g) => {
            const n = groupAllInactive(data, g.id) ? 0 : groupStats(data, g.id).due;
            return (
              <button key={g.id} className={cls(g.id, g.id === openId)} aria-current={g.id === openId ? 'page' : undefined} onClick={() => (pickBox ? onPick(g) : onOpen(g.id))} onContextMenu={(e) => onMenu(e, g)} {...drop(g.id)}>
                {pickBox?.(g)}
                <span className="pl-dot" style={{ background: g.color }} />
                {g.title}
                {n > 0 && <span className="pl-n">{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      <span className="flex1" />
      {children}
      {tree && (
        <Popover at={tree} onClose={() => setTree(null)} width={300} sheet="Supersets">
          <div className="pl-tree">
            <TreeRow label="All sets" depth={0} on={!openId} onOpen={() => (setTree(null), onOpen(''))} drop={drop(null)} hot={dropOn === 'root'} />
            <TreeRows
              data={data}
              parent=""
              depth={0}
              render={(g, depth) => (
                <TreeRow
                  key={g.id}
                  label={g.title}
                  color={g.color}
                  depth={depth}
                  n={groupAllInactive(data, g.id) ? 0 : groupStats(data, g.id).due}
                  on={g.id === openId}
                  onOpen={() => (setTree(null), onOpen(g.id))}
                  drop={drop(g.id)}
                  hot={dropOn === g.id}
                />
              )}
            />
          </div>
        </Popover>
      )}
    </nav>
  );
}

function TreeRows({ data, parent, depth, render }: { data: Dataset; parent: string; depth: number; render: (g: DeckGroup, depth: number) => ReactNode }) {
  return (
    <>
      {data.deckGroups
        .filter((g) => (g.parentId ?? '') === parent)
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((g) => (
          <div key={g.id}>
            {render(g, depth)}
            <TreeRows data={data} parent={g.id} depth={depth + 1} render={render} />
          </div>
        ))}
    </>
  );
}

function TreeRow({ label, color, depth, n, on, onOpen, drop, hot }: { label: string; color?: string; depth: number; n?: number; on: boolean; onOpen: () => void; drop: object; hot: boolean }) {
  return (
    <button className={`${on ? 'on' : ''} ${hot ? 'drop' : ''}`} style={{ paddingLeft: 12 + depth * 18 }} onClick={onOpen} {...drop}>
      {color ? <span className="pl-dot" style={{ background: color }} /> : <Icon name="layers" size={14} />}
      <span>{label}</span>
      {!!n && <span className="pl-n">{n}</span>}
    </button>
  );
}

/** a folder's name and colour, edited where the name stands */
function GroupName({ group, onDone }: { group: DeckGroup; onDone: () => void }) {
  const { update } = useStore();
  const [title, setTitle] = useState(group.title);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.select();
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const set = (patch: Partial<DeckGroup>) => update((d) => ({ ...d, deckGroups: d.deckGroups.map((g) => (g.id === group.id ? { ...g, ...patch, updatedAt: Date.now() } : g)) }));
  const done = () => {
    const t = title.trim();
    if (t && t !== group.title) set({ title: t });
    onDone();
  };
  return (
    <span className="pl-name" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && done()}>
      <input ref={ref} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? done() : e.key === 'Escape' && onDone())} aria-label="Superset name" />
      {DECK_COLORS.map((c) => (
        <button key={c} className={`swatch ${group.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => set({ color: c })} />
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------ a set */

/** more cards make a thicker pile, up to five edges */
const edges = (n: number) => (n < 2 ? 0 : Math.min(5, n < 5 ? n - 1 : 4 + Math.floor(n / 30)));

function Pile({
  deck,
  due,
  total,
  face,
  picking,
  picked,
  onClick,
  onPlay,
  onMenu,
}: {
  deck: Deck;
  due: number;
  total: number;
  face: string;
  picking: boolean;
  picked: boolean;
  onClick: () => void;
  onPlay: () => void;
  onMenu: (e: MouseEvent) => void;
}) {
  const n = edges(total);
  return (
    <div
      className={`pile ${deck.inactive ? 'off' : ''} ${picked ? 'picked' : ''} ${total ? '' : 'bare'}`}
      style={{ ['--deck' as string]: deck.color, ['--n' as string]: n, viewTransitionName: `fcd-${deck.id}` } as CSSProperties}
      draggable={!picking}
      onDragStart={(e) => startDrag(e, { kind: 'deck', id: deck.id })}
      onContextMenu={onMenu}
    >
      <button className="pile-open" onClick={onClick} aria-pressed={picking ? picked : undefined}>
        <span className="pile-cards" aria-hidden>
          {due > 0 && !deck.inactive && <span className="pile-due">{due}</span>}
          {Array.from({ length: n }, (_, i) => (
            <span key={i} className="pile-edge" style={{ ['--k' as string]: n - i, ['--dx' as string]: `${((n - i) % 3) * ((n - i) % 2 ? -1.5 : 1.5)}px` } as CSSProperties} />
          ))}
          <span className="pile-top">{face ? <Md inline src={face} /> : 'No cards yet'}</span>
          {(picking || picked) && <span className={`pick-box ${picked ? 'on' : ''}`}>{picked ? '✓' : ''}</span>}
        </span>
        <b>{deck.title}</b>
        <span className="pile-sum">
          {total} card{total === 1 ? '' : 's'}
          {deck.inactive ? ', inactive' : due > 0 ? <span className="sr-only">, {due} due</span> : ''}
        </span>
      </button>
      {due > 0 && !picking && (
        <button className="pile-play" onClick={onPlay} aria-label={`Review ${deck.title}`} title={`Review ${due}`}>
          <Icon name="play" size={14} />
        </button>
      )}
    </div>
  );
}
