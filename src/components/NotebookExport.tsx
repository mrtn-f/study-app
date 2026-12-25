/*
 * Export a notebook (GoodNotes-style sheet): PDF or page images (PNG / JPEG, in a zip when there are several), all
 * pages or a range, image resolution, with or without the paper. A live preview shows the first exported page exactly
 * as it comes out. "Share…" hands the file to the share sheet (always on the iPad / iPhone), "Save" downloads it
 * (the Mac app asks where). Opened with openNotebookExport(itemId) from openExport.ts (document menu, share, the file
 * explorer's right-click menu) and ⌘K; mounted once in App (<NotebookExportHost />). Choices are remembered (ui['nb.export']).
 */
import { useEffect, useState } from 'react';
import { useStore, useUi } from '../store';
import { NATIVE } from '../native/platform';
import { parsePages } from '../lib/notebook';
import type { ExportFormat } from '../lib/nbExport';
import { canShareFiles, downloadBlob, exportNotebook, shareBlob } from '../lib/notebookExport';
import { Icon } from './Icon';
import { toast } from './Toast';
import { printNotebook } from './DocMenu';
import { useBundle } from './BundleExport';

const EVENT = 'mystudy:nb-export';
type Kind = 'pdf' | 'images' | 'mystudy';
let handoff: { id: string; format?: Kind; root?: HTMLElement | null } | null = null;

/** open the export sheet for a notebook (format preselected when given; `root` = its open window, for Print…) */
export function openNotebookExport(id: string, opts: { format?: Kind; root?: HTMLElement | null } = {}) {
  handoff = { id, ...opts };
  window.dispatchEvent(new Event(EVENT));
}

interface Prefs {
  kind: Kind;
  img: 'png' | 'jpeg';
  scale: number;
  paper: boolean;
}
const DEFAULTS: Prefs = { kind: 'pdf', img: 'png', scale: 3, paper: true };
const QUALITY = [
  { scale: 2, label: 'Standard', dpi: 144 },
  { scale: 3, label: 'High', dpi: 216 },
  { scale: 4, label: 'Print', dpi: 288 },
];

