/*
 * Flashcard Workshop: every card set, creating sets (card form or Card Markdown), importing files (Card Markdown, CSV,
 * Anki text / .apkg), the Deck Tailor (Claude upgrades a deck: highlights, multiple choice, gaps, links to a note;
 * then import or download) and the format guide with a live preview.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, CardSource, CardType, Dataset, Deck } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { parseCardMarkdown, toCardMarkdown, type ParseResult } from '../lib/cardFormat';
import { deckAskCount } from '../lib/asks';
import { chooseDialog } from './Confirm';
import { importParsed, newSrs, parseAnyCardText, resolveSource, toCsv, CSV_COLUMNS } from '../lib/importers';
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
import { CardView } from './CardView';
import { Icon } from './Icon';
import { requestSettings } from '../lib/settingsIndex';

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

/** downloads a set as Card Markdown; with saved Claude questions it asks first whether they go along (@ask lines) */
export async function downloadDeck(d: Dataset, deck: Deck) {
  const n = deckAskCount(d, deck.id);
  let asks = false;
  if (n) {
    const c = await chooseDialog({
      title: 'Include your questions to Claude?',
      body: `${n} saved question${n === 1 ? '' : 's'} and answer${n === 1 ? '' : 's'} on the cards of this set. They are written as @ask / @answer lines below each card and come back when the file is imported.`,
      ok: 'With questions',
      alt: 'Cards only',
    });
    if (!c) return;
    asks = c === 'ok';
  }
  downloadText(`${fileName(deck.title)}.cards.md`, deckMarkdown(d, deck, { asks }));
}

export function deckCsv(d: Dataset, deck: Deck) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const titleOf = titleOfFn(d);
  const ref = (s?: CardSource) => {
    if (!s) return '';
    const t = (s.itemId && titleOf(s.itemId)) || s.title || '';
    return s.page ? `[[${t}#p${s.page}]]` : s.label || s.anchor ? `[[${t}#${s.label ?? s.anchor}]]` : t ? `[[${t}]]` : '';
  };
  const rows = cards.map((c) => [
    c.type,
    c.front,
    c.type === 'tf' ? String(!!c.truth) : c.back ?? '',
    (c.options ?? []).map((o) => (o.correct ? '*' : '') + o.text).join('|'),
    c.explanation ?? '',
    ref(c.source),
    c.hint ?? '',
    (c.tags ?? []).join(' '),
  ]);
  return toCsv([[...CSV_COLUMNS], ...rows]);
}

export const fileName = (t: string) => t.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'cards';

/* ================================================================== page */

