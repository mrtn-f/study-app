/*
 * The "New card" window for selected words (selection menus of the text editor and the PDF view, ⌘K). The words come
 * from lib/textCardDom.ts, the card is built by lib/textCard.ts. Mounted once in App.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { uid } from '../lib/ids';
import { addTextCard, canGap, deckFor, makeGap, pickDeck, undoTextCard } from '../lib/textCard';
import { draftOf, paintPick, readPick, type PickDraft, type TextPick } from '../lib/textCardDom';
import { isMacPlatform } from '../lib/platform';
import { confirmDialog } from './Confirm';
import { Popover } from './FolderPicker';
import { Icon } from './Icon';
import { toast } from './Toast';
import '../styles/cardText.css';

const MOD = isMacPlatform ? '⌘' : 'Ctrl+';
const WIDTH = 380;
/** room the window needs below the words before it goes above them */
const HEIGHT = 400;

interface Open {
  pick: TextPick;
  draft: PickDraft;
  key: number;
}
let show: ((o: Open) => void) | null = null;
/** the words selected last: ⌘K takes the focus (and the selection) away */
let last: { pick: TextPick; at: number } | null = null;
if (typeof document !== 'undefined')
  document.addEventListener('selectionchange', () => {
    const pick = readPick();
    if (pick) last = { pick, at: Date.now() };
  });

export function openCardFromSelection(): boolean {
  const pick = readPick() ?? (last && last.pick.root.isConnected && Date.now() - last.at < 5 * 60_000 && readPick(last.pick.range));
  if (!pick || !show) return false;
  show({ pick, draft: draftOf(pick), key: Date.now() });
  return true;
}

/** back to the words, so the selection can be used again */
function reselect({ pick }: Open) {
  paintPick('card-pick', null);
  if (!pick.root.isConnected) return;
  if (!pick.pdf) pick.root.focus({ preventScroll: true });
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(pick.range);
}

export function CardFromTextHost() {
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    show = setOpen;
    return () => void (show = null);
  }, []);
  const close = useCallback(() => setOpen((o) => (o && window.setTimeout(() => reselect(o)), null)), []);
  return open && <CardWindow key={open.key} open={open} onClose={close} />;
}

