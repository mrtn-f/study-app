/*
 * The Cards page. On top the sets that are due (a click reviews one), three in a row; the knob opens the rest. Below them
 * one bar (where you are, the search, piles / list, +), then the folder wheel (components/CardWheel.tsx)
 * at the page's edge and beside it the sets, Active and below them Inactive, folder after folder (supersets, lib/supersets.ts). To get
 * somewhere fast:
 *   - the wheel: point at a superset and what is inside fans out, any depth in one movement; a click shows its sets,
 *     a click on a set shows it where it lies
 *     (ui 'cards.group' narrows the sets and Stats to one; Review always studies every active set). In a narrow window its button opens it above the sets
 *   - the search: names, folders and what the cards say (also "/"), ↵ opens the first, in both sections
 * The wheel takes dropped sets and supersets; dragging between the Active and Inactive sections switches them.
 * A pile opens with its cards laid out (DeckEditor in components/Workshop.tsx), its play button starts the review.
 * Select picks sets and whole folders for "Review" (ui 'cards.pick'). Stats: components/CardStats.tsx.
 * One markup for all designs; the looks are in styles/piles.css (shared, A), bold.css (B), ribbed.css (C) and wheel.css.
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
  foldRuns,
  removeGroup,
  setActive,
  wouldLoop,
  cardHits,
  folderTree,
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
import { MainButton } from '../components/Liquid';
import { CARDS_AUTO, CARDS_FOLDED, CARDS_VIEW, CARDS_WHEEL, cardsAuto, cardsView, cardsWheel, type CardsView } from '../lib/homePrefs';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { openCardExport } from '../components/CardExport';
import { openStudyOptions } from '../components/StudyOptions';
import { CardWheel } from '../components/CardWheel';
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

  const view = cardsView(data.settings);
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

  // what "Review" studies: the selection, else every active set up to its own limit (the same number as the side bar,
  // whatever folder is open; one superset with its own limit is reviewed from its menu)
  const scope = picked.length ? 'sel' : '';
  const due = queueFor(data, scope).length;
  const hits = useMemo(() => cardHits(data, q), [data, q]);
  const active = useMemo(() => pileRuns(data, openId, false, q, hits), [data, openId, q, hits]);
  const inactive = useMemo(() => pileRuns(data, openId, true, q, hits), [data, openId, q, hits]);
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
  const auto = cardsAuto(ui);
  /** Inactive as the section shows it: whole folders as one tile, unless searching or the Smart filter is off */
  const shelved = useMemo(() => (auto && !q ? foldRuns(data, inactive, openId) : inactive), [data, inactive, openId, q, auto]);
  const wheelFolders = useMemo(() => folderTree(data, auto).folders, [data, auto]);
  const folded = ui[CARDS_FOLDED] === '1' && !q;
  /** the sets that are due now in any superset (so nothing moves when one is opened), the fullest first */
  const dueSets = data.decks
    .filter((k) => !k.inactive && tops.get(k.id)!.due > 0)
    .sort((a, b) => tops.get(b.id)!.due - tops.get(a.id)!.due);

  const manyDue = dueSets.length > 3;
  // too narrow for three due sets side by side: they stand below each other
  const page = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 720));
    ro.observe(page.current!);
    return () => ro.disconnect();
  }, []);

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
  /** what is being dragged: a drag only tells its content when it is dropped */
  const dragged = useRef<ReturnType<typeof readDrag>>(null);
  /** every dragged set comes from the other section, so the drop only switches it */
  const crosses = (dr: ReturnType<typeof readDrag>, off: boolean) => {
    if (!dr) return false;
    const ids = dr.kind === 'deck' ? [dr.id] : decksInGroup(data, dr.id).map((x) => x.id);
    return ids.length > 0 && ids.every((x) => !!data.decks.find((k) => k.id === x)?.inactive !== off);
  };
  const drop: DropProps = (id, off) => {
    const k = id === undefined ? (off ? 'inactive' : 'active') : `${id ?? 'root'}${off === undefined ? '' : off ? '-off' : '-on'}`;
    return {
      onDragOver: (e) => {
        if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        // switching is shown by the line alone, not by what the set happens to be over
        setDropOn(off !== undefined && crosses(dragged.current, off) ? 'line' : k);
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
        const ids = dr.kind === 'deck' ? [dr.id] : decksInGroup(data, dr.id).map((x) => x.id);
        // from one section into the other only switches: the sets stay in their supersets
        const across = off !== undefined && crosses(dr, off);
        const moves = !across && id !== undefined && (dr.kind === 'deck' || (dr.id !== id && !wouldLoop(data, dr.id, id)));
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
    picked.length > 0 && { label: 'Clear the selection', icon: 'x', run: () => setPicked([]) },
    { label: 'Review options', icon: 'sliders', run: () => openStudyOptions('root') },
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
  const folderOf = (k: Deck) => data.deckGroups.find((g) => g.id === k.groupId)?.title ?? '';
  const one = (k: Deck) => (
    <SetItem
      key={k.id}
      view={view}
      deck={k}
      folder={folderOf(k)}
      path={pathLabel(data, k.groupId)}
      {...tops.get(k.id)!}
      {...(hits.has(k.id) ? { face: hits.get(k.id)!, hit: true } : {})}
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

  /** the sets of a section, folder by folder; a set (or an empty folder) takes dropped sets into its folder */
  const cells = (runs: PileRun[], off: boolean) =>
    runs.flatMap((r) => {
      const over = `${r.group?.id ?? 'root'}${off ? '-off' : '-on'}`;
      const cell = (key: string, child: ReactNode) => (
        <div key={key} className={`pl-cell ${dropOn === over ? 'drop' : ''}`} {...drop(r.group?.id ?? null, off)}>
          {child}
        </div>
      );
      const g = r.group;
      if (r.folded && g)
        return [
          cell(
            g.id,
            <FolderItem
              view={view}
              group={g}
              path={r.path.join(' › ')}
              sets={r.decks.length}
              cards={r.decks.reduce((n, k) => n + tops.get(k.id)!.total, 0)}
              picking={picking}
              picked={r.decks.every((k) => pickedSet.has(k.id))}
              onClick={() => (picking ? togglePick(groupIds(g)) : open(g.id))}
              onMenu={(e) => show(atPointer(e), groupItems(g))}
            />,
          ),
        ];
      if (!r.decks.length && g)
        return [
          cell(
            g.id,
            <button className="pl-empty" onClick={() => open(g.id)} onContextMenu={(e) => show(atPointer(e), groupItems(g))} title={r.path.join(' › ')}>
              <span className="pile-none">Drop a set here</span>
              <b>
                <span className="pl-dot" style={{ background: g.color }} />
                {g.title}
              </b>
              <span className="pile-sum">Empty</span>
            </button>,
          ),
        ];
      return r.decks.map((k) => cell(k.id, one(k)));
    });
  const box = view === 'list' ? 'pl-list' : 'pl-grid';

  const dueCard = (k: Deck) => (
    <button key={k.id} className={`due-set ${pickedSet.has(k.id) ? 'picked' : ''}`} style={{ ['--deck' as string]: k.color } as CSSProperties} onClick={() => (picking ? togglePick([k.id]) : review(k.id))} onContextMenu={(e) => show(atPointer(e), deckItems(k))} title={picking ? undefined : `Review ${tops.get(k.id)!.due}`}>
      <span className="due-n">{tops.get(k.id)!.due}</span>
      <span className="due-face">
        <Md inline src={tops.get(k.id)!.face} />
      </span>
      <span className="due-t">
        <b>{k.title}</b>
        <span>{folderOf(k)}</span>
      </span>
    </button>
  );

  const reviewLabel = due ? `Review ${due}${picked.length ? ' selected' : ''}` : picked.length ? 'Selection caught up' : 'All caught up';
  const empty = !data.decks.length && !data.deckGroups.length;
  // a set clicked on the wheel: its folder opens, the page goes to it and it lights up; the next click opens it as usual
  const [found, setFound] = useState<{ id: string } | null>(null);
  const find = (k: Deck) => {
    setStats(false);
    setPopped(false);
    open(data.deckGroups.some((g) => g.id === k.groupId) ? k.groupId! : '');
    if (k.inactive) setUi(CARDS_FOLDED, '');
    setFound({ id: k.id });
  };
  useEffect(() => {
    const el = found && page.current?.querySelector<HTMLElement>(`[data-deck="${CSS.escape(found.id)}"]`);
    if (!el) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.closest('.pl-cell')?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const ring = (w: number, a: number) => `0 0 0 ${w / 2}px var(--stage-solid, var(--panel-solid)), 0 0 0 ${w}px color-mix(in srgb, var(--accent) ${a}%, transparent)`;
    const row = el.classList.contains('set-line');
    (row ? el : el.querySelector('.pile-top')!).animate(
      row
        ? { background: ['transparent', 'color-mix(in srgb, var(--accent) 24%, transparent)', 'color-mix(in srgb, var(--accent) 24%, transparent)', 'transparent'], borderRadius: ['10px', '10px'] }
        : { boxShadow: [ring(0, 0), ring(7, 100), ring(7, 100), ring(16, 0)], ...(calm ? {} : { transform: ['none', 'translateY(-7px)', 'none', 'none'] }) },
      { duration: 1500, delay: 180, easing: 'ease-out' },
    );
  }, [found]);

  // beside the sets when there is room, else its button opens it above them
  const [popped, setPopped] = useState(false);
  const wide = !narrow && !stats;
  const wheelOn = wheelFolders.length > 0 && (wide ? cardsWheel(ui) && !q : popped);
  const wheel = wheelOn && (
    <CardWheel
      folders={wheelFolders}
      openId={openId}
      total={data.decks.reduce((n, k) => n + (k.inactive ? 0 : tops.get(k.id)!.due), 0)}
      wide={wide}
      dueOf={({ group, deck }) => (group ? (group.off ? 0 : groupStats(data, group.id).due) : deck!.inactive ? 0 : (tops.get(deck!.id)?.due ?? 0))}
      pickBox={picking && !stats ? ({ group, deck }) => pickBox(group ? groupIds(group) : [deck!.id]) : undefined}
      onOpen={(id) => {
        const g = data.deckGroups.find((x) => x.id === id);
        if (picking && !stats && g) return togglePick(groupIds(g));
        open(id);
        setPopped(false);
      }}
      onSet={(k) => (picking && !stats ? togglePick([k.id]) : find(k))}
      onGroupMenu={(e, g) => show(atPointer(e), groupItems(g))}
      onSetMenu={(e, k) => show(atPointer(e), deckItems(k))}
      drop={drop}
      dropOn={dropOn}
    />
  );
  const firstHit = [...active, ...inactive].find((r) => r.decks.length)?.decks[0];
  /** Active and, below it, Inactive; each takes sets dropped on it, which switches them */
  const section = (off: boolean) => {
    const runs = off ? shelved : active;
    const n = runs.reduce((sum, r) => sum + r.decks.length, 0);
    const shut = off && folded;
    return (
      <section className={`pl-sec ${off ? 'off' : ''} ${off && dropOn === 'line' ? 'over' : ''}`} {...drop(undefined, off)} aria-label={off ? 'Inactive sets' : 'Active sets'}>
        {off ? (
          <h2 className="pl-sech">
            <button aria-expanded={!shut} onClick={() => setUi(CARDS_FOLDED, shut ? '' : '1')}>
              <Icon name="chevronRight" size={14} stroke={2.4} />
              Inactive <small>{n}</small>
            </button>
          </h2>
        ) : (
          <h2 className="pl-sech">
            <span>
              Active <small>{n}</small>
            </span>
          </h2>
        )}
        {!shut && (runs.length ? <div className={box}>{cells(runs, off)}</div> : !q && <p className="pl-drophint">{off ? 'Drag a set below the line to stop studying it.' : inactive.some((r) => r.decks.length) ? 'No active sets here. Drag one up to study it.' : 'No sets here yet.'}</p>)}
      </section>
    );
  };

  const bar = (
    <FolderBar
      data={data}
      openId={openId}
      wheel={wheelFolders.length > 0 && !(wide && q) ? wheelOn : undefined}
      smart={auto}
      onSmart={() => setUi(CARDS_AUTO, auto ? '0' : '1')}
      onWheel={() => (wide ? setUi(CARDS_WHEEL, wheelOn ? '0' : '1') : setPopped(!popped))}
      onOpen={open}
      onMenu={(e, g) => show(atPointer(e), groupItems(g))}
      onMore={current && ((e) => show(under(e), groupItems(current)))}
      drop={drop}
      dropOn={dropOn}
    >
      {!stats && (
        <>
          <label className={`pl-find ${q ? 'on' : ''}`}>
            <Icon name="search" size={15} />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a set or a card"
              aria-label="Find a set, a superset or a card"
              onKeyDown={(e) => {
                if (e.key === 'Escape') (setQ(''), e.currentTarget.blur());
                if (e.key === 'Enter' && q && firstHit) picking ? togglePick([firstHit.id]) : nav.openWorkshop({ panel: 'sets', deckId: firstHit.id });
              }}
            />
            {!q && !coarse() && <kbd>/</kbd>}
          </label>
          <div className="pl-tools">
            <div className="seg" role="group" aria-label="Show sets as">
              {(['piles', 'list'] as CardsView[]).map((v) => (
                <button key={v} className={`tb-seg ${view === v ? 'on' : ''}`} aria-pressed={view === v} aria-label={v === 'piles' ? 'Piles' : 'List'} title={v === 'piles' ? 'Piles' : 'List'} onClick={() => transition(() => setUi(CARDS_VIEW, v))}>
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={v === 'piles' ? 'M3.8 4.5h8.4a1.8 1.8 0 0 1 1.8 1.8v5.4a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 11.7V6.3a1.8 1.8 0 0 1 1.8-1.8z M4 2h8' : 'M2.5 4h11M2.5 8h11M2.5 12h11'} />
                  </svg>
                </button>
              ))}
            </div>
            <button className="fx-add" onClick={(e) => show(under(e), [newItems[0], newItems[3]])} aria-haspopup="menu" aria-label="Add a set or a superset" title="Add a set or a superset">
              <Icon name="plus" size={17} stroke={2.4} />
            </button>
          </div>
        </>
      )}
    </FolderBar>
  );

  /** anywhere on the page below the line is Inactive, not only on the section itself */
  const belowLine = (e: DragEvent) => {
    const line = (e.currentTarget as HTMLElement).querySelector('.pl-sec.off');
    return !!line && e.dataTransfer.types.includes(DRAG_MIME) && e.clientY >= line.getBoundingClientRect().top;
  };

  return (
    <div
      ref={page}
      className={`page practise flashcards ${narrow ? 'narrow' : ''}`}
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
          <h1>Cards</h1>
        )}
        <div className="cv-row">
          {!empty && (
            <MainButton disabled={!due} width={58 + reviewLabel.length * 8.6} onClick={() => review(scope)} title={due ? `About ${reviewMinutes(due)} min` : undefined}>
              <Icon name="play" size={15} /> {reviewLabel}
            </MainButton>
          )}
          <button className="btn" onClick={(e) => show(under(e), newItems)} aria-haspopup="menu">
            <Icon name="plus" size={15} /> New
          </button>
          {!stats && (
            <button className="ph-round" onClick={() => setStats(true)} aria-label="Stats" title="Stats">
              <Icon name="chart" size={17} />
            </button>
          )}
          <button className={`ph-round ${picking || picked.length ? 'on' : ''}`} aria-pressed={picking} onClick={() => setPicking(!picking)} aria-label={picking ? 'Done selecting' : 'Select sets'} title={picking ? 'Done selecting' : 'Pick the sets “Review” should study'}>
            <Icon name={picking ? 'check' : 'boxDash'} size={17} />
          </button>
          <button className="ph-round" onClick={(e) => show(under(e), moreItems)} aria-haspopup="menu" aria-label="Review options, export and more" title="Review options, export and more">
            <Icon name="settings" size={17} />
          </button>
        </div>
      </header>
      <div
        className="page-body pl-body"
        key={stats ? 'stats' : 'sets'}
        onDragStart={(e) => (dragged.current = readDrag(e))}
        onDragEnd={() => {
          dragged.current = null;
          setDropOn(null);
        }}
        onDragOver={(e) => {
          if (!belowLine(e)) return setDropOn((cur) => (cur === 'line' ? null : cur));
          e.preventDefault();
          setDropOn('line');
        }}
        onDrop={(e) => belowLine(e) && drop(undefined, true).onDrop(e)}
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
          <>
          {bar}
          {wheel}
          <CardStats
            data={data}
            groupId={openId}
            onSet={(id) => nav.openWorkshop({ panel: 'sets', deckId: id })}
            onCard={(deckId, id) => {
              editCardIn.v = id;
              nav.openWorkshop({ panel: 'sets', deckId });
            }}
          />
          </>
        ) : (
          <>
            {picking && <p className="pl-hint">Click sets or supersets. “Review” then studies only these.</p>}
            {dueSets.length > 0 && !q && (
              <section className="pl-due" aria-label="Sets due now">
                <div className="pl-head">
                  <h2>Due now</h2>
                  <span className="flex1" />
                  {manyDue && <ShelfKnob on={allDue} onChange={setAllDue} label="Sets due now" />}
                </div>
                <ShelfBox on={allDue && manyDue} className="due-grid" rows={narrow ? 3 : 1} scrollRows={narrow ? 3 : 2}>
                  {dueSets.map(dueCard)}
                </ShelfBox>
              </section>
            )}
            {bar}
            {current && naming === current.id && <GroupName key={current.id} group={current} onDone={() => setNaming(null)} />}
            <div className={`pl-main ${wheelOn && wide ? 'wheel' : ''}`}>
              {wheel}
              <div className="pl-sets" key={openId}>
                {(!q || active.length > 0) && section(false)}
                {(!q || inactive.length > 0) && section(true)}
              </div>
            </div>
            {q && !active.length && !inactive.length && <p className="pl-none">No set or card matches “{q.trim()}”.</p>}
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ folders */

/** what is shown: all sets or the open superset (its arrow goes one up); the button shows or hides the wheel */
function FolderBar({ data, openId, wheel, onWheel, smart, onSmart, onOpen, onMenu, onMore, drop, dropOn, children }: { data: Dataset; openId: string; wheel?: boolean; onWheel: () => void; smart: boolean; onSmart: () => void; onMore?: (e: MouseEvent) => void; onOpen: (id: string) => void; onMenu: (e: MouseEvent, g: DeckGroup) => void; drop: DropProps; dropOn: string | null; children: ReactNode }) {
  const path = groupPath(data, openId || null);
  const last = path[path.length - 1];
  const above = path[path.length - 2];
  return (
    <nav className="pl-bar" aria-label="Supersets">
      <div className="pl-way">
        {last && (
          <button className={`pl-chip tree ${dropOn === (above?.id ?? 'root') ? 'drop' : ''}`} onClick={() => onOpen(above?.id ?? '')} aria-label={`Up to ${above?.title ?? 'all sets'}`} title={`Up to ${above?.title ?? 'all sets'}`} {...drop(above?.id ?? null)}>
            <Icon name="chevronLeft" size={16} stroke={2.2} />
          </button>
        )}
        <b title={path.map((g) => g.title).join(' › ') || undefined} onContextMenu={last && ((e) => onMenu(e, last))}>
          {last?.title ?? 'All sets'}
        </b>
        {onMore && (
          <button className="pl-chip tree" onClick={onMore} aria-haspopup="menu" aria-label={`More for ${last?.title}`} title={`${last?.title}: rename, colour, …`}>
            <Icon name="more" size={16} stroke={2.4} />
          </button>
        )}
        {wheel !== undefined && (
          <button className={`pl-chip tree ${wheel ? 'on' : ''}`} onClick={onWheel} aria-pressed={wheel} aria-label="Folder wheel" title={wheel ? 'Hide the folder wheel' : 'Show the folder wheel'}>
            <Icon name="layers" size={16} />
          </button>
        )}
        {wheel && (
          <button className={`pl-smart ${smart ? 'on' : ''}`} role="switch" aria-checked={smart} onClick={onSmart} title={smart ? 'On: folders are grouped, the wheel starts where the sets are' : 'Off: every folder is shown, from the top level down'}>
            Smart filter
            <span className={`switch ${smart ? 'on' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </nav>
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

/** a set as a pile of its cards (more cards = a thicker pile) or as a row */
/** a whole inactive folder in the Inactive section: a click opens it, a drag moves all of it */
function FolderItem({ view, group, path, sets, cards, picking, picked, onClick, onMenu }: { view: CardsView; group: DeckGroup; path: string; sets: number; cards: number; picking: boolean; picked: boolean; onClick: () => void; onMenu: (e: MouseEvent) => void }) {
  const row = view === 'list';
  const box = (picking || picked) && <span className={`pick-box ${picked ? 'on' : ''}`}>{picked ? '✓' : ''}</span>;
  const dot = <span className="pl-dot" style={{ background: group.color }} />;
  const inside = `${sets} sets`;
  return (
    <div
      className={`${row ? 'set-line' : 'pile'} folder off ${picked ? 'picked' : ''}`}
      data-group={group.id}
      style={{ ['--deck' as string]: group.color, viewTransitionName: `fcg-${group.id}` } as CSSProperties}
      draggable={!picking}
      onDragStart={(e) => startDrag(e, { kind: 'group', id: group.id })}
      onContextMenu={onMenu}
    >
      <button className={row ? 'sr-open' : 'pile-open'} onClick={onClick} aria-pressed={picking ? picked : undefined} title={path}>
        {row ? (
          <>
            {box}
            <span className="sr-total" aria-hidden>
              <Icon name="folder" size={15} />
            </span>
            {dot}
            <b>{group.title}</b>
            <span className="sr-folder">{inside}</span>
            <span className="sr-cards">{cards} cards</span>
          </>
        ) : (
          <>
            <span className="pile-cards" aria-hidden>
              <span className="pile-edge" style={{ ['--k' as string]: 2 } as CSSProperties} />
              <span className="pile-edge" style={{ ['--k' as string]: 1 } as CSSProperties} />
              <span className="pile-top">
                <Icon name="folder" size={30} />
              </span>
              {box}
            </span>
            <b>
              {dot}
              <span>{group.title}</span>
            </b>
            <span className="pile-sum">
              {inside} · {cards} cards
            </span>
          </>
        )}
      </button>
    </div>
  );
}

function SetItem({
  view,
  deck,
  folder,
  path,
  due,
  total,
  face,
  hit,
  picking,
  picked,
  onClick,
  onPlay,
  onMenu,
}: {
  view: CardsView;
  deck: Deck;
  folder: string;
  path: string;
  due: number;
  total: number;
  face: string;
  /** the search found this card */
  hit?: boolean;
  picking: boolean;
  picked: boolean;
  onClick: () => void;
  onPlay: () => void;
  onMenu: (e: MouseEvent) => void;
}) {
  const n = total < 2 ? 0 : total < 5 ? 1 : 2;
  const cards = `${total} card${total === 1 ? '' : 's'}`;
  const off = !!deck.inactive;
  const row = view === 'list';
  const box = (picking || picked) && <span className={`pick-box ${picked ? 'on' : ''}`}>{picked ? '✓' : ''}</span>;
  const dot = <span className="pl-dot" style={{ background: deck.color }} />;
  return (
    <div
      className={`${row ? 'set-line' : 'pile'} ${off ? 'off' : ''} ${picked ? 'picked' : ''} ${total ? '' : 'bare'}`}
      data-deck={deck.id}
      style={{ ['--deck' as string]: deck.color, viewTransitionName: `fcd-${deck.id}` } as CSSProperties}
      draggable={!picking}
      onDragStart={(e) => startDrag(e, { kind: 'deck', id: deck.id })}
      onContextMenu={onMenu}
    >
      {row ? (
        <button className="sr-open" onClick={onClick} aria-pressed={picking ? picked : undefined}>
          {box}
          <span className="sr-total" aria-hidden>
            {total}
          </span>
          {dot}
          <b>{deck.title}</b>
          <span className="sr-folder" title={path}>
            {folder}
          </span>
          {hit && (
            <span className="sr-hit">
              <Md inline src={face} />
            </span>
          )}
          <span className="sr-cards">{cards}</span>
        </button>
      ) : (
        <button className="pile-open" onClick={onClick} aria-pressed={picking ? picked : undefined}>
          <span className="pile-cards" aria-hidden>
            {Array.from({ length: n }, (_, i) => (
              <span key={i} className="pile-edge" style={{ ['--k' as string]: n - i } as CSSProperties} />
            ))}
            <span className="pile-top">{face ? <Md inline src={face} /> : 'No cards yet'}</span>
            {due > 0 && !off && <span className="pile-due">{due}</span>}
            {box}
          </span>
          <b>
            {dot}
            <span>{deck.title}</span>
          </b>
          <span className="pile-sum" title={path}>
            {folder && `${folder} · `}
            {cards}
            {due > 0 && !off && <span className="sr-only">, {due} due</span>}
          </span>
        </button>
      )}
      {due > 0 && !off && !picking && (
        <button className={row ? 'sr-play' : 'pile-play'} onClick={onPlay} aria-label={`Review ${deck.title}`} title={`Review ${due}`}>
          {row ? `${due} due` : <Icon name="play" size={14} />}
        </button>
      )}
    </div>
  );
}
