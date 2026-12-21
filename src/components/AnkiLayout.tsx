/*
 * Card layout for Anki imports: for every note type in the package, which fields go on the front and which on the back
 * (drag the field chips between Front, Back and "Not shown", or use + / ×), and whether its notes become Q & A or gap
 * cards. A live preview shows one note as the card it becomes (‹ › to flip through the notes). Layouts are remembered
 * per note type name (ui 'anki.layouts', per device), so importing the next deck of that type starts the same way.
 */
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { useUi } from '../store';
import { defaultLayout, layoutFor, mimeOf, noteToCard, type AnkiLayout, type AnkiLayouts, type AnkiModel, type AnkiPackage, type MediaSrc } from '../lib/anki';
import { newSrs } from '../lib/importers';
import { CardView } from './CardView';
import { Icon } from './Icon';

const KEY = 'anki.layouts';
const MIME = 'application/x-mystudy-anki-field';

/** the saved layouts from ui (also outside the import screens) */
export function ankiLayouts(ui: Record<string, string | undefined>): AnkiLayouts {
  try {
    return JSON.parse(ui[KEY] ?? '{}') as AnkiLayouts;
  } catch {
    return {};
  }
}

/** the saved layouts + a setter that saves them (and the package's media as blob URLs for previews) */
export function useAnkiLayouts(pkg: AnkiPackage | null) {
  const { ui, setUi } = useUi();
  const saved = useMemo<AnkiLayouts>(() => ankiLayouts(ui), [ui]);
  const setLayout = (model: string, l: AnkiLayout | null) => {
    const next = { ...saved };
    if (l) next[model] = l;
    else delete next[model];
    setUi(KEY, JSON.stringify(next));
  };
  // pictures and sounds for the previews (stored for real only when importing)
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const m = new Map<string, string>();
    for (const [name, bytes] of pkg?.media ?? []) {
      const type = mimeOf(name);
      if (!type.startsWith('image/') && !type.startsWith('audio/')) continue;
      m.set(name, URL.createObjectURL(new Blob([bytes as BlobPart], { type })));
    }
    setUrls(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [pkg]);
  const previewMedia = useCallback<MediaSrc>((name) => urls.get(name), [urls]);
  return { layouts: saved, setLayout, previewMedia };
}

export function AnkiLayoutEditor({
  pkg,
  layouts,
  setLayout,
  media,
}: {
  pkg: AnkiPackage;
  layouts: AnkiLayouts;
  setLayout: (model: string, l: AnkiLayout | null) => void;
  media?: MediaSrc;
}) {
  const used = pkg.models.map((m) => ({ m, notes: pkg.notes.filter((n) => n.modelId === m.id) })).filter((x) => x.notes.length);
  const [open, setOpen] = useState(true);
  return (
    <section className="al">
      <button className="al-title" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        <b>Card layout</b>
        <span className="muted small">Choose what goes on the front and back of the cards{used.length > 1 ? ` — ${used.length} note types` : ''}</span>
      </button>
      {open &&
        used.map(({ m, notes }) => (
          <ModelLayout key={m.id} model={m} notes={notes} layout={layoutFor(m, layouts)} custom={!!layouts[m.name]} onChange={(l) => setLayout(m.name, l)} media={media} />
        ))}
    </section>
  );
}

type Side = 'front' | 'back' | 'pool';