function CardWindow({ open, onClose }: { open: Open; onClose: () => void }) {
  const { data, update } = useStore();
  const { pick, draft } = open;
  const item = data.items.find((i) => i.id === pick.itemId);
  const [type, setType] = useState<'basic' | 'gap'>('basic');
  const [front, setFront] = useState('');
  const [back, setBack] = useState(draft.words);
  const [gap, setGap] = useState(draft.gap.front);
  const [deckId, setDeckId] = useState(() => pickDeck(data, pick.itemId, data.settings.ui[`card.deck.${pick.itemId}`]));
  const [choosing, setChoosing] = useState(false);
  const [q, setQ] = useState('');
  const [marked, setMarked] = useState(false);
  const gapBox = useRef<HTMLTextAreaElement>(null);
  const frontBox = useRef<HTMLTextAreaElement>(null);
  const deck = data.decks.find((d) => d.id === deckId);
  const rect = useMemo(() => pick.range.getBoundingClientRect(), [pick]);

  useEffect(() => {
    paintPick('card-pick', pick.range);
    return () => paintPick('card-pick', null);
  }, [pick]);
  useEffect(() => (type === 'basic' ? frontBox : gapBox).current?.focus({ preventScroll: true }), [type]);

  const dirty = front !== '' || back !== draft.words || gap !== draft.gap.front;
  const state = useRef({ dirty, asking: false });
  state.current.dirty = dirty;
  const hold = useCallback(() => state.current.asking, []);
  const tryClose = useCallback(async () => {
    if (!state.current.dirty) return onClose();
    state.current.asking = true;
    const yes = await confirmDialog({ title: 'Discard this card?', ok: 'Discard', danger: true });
    state.current.asking = false;
    if (yes) onClose();
  }, [onClose]);

  const hasGap = /\{\{[^}]+\}\}/.test(gap);
  const ready = !!item && (type === 'basic' ? !!front.trim() && !!back.trim() : hasGap);

  const add = () => {
    if (!ready) return;
    const fresh = deck ? null : deckFor(data, item!, uid('d'));
    const id = uid('c');
    const into = deck?.id ?? fresh!.id;
    update((d) => {
      const next = addTextCard(d, { id, deck: fresh ?? into, type, front: type === 'basic' ? front : gap, back, source: { itemId: item!.id, title: item!.title, ...draft.source } });
      return { ...next, settings: { ...next.settings, ui: { ...next.settings.ui, [`card.deck.${item!.id}`]: into } } };
    });
    toast(`Card added to “${deck?.title ?? fresh!.title}”`, { label: 'Undo', run: () => update((d) => undoTextCard(d, id, fresh?.id)) });
    onClose();
  };

  const toggleGap = () => {
    const el = gapBox.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const next = makeGap(gap, a, b);
    if (next !== null) setGap(next);
    else if (!canGap(gap.slice(a, b))) toast('A formula with { } can’t be a gap');
    el.focus();
    setMarked(false);
  };

  const rows = (s: string) => Math.min(6, Math.max(1, s.split('\n').reduce((n, l) => n + Math.ceil((l.length + 1) / 42), 0)));
  const field = (label: string, value: string, set: (v: string) => void, ref?: React.Ref<HTMLTextAreaElement>) => (
    <label className="cft-field">
      <span>{label}</span>
      <textarea ref={ref} rows={rows(value)} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );
  const decks = data.decks.filter((d) => d.title.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.updatedAt - a.updatedAt);
  const choose = (id: string | null) => (setDeckId(id), setChoosing(false), setQ(''));

  // above the words when there is no room below them
  const up = rect.bottom + HEIGHT > window.innerHeight && rect.top > window.innerHeight - rect.bottom;
  const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - HEIGHT));
  const at = up ? { left: rect.left, bottom: window.innerHeight, top: Math.max(rect.top, Math.min(HEIGHT, window.innerHeight - 8)) } : { left: rect.left, bottom: top };

  return (
    <Popover at={at} width={Math.min(WIDTH, window.innerWidth - 16)} onClose={tryClose} hold={hold} sheet="New card">
      <div
        className="cft"
        onKeyDown={(e) => {
          e.stopPropagation();
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.preventDefault(), add();
          else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g' && type === 'gap') e.preventDefault(), toggleGap();
        }}
      >
        <div className="cft-head">
          <h3>New card</h3>
          <span className="seg-pick" role="tablist" aria-label="Card type">
            {(['basic', 'gap'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={type === t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>
                {t === 'basic' ? 'Question' : 'Gap'}
              </button>
            ))}
          </span>
        </div>
        {type === 'basic' ? (
          <>
            {field('Front', front, setFront, frontBox)}
            {field('Back', back, setBack)}
          </>
        ) : (
          <>
            <label className="cft-field">
              <span>Sentence</span>
              <textarea ref={gapBox} rows={rows(gap)} value={gap} onChange={(e) => setGap(e.target.value)} onSelect={(e) => setMarked(e.currentTarget.selectionEnd > e.currentTarget.selectionStart)} />
            </label>
            <button className="btn small cft-gap" disabled={!marked && hasGap} title={`${MOD}G`} onPointerDown={(e) => e.preventDefault()} onClick={toggleGap}>
              Make gap
            </button>
          </>
        )}
        {choosing && (
          <div className="cft-sets">
            <input
              className="fp-title"
              autoFocus
              placeholder="Search sets"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.metaKey && !e.ctrlKey && choose(decks[0]?.id ?? null)}
            />
            <div className="fp-list">
              {!q && item && (
                <button className={`fp-row ${deck ? '' : 'on'}`} onClick={() => choose(null)}>
                  <Icon name="plus" size={14} />
                  <span>New set: {item.title}</span>
                </button>
              )}
              {decks.map((d) => (
                <button key={d.id} className={`fp-row ${d.id === deck?.id ? 'on' : ''}`} onClick={() => choose(d.id)}>
                  <span className="dot" style={{ background: d.color }} />
                  <span>{d.title}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="cft-foot">
          <p>
            Into{' '}
            <button className="cft-set" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              {deck ? deck.title : `New set: ${item?.title ?? ''}`}
            </button>
            ,<br />
            linked to this place
          </p>
          <button className="btn primary" disabled={!ready} title={`${MOD}↵`} onClick={add}>
            Add card
          </button>
        </div>
      </div>
    </Popover>
  );
}