export function NotebookExportHost() {
  const [open, setOpen] = useState<typeof handoff>(null);
  useEffect(() => {
    const on = () => {
      setOpen(handoff);
      handoff = null;
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!open) return null;
  return <ExportSheet key={open.id} id={open.id} format={open.format} root={open.root} onClose={() => setOpen(null)} />;
}

function ExportSheet({ id, format, root, onClose }: { id: string; format?: Kind; root?: HTMLElement | null; onClose: () => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const item = data.items.find((i) => i.id === id);
  const saved: Prefs = (() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(ui['nb.export'] || '{}') };
    } catch {
      return DEFAULTS;
    }
  })();
  const [p, setP] = useState<Prefs>({ ...saved, ...(format ? { kind: format } : {}) });
  const mystudy = p.kind === 'mystudy';
  const bundle = useBundle({ items: [id], folders: [] });
  const [range, setRange] = useState('');
  const [busy, setBusy] = useState<{ done: number; total: number; what: string } | null>(null);
  const total = item?.sheets?.length ?? 0;
  const pages = range.trim() ? parsePages(range, total) : [];
  const count = range.trim() ? pages.length : total;
  const fmt: ExportFormat = p.kind === 'images' ? p.img : 'pdf';
  const share = canShareFiles();
  const preview = usePreview(item, pages[0] ?? 1, !p.paper);
  const set = (patch: Partial<Prefs>) => setP((x) => ({ ...x, ...patch }));

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [busy, onClose]);

  if (!item || item.kind !== 'notebook') return null;

  const run = async (how: 'save' | 'share') => {
    setUi('nb.export', JSON.stringify(mystudy ? { ...p, kind: saved.kind } : p));
    setBusy({ done: 0, total: 1, what: 'Preparing pages' });
    try {
      const r = mystudy ? await bundle.pack() : await exportNotebook(item, { format: fmt, pages, scale: p.scale, noPaper: !p.paper, onProgress: (done, t, what) => setBusy({ done, total: t, what }) });
      if (how === 'share') {
        const sent = await shareBlob(r.blob, r.name);
        if (!sent) return setBusy(null);
      } else {
        downloadBlob(r.blob, r.name);
        toast(`Exported “${r.name}”`);
      }
      if (r.problems.length) toast(`Exported, but ${r.problems.join('; ')}`);
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
      setBusy(null);
    }
  };

  const px = Math.round(595.28 * p.scale);
  const dpi = QUALITY.find((q) => q.scale === p.scale)?.dpi ?? 216;
  const summary =
    p.kind === 'pdf'
      ? `${count} page${count === 1 ? '' : 's'} · sharp at any zoom (handwriting and paper stay vector, imported PDF pages keep their text)`
      : `${count} ${p.img.toUpperCase()} image${count === 1 ? '' : 's'}${count > 1 ? ' in a zip' : ''} · ${dpi} dpi (an A4 page is ${px} px wide)`;

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal nbx" role="dialog" aria-label={`Export ${item.title}`}>
        <div className="nbx-preview" aria-hidden>
          {preview ? <img src={preview} alt="" /> : <span className="nbx-ph" />}
        </div>
        <div className="nbx-side">
          <h2>Export “{item.title}”</h2>
          <p className="nbx-k">Format</p>
          <div className="seg nbx-seg" role="group" aria-label="Format">
            <button className={`tb-seg ${p.kind === 'pdf' ? 'on' : ''}`} onClick={() => set({ kind: 'pdf' })}>
              <Icon name="pdf" size={13} /> PDF
            </button>
            <button className={`tb-seg ${p.kind === 'images' ? 'on' : ''}`} onClick={() => set({ kind: 'images' })}>
              <Icon name="image" size={13} /> Images
            </button>
            <button className={`tb-seg ${mystudy ? 'on' : ''}`} onClick={() => set({ kind: 'mystudy' })} title="One file to import into MyStudy, with the cards and quizzes made from it">
              <Icon name="layers" size={13} /> MyStudy
            </button>
          </div>
          {p.kind === 'images' && (
            <>
              <div className="nbx-row">
                <div className="seg" role="group" aria-label="Image type">
                  {(['png', 'jpeg'] as const).map((f) => (
                    <button key={f} className={`tb-seg ${p.img === f ? 'on' : ''}`} onClick={() => set({ img: f })} title={f === 'png' ? 'Lossless, crisp lines' : 'Smaller files'}>
                      {f.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="seg" role="group" aria-label="Resolution">
                  {QUALITY.map((q) => (
                    <button key={q.scale} className={`tb-seg ${p.scale === q.scale ? 'on' : ''}`} onClick={() => set({ scale: q.scale })} title={`${q.dpi} dpi`}>
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {mystudy ? (
            <>
              <p className="nbx-sum muted">Import it into MyStudy and the notebook is as it is here, with its cards and quizzes.</p>
              {bundle.options}
            </>
          ) : (
            <>
          <p className="nbx-k">Pages</p>
          <div className="nbx-row">
            <div className="seg" role="group" aria-label="Pages">
              <button className={`tb-seg ${!range.trim() ? 'on' : ''}`} onClick={() => setRange('')}>
                All {total}
              </button>
            </div>
            <input className="nbx-range" value={range} onChange={(e) => setRange(e.target.value)} placeholder="or e.g. 1-3, 5" inputMode="numeric" aria-label="Page range" />
          </div>
          <label className="nbx-check">
            <input type="checkbox" checked={p.paper} onChange={(e) => set({ paper: e.target.checked })} />
            <span>
              Include the paper
              <small>{p.paper ? 'Page colour, lines and dots as on screen' : p.kind === 'images' && p.img === 'png' ? 'Only your writing, on a transparent background' : 'Only your writing, on white'}</small>
            </span>
          </label>
          <p className="nbx-sum muted">{range.trim() && !pages.length ? 'No pages in that range' : summary}</p>
            </>
          )}
          {busy && (
            <div className="nbx-bar" role="progressbar" aria-valuemin={0} aria-valuemax={busy.total} aria-valuenow={busy.done}>
              <i style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} />
              <span>
                {busy.what} · {Math.min(busy.done, busy.total)} / {busy.total}
              </span>
            </div>
          )}
          <div className="modal-acts">
            <button className="btn ghost" onClick={onClose} disabled={!!busy}>
              Cancel
            </button>
            {root && !NATIVE && !mystudy && (
              <button className="btn" disabled={!!busy} onClick={() => (onClose(), printNotebook(root, item.title))}>
                <Icon name="print" size={14} /> Print…
              </button>
            )}
            {share && (
              <button className={`btn ${NATIVE ? 'primary' : ''}`} disabled={!!busy || (!count && !mystudy)} onClick={() => void run('share')}>
                <Icon name="upload" size={14} /> Share…
              </button>
            )}
            {!NATIVE && (
              <button className="btn primary" disabled={!!busy || (!count && !mystudy)} onClick={() => void run('save')}>
                <Icon name="download" size={14} /> {busy ? 'Exporting…' : 'Save'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** the first exported page as it will come out (built with the real exporter, small), '' while it's drawn */
function usePreview(item: { sheets?: import('../types').Sheet[]; title: string } | undefined, page: number, noPaper: boolean) {
  const [url, setUrl] = useState('');
  const sheet = item?.sheets?.[page - 1];
  useEffect(() => {
    if (!sheet) return;
    let live = true;
    const t = window.setTimeout(async () => {
      try {
        const { notebookPdf } = await import('../lib/nbExport');
        const { ensureFile, fileUrl } = await import('../lib/api');
        const { bytes } = await notebookPdf(
          [sheet],
          {
            file: async (id) => ((await ensureFile(id)) ? new Uint8Array(await (await fetch(fileUrl(id))).arrayBuffer()) : null),
          },
          { title: item!.title, noPaper },
        );
        const { pdfjs } = await import('../lib/pdfjs');
        const task = pdfjs.getDocument({ data: bytes });
        const doc = await task.promise;
        const pg = await doc.getPage(1);
        const v1 = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: 520 / v1.width });
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width);
        c.height = Math.floor(vp.height);
        await pg.render({ canvas: c, canvasContext: c.getContext('2d', { alpha: true })!, viewport: vp, background: noPaper ? 'rgba(0,0,0,0)' : '#ffffff' }).promise;
        void task.destroy();
        if (!live) return;
        const u = c.toDataURL('image/png');
        setUrl(u);
      } catch {
        /* no preview: the export itself reports problems */
      }
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [sheet, noPaper, item?.title]);
  return url;
}