function ModelLayout({
  model: m,
  notes,
  layout,
  custom,
  onChange,
  media,
}: {
  model: AnkiModel;
  notes: AnkiPackage['notes'];
  layout: AnkiLayout;
  custom: boolean;
  onChange: (l: AnkiLayout | null) => void;
  media?: MediaSrc;
}) {
  const [at, setAt] = useState(0);
  const [over, setOver] = useState<Side | null>(null);
  const note = notes[Math.min(at, notes.length - 1)];
  const pool = m.fields.filter((f) => !layout.front.includes(f) && !layout.back.includes(f));
  const card = noteToCard(m, note, layout, media);
  const sample = (f: string) =>
    (note.fields[m.fields.indexOf(f)] ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  /** move a field to a side, before `before` (or at the end) */
  const move = (name: string, to: Side, before?: string) => {
    const strip = (l: string[]) => l.filter((f) => f !== name);
    const put = (l: string[]) => {
      const out = strip(l);
      const i = before ? out.indexOf(before) : -1;
      out.splice(i < 0 ? out.length : i, 0, name);
      return out;
    };
    onChange({
      ...layout,
      front: to === 'front' ? put(layout.front) : strip(layout.front),
      back: to === 'back' ? put(layout.back) : strip(layout.back),
    });
  };
  const drop = (to: Side, before?: string) => (e: DragEvent) => {
    const name = e.dataTransfer.getData(MIME);
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    if (name !== before) move(name, to, before);
  };
  const zone = (side: Side) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(MIME)) return;
      e.preventDefault();
      setOver(side);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o === side ? null : o));
    },
    onDrop: drop(side),
  });
  const chip = (f: string, side: Side) => (
    <span
      key={f}
      className={`al-chip ${sample(f) ? '' : 'empty'}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(MIME, f);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => e.dataTransfer.types.includes(MIME) && e.preventDefault()}
      onDrop={drop(side, f)}
      title={sample(f) ? `In this note: ${sample(f).slice(0, 140)}` : 'Empty in this note'}
    >
      <span className="al-grip" aria-hidden>
        ⠿
      </span>
      {f}
      {side === 'pool' ? (
        <>
          <button className="al-add" onClick={() => move(f, 'front')} title="Show on the front">
            + Front
          </button>
          <button className="al-add" onClick={() => move(f, 'back')} title="Show on the back">
            + Back
          </button>
        </>
      ) : (
        <button className="al-x" onClick={() => move(f, 'pool')} title="Don’t show" aria-label={`Remove ${f}`}>
          ×
        </button>
      )}
    </span>
  );
  return (
    <div className="al-model">
      <div className="al-head">
        <b>{m.name}</b>
        <span className="muted small">
          {notes.length} note{notes.length === 1 ? '' : 's'} · fields: {m.fields.join(', ')}
        </span>
        <label className="al-type">
          Cards as
          <select value={layout.type} onChange={(e) => onChange({ ...layout, type: e.target.value as AnkiLayout['type'] })}>
            <option value="auto">{m.cloze ? 'Automatic (gap text)' : 'Automatic'}</option>
            <option value="basic">Question & answer</option>
            <option value="gap">Gap text (cloze)</option>
          </select>
        </label>
        {custom && (
          <button className="btn ghost small" onClick={() => onChange(null)} title={`Back to what the Anki template shows: ${defaultLayout(m).front.join(' + ')} | ${defaultLayout(m).back.join(' + ')}`}>
            Reset
          </button>
        )}
      </div>
      <div className="al-body">
        <div className="al-sides">
          {(['front', 'back'] as const).map((side) => (
            <div key={side} className={`al-side ${over === side ? 'over' : ''}`} {...zone(side)}>
              <p className="eyebrow">{side === 'front' ? 'FRONT' : layout.type === 'gap' || (layout.type === 'auto' && m.cloze) ? 'BACK (EXTRA)' : 'BACK'}</p>
              <div className="al-chips">
                {layout[side].map((f) => chip(f, side))}
                {!layout[side].length && <span className="muted small">{side === 'front' ? 'Drag a field here — cards need a front' : 'Drag fields here'}</span>}
              </div>
            </div>
          ))}
          <div className={`al-side pool ${over === 'pool' ? 'over' : ''}`} {...zone('pool')}>
            <p className="eyebrow">NOT SHOWN</p>
            <div className="al-chips">
              {pool.map((f) => chip(f, 'pool'))}
              {!pool.length && <span className="muted small">Every field is on the card. Drag one here to leave it out.</span>}
            </div>
          </div>
        </div>
        <div className="al-preview">
          <div className="al-nav">
            <button className="icon-btn" disabled={at <= 0} onClick={() => setAt(at - 1)} aria-label="Previous note">
              <Icon name="chevronLeft" size={15} />
            </button>
            <span className="muted small">
              Note {Math.min(at, notes.length - 1) + 1} of {notes.length}
            </span>
            <button className="icon-btn" disabled={at >= notes.length - 1} onClick={() => setAt(at + 1)} aria-label="Next note">
              <Icon name="chevronRight" size={15} />
            </button>
          </div>
          {card ? (
            <CardView compact showAnswer card={{ ...card, asks: undefined, id: `al-${m.id}-${at}`, deckId: '', srs: newSrs(), createdAt: 0 }} />
          ) : (
            <p className="muted small al-none">This note has nothing on the front with this layout, so it is left out.</p>
          )}
        </div>
      </div>
    </div>
  );
}
