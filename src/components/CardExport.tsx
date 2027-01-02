/*
 * Export flashcard sets (Flashcards page → Export, right-click a set / superset → Export…, ⌘K "Export flashcards"):
 * pick sets (supersets tick everything inside), then a format —
 *   Anki package (.apkg): one package, supersets become Anki sub-decks, pictures go along (lib/anki.ts writeAnkiPackage);
 *   Card Markdown (.cards.md) / CSV: one file, or a .zip with one file per set in superset folders.
 * Open with openCardExport(deckIds?).
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Dataset, DeckGroup } from '../types';
import { useStore } from '../store';
import { decksInGroup, pathLabel } from '../lib/supersets';
import { deckAskCount } from '../lib/asks';
import { fileUrl } from '../lib/api';
import { deckCsv, deckMarkdown, fileName } from '../lib/deckText';
import { Icon } from './Icon';
import { toast } from './Toast';

const EVENT = 'mystudy:card-export';
let handoff: string[] | undefined;
export function openCardExport(deckIds?: string[]) {
  handoff = deckIds;
  window.dispatchEvent(new Event(EVENT));
}

export function CardExportHost() {
  const [open, setOpen] = useState<string[] | null>(null);
  useEffect(() => {
    const on = () => setOpen(handoff ?? []);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return open ? <CardExportDialog initial={open} onClose={() => setOpen(null)} /> : null;
}

type Format = 'apkg' | 'md' | 'csv';
const FORMATS: { id: Format; label: string; ext: string; hint: string; icon: string }[] = [
  { id: 'apkg', label: 'Anki', ext: '.apkg', hint: 'Opens in Anki; supersets become sub-decks, pictures go along', icon: 'cards' },
  { id: 'md', label: 'Card Markdown', ext: '.cards.md', hint: 'MyStudy’s text format: every card type, links, highlights', icon: 'page' },
  { id: 'csv', label: 'CSV', ext: '.csv', hint: 'For spreadsheets and other apps', icon: 'text' },
];

async function save(blob: Blob, name: string) {
  const { shareFile } = await import('../native/share');
  await shareFile(blob, name);
}

const extOf = (type: string) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' })[type.split(';')[0]] ?? 'png';
async function readStored(id: string) {
  try {
    const r = await fetch(fileUrl(id));
    if (!r.ok) return null;
    const b = await r.blob();
    return { data: new Uint8Array(await b.arrayBuffer()), ext: extOf(b.type) };
  } catch {
    return null;
  }
}

/** Anki deck name of a set: its superset path + title, "::" between levels */
const ankiName = (d: Dataset, deckId: string) => {
  const k = d.decks.find((x) => x.id === deckId)!;
  const path = pathLabel(d, k.groupId);
  return [...(path ? path.split(' › ') : []), k.title].map((s) => s.replace(/::/g, ':')).join('::');
};

/** these sets as one Anki package, with their pictures and sounds */
export async function ankiBytes(d: Dataset, ids: string[]): Promise<Uint8Array> {
  const { writeApkg } = await import('../lib/apkg');
  return writeApkg(
    ids.map((id) => ({ name: ankiName(d, id), cards: d.cards.filter((c) => c.deckId === id) })),
    readStored,
  );
}

export async function exportSets(d: Dataset, ids: string[], format: Format, opts: { asks?: boolean } = {}) {
  const decks = ids.map((id) => d.decks.find((k) => k.id === id)!).filter(Boolean);
  if (!decks.length) return;
  const base = decks.length === 1 ? fileName(decks[0].title) : `Flashcards ${new Date().toISOString().slice(0, 10)}`;
  if (format === 'apkg') {
    const bytes = await ankiBytes(d, decks.map((k) => k.id));
    return save(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), `${base}.apkg`);
  }
  const ext = format === 'md' ? '.cards.md' : '.csv';
  const body = (id: string) => (format === 'md' ? deckMarkdown(d, d.decks.find((k) => k.id === id)!, opts) : deckCsv(d, d.decks.find((k) => k.id === id)!));
  const mime = format === 'md' ? 'text/markdown' : 'text/csv';
  if (decks.length === 1) return save(new Blob([body(decks[0].id)], { type: `${mime};charset=utf-8` }), `${base}${ext}`);
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const used = new Set<string>();
  for (const k of decks) {
    const folder = pathLabel(d, k.groupId).split(' › ').filter(Boolean).map(fileName).join('/');
    let path = `${folder ? `${folder}/` : ''}${fileName(k.title)}`;
    for (let n = 2; used.has(path); n++) path = `${folder ? `${folder}/` : ''}${fileName(k.title)} ${n}`;
    used.add(path);
    zip.file(`${path}${ext}`, body(k.id));
  }
  return save(await zip.generateAsync({ type: 'blob' }), `${base}.zip`);
}