export function Workshop() {
  const nav = useNav();
  const { workshop } = nav;
  const tabs: { id: typeof workshop.panel; label: string; icon: string }[] = [
    { id: 'sets', label: 'Sets', icon: 'cards' },
    { id: 'new', label: 'New set', icon: 'plus' },
    { id: 'import', label: 'Import', icon: 'upload' },
    { id: 'tailor', label: 'Deck Tailor', icon: 'sparkle' },
    { id: 'guide', label: 'Format guide', icon: 'book' },
  ];
  return (
    <div className="page workshop">
      <header className="page-head">
        <div>
          <p className="eyebrow">CREATE · IMPORT · UPGRADE</p>
          <h1>Flashcard Workshop</h1>
        </div>
        <nav className="seg-tabs">
          {tabs.map((t) => (
            <button key={t.id} className={workshop.panel === t.id && !(t.id === 'sets' && workshop.deckId) ? 'on' : ''} onClick={() => nav.openWorkshop({ panel: t.id, deckId: '' })}>
              <Icon name={t.icon} size={15} /> {t.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="page-body">
        {workshop.panel === 'sets' && workshop.deckId ? (
          <DeckEditor deckId={workshop.deckId} onBack={() => nav.openWorkshop({ panel: 'sets', deckId: '' })} />
        ) : workshop.panel === 'sets' ? (
          <SetList />
        ) : workshop.panel === 'new' ? (
          <NewSet />
        ) : workshop.panel === 'import' ? (
          <ImportPanel />
        ) : workshop.panel === 'tailor' ? (
          <DeckTailor />
        ) : (
          <FormatGuide />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ sets */

function SetList() {
  const { data, update } = useStore();
  const nav = useNav();
  if (!data.decks.length)
    return (
      <div className="empty-hero">
        <Icon name="cards" size={36} />
        <h2>No card sets yet</h2>
        <p>Write a new set, import a file, or let the Deck Tailor turn your notes into cards.</p>
        <div className="cv-row">
          <button className="btn primary" onClick={() => nav.openWorkshop({ panel: 'new' })}>
            New set
          </button>
          <button className="btn" onClick={() => nav.openWorkshop({ panel: 'import' })}>
            Import
          </button>
        </div>
      </div>
    );
  return (
    <div className="deck-grid">
      {data.decks
        .slice()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((deck) => {
          const s = deckStats(data, deck);
          const src = deck.sourceItemId ? data.items.find((i) => i.id === deck.sourceItemId) : undefined;
          return (
            <div key={deck.id} className="deck-card" style={{ ['--deck' as string]: deck.color }}>
              <button className="deck-main" onClick={() => nav.openWorkshop({ panel: 'sets', deckId: deck.id })}>
                <span className="deck-stripe" />
                <b>{deck.title}</b>
                <span className="muted">
                  {s.total} cards · {s.due} due{deck.inactive ? ' · inactive' : ''}{deck.origin ? ` · ${deck.origin}` : ''}
                </span>
                {deck.groupId && <span className="deck-path">{pathLabel(data, deck.groupId)}</span>}
                {src && (
                  <span className="deck-src">
                    <Icon name="link" size={12} /> {src.title}
                  </span>
                )}
              </button>
              <div className="deck-actions">
                <button className="btn small primary" disabled={!s.due} onClick={() => nav.openTab('review', deck.id)}>
                  Review
                </button>
                <span className="deck-tools">
                  <button className="icon-btn" title="Edit" aria-label="Edit" onClick={() => nav.openWorkshop({ panel: 'sets', deckId: deck.id })}>
                    <Icon name="edit" size={15} />
                  </button>
                  <button className="icon-btn" title="Download as Card Markdown" aria-label="Download" onClick={() => void downloadDeck(data, deck)}>
                  <Icon name="download" size={15} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete set"
                  aria-label="Delete set"
                  onClick={() => deleteDeck(update, deck.id, deck.title)}
                >
                  <Icon name="trash" size={15} />
                </button>
                </span>
              </div>
            </div>
          );
        })}
    </div>
  );
}

/* ------------------------------------------------------------------ one set */

export function DeckEditor({
  deckId,
  onBack,
  embedded,
  onOpenWorkshop,
  onSource,
}: {
  deckId: string;
  onBack?: () => void;
  embedded?: boolean;
  onOpenWorkshop?: () => void;
  onSource?: (s: CardSource) => void;
}) {
  const { data, update } = useStore();
  const nav = useNav();
  const deck = data.decks.find((d) => d.id === deckId);
  const cards = useMemo(() => data.cards.filter((c) => c.deckId === deckId).sort((a, b) => a.createdAt - b.createdAt), [data.cards, deckId]);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [mdMode, setMdMode] = useState(false);
  const [q, setQ] = useState('');
  if (!deck) return <div className="view-empty">This set was deleted.</div>;
  const s = deckStats(data, deck);
  const setDeck = (patch: Partial<Deck>) => update((d) => ({ ...d, decks: d.decks.map((k) => (k.id === deckId ? { ...k, ...patch, updatedAt: Date.now() } : k)) }));
  const shown = q ? cards.filter((c) => plainText(`${c.front} ${c.back ?? ''} ${(c.options ?? []).map((o) => o.text).join(' ')}`).toLowerCase().includes(q.toLowerCase())) : cards;
  const notes = data.items.filter((i) => i.kind === 'note' || i.kind === 'pdf');

  return (
    <div className={`deck-editor ${embedded ? 'embedded' : ''}`}>
      <div className="de-head" style={{ ['--deck' as string]: deck.color }}>
        {onBack && (
          <button className="btn ghost small" onClick={onBack}>
            <Icon name="chevronLeft" size={14} /> All sets
          </button>
        )}
        <input className="de-title" value={deck.title} onChange={(e) => setDeck({ title: e.target.value })} aria-label="Set title" />
        <input className="de-desc" value={deck.description ?? ''} placeholder="Description" onChange={(e) => setDeck({ description: e.target.value })} aria-label="Description" />
        <div className="de-meta">
          <span>
            {s.total} cards · {s.due} due · {s.mature} learned
          </span>
          <label>
            Folder{' '}
            <select value={deck.folderId ?? ''} onChange={(e) => setDeck({ folderId: e.target.value || null })}>
              <option value="">—</option>
              {data.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Superset{' '}
            <select value={deck.groupId ?? ''} onChange={(e) => setDeck({ groupId: e.target.value || null })}>
              <option value="">— (top level)</option>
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
          <label className="de-active">
            <input type="checkbox" checked={!deck.inactive} onChange={(e) => update((d) => setActive(d, [deck.id], e.target.checked))} /> Active
          </label>
          <label>
            Lecture note{' '}
            <select value={deck.sourceItemId ?? ''} onChange={(e) => setDeck({ sourceItemId: e.target.value || undefined })}>
              <option value="">—</option>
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
        <div className="cv-row">
          <button className="btn primary" disabled={!s.due} onClick={() => nav.openTab('review', deck.id, { where: embedded ? 'right' : 'focus' })}>
            <Icon name="play" size={14} /> Review
          </button>
          {!embedded && (
            <button className="btn" onClick={() => nav.openTab('deck', deck.id, { where: 'right' })} title="Open this set in the Library workspace, next to your notes">
              <Icon name="columns" size={14} /> Open beside notes
            </button>
          )}
          {embedded && onOpenWorkshop && (
            <button className="btn" onClick={onOpenWorkshop}>
              Open in Workshop
            </button>
          )}
          <button className="btn" onClick={() => void downloadDeck(data, deck)}>
            <Icon name="download" size={14} /> .cards.md
          </button>
          <button className="btn" onClick={() => downloadText(`${fileName(deck.title)}.csv`, deckCsv(data, deck), 'text/csv')}>
            <Icon name="download" size={14} /> .csv
          </button>
          <button className={`btn ${mdMode ? 'on' : ''}`} onClick={() => setMdMode(!mdMode)}>
            <Icon name="edit" size={14} /> {mdMode ? 'Card list' : 'Edit as Markdown'}
          </button>
        </div>
      </div>

      {mdMode ? (
        <DeckMarkdownEditor deck={deck} onDone={() => setMdMode(false)} />
      ) : (
        <>
          <div className="de-toolbar">
            <label className="search-field">
              <Icon name="search" size={14} />
              <input placeholder="Search cards" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <button className="btn primary small" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} /> Add card
            </button>
          </div>
          {adding && <CardForm deck={deck} onDone={() => setAdding(false)} />}
          <div className="card-list">
            {shown.map((c, i) =>
              editing === c.id ? (
                <CardForm key={c.id} deck={deck} card={c} onDone={() => setEditing(null)} />
              ) : (
                <div key={c.id} className="card-row">
                  <span className="cr-n">{i + 1}</span>
                  <div className="cr-body">
                    <span className={`type-tag t-${c.type}`}>{TYPE_NAME[c.type]}</span>
                    <CardView card={c} showAnswer compact onSource={onSource ?? ((src) => src.itemId && nav.openItem(src.itemId, src.page ? `p${src.page}` : src.anchor, 'right'))} />
                  </div>
                  <div className="cr-actions">
                    <button className="icon-btn" aria-label="Edit card" onClick={() => setEditing(c.id)}>
                      <Icon name="edit" size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label="Delete card"
                      onClick={() => update((d) => ({ ...d, cards: d.cards.filter((x) => x.id !== c.id) }))}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </div>
              ),
            )}
            {!shown.length && <p className="muted center">{q ? 'No card matches.' : 'No cards yet — add one, or edit the set as Markdown.'}</p>}
          </div>
        </>
      )}
    </div>
  );
}

/** the whole set as Card Markdown; saving keeps the learning progress of cards whose front didn't change */
function DeckMarkdownEditor({ deck, onDone }: { deck: Deck; onDone: () => void }) {
  const { data, update } = useStore();
  // saved Claude questions are shown too (@ask / @answer), so they can be edited or deleted here
  const [text, setText] = useState(() => deckMarkdown(data, deck, { asks: true }));
  const parsed = useMemo(() => parseCardMarkdown(text), [text]);
  const save = () => {
    update((d) => {
      const old = d.cards.filter((c) => c.deckId === deck.id);
      const { cards } = importParsed(d, parsed, { intoDeckId: deck.id });
      const kept = cards.map((c) => {
        const prev = old.find((o) => o.front === c.front && o.type === c.type);
        // a saved question that is still there keeps its date and how it was saved
        const asks = c.asks?.map((a) => {
          const p = prev?.asks?.find((x) => x.q === a.q);
          return p ? { ...p, a: a.a } : a;
        });
        return prev ? { ...c, id: prev.id, srs: prev.srs, seenAt: prev.seenAt, createdAt: prev.createdAt, asks } : c;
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
        <button className="btn primary" onClick={save} disabled={!parsed.cards.length}>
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

function CardForm({ deck, card, onDone }: { deck: Deck; card?: Card; onDone: () => void }) {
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
        }
      : undefined,
    srs: card?.srs ?? newSrs(),
    createdAt: card?.createdAt ?? Date.now(),
    seenAt: card?.seenAt,
    asks: card?.asks,
  };
  const valid = front.trim() && (type !== 'mc' || draft.options!.some((o) => o.correct)) && (type !== 'gap' || /\{\{[^}]+\}\}/.test(front));
  const save = () => {
    if (!valid) return;
    update((d) => ({
      ...d,
      cards: card ? d.cards.map((c) => (c.id === card.id ? draft : c)) : [...d.cards, { ...draft, id: uid('c') }],
      decks: d.decks.map((k) => (k.id === deck.id ? { ...k, updatedAt: Date.now() } : k)),
    }));
    onDone();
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
          <textarea rows={type === 'gap' ? 4 : 2} value={front} onChange={(e) => setFront(e.target.value)} placeholder={type === 'gap' ? 'The eigenvalues are the {{roots}} of the {{characteristic polynomial|χ}}.' : 'Use ==highlight==, $math$ …'} />
        </label>
        {type === 'basic' && (
          <label>
            Answer
            <textarea rows={2} value={back} onChange={(e) => setBack(e.target.value)} placeholder="Mark the key words with ==…==" />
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
        <label>
          Explanation (shown after answering)
          <textarea rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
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
              <option value="">— no link —</option>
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
                <option value="">— whole page —</option>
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
        <div className="cv-row">
          <button className="btn primary" disabled={!valid} onClick={save}>
            {card ? 'Save card' : 'Add card'}
          </button>
          <button className="btn ghost" onClick={onDone}>
            Cancel
          </button>
        </div>
      </div>
      <div className="cf-preview">
        <p className="eyebrow">PREVIEW — TRY IT</p>
        {front.trim() ? <CardView key={JSON.stringify(draft)} card={draft} animate onAnswered={() => undefined} /> : <p className="muted">Start typing to see the card.</p>}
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

function NewSet() {
  const { data, update } = useStore();
  const nav = useNav();
  const [text, setText] = useState(NEW_SET_TEMPLATE);
  const [folderId, setFolderId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const parsed = useMemo(() => parseCardMarkdown(text), [text]);
  const create = () => {
    let id = '';
    update((d) => {
      const r = importParsed(d, parsed, { folderId: folderId || null, sourceItemId: sourceId || undefined, origin: 'Workshop' });
      id = r.deck.id;
      return { ...d, folders: r.folders, deckGroups: r.deckGroups, decks: [...d.decks, r.deck], cards: [...d.cards, ...r.cards] };
    });
    nav.openWorkshop({ panel: 'sets', deckId: id });
  };
  const blank = () => {
    const deck: Deck = { id: uid('d'), title: 'New set', folderId: folderId || null, sourceItemId: sourceId || undefined, color: DECK_COLORS[data.decks.length % DECK_COLORS.length], createdAt: Date.now(), updatedAt: Date.now(), origin: 'Workshop' };
    update((d) => ({ ...d, decks: [...d.decks, deck] }));
    nav.openWorkshop({ panel: 'sets', deckId: deck.id });
  };
  return (
    <div className="panel-col">
      <div className="panel-intro">
        <p>
          Write the cards in <b>Card Markdown</b> (see the Format guide) — or start an empty set and add cards one by one with the card form.
        </p>
        <div className="cv-row">
          <label>
            Folder{' '}
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">— none —</option>
              {data.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Link to lecture note{' '}
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              <option value="">— none —</option>
              {data.items
                .filter((i) => i.kind === 'note' || i.kind === 'pdf')
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
            </select>
          </label>
          <button className="btn" onClick={blank}>
            Empty set + card form
          </button>
        </div>
      </div>
      <MarkdownWithPreview text={text} setText={setText} parsed={parsed} />
      <div className="cv-row">
        <button className="btn primary" disabled={!parsed.cards.length} onClick={create}>
          Create set with {parsed.cards.length} cards
        </button>
      </div>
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
      return { ...d, folders: r.folders, deckGroups: r.deckGroups, decks, cards: [...d.cards, ...r.cards] };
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
            {!into && (
              <label>
                Folder
                <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                  <option value="">{parsed.meta.folder ? `${parsed.meta.folder} (from the file)` : '— none —'}</option>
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
                <option value="">{parsed.meta.source ? `${parsed.meta.source} (from the file)` : '— no lecture note —'}</option>
                {data.items
                  .filter((i) => i.kind === 'note' || i.kind === 'pdf')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
              </select>
            </label>
            <button className="btn primary" disabled={saving} onClick={() => void go()}>
              {saving ? 'Storing pictures…' : `Import ${parsed.cards.length} cards`}
            </button>
          </div>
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

function FileDrop({ onFiles, label, accept }: { onFiles: (f: File[]) => void; label: string; accept: string }) {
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
      <span className="muted">or click to choose a file</span>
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
  const [busy, setBusy] = useState(false);
  const read = async (f: File) => {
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
      <div className="two-col">
        <FileDrop label="Drop a card file" accept={CARD_ACCEPT} onFiles={(f) => void read(f[0])} />
        <div className="paste-box">
          <textarea
            placeholder={'…or paste Card Markdown, CSV or an Anki text export here'}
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
          <p className="muted small">
            Supported: <b>.cards.md</b> (Card Markdown), <b>.csv / .tsv</b> (columns type, front, back, options …, or just front, back), Anki <b>.apkg</b> (any Anki version, with
            pictures) and Anki “Notes in Plain Text” <b>.txt</b>. For Anki decks you choose what goes on the front and back below. Old decks without highlights or quiz cards? Try
            the <b>Deck Tailor</b>.
          </p>
        </div>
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
      <div className="tailor-intro">
        <span className="tailor-badge">
          <Icon name="sparkle" size={22} />
        </span>
        <div>
          <h2>Deck Tailor</h2>
          <p>
            Hand over an old deck (CSV, Anki, plain text) or lecture notes. Claude re-tailors it into MyStudy cards — key words highlighted, quiz and gap cards where they fit,
            each card linked to the section of your lecture note that explains it. Then import it as a new set or download the file.
          </p>
          <p className={`claude-status ${status?.available ? 'ok' : 'off'}`}>
            {status === null
              ? 'Checking Claude…'
              : status.available
                ? `Claude is ready (${status.via === 'cli' ? 'via your Claude Code login' : 'via your API key'}).`
                : `Claude is not set up: ${status.reason ?? ''} `}
            {status && !status.available && (
              <button className="link" onClick={() => (nav.go('settings'), requestSettings('claude'))}>
                Open Settings
              </button>
            )}
          </p>
        </div>
      </div>

      {!result ? (
        <>
          <div className="two-col">
            <FileDrop
              label={fileName2 ? `Loaded: ${fileName2}` : 'Drop a CSV, Anki (.apkg) or text file'}
              accept=".csv,.tsv,.txt,.md,.markdown,.apkg,.colpkg"
              onFiles={(f) => void readFile(f[0])}
            />
            <textarea className="tailor-text" placeholder="…or paste cards / notes here" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {pkg && <AnkiLayoutEditor pkg={pkg} layouts={layouts} setLayout={setLayout} media={previewMedia} />}
          <div className="tailor-opts">
            {(
              [
                ['highlights', 'Highlight the key words', 'Adds ==marks== that sweep in when a card is first shown'],
                ['choice', 'Make multiple-choice cards', 'Short answers become 3–4 options with plausible distractors'],
                ['gaps', 'Make gap texts', 'Definitions become fill-in-the-blank cards'],
                ['generate', 'Write cards from notes', 'If you give it notes instead of cards'],
              ] as const
            ).map(([k, label, desc]) => (
              <label key={k} className="check-row">
                <input type="checkbox" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
                <span>
                  <b>{label}</b>
                  <span className="muted">{desc}</span>
                </span>
              </label>
            ))}
            <label className="field">
              Link cards to this lecture note
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">— none —</option>
                {data.items
                  .filter((i) => i.kind === 'note')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              Anything else? (optional)
              <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. answer in German, max. 30 cards, focus on proofs" />
            </label>
          </div>
          {error && <p className="err">{error}</p>}
          <div className="cv-row">
            <button className="btn primary big" disabled={!text.trim() || busy || !status?.available} onClick={() => void run()}>
              <Icon name="sparkle" size={16} /> {busy ? `Tailoring… ${Math.round((now - started) / 1000)} s` : 'Tailor with Claude'}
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
  const [text, setText] = useState(SAMPLE_CARDS);
  const parsed = useMemo(() => parseCardMarkdown(text), [text]);
  return (
    <div className="panel-col guide">
      <div className="guide-cols">
        <div className="guide-text">
          <p>
            Card sets can be written as plain text in <b>MyStudy Card Markdown</b> (<code>.cards.md</code>) or as a CSV. Claude knows the format too: the MyStudy connector gives it
            this guide, so you can ask “make flashcards from this lecture and import them”.
          </p>
          <div className="cv-row">
            <button className="btn" onClick={() => downloadText('MyStudy-Card-Markdown-guide.md', CARD_FORMAT_GUIDE)}>
              <Icon name="download" size={14} /> Download guide
            </button>
            <button className="btn" onClick={() => void navigator.clipboard?.writeText(CARD_FORMAT_GUIDE)}>
              Copy for a Claude chat
            </button>
          </div>
          <pre className="guide-pre">{CARD_FORMAT_GUIDE}</pre>
        </div>
        <div className="guide-try">
          <p className="eyebrow">TRY IT — EDIT ON THE LEFT, CARDS ON THE RIGHT</p>
          <MarkdownWithPreview text={text} setText={setText} parsed={parsed} />
        </div>
      </div>
    </div>
  );
}

