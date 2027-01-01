/*
 * Making and editing card sets, a part of the Flashcards page (nav page 'workshop'; its breadcrumb leads back there).
 * "New cards" has three ways: Write (card by card or as Card Markdown), Import (Card Markdown, CSV, Anki text / .apkg)
 * and With Claude (the Deck Tailor: turns a deck or notes into cards; then import or download). Plus the editor of one
 * set (its cards laid out, DeckEditor) and the format guide. What is rarely needed sits behind `More`.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Card, CardSource, CardType, Dataset, Deck } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { cardAnswer, cardFace, GAP_MODES, parseCardMarkdown, setGapAnswers, splitGaps, toCardMarkdown, type Gap, type ParseResult } from '../lib/cardFormat';
import { setFolder } from '../lib/explorer';
import { importParsed, newSrs, parseAnyCardText, resolveSource, toCsv, CSV_COLUMNS, CSV_HIDE } from '../lib/importers';
import { deleteDeck } from '../lib/actions';
import { ankiTextToPackage, ankiToParsed, mimeOf, usedMedia, type AnkiLayouts, type AnkiPackage } from '../lib/anki';
import { restorableCount, restoreSounds } from '../lib/ankiAudio';
import { storeImage } from '../lib/notes';
import { toast } from './Toast';
import { AnkiLayoutEditor, useAnkiLayouts } from './AnkiLayout';
import { CARD_FORMAT_GUIDE } from '../lib/formatGuide';
import { SAMPLE_CARDS } from '../lib/seed';
import { deckStats } from '../lib/derived';
import { headingsOf, uid } from '../lib/ids';
import { plainText } from '../lib/markdown';
import { api, downloadText, type ClaudeStatus } from '../lib/api';
import { DECK_COLORS } from '../lib/palette';
import { pathLabel, setActive } from '../lib/supersets';
import { CardView, Md } from './CardView';
import { AutoArea } from './AutoArea';
import { setCardsOff } from '../lib/cardActions';
import { HiddenPicture } from './HiddenPicture';
import { openHideParts } from './HideParts';
import { deletePictureCard, hideLines, keepBoxIds } from '../lib/hideParts';
import { aimQuote } from '../lib/textCardDom';
import { Icon } from './Icon';
import { ContextMenu, type MenuItem } from './FolderPicker';
import { openStudyOptions } from './StudyOptions';
import { resolveOption } from '../lib/studyOptions';
import { openCardExport } from './CardExport';
import { confirmDialog } from './Confirm';
import { requestSettings } from '../lib/settingsIndex';
import '../styles/piles.css';

/** files handed over from the library / start page (dropped card files) */
export const pendingImport: { files: File[] } = { files: [] };

const TYPE_NAME: Record<CardType, string> = { basic: 'Q & A', mc: 'Multiple choice', gap: 'Gap text', tf: 'True / false' };

const titleOfFn = (d: Dataset) => (id: string) => d.items.find((i) => i.id === id)?.title;

export function deckMarkdown(d: Dataset, deck: Deck, opts: { asks?: boolean } = {}) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const source = deck.sourceItemId ? d.items.find((i) => i.id === deck.sourceItemId)?.title : undefined;
  return toCardMarkdown(
    { deck: deck.title, description: deck.description, folder: d.folders.find((f) => f.id === deck.folderId)?.name, superset: pathLabel(d, deck.groupId).replace(/ › /g, ' / ') || undefined, source },
    cards,
    titleOfFn(d),
    opts,
  );
}

export function deckCsv(d: Dataset, deck: Deck) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const titleOf = titleOfFn(d);
  const ref = (s?: CardSource) => {
    if (!s) return '';
    const t = (s.itemId && titleOf(s.itemId)) || s.title || '';
    return s.page ? `[[${t}#p${s.page}]]` : s.label || s.anchor ? `[[${t}#${s.label ?? s.anchor}]]` : t ? `[[${t}]]` : '';
  };
  const pictures = cards.some((c) => c.hide);
  const rows = cards.map((c) => [
    c.type,
    c.front,
    c.type === 'tf' ? String(!!c.truth) : c.back ?? '',
    (c.options ?? []).map((o) => (o.correct ? '*' : '') + o.text).join('|'),
    c.explanation ?? '',
    ref(c.source),
    c.hint ?? '',
    (c.tags ?? []).join(' '),
    ...(pictures ? [c.hide ? hideLines(c.hide).join('\n') : ''] : []),
  ]);
  return toCsv([[...CSV_COLUMNS, ...(pictures ? [CSV_HIDE] : [])], ...rows]);
}

export const fileName = (t: string) => t.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'cards';

/* ================================================================== page */

/** what is rarely needed, folded away behind one line */
export function More({ label, open: start = false, children }: { label: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="more-fold">
      <button className="more-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevronRight" size={13} stroke={2.2} /> {label}
      </button>
      {open && <div className="more-body">{children}</div>}
    </div>
  );
}