function CardExportDialog({ initial, onClose }: { initial: string[]; onClose: () => void }) {
  const { data, update } = useStore();
  const ui = data.settings.ui;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initial.length ? initial : data.decks.filter((k) => !k.inactive).map((k) => k.id)));
  const [format, setFormat] = useState<Format>(() => (['apkg', 'md', 'csv'].includes(ui['cards.exportFormat'] ?? '') ? (ui['cards.exportFormat'] as Format) : 'apkg'));
  const [asks, setAsks] = useState(false);
  const [busy, setBusy] = useState(false);
  const ids = data.decks.filter((k) => picked.has(k.id)).map((k) => k.id);
  const cards = data.cards.filter((c) => picked.has(c.deckId)).length;
  const askCount = useMemo(() => ids.reduce((n, id) => n + deckAskCount(data, id), 0), [data, ids]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose());
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  const toggle = (list: string[]) => {
    const on = list.length > 0 && list.every((id) => picked.has(id));
    const next = new Set(picked);
    for (const id of list) on ? next.delete(id) : next.add(id);
    setPicked(next);
  };
  const box = (list: string[]) => {
    const n = list.filter((id) => picked.has(id)).length;
    return n === 0 ? '' : n === list.length ? '✓' : '–';
  };
  const tree = (parent: string | null, depth: number): JSX.Element[] => {
    const groups = data.deckGroups.filter((g) => (g.parentId ?? null) === parent).sort((a, b) => a.title.localeCompare(b.title));
    const sets = data.decks.filter((k) => (k.groupId ?? null) === parent || (parent === null && k.groupId && !data.deckGroups.some((g) => g.id === k.groupId)));
    return [
      ...groups.flatMap((g: DeckGroup) => {
        const inside = decksInGroup(data, g.id).map((k) => k.id);
        if (!inside.length) return [];
        return [
          <button key={g.id} className="cx-row" style={{ paddingLeft: 8 + depth * 18 }} onClick={() => toggle(inside)}>
            <span className="pick-box">{box(inside)}</span>
            <Icon name="folder" size={14} /> <b>{g.title}</b>
            <span className="muted small">{inside.length} sets</span>
          </button>,
          ...tree(g.id, depth + 1),
        ];
      }),
      ...sets.map((k) => (
        <button key={k.id} className="cx-row" style={{ paddingLeft: 8 + depth * 18 }} onClick={() => toggle([k.id])}>
          <span className="pick-box">{box([k.id])}</span>
          <span className="cx-dot" style={{ background: k.color }} /> {k.title}
          <span className="muted small">
            {data.cards.filter((c) => c.deckId === k.id).length} cards{k.inactive ? ' · inactive' : ''}
          </span>
        </button>
      )),
    ];
  };

  const run = async () => {
    update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, 'cards.exportFormat': format } } }));
    setBusy(true);
    try {
      await exportSets(data, ids, format, { asks });
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const all = data.decks.map((k) => k.id);

  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal nx-modal cx-modal" role="dialog" aria-label="Export flashcards">
        <h2>Export flashcards</h2>
        <p className="muted nx-sub">
          {ids.length} set{ids.length === 1 ? '' : 's'} · {cards} cards
        </p>
        <div className="nx-formats" role="radiogroup" aria-label="Format">
          {FORMATS.map((f) => (
            <button key={f.id} role="radio" aria-checked={format === f.id} className={`nx-format ${format === f.id ? 'on' : ''}`} onClick={() => setFormat(f.id)}>
              <Icon name={f.icon} size={22} />
              <b>
                {f.label} <small>{f.ext}</small>
              </b>
              <span>{f.hint}</span>
            </button>
          ))}
        </div>
        <div className="cx-head">
          <p className="eyebrow">SETS</p>
          <button className="btn ghost small" onClick={() => toggle(all)}>
            {all.every((id) => picked.has(id)) ? 'None' : 'All'}
          </button>
        </div>
        <div className="cx-list">{tree(null, 0)}</div>
        {format === 'md' && askCount > 0 && (
          <button className="nx-row nx-toggle" role="switch" aria-checked={asks} onClick={() => setAsks(!asks)}>
            <span>
              <b>Questions to Claude ({askCount})</b>
              <small className="muted">As @ask / @answer lines below each card; they come back when the file is imported</small>
            </span>
            <span className={`nm-switch ${asks ? 'on' : ''}`} aria-hidden="true" />
          </button>
        )}
        {format === 'apkg' && <p className="muted small cx-note">Multiple choice and true / false cards become question & answer cards in Anki; gap texts become cloze cards. Cards start as new in Anki.</p>}
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" autoFocus onClick={() => void run()} disabled={busy || !ids.length}>
            <Icon name="download" size={14} /> {busy ? 'Exporting…' : format !== 'apkg' && ids.length > 1 ? 'Export .zip' : 'Export'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
