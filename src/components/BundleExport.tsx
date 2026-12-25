/*
 * Export documents together with the flashcard sets and quizzes made from them as one MyStudy file (lib/studyFile.ts).
 * Importing it (Library → Import) brings everything back with the links between them. Opened with openBundleExport from
 * the share menu, the document menu, the file explorer (also for several files and folders) and ⌘K; mounted in App.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Dataset, Item } from '../types';
import { useStore } from '../store';
import { NATIVE } from '../native/platform';
import { inLibrary } from '../lib/spaces';
import { isInside, type Picked } from '../lib/explorer';
import { connectedTo, extrasFor, itemsWith, packStudyFile, STUDY_EXT } from '../lib/studyFile';
import { exportName } from '../lib/nbExport';
import { canShareFiles, downloadBlob, fileBytes, shareBlob } from '../lib/notebookExport';
import { Icon } from './Icon';
import { toast } from './Toast';

const EVENT = 'mystudy:bundle-export';
let handoff: Picked = { items: [], folders: [] };
export function openBundleExport(p: Picked) {
  handoff = p;
  window.dispatchEvent(new Event(EVENT));
}

export function BundleExportHost() {
  const [p, setP] = useState<Picked | null>(null);
  useEffect(() => {
    const show = () => setP(handoff);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return p ? <BundleSheet p={p} onClose={() => setP(null)} /> : null;
}

/** the chosen files plus everything in the chosen folders */
function chosen(d: Dataset, p: Picked) {
  const folderIds = d.folders.filter((f) => inLibrary(f) && p.folders.some((id) => isInside(d, f.id, id))).map((f) => f.id);
  const items = d.items.filter((i) => p.items.includes(i.id) || (i.folderId && folderIds.includes(i.folderId) && inLibrary(i)));
  return { folderIds, items };
}

const s = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function BundleSheet({ p, onClose }: { p: Picked; onClose: () => void }) {
  const { data } = useStore();
  const { items, folderIds } = useMemo(() => chosen(data, p), [data, p]);
  const [linkedDocs, setLinkedDocs] = useState(true);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => {
    const out = new Map<string, Item>(items.map((i) => [i.id, i]));
    for (const i of items) for (const x of itemsWith(i, data.items, linkedDocs)) out.set(x.id, x);
    return [...out.values()];
  }, [items, data.items, linkedDocs]);
  const extraDocs = useMemo(() => {
    const n = (linked: boolean) => new Set([...items, ...items.flatMap((i) => itemsWith(i, data.items, linked))].map((x) => x.id)).size;
    return n(true) - n(false);
  }, [items, data.items]);
  const { decks, quizzes } = useMemo(() => connectedTo(data, items.map((i) => i.id)), [data, items]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);
  const toggle = (id: string) => setOff((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set([...o, id])));

  const run = async (how: 'save' | 'share') => {
    setBusy(true);
    try {
      const extras = extrasFor(data, all, {
        folderIds,
        deckIds: decks.filter((k) => !off.has(k.id)).map((k) => k.id),
        quizIds: quizzes.filter((z) => !off.has(z.id)).map((z) => z.id),
      });
      const { bytes, problems } = await packStudyFile(all, fileBytes, extras);
      const one = p.folders.length === 1 && !p.items.length ? data.folders.find((f) => f.id === p.folders[0])?.name : items.length === 1 ? items[0].title.replace(/\.pdf$/i, '') : undefined;
      const name = `${exportName(one ?? `${items[0].title.replace(/\.pdf$/i, '')} and ${items.length - 1} more`)}${STUDY_EXT}`;
      const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
      if (how === 'share') {
        if (!(await shareBlob(blob, name))) return setBusy(false);
      } else {
        downloadBlob(blob, name);
        toast(`Exported “${name}”`);
      }
      if (problems.length) toast(`Exported, but ${[...new Set(problems)].join('; ')}`);
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
      setBusy(false);
    }
  };
  const check = (id: string, title: string, hint: string) => (
    <label key={id} className="nbx-check">
      <input type="checkbox" checked={!off.has(id)} onChange={() => toggle(id)} />
      <span>
        {title}
        <small>{hint}</small>
      </span>
    </label>
  );
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal ul-modal" role="dialog" aria-modal="true" aria-label="Export as a bundle">
        <h2>Export {items.length === 1 ? `“${items[0].title}”` : s(items.length, 'document')} as a bundle</h2>
        {items.length ? (
          <>
            <p className="muted">One MyStudy file. Import it in MyStudy and the documents, cards and quizzes are linked as they are here.</p>
            <div className="ul-list">
              {decks.length > 0 && <p className="fp-k">Flashcards</p>}
              {decks.map((k) => check(k.id, k.title, `${s(data.cards.filter((c) => c.deckId === k.id).length, 'card')}, without your review dates`))}
              {quizzes.length > 0 && <p className="fp-k">Quizzes</p>}
              {quizzes.map((z) => check(z.id, z.title, `${s(z.questions.length, 'question')}, without your results`))}
              {!decks.length && !quizzes.length && <p className="ul-none">No cards or quizzes are linked to {items.length === 1 ? 'this document' : 'these documents'}, so the bundle holds only {items.length === 1 ? 'the document' : 'the documents'}.</p>}
              {extraDocs > 0 && (
                <label className="nbx-check">
                  <input type="checkbox" checked={linkedDocs} onChange={(e) => setLinkedDocs(e.target.checked)} />
                  <span>
                    {s(extraDocs, 'more document')} linked from a PDF’s workspace
                    <small>Otherwise those cards can’t open anything after importing</small>
                  </span>
                </label>
              )}
            </div>
          </>
        ) : (
          <p className="ul-none">There are no documents in {p.folders.length === 1 ? 'this folder' : 'these folders'}.</p>
        )}
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {canShareFiles() && (
            <button className={`btn ${NATIVE ? 'primary' : ''}`} disabled={busy || !items.length} onClick={() => void run('share')}>
              <Icon name="upload" size={14} /> Share…
            </button>
          )}
          {!NATIVE && (
            <button className="btn primary" disabled={busy || !items.length} onClick={() => void run('save')}>
              <Icon name="download" size={14} /> {busy ? 'Exporting…' : 'Export'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