export function Workshop() {
  const nav = useNav();
  const { panel, deckId } = nav.workshop;
  const ways: { id: typeof panel; label: string }[] = [
    { id: 'new', label: 'Write' },
    { id: 'import', label: 'Import' },
    { id: 'tailor', label: 'With Claude' },
  ];
  if (panel === 'sets')
    return (
      <div className="page workshop set-page">
        <DeckEditor key={deckId} deckId={deckId} />
      </div>
    );
  return (
    <div className="page workshop">
      <header className="page-head">
        <h1 className="fc-crumbs">
          <button className="fc-crumb up" onClick={() => nav.go('flashcards')}>
            Flashcards
          </button>
          <span className="fc-crumb-wrap">
            <Icon name="chevronRight" size={18} />
            <span className="fc-crumb here">{panel === 'guide' ? 'Card format' : 'New cards'}</span>
          </span>
        </h1>
        {ways.some((w) => w.id === panel) && (
          <nav className="seg-tabs" aria-label="How to make them">
            {ways.map((w) => (
              <button key={w.id} className={panel === w.id ? 'on' : ''} aria-current={panel === w.id ? 'page' : undefined} onClick={() => nav.openWorkshop({ panel: w.id })}>
                {w.label}
              </button>
            ))}
          </nav>
        )}
      </header>
      <div className="page-body">
        <div className="ws-col">
          {panel === 'new' ? <NewSet /> : panel === 'import' ? <ImportPanel /> : panel === 'tailor' ? <DeckTailor /> : <FormatGuide />}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ one set */

/** "New set" inside a folder on the Flashcards page: where the set goes */
export const newSetIn = { v: '' };

/** the card a set opens with in its form (Flashcards → Stats → Hardest cards) */
export const editCardIn = { v: '' };

/** a set that was just made: its editor opens with the form for the next card */
let justMade = '';

/**
 * One set with its cards laid out like on a table: a click turns a card over, a double-click (or the pencil) edits it in
 * place, dragging it onto a set at the bottom moves it there. Also a Library tab (`embedded`: a slim head, no sets below).
 */
export function DeckEditor({
  deckId,
  embedded,
  onOpenWorkshop,
  onSource,
}: {
  deckId: string;
  embedded?: boolean;
  onOpenWorkshop?: () => void;
  onSource?: (s: CardSource) => void;
}) {
  const { data, update } = useStore();
  const nav = useNav();
  const deck = data.decks.find((d) => d.id === deckId);
  const cards = useMemo(() => data.cards.filter((c) => c.deckId === deckId).sort((a, b) => a.createdAt - b.createdAt), [data.cards, deckId]);
  const [editing, setEditing] = useState<string | null>(() => editCardIn.v || null);
  const [adding, setAdding] = useState(() => justMade === deckId);
  const [round, setRound] = useState(0); // a fresh form after each added card
  const [details, setDetails] = useState(false);
  const [dropOn, setDropOn] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => {
    if (editCardIn.v) document.querySelector('.tile-form')?.scrollIntoView({ block: 'center' });
    editCardIn.v = '';
    justMade = '';
  }, []);
  // a card opened from the search while its set is on screen already
  useEffect(() => {
    if (!editCardIn.v) return;
    setEditing(editCardIn.v);
    editCardIn.v = '';
    window.setTimeout(() => document.querySelector('.tile-form')?.scrollIntoView({ block: 'center' }), 60);
  }, [nav.workshop]);
  const [mdMode, setMdMode] = useState(false);
  const [q, setQ] = useState('');
  if (!deck) return <div className="view-empty">This set was deleted.</div>;
  const s = deckStats(data, deck);
  const setDeck = (patch: Partial<Deck>) => update((d) => ({ ...d, decks: d.decks.map((k) => (k.id === deckId ? { ...k, ...patch, updatedAt: Date.now() } : k)) }));
  const shown = q ? cards.filter((c) => plainText(`${c.front} ${c.back ?? ''} ${(c.options ?? []).map((o) => o.text).join(' ')}`).toLowerCase().includes(q.toLowerCase())) : cards;
  const notes = data.items.filter((i) => i.kind === 'note' || i.kind === 'pdf');
  const path = pathLabel(data, deck.groupId);
  const openSource = onSource ?? ((src: CardSource) => src.itemId && nav.openItem(src.itemId, src.page ? `p${src.page}` : src.anchor, 'right'));
  // sets a card can be dropped on, the ones from the same superset first
  const others = data.decks
    .filter((k) => k.id !== deckId)
    .map((k) => ({ k, path: pathLabel(data, k.groupId) }))
    .sort((a, b) => Number(b.k.groupId === deck.groupId) - Number(a.k.groupId === deck.groupId) || a.path.localeCompare(b.path) || a.k.title.localeCompare(b.k.title));

  const moveCard = (cardId: string, to: Deck) => {
    const put = (id: string) =>
      update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === cardId ? { ...c, deckId: id } : c)), decks: d.decks.map((k) => (k.id === to.id || k.id === deckId ? { ...k, updatedAt: Date.now() } : k)) }));
    put(to.id);
    toast(`Moved to “${to.title}”`, { label: 'Undo', run: () => put(deckId) });
  };
  const deleteCard = async (c: Card) => {
    if (!(await confirmDialog({ title: 'Delete this card?', body: c.hide ? 'Its box leaves the picture: the other cards of this picture no longer cover it.' : plainText(c.front).slice(0, 120), ok: 'Delete', danger: true }))) return;
    // a picture card takes its box with it; Undo puts the boxes back too
    const covers = new Map(data.cards.filter((x) => x.hide && x.hide.fileId === c.hide?.fileId).map((x) => [x.id, x.hide]));
    update((d) => ({ ...d, cards: deletePictureCard(d.cards, c) }));
    toast('Card deleted', { label: 'Undo', run: () => update((d) => (d.cards.some((x) => x.id === c.id) ? d : { ...d, cards: [...d.cards.map((x) => (covers.has(x.id) ? { ...x, hide: covers.get(x.id) } : x)), c] })) });
  };
  const addCard = () => {
    setMdMode(false);
    setQ('');
    setAdding(true);
  };

  const show = (at: { x: number; y: number }, items: (MenuItem | false | undefined)[]) => setMenu({ ...at, items: items.filter((m): m is MenuItem => !!m) });
  const under = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(8, r.right - 200), y: r.bottom + 6 };
  };
  const cardMenu = (e: React.MouseEvent, c: Card) => {
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    show(at, [
      { label: 'Edit', icon: 'edit', run: () => setEditing(c.id) },
      { label: c.off ? 'Put back in rotation' : 'Take out of rotation', icon: 'eye', run: () => update((d) => setCardsOff(d, [c.id], !c.off)) },
      !!c.source?.itemId && { label: 'Show in notes', icon: 'link', run: () => (aimQuote(c.source!), openSource(c.source!)) },
      others.length > 0 && { label: 'Move to…', icon: 'cards', run: () => show(at, others.slice(0, 14).map(({ k }) => ({ label: k.title, run: () => moveCard(c.id, k) }))) },
      { label: 'Delete', icon: 'trash', danger: true, run: () => void deleteCard(c) },
    ]);
  };
  const more = (e: React.MouseEvent) =>
    show(under(e), [
      { label: details ? 'Hide details' : 'Details', icon: 'sliders', run: () => setDetails(!details) },
      { label: mdMode ? 'Show the cards' : 'Edit as text', icon: 'text', run: () => setMdMode(!mdMode) },
      !embedded && { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('deck', deck.id, { where: 'right' }) },
      embedded && !!onOpenWorkshop && { label: 'Open in Flashcards', icon: 'cards', run: onOpenWorkshop },
      { label: 'Review options', icon: 'clock', run: () => openStudyOptions(deck.id) },
      { label: deck.inactive ? 'Make active' : 'Make inactive', icon: 'eye', run: () => update((d) => setActive(d, [deck.id], !!deck.inactive)) },
      { label: 'Export', icon: 'download', run: () => openCardExport([deck.id]) },
      {
        label: 'Delete set',
        icon: 'trash',
        danger: true,
        run: () =>
          void confirmDialog({ title: `Delete “${deck.title}”?`, body: 'The set and its cards go to the Bin for 14 days.', ok: 'Delete', danger: true }).then((ok) => {
            if (!ok) return;
            deleteDeck(update, deck.id, deck.title);
            if (!embedded) nav.go('flashcards');
          }),
      },
    ]);

  const head = (
    <header className={embedded ? 'de-line' : 'page-head set-head'} style={{ ['--deck' as string]: deck.color }}>
      <div className="set-name">
        {!embedded && (
          <button className="icon-btn" onClick={() => nav.go('flashcards')} aria-label="Back to all sets" title="Back to all sets">
            <Icon name="chevronLeft" size={22} />
          </button>
        )}
        <input className="de-title" value={deck.title} size={Math.max(4, deck.title.length)} onChange={(e) => setDeck({ title: e.target.value })} aria-label="Set title" />
        <span className="set-sum">
          {s.total} card{s.total === 1 ? '' : 's'}
          {path && !embedded ? ` in ${path}` : ''}
          {deck.inactive ? ', inactive' : ''}
        </span>
      </div>
      <div className="cv-row">
        <button className={`btn primary ${embedded ? '' : 'big'}`} disabled={!s.due} onClick={() => nav.openTab('review', deck.id, { where: embedded ? 'right' : 'focus' })}>
          <Icon name="play" size={14} /> {s.due ? `Review ${s.due}` : 'All caught up'}
        </button>
        <button
          className="btn"
          aria-haspopup="menu"
          onClick={(e) =>
            show(under(e), [
              { label: 'Card', icon: 'plus', run: addCard },
              { label: 'Picture with hidden parts', icon: 'image', run: () => openHideParts({ deckId: deck.id }) },
              { label: 'Import a file', icon: 'upload', run: () => nav.openWorkshop({ panel: 'import' }) },
              { label: 'Make cards with Claude', icon: 'sparkle', run: () => nav.openWorkshop({ panel: 'tailor' }) },
            ])
          }
        >
          <Icon name="plus" size={14} /> New
        </button>
        <button className="icon-btn head-more" aria-label="More" title="More" aria-haspopup="menu" onClick={more}>
          <Icon name="more" size={18} stroke={2.4} />
        </button>
      </div>
    </header>
  );

  const body = (
    <>
      {details && (
        <div className="set-details">
          <input className="de-desc" value={deck.description ?? ''} placeholder="Description" onChange={(e) => setDeck({ description: e.target.value })} aria-label="Description" />
          <div className="de-meta">
            <label>
              Superset
              <select value={deck.groupId ?? ''} onChange={(e) => setDeck({ groupId: e.target.value || null })}>
                <option value="">None (top level)</option>
                {data.deckGroups
                  .map((g) => ({ g, label: pathLabel(data, g.id) }))
                  .sort((a, b) => a.label.localeCompare(b.label))
                  .map(({ g, label }) => (
                    <option key={g.id} value={g.id}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Library folder
              <select value={deck.folderId ?? ''} onChange={(e) => setDeck({ folderId: e.target.value || null })}>
                <option value="">None</option>
                {data.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Lecture note
              <select value={deck.sourceItemId ?? ''} onChange={(e) => setDeck({ sourceItemId: e.target.value || undefined })}>
                <option value="">None</option>
                {notes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
            </label>
            <span className="de-colors">
              {DECK_COLORS.map((c) => (
                <button key={c} className={`swatch ${deck.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => setDeck({ color: c })} />
              ))}
            </span>
          </div>
        </div>
      )}
      {mdMode ? (
        <DeckMarkdownEditor deck={deck} onDone={() => setMdMode(false)} />
      ) : (
        <>
          {cards.length > 8 && (
            <label className="pl-find on set-find">
              <Icon name="search" size={15} />
              <input placeholder="Find a card" aria-label="Find a card" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
            </label>
          )}
          <div className="tiles">
            {shown.map((c) =>
              editing === c.id ? (
                <div key={c.id} className="tile-form">
                  <CardForm deck={deck} card={c} onDone={() => setEditing(null)} />
                </div>
              ) : (
                <CardTile key={c.id} card={c} draggable={!embedded && others.length > 0} onEdit={() => setEditing(c.id)} onMenu={(e) => cardMenu(e, c)} />
              ),
            )}
            {adding ? (
              <div className="tile-form">
                <CardForm key={round} deck={deck} onDone={(saved) => (saved ? setRound(round + 1) : setAdding(false))} />
              </div>
            ) : (
              !q && (
                <button className="tile-new" onClick={addCard}>
                  <Icon name="plus" size={17} /> New card
                </button>
              )
            )}
          </div>
          {q && !shown.length && <p className="muted">No card matches “{q}”.</p>}
        </>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </>
  );

  if (embedded)
    return (
      <div className="deck-editor embedded">
        {head}
        {body}
      </div>
    );
  return (
    <>
      {head}
      <div className="page-body">{body}</div>
      {others.length > 0 && !mdMode && (
        <footer className="set-drops" aria-label="Other sets">
          <span>Drop a card on a set to move it</span>
          {others.map(({ k, path: p }) => (
            <button
              key={k.id}
              className={`set-drop ${dropOn === k.id ? 'drop' : ''}`}
              title={p ? `${p} › ${k.title}` : k.title}
              onClick={() => nav.openWorkshop({ panel: 'sets', deckId: k.id })}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(CARD_MIME)) return;
                e.preventDefault();
                setDropOn(k.id);
              }}
              onDragLeave={() => setDropOn('')}
              onDrop={(e) => {
                e.preventDefault();
                setDropOn('');
                const id = e.dataTransfer.getData(CARD_MIME);
                if (id) moveCard(id, k);
              }}
            >
              <span className="pl-dot" style={{ background: k.color }} />
              {k.title}
            </button>
          ))}
        </footer>
      )}
    </>
  );
}

const CARD_MIME = 'application/x-mystudy-card';

/** one card on the table; a click turns it over */
function CardTile({ card, draggable, onEdit, onMenu }: { card: Card; draggable: boolean; onEdit: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const [back, setBack] = useState(false);
  const answer = cardAnswer(card);
  return (
    <div
      className={`tile ${back ? 'back' : ''}`}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData(CARD_MIME, card.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onContextMenu={onMenu}
    >
      <div
        className="tile-face"
        role="button"
        tabIndex={0}
        aria-label={back ? 'Show the question' : 'Show the answer'}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a,button')) return;
          if (e.detail === 2) onEdit();
          else setBack(!back);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          setBack(!back);
        }}
      >
        <div className="tile-text" key={String(back)}>
          {card.hide ? (
            <>
              {!!card.front && !back && <Md src={card.front} />}
              <HiddenPicture hide={card.hide} turned={back} small />
              {back && !!answer && <Md src={answer} />}
            </>
          ) : (
            <Md src={back ? answer || '_No answer written_' : card.type === 'gap' ? cardFace(card) : card.front} />
          )}
        </div>
        <span className="tile-kind">
          {back ? 'Back' : TYPE_NAME[card.type]}
          {card.off && ' · out of rotation'}
        </span>
      </div>
      <button className="icon-btn tile-edit" onClick={onEdit} aria-label="Edit card" title="Edit (double-click)">
        <Icon name="edit" size={15} />
      </button>
    </div>
  );
}

/** the whole set as Card Markdown; saving keeps the learning progress of cards whose front didn't change */
function DeckMarkdownEditor({ deck, onDone }: { deck: Deck; onDone: () => void }) {
  const { data, update } = useStore();
  // saved Claude questions are shown too (@ask / @answer), so they can be edited or deleted here
  const [text, setText] = useState(() => deckMarkdown(data, deck, { asks: true }));
  const parsed = useMemo(() => parseCardMarkdown(text), [text]);
  const save = async () => {
    const gone = data.cards.filter((c) => c.deckId === deck.id).length - parsed.cards.length;
    if (gone > 0 && !(await confirmDialog({ title: `Delete ${gone} card${gone === 1 ? '' : 's'}?`, body: 'The text holds fewer cards than the set. The missing ones are deleted.', ok: 'Delete and save', danger: true }))) return;
    update((d) => {
      const old = d.cards.filter((c) => c.deckId === deck.id);
      const cards = keepBoxIds(importParsed(d, parsed, { intoDeckId: deck.id }).cards, d.cards);
      const taken = new Set<string>();
      const kept = cards.map((c) => {
        const prev = c.hide ? old.find((o) => o.hide?.ask === c.hide!.ask && !taken.has(o.id)) : old.find((o) => !o.hide && o.front === c.front && o.type === c.type);
        if (c.hide && prev) taken.add(prev.id);
        // a saved question that is still there keeps its date and how it was saved
        const asks = c.asks?.map((a) => {
          const p = prev?.asks?.find((x) => x.q === a.q);
          return p ? { ...p, a: a.a } : a;
        });
        return prev ? { ...c, id: prev.id, srs: prev.srs, seenAt: prev.seenAt, off: prev.off, keptAt: prev.keptAt, createdAt: prev.createdAt, asks } : c;
      });
      return {
        ...d,
        decks: d.decks.map((k) => (k.id === deck.id ? { ...k, title: parsed.meta.deck || k.title, description: parsed.meta.description ?? k.description, updatedAt: Date.now() } : k)),
        cards: [...d.cards.filter((c) => c.deckId !== deck.id), ...kept],
      };
    });
    onDone();
  };
  return (
    <div className="md-editor">
      <MarkdownWithPreview text={text} setText={setText} parsed={parsed} />
      <div className="cv-row">
        <button className="btn primary" onClick={() => void save()} disabled={!parsed.cards.length}>
          Save {parsed.cards.length} cards
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ single card form */

/** the other answers each gap accepts, as chips under the text (they are the "a/b" in {{a/b}}) */
function GapVariations({ front, onChange, deckId }: { front: string; onChange: (front: string) => void; deckId: string }) {
  const { data } = useStore();
  const [typed, setTyped] = useState<Record<number, string>>({});
  const gaps = splitGaps(front).filter((p): p is Gap => typeof p !== 'string' && p.answers.length > 0);
  if (!gaps.length) return null;
  const modes = resolveOption(data, deckId, 'gapModes').value;
  const add = (i: number) => {
    const v = (typed[i] ?? '').trim();
    if (v && !gaps[i].answers.includes(v)) onChange(setGapAnswers(front, i, [...gaps[i].answers, v]));
    setTyped({ ...typed, [i]: '' });
  };
  return (
    <div className="gap-vars">
      <span className="cf-label">Also accept</span>
      {gaps.map((g, i) => (
        <div key={i} className="gv-row">
          <b>{g.answers[0]}</b>
          {g.answers.slice(1).map((a, j) => (
            <button key={a + j} type="button" className="gv-chip" title="Remove" aria-label={`Remove ${a}`} onClick={() => onChange(setGapAnswers(front, i, g.answers.filter((_, k) => k !== j + 1)))}>
              {a} <Icon name="x" size={11} />
            </button>
          ))}
          <input
            value={typed[i] ?? ''}
            placeholder="Another answer, then ↵"
            aria-label={`Another answer for ${g.answers[0]}`}
            onChange={(e) => setTyped({ ...typed, [i]: e.target.value })}
            onBlur={() => add(i)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.metaKey) return;
              e.preventDefault();
              add(i);
            }}
          />
        </div>
      ))}
      <p className="gv-note">
        {modes.length ? `Doesn’t matter: ${GAP_MODES.filter((m) => modes.includes(m.id)).map((m) => m.label.toLowerCase()).join(', ')}.` : 'Only the exact answer counts.'}{' '}
        <button type="button" className="so-link" onClick={() => openStudyOptions(deckId)}>
          Change
        </button>
      </p>
    </div>
  );
}

type CardFormProps = { deck: Deck; card?: Card; onDone: (saved?: boolean) => void; onAdd?: (c: Card) => void };

/** a picture card: the question and the notes here, the boxes and their answers in the picture window */
function PictureCardForm({ deck, card, onDone }: CardFormProps & { card: Card }) {
  const { update } = useStore();
  const [front, setFront] = useState(card.front);
  const [explanation, setExplanation] = useState(card.explanation ?? '');
  const [hint, setHint] = useState(card.hint ?? '');
  const edited = { front, explanation: explanation || undefined, hint: hint || undefined };
  const save = () => {
    update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, ...edited } : c)), decks: d.decks.map((k) => (k.id === deck.id ? { ...k, updatedAt: Date.now() } : k)) }));
    onDone(true);
  };
  return (
    <div className="card-form">
      <div className="cf-fields">
        <label>
          Question (may stay empty)
          <AutoArea rows={2} value={front} onChange={(e) => setFront(e.target.value)} />
        </label>
        <button className="btn" onClick={() => (save(), openHideParts({ cardId: card.id }))}>
          <Icon name="image" size={14} /> Edit the boxes
        </button>
        <More label="Explanation and hint" open={!!(card.explanation || card.hint)}>
          <label>
            Explanation, shown after answering
            <AutoArea rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
          </label>
          <label>
            Hint
            <input value={hint} onChange={(e) => setHint(e.target.value)} />
          </label>
        </More>
        <div className="cv-row">
          <button className="btn primary" onClick={save}>
            Save card
          </button>
          <button className="btn ghost" onClick={() => onDone()}>
            Cancel
          </button>
        </div>
      </div>
      <div className="cf-preview">
        <CardView key={JSON.stringify({ ...card, ...edited })} card={{ ...card, ...edited }} showAnswer />
      </div>
    </div>
  );
}

export function CardForm(props: CardFormProps) {
  return props.card?.hide ? <PictureCardForm {...props} card={props.card} /> : <TextCardForm {...props} />;
}

function TextCardForm({ deck, card, onDone, onAdd }: CardFormProps) {
  const { data, update } = useStore();
  const [type, setType] = useState<CardType>(card?.type ?? 'basic');
  const [front, setFront] = useState(card?.front ?? '');
  const [back, setBack] = useState(card?.back ?? '');
  const [options, setOptions] = useState(card?.options?.length ? card.options : [{ text: '', correct: true }, { text: '', correct: false }, { text: '', correct: false }]);
  const [truth, setTruth] = useState(card?.truth ?? true);
  const [explanation, setExplanation] = useState(card?.explanation ?? '');
  const [hint, setHint] = useState(card?.hint ?? '');
  const [srcItem, setSrcItem] = useState(card?.source?.itemId ?? deck.sourceItemId ?? '');
  const [srcAnchor, setSrcAnchor] = useState(card?.source?.anchor ?? (card?.source?.page ? `p${card.source.page}` : ''));
  const srcNote = data.items.find((i) => i.id === srcItem);
  const heads = srcNote?.kind === 'note' ? headingsOf(srcNote.content ?? '') : [];

  const draft: Card = {
    id: card?.id ?? 'draft',
    deckId: deck.id,
    type,
    front,
    back: type === 'basic' || type === 'mc' || type === 'tf' ? back || undefined : undefined,
    options: type === 'mc' ? options.filter((o) => o.text.trim()) : undefined,
    truth: type === 'tf' ? truth : undefined,
    explanation: explanation || undefined,
    hint: hint || undefined,
    source: srcItem
      ? {
          itemId: srcItem,
          title: srcNote?.title,
          ...(srcAnchor.startsWith('p') && /^p\d+$/.test(srcAnchor)
            ? { page: Number(srcAnchor.slice(1)) }
            : srcAnchor
              ? { anchor: srcAnchor, label: heads.find((h) => h.slug === srcAnchor)?.text }
              : {}),
          // the quoted words stay while the card points at the same place
          ...(card?.source?.quote && card.source.itemId === srcItem && srcAnchor === (card.source.anchor ?? (card.source.page ? `p${card.source.page}` : '')) ? { quote: card.source.quote } : {}),
        }
      : undefined,
    srs: card?.srs ?? newSrs(),
    createdAt: card?.createdAt ?? Date.now(),
    seenAt: card?.seenAt,
    asks: card?.asks,
    keptAt: card?.keptAt,
    off: card?.off,
    tags: card?.tags,
  };
  const valid = front.trim() && (type !== 'mc' || draft.options!.some((o) => o.correct)) && (type !== 'gap' || /\{\{[^}]+\}\}/.test(front));
  const save = () => {
    if (!valid) return;
    if (onAdd) return onAdd({ ...draft, id: uid('c') });
    update((d) => ({
      ...d,
      cards: card ? d.cards.map((c) => (c.id === card.id ? draft : c)) : [...d.cards, { ...draft, id: uid('c') }],
      decks: d.decks.map((k) => (k.id === deck.id ? { ...k, updatedAt: Date.now() } : k)),
    }));
    onDone(true);
  };

  return (
    <div className="card-form">
      <div className="cf-fields">
        <div className="seg">
          {(Object.keys(TYPE_NAME) as CardType[]).map((t) => (
            <button key={t} className={`tb-seg ${type === t ? 'on' : ''}`} onClick={() => setType(t)}>
              {TYPE_NAME[t]}
            </button>
          ))}
        </div>
        <label>
          {type === 'gap' ? 'Text with {{gaps}}' : type === 'tf' ? 'Statement' : 'Question'}
          <AutoArea rows={type === 'gap' ? 4 : 2} value={front} onChange={(e) => setFront(e.target.value)} placeholder={type === 'gap' ? 'The eigenvalues are the {{roots}} of the {{characteristic polynomial|χ}}.' : 'Use ==highlight==, $math$ …'} />
        </label>
        {type === 'gap' && <GapVariations front={front} onChange={setFront} deckId={deck.id} />}
        {type === 'basic' && (
          <label>
            Answer
            <AutoArea rows={2} value={back} onChange={(e) => setBack(e.target.value)} placeholder="Mark the key words with ==…==" />
          </label>
        )}
        {type === 'mc' && (
          <div className="cf-options">
            <span className="cf-label">Options (tick the right ones)</span>
            {options.map((o, i) => (
              <div key={i} className="cf-opt">
                <input type="checkbox" checked={o.correct} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, correct: e.target.checked } : x)))} aria-label="Correct" />
                <input value={o.text} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} placeholder={`Option ${i + 1}`} />
                <button className="icon-btn" aria-label="Remove option" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            <button className="btn ghost small" onClick={() => setOptions([...options, { text: '', correct: false }])}>
              <Icon name="plus" size={13} /> Option
            </button>
          </div>
        )}
        {type === 'tf' && (
          <div className="seg">
            <button className={`tb-seg ${truth ? 'on' : ''}`} onClick={() => setTruth(true)}>
              True
            </button>
            <button className={`tb-seg ${!truth ? 'on' : ''}`} onClick={() => setTruth(false)}>
              False
            </button>
          </div>
        )}
        <More label="Explanation, hint and source" open={!!(card?.explanation || card?.hint || card?.source)}>
          <label>
            Explanation, shown after answering
            <AutoArea rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
          </label>
          <label>
            Hint
            <input value={hint} onChange={(e) => setHint(e.target.value)} />
          </label>
          <div className="cf-source">
            <label>
              Answer is in
              <select
                value={srcItem}
                onChange={(e) => {
                  setSrcItem(e.target.value);
                  setSrcAnchor('');
                }}
              >
                <option value="">No link</option>
                {data.items
                  .filter((i) => i.kind === 'note' || i.kind === 'pdf')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
              </select>
            </label>
            {srcNote?.kind === 'note' && heads.length > 0 && (
              <label>
                Section
                <select value={srcAnchor} onChange={(e) => setSrcAnchor(e.target.value)}>
                  <option value="">Whole page</option>
                  {heads.map((h) => (
                    <option key={h.slug} value={h.slug}>
                      {'  '.repeat(h.level - 1)}
                      {h.text}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {srcNote?.kind === 'pdf' && (
              <label>
                Page
                <input type="number" min={1} value={srcAnchor.replace(/^p/, '')} onChange={(e) => setSrcAnchor(e.target.value ? `p${e.target.value}` : '')} />
              </label>
            )}
          </div>
        </More>
        <div className="cv-row">
          <button className="btn primary" disabled={!valid} onClick={save}>
            {card ? 'Save card' : 'Add card'}
          </button>
          {!onAdd && (
            <button className="btn ghost" onClick={() => onDone()}>
              {card ? 'Cancel' : 'Done'}
            </button>
          )}
        </div>
      </div>
      <div className="cf-preview">
        {front.trim() ? <CardView key={JSON.stringify(draft)} card={draft} showAnswer /> : <p className="muted">The card shows up here while you write.</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ markdown + preview */

function MarkdownWithPreview({ text, setText, parsed }: { text: string; setText: (s: string) => void; parsed: ParseResult }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const insert = (snippet: string) => {
    const el = ta.current;
    if (!el) return setText(text + snippet);
    const s = el.selectionStart;
    const e = el.selectionEnd;
    const sel = text.slice(s, e);
    const ins = snippet.replace('$SEL', sel);
    setText(text.slice(0, s) + ins + text.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + ins.length, s + ins.length);
    });
  };
  const counts = parsed.cards.reduce<Record<string, number>>((m, c) => ({ ...m, [c.type]: (m[c.type] ?? 0) + 1 }), {});
  return (
    <div className="mdp">
      <div className="mdp-edit">
        <div className="mdp-tools">
          <button onClick={() => insert('\n## Q: $SEL\nA: \n')}>Q</button>
          <button onClick={() => insert('\n## MC: $SEL\n- [x] \n- [ ] \n- [ ] \n')}>MC</button>
          <button onClick={() => insert('\n## GAP\n$SEL{{answer}}\n')}>GAP</button>
          <button onClick={() => insert('\n## TF: $SEL\n= true\n')}>TF</button>
          <span className="sep" />
          <button onClick={() => insert('==$SEL==')}>==mark==</button>
          <button onClick={() => insert('{{$SEL}}')}>{'{{gap}}'}</button>
          <button onClick={() => insert('$$SEL$')}>$math$</button>
          <button onClick={() => insert('\n? ')}>? explain</button>
          <button onClick={() => insert('\n@source [[#$SEL]]')}>@source</button>
        </div>
        <textarea ref={ta} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </div>
      <div className="mdp-preview">
        <p className="eyebrow">
          {parsed.cards.length} CARDS
          {Object.entries(counts).map(([t, n]) => ` · ${n} ${TYPE_NAME[t as CardType]}`)}
        </p>
        {parsed.errors.map((e, i) => (
          <p key={i} className="err">
            Line {e.line}: {e.message}
          </p>
        ))}
        <div className="mdp-cards">
          {parsed.cards.slice(0, 40).map((c, i) => (
            <CardView
              key={i + c.front}
              compact
              showAnswer
              card={{ ...c, asks: undefined, id: `p${i}`, deckId: '', srs: newSrs(), createdAt: 0, source: c.sourceRef ? { title: c.sourceRef.title || parsed.meta.source || 'the set’s lecture note', label: c.sourceRef.section, page: c.sourceRef.page } : undefined }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ new set */

const NEW_SET_TEMPLATE = `---
deck: My new set
---

## Q: What is …?
A: It is ==…==.

## MC: Which …?
- [x] right
- [ ] wrong
- [ ] wrong

## GAP
The {{answer}} goes here.

## TF: A statement.
= true
`;

/** the format guide's "Try it" hands its example over here */
const pendingText = { v: '' };

function NewSet() {
  const { data, update } = useStore();
  const nav = useNav();
  const [asText, setAsText] = useState(!!pendingText.v);
  const [text, setText] = useState(pendingText.v || NEW_SET_TEMPLATE);
  useEffect(() => {
    pendingText.v = '';
    newSetIn.v = '';
  }, []);
  const [title, setTitle] = useState('');
  // a set made inside an open superset lands in that superset
  const [groupId, setGroupId] = useState(() => [newSetIn.v, data.settings.ui['cards.group']].find((id) => id && data.deckGroups.some((g) => g.id === id)) ?? '');
  const [folderId, setFolderId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const parsed = useMemo(() => parseCardMarkdown(text), [text]);
  const place = { folderId: folderId || null, sourceItemId: sourceId || undefined };
  /** card by card: the first card makes the set, the rest goes on in its editor */
  const deck: Deck = useMemo(
    () => ({ id: uid('d'), title: '', folderId: null, color: DECK_COLORS[data.decks.length % DECK_COLORS.length], createdAt: Date.now(), updatedAt: Date.now(), origin: 'Workshop' }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const first = (c: Card) => {
    update((d) => ({ ...d, decks: [...d.decks, { ...deck, ...place, groupId: groupId || null, title: title.trim() || 'New set' }], cards: [...d.cards, c] }));
    justMade = deck.id;
    nav.openWorkshop({ panel: 'sets', deckId: deck.id });
  };
  const create = () => {
    let id = '';
    update((d) => {
      const r = importParsed(d, parsed, { ...place, title: title.trim() || undefined, origin: 'Workshop' });
      id = r.deck.id;
      return { ...d, deckGroups: r.deckGroups, decks: [...d.decks, { ...r.deck, groupId: r.deck.groupId ?? (groupId || null) }], cards: [...d.cards, ...r.cards] };
    });
    nav.openWorkshop({ panel: 'sets', deckId: id });
  };
  return (
    <div className="panel-col">
      <div className="ns-head">
        <input className="de-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name of the set" aria-label="Name of the set" />
        <button className="link" onClick={() => setAsText(!asText)}>
          {asText ? 'Card by card' : 'Write as text'}
        </button>
      </div>
      <More label="Where it belongs">
        <div className="de-meta">
          <label>
            Superset
            <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">None (top level)</option>
              {data.deckGroups
                .map((g) => ({ g, label: pathLabel(data, g.id) }))
                .sort((a, b) => a.label.localeCompare(b.label))
                .map(({ g, label }) => (
                  <option key={g.id} value={g.id}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Library folder
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">None</option>
              {data.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lecture note
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              <option value="">None</option>
              {data.items
                .filter((i) => i.kind === 'note' || i.kind === 'pdf')
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </More>
      {asText ? (
        <>
          <MarkdownWithPreview text={text} setText={setText} parsed={parsed} />
          <div className="cv-row">
            <button className="btn primary" disabled={!parsed.cards.length} onClick={create}>
              Create set with {parsed.cards.length} cards
            </button>
            <button className="link" onClick={() => nav.openWorkshop({ panel: 'guide' })}>
              How the format works
            </button>
          </div>
        </>
      ) : (
        <CardForm key={sourceId} deck={{ ...deck, sourceItemId: sourceId || undefined }} onAdd={first} onDone={() => undefined} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ import */

function ImportPreview({
  parsed,
  initialTitle,
  origin,
  onImported,
  prepare,
}: {
  parsed: ParseResult;
  initialTitle: string;
  origin: string;
  onImported?: () => void;
  /** the final cards (Anki: stores the pictures first) */
  prepare?: () => Promise<ParseResult>;
}) {
  const { data, update } = useStore();
  const nav = useNav();
  const [title, setTitle] = useState(parsed.meta.deck || initialTitle);
  const [folderId, setFolderId] = useState('');
  const [sourceId, setSourceId] = useState(() => {
    const t = parsed.meta.source?.toLowerCase();
    return (t && data.items.find((i) => i.title.toLowerCase() === t)?.id) || '';
  });
  const [into, setInto] = useState('');
  // where the set goes when no folder is picked: beside its lecture note, never in a new folder
  const autoFolder = data.folders.find((f) => f.id === setFolder(data, parsed.meta.folder, sourceId || undefined))?.name;
  useEffect(() => setTitle(parsed.meta.deck || initialTitle), [parsed, initialTitle]);
  const counts = parsed.cards.reduce<Record<string, number>>((m, c) => ({ ...m, [c.type]: (m[c.type] ?? 0) + 1 }), {});
  const linked = parsed.cards.filter((c) => c.sourceRef).length;
  const [saving, setSaving] = useState(false);
  const go = async () => {
    let final = parsed;
    if (prepare) {
      setSaving(true);
      try {
        final = await prepare();
      } catch (e) {
        setSaving(false);
        return toast(`Import failed: ${(e as Error).message}`);
      }
      setSaving(false);
    }
    let id = '';
    update((d) => {
      const r = importParsed(d, final, { title, folderId: folderId || null, sourceItemId: sourceId || undefined, origin, intoDeckId: into || undefined });
      id = r.deck.id;
      const decks = into ? d.decks.map((k) => (k.id === into ? r.deck : k)) : [...d.decks, r.deck];
      return { ...d, deckGroups: r.deckGroups, decks, cards: [...d.cards, ...r.cards] };
    });
    onImported?.();
    nav.openWorkshop({ panel: 'sets', deckId: id });
  };
  return (
    <div className="import-preview">
      <div className="ip-summary">
        <b>{parsed.cards.length} cards</b>
        <span className="muted">
          {Object.entries(counts)
            .map(([t, n]) => `${n} ${TYPE_NAME[t as CardType]}`)
            .join(' · ')}
          {linked ? ` · ${linked} linked to a note` : ''}
        </span>
        {parsed.errors.map((e, i) => (
          <p key={i} className="err">
            {e.line ? `Line ${e.line}: ` : ''}
            {e.message}
          </p>
        ))}
      </div>
      {parsed.cards.length > 0 && (
        <>
          <div className="ip-form">
            <label>
              Add to
              <select value={into} onChange={(e) => setInto(e.target.value)}>
                <option value="">a new set</option>
                {data.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </label>
            {!into && (
              <label>
                Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
            )}
            <button className="btn primary" disabled={saving} onClick={() => void go()}>
              {saving ? 'Storing pictures…' : `Import ${parsed.cards.length} cards`}
            </button>
          </div>
          <More label="Folder and lecture note">
          <div className="de-meta">
            {!into && (
              <label>
                Library folder
                <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                  <option value="">{autoFolder ? `${autoFolder} (automatic)` : 'None'}</option>
                  {data.folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Links go to
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">{parsed.meta.source ? `${parsed.meta.source} (from the file)` : 'No lecture note'}</option>
                {data.items
                  .filter((i) => i.kind === 'note' || i.kind === 'pdf')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          </More>
          <div className="mdp-cards grid">
            {parsed.cards.slice(0, 12).map((c, i) => (
              <CardView
                key={i}
                compact
                showAnswer
                card={{ ...c, asks: undefined, id: `i${i}`, deckId: '', srs: newSrs(), createdAt: 0, source: c.sourceRef ? resolveSource(c.sourceRef, data.items, data.items.find((x) => x.id === sourceId)) : undefined }}
              />
            ))}
          </div>
          {parsed.cards.length > 12 && <p className="muted center">… and {parsed.cards.length - 12} more</p>}
        </>
      )}
    </div>
  );
}

function FileDrop({ onFiles, label, hint, accept }: { onFiles: (f: File[]) => void; label: string; hint?: string; accept: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`file-drop ${over ? 'over' : ''}`}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <Icon name="upload" size={26} />
      <b>{label}</b>
      <span className="muted">{hint ?? 'or click to choose a file'}</span>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </div>
  );
}

const CARD_ACCEPT = '.md,.markdown,.txt,.csv,.tsv,.apkg,.colpkg';

/** an Anki package read for import: the cards follow the card layout; pictures are stored only when importing */
function useAnkiImport() {
  const [pkg, setPkg] = useState<AnkiPackage | null>(null);
  const { layouts, setLayout, previewMedia } = useAnkiLayouts(pkg);
  const parsed = useMemo(() => (pkg ? ankiToParsed(pkg, layouts, previewMedia) : null), [pkg, layouts, previewMedia]);
  const prepare = async (): Promise<ParseResult> => {
    if (!pkg) return { meta: {}, cards: [], errors: [] };
    const stored = new Map<string, string>();
    for (const name of usedMedia(pkg, layouts)) stored.set(name, await storeImage(new Blob([pkg.media.get(name)! as BlobPart], { type: mimeOf(name) })));
    return ankiToParsed(pkg, layouts, (n) => stored.get(n));
  };
  return { pkg, setPkg, layouts, setLayout, previewMedia, parsed, prepare };
}

/** read a dropped / chosen card file: Anki packages and Anki text exports as packages (card layout), the rest as cards */
async function readForImport(f: File): Promise<{ pkg: AnkiPackage } | { parsed: ParseResult }> {
  if (/\.(apkg|colpkg)$/i.test(f.name)) {
    const { readApkg } = await import('../lib/apkg');
    return { pkg: await readApkg(await f.arrayBuffer()) };
  }
  const text = await f.text();
  if (/^#separator:/m.test(text) || (/\.txt$/i.test(f.name) && /\t/.test(text) && !/^##\s/m.test(text))) {
    const pkg = ankiTextToPackage(text);
    if (pkg.notes.length) return { pkg };
  }
  return { parsed: parseAnyCardText(f.name, text) };
}

/** files dropped anywhere on a panel (not only on its drop box) */
function panelDrop(onFile: (f: File) => void) {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      onFile(e.dataTransfer.files[0]);
    },
  };
}

/** this package has sounds for cards imported from it before audio was kept → offer to add them (lib/ankiAudio.ts) */
function RestoreAudioHint({ pkg, layouts }: { pkg: AnkiPackage; layouts: AnkiLayouts }) {
  const { data, update } = useStore();
  const n = useMemo(() => restorableCount(pkg, layouts, data.cards), [pkg, layouts, data.cards]);
  const [busy, setBusy] = useState(false);
  if (!n) return null;
  const add = async () => {
    setBusy(true);
    try {
      const r = await restoreSounds(pkg, layouts, data.cards);
      if (r) {
        update(r.apply);
        toast(`Audio added to ${r.count} card${r.count === 1 ? '' : 's'}.`);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="restore-audio">
      <Icon name="sound" size={18} />
      <span>
        <b>{n} card{n === 1 ? '' : 's'} you imported earlier</b> from this deck {n === 1 ? 'has' : 'have'} no audio yet. Add the sounds from this file to {n === 1 ? 'it' : 'them'}{' '}
        (nothing else changes), or import the deck again below.
      </span>
      <button className="btn primary" onClick={() => void add()} disabled={busy}>
        {busy ? 'Adding…' : 'Add audio'}
      </button>
    </div>
  );
}

function ImportPanel() {
  const [plain, setPlain] = useState<ParseResult | null>(null);
  const anki = useAnkiImport();
  const [name, setName] = useState('');
  const [paste, setPaste] = useState('');
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const reset = () => {
    anki.setPkg(null);
    setPlain(null);
    setPaste('');
    setPasting(false);
  };
  const read = async (f: File) => {
    setPasting(false);
    setBusy(true);
    try {
      setName(f.name.replace(/\.(cards\.md|md|csv|tsv|txt|apkg|colpkg)$/i, ''));
      const r = await readForImport(f);
      if ('pkg' in r) {
        anki.setPkg(r.pkg);
        setPlain(null);
      } else {
        anki.setPkg(null);
        setPlain(r.parsed);
      }
    } catch (e) {
      anki.setPkg(null);
      setPlain({ meta: {}, cards: [], errors: [{ line: 0, message: (e as Error).message }] });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const f = pendingImport.files.shift();
    if (f) void read(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const parsed = anki.parsed ?? plain;
  return (
    <div className="panel-col" {...panelDrop((f) => void read(f))}>
      {!parsed && !pasting && <FileDrop label="Drop a card file" hint="Anki (.apkg, .txt), CSV or Card Markdown" accept={CARD_ACCEPT} onFiles={(f) => void read(f[0])} />}
      {pasting && (
        <div className="paste-box">
          <textarea
            autoFocus
            placeholder="Card Markdown, CSV or an Anki text export"
            value={paste}
            onChange={(e) => {
              setPaste(e.target.value);
              setName('Pasted cards');
              const t = e.target.value;
              const pkg = /^#separator:/m.test(t) ? ankiTextToPackage(t) : null;
              anki.setPkg(pkg?.notes.length ? pkg : null);
              setPlain(t.trim() && !pkg?.notes.length ? parseAnyCardText('pasted', t) : null);
            }}
          />
        </div>
      )}
      <div className="cv-row">
        {parsed && !pasting && <span className="muted">{name}</span>}
        {(pasting || parsed) && (
          <button className="link" onClick={reset}>
            Choose another file
          </button>
        )}
        {!pasting && !parsed && (
          <button className="link" onClick={() => setPasting(true)}>
            Paste text instead
          </button>
        )}
      </div>
      {busy && <p className="muted">Reading…</p>}
      {anki.pkg && anki.pkg.notes.length > 0 && <RestoreAudioHint pkg={anki.pkg} layouts={anki.layouts} />}
      {anki.pkg && anki.pkg.notes.length > 0 && <AnkiLayoutEditor pkg={anki.pkg} layouts={anki.layouts} setLayout={anki.setLayout} media={anki.previewMedia} />}
      {parsed && <ImportPreview parsed={parsed} initialTitle={name} origin="Import" prepare={anki.pkg ? anki.prepare : undefined} />}
    </div>
  );
}

/* ------------------------------------------------------------------ Deck Tailor */

function DeckTailor() {
  const { data } = useStore();
  const nav = useNav();
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [text, setText] = useState('');
  const [fileName2, setFileName] = useState('');
  const [opts, setOpts] = useState({ highlights: true, choice: true, gaps: true, generate: true });
  const [sourceId, setSourceId] = useState('');
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status')
      .then(setStatus)
      .catch(() => setStatus({ available: false, hasKey: false, reason: 'The local MyStudy server is not running.' }));
  }, []);
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [busy]);
  const parsedResult = useMemo(() => (result ? parseCardMarkdown(result) : null), [result]);
  const source = data.items.find((i) => i.id === sourceId);

  // an Anki deck: Claude gets it as Card Markdown, built with the card layout (pictures stay out)
  const [pkg, setPkg] = useState<AnkiPackage | null>(null);
  const { layouts, setLayout, previewMedia } = useAnkiLayouts(pkg);
  useEffect(() => {
    if (!pkg) return;
    const p = ankiToParsed(pkg, layouts);
    if (!p.cards.length) return setError(p.errors[0]?.message ?? 'No cards in this file.');
    setError('');
    setText(toCardMarkdown(p.meta, p.cards.map((c) => ({ ...c, source: undefined }))));
  }, [pkg, layouts]);
  const readFile = async (f: File) => {
    setFileName(f.name);
    setError('');
    try {
      const r = await readForImport(f);
      if ('pkg' in r) {
        if (!r.pkg.notes.length) {
          setPkg(null);
          return setError(r.pkg.error ?? 'No notes in this file.');
        }
        setPkg(r.pkg);
      } else {
        setPkg(null);
        setText(await f.text());
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const run = async () => {
    setBusy(true);
    setError('');
    setResult('');
    setStarted(Date.now());
    try {
      const r = await api<{ markdown: string }>('/api/claude/tailor', {
        method: 'POST',
        json: {
          text,
          fileName: fileName2 || undefined,
          ...opts,
          sourceTitle: source?.title,
          sourceHeadings: source?.kind === 'note' ? headingsOf(source.content ?? '').map((h) => h.text) : undefined,
          extra,
        },
      });
      setResult(r.markdown);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel-col tailor" {...panelDrop((f) => !busy && !result && void readFile(f))}>
      <p className="ws-lead">Give Claude an old deck or your lecture notes. You get finished cards back, check them, and import them as a set.</p>
      {status && !status.available && (
        <p className="claude-status off">
          Claude is not set up: {status.reason ?? ''}{' '}
          <button className="link" onClick={() => (nav.go('settings'), requestSettings('claude'))}>
            Open Settings
          </button>
        </p>
      )}

      {!result ? (
        <>
          <div className="ws-src">
            <FileDrop
              label={fileName2 ? fileName2 : 'Drop a file'}
              hint={fileName2 ? 'Drop another one to replace it' : 'Anki, CSV or text'}
              accept=".csv,.tsv,.txt,.md,.markdown,.apkg,.colpkg"
              onFiles={(f) => void readFile(f[0])}
            />
            <textarea className="tailor-text" placeholder="Or paste cards or notes here" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {pkg && <AnkiLayoutEditor pkg={pkg} layouts={layouts} setLayout={setLayout} media={previewMedia} />}
          <input className="ws-wish" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Any wishes? For example: in German, at most 30 cards" aria-label="Wishes" />
          <More label="What Claude may do">
            <div className="ws-checks">
              {(
                [
                  ['highlights', 'Highlight the key words'],
                  ['choice', 'Make multiple-choice cards'],
                  ['gaps', 'Make gap texts'],
                  ['generate', 'Write new cards from notes'],
                ] as const
              ).map(([k, label]) => (
                <label key={k}>
                  <input type="checkbox" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} /> {label}
                </label>
              ))}
            </div>
            <div className="de-meta">
              <label>
                Link the cards to a lecture note
                <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                  <option value="">None</option>
                  {data.items
                    .filter((i) => i.kind === 'note')
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </More>
          {error && <p className="err">{error}</p>}
          <div className="cv-row">
            <button className="btn primary big" disabled={!text.trim() || busy || !status?.available} onClick={() => void run()}>
              <Icon name="sparkle" size={16} /> {busy ? `Writing cards… ${Math.round((now - started) / 1000)} s` : 'Make cards'}
            </button>
            {busy && <span className="muted">This takes a minute or two for a big deck.</span>}
          </div>
        </>
      ) : (
        <>
          <MarkdownWithPreview text={result} setText={setResult} parsed={parsedResult!} />
          <div className="cv-row">
            <button className="btn ghost" onClick={() => setResult('')}>
              <Icon name="chevronLeft" size={14} /> Back
            </button>
            <button className="btn" onClick={() => downloadText(`${fileName(parsedResult?.meta.deck ?? 'tailored')}.cards.md`, result)}>
              <Icon name="download" size={14} /> Download .cards.md
            </button>
          </div>
          {parsedResult && <ImportPreview parsed={parsedResult} initialTitle={parsedResult.meta.deck ?? 'Tailored set'} origin="Deck Tailor" />}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ guide */

function FormatGuide() {
  const nav = useNav();
  return (
    <div className="panel-col guide">
      <p className="ws-lead">Sets can also be written as plain text. Claude knows the format too, through the MyStudy connector.</p>
      <div className="cv-row">
        <button
          className="btn primary"
          onClick={() => {
            pendingText.v = SAMPLE_CARDS;
            nav.openWorkshop({ panel: 'new' });
          }}
        >
          Try it with an example
        </button>
        <button className="btn" onClick={() => void navigator.clipboard?.writeText(CARD_FORMAT_GUIDE)}>
          Copy for a Claude chat
        </button>
        <button className="btn" onClick={() => downloadText('MyStudy-Card-Markdown-guide.md', CARD_FORMAT_GUIDE)}>
          Download
        </button>
      </div>
      <pre className="guide-pre">{CARD_FORMAT_GUIDE}</pre>
    </div>
  );
}
