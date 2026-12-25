/*
 * Export a PDF with its workspace: file type (PDF, with annotations, the original, web page, images, Markdown, MyStudy's own file with cards and quizzes), where the workspace goes
 * (beside each page on wider paper, after each page, at the end, left out), with or without the drawn links. The picture on
 * the left is a page of the real export. Opened with openPdfExport(itemId) from openExport.ts (document menu, share), the workspace's + menu,
 * the file explorer's right-click menu and ⌘K; mounted once in App (<PdfExportHost />). Choices are remembered (ui['pdf.export']).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../types';
import { useStore, useUi } from '../store';
import { NATIVE } from '../native/platform';
import type { DocChoices, DocFormat } from '../lib/documentExport';
import { canShareFiles, downloadBlob, shareBlob } from '../lib/notebookExport';
import type { WsLayout } from '../lib/pdfExport';
import { Icon } from './Icon';
import { toast } from './Toast';
import { annotated } from './DocMenu';
import { useBundle } from './BundleExport';

const EVENT = 'mystudy:pdf-export';
let handoff: { id: string; format?: DocFormat } | null = null;
export function openPdfExport(id: string, format?: DocFormat) {
  handoff = { id, format };
  window.dispatchEvent(new Event(EVENT));
}

export function PdfExportHost() {
  const [open, setOpen] = useState<typeof handoff>(null);
  useEffect(() => {
    const on = () => {
      setOpen(handoff);
      handoff = null;
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const { data } = useStore();
  const item = open && data.items.find((i) => i.id === open.id);
  if (!open || !item || item.kind !== 'pdf' || !item.fileId) return null;
  return <ExportSheet key={open.id} item={item} format={open.format} onClose={() => setOpen(null)} />;
}

const FORMATS: [DocFormat, string, string, string][] = [
  ['pdf', 'pdf', 'PDF', 'Opens everywhere. Click a card, a passage or a link to jump to where it leads.'],
  ['annotated', 'marker', 'Annotated PDF', 'The original with your ink, highlights and comments as annotations, which other PDF apps can show and edit.'],
  ['original', 'download', 'Original', 'The PDF as you imported it.'],
  ['html', 'link', 'Web page', 'One file for any browser: pages and workspace side by side, with lines that follow while you scroll.'],
  ['images', 'image', 'Images', 'Every page as a PNG picture, in a zip.'],
  ['markdown', 'text', 'Markdown', 'The workspace as text: groups, excerpts with their pages, notes and links.'],
  ['mystudy', 'layers', 'MyStudy', 'Import it into MyStudy and everything is exactly as it is here, with the cards and quizzes made from it.'],
];
const LAYOUTS: [WsLayout, string, string][] = [
  ['beside', 'Beside each page', 'Wider paper: A4 becomes A3, with the cards next to the page they belong to'],
  ['between', 'After each page', 'A page with its cards follows each page that has some'],
  ['end', 'At the end', 'All of the workspace on its own pages after the document'],
  ['none', 'Leave it out', 'Only the document'],
];
/** a tiny drawing of each layout: P = page of the PDF, W = workspace */
function Mini({ layout }: { layout: WsLayout }) {
  const sheet = (x: number, w: boolean) => (
    <g key={x} transform={`translate(${x} 0)`}>
      <rect width="17" height="24" rx="2" className={w ? 'w' : 'p'} />
      {w ? <path d="M3 4h7v5H3zM7 12h7v6H7z" /> : <path d="M3 5h11M3 9h11M3 13h8M3 17h10" />}
    </g>
  );
  if (layout === 'beside')
    return (
      <svg viewBox="0 0 80 24" aria-hidden>
        {sheet(3, false)}
        {sheet(20, true)}
        {sheet(43, false)}
        {sheet(60, true)}
        <path className="ln" d="M12 9C18 9 18 6 23 6M52 13C58 13 60 14 67 14" />
      </svg>
    );
  const order = layout === 'between' ? [false, true, false, true] : layout === 'end' ? [false, false, true, true] : [false, false];
  return (
    <svg viewBox="0 0 80 24" aria-hidden>
      {order.map((w, i) => sheet((80 - order.length * 20) / 2 + 1.5 + i * 20, w))}
    </svg>
  );
}

function ExportSheet({ item, format, onClose }: { item: Item; format?: DocFormat; onClose: () => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const cards = item.excerpts?.length ?? 0;
  const links = item.wsLinks?.length ?? 0;
  const board = cards > 0 || !!item.wsInk?.length;
  const [c, setC] = useState<DocChoices>(() => {
    const base: DocChoices = { format: 'pdf', layout: 'beside', lines: true, annotations: true, others: true };
    try {
      Object.assign(base, JSON.parse(ui['pdf.export'] || '{}'));
    } catch {
      /* the defaults */
    }
    return { ...base, ...(format ? { format } : {}) };
  });
  const has = (f: DocFormat) => (f === 'markdown' ? board : f === 'annotated' ? annotated(item) : true);
  const now: DocChoices = { ...c, ...(board ? {} : { layout: 'none' }), format: has(c.format) ? c.format : 'pdf' };
  const bundle = useBundle({ items: [item.id], folders: [] });
  const set = (p: Partial<DocChoices>) => setC((x) => ({ ...x, ...p }));
  const [busy, setBusy] = useState<{ done: number; total: number; what: string } | null>(null);
  const [counts, setCounts] = useState({ others: 0 });
  useEffect(() => {
    void import('../lib/documentExport').then((m) => setCounts({ others: m.otherPdfs(item, data.items).length }));
  }, [item, data.items]);
  const paged = now.format === 'pdf' || now.format === 'images';
  const preview = usePreview(item, data.items, now);
  const share = canShareFiles();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);

  const run = async (how: 'save' | 'share') => {
    setUi('pdf.export', JSON.stringify(c));
    setBusy({ done: 0, total: 1, what: 'Preparing' });
    try {
      const r =
        now.format === 'mystudy'
          ? await bundle.pack()
          : await (await import('../lib/documentExport')).exportDocument(item, data.items, now, (done, total, what) => setBusy({ done, total, what }));
      if (how === 'share') {
        if (!(await shareBlob(r.blob, r.name))) return setBusy(null);
      } else {
        downloadBlob(r.blob, r.name);
        toast(`Exported “${r.name}”`);
      }
      if (r.problems.length) toast(`Exported, but ${[...new Set(r.problems)].join('; ')}`);
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
      setBusy(null);
    }
  };
  const check = (on: boolean, change: (v: boolean) => void, title: string, hint: string) => (
    <label className="nbx-check">
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      <span>
        {title}
        <small>{hint}</small>
      </span>
    </label>
  );
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal nbx pdfx" role="dialog" aria-modal="true" aria-label={`Export ${item.title}`}>
        <div className={`nbx-preview ${paged && now.layout === 'beside' ? 'wide' : ''}`} aria-hidden>
          {paged ? preview ? <img src={preview} alt="" /> : <span className="nbx-ph" /> : (
            <span className="pdfx-kind">
              <Icon name={FORMATS.find((f) => f[0] === now.format)![1]} size={34} stroke={1.5} />
              <b>{{ html: '.html', markdown: '.md', mystudy: '.mystudy', annotated: '.pdf', original: '.pdf' }[now.format as 'html']}</b>
            </span>
          )}
        </div>
        <div className="nbx-side">
          <h2>Export “{item.title}”</h2>
          <p className="nbx-k">File type</p>
          <div className="pdfx-types" role="radiogroup" aria-label="File type">
            {FORMATS.filter((f) => has(f[0])).map(([id, icon, label]) => (
              <button key={id} role="radio" aria-checked={now.format === id} className={now.format === id ? 'on' : ''} onClick={() => set({ format: id })}>
                <Icon name={icon} size={15} /> {label}
              </button>
            ))}
          </div>
          <p className="nbx-sum muted">{FORMATS.find((f) => f[0] === now.format)![3]}</p>
          {board && paged && (
            <>
              <p className="nbx-k">Workspace</p>
              <div className="pdfx-lay" role="radiogroup" aria-label="Where the workspace goes">
                {LAYOUTS.map(([id, label, hint]) => (
                  <button key={id} role="radio" aria-checked={now.layout === id} className={now.layout === id ? 'on' : ''} title={hint} onClick={() => set({ layout: id })}>
                    <Mini layout={id} />
                    {label}
                  </button>
                ))}
              </div>
              <p className="nbx-sum muted">{LAYOUTS.find((l) => l[0] === now.layout)![2]}.</p>
            </>
          )}
          {board && now.format === 'html' && check(now.layout !== 'none', (v) => set({ layout: v ? 'beside' : 'none' }), 'Include the workspace', `${s(cards, 'card')}, beside the pages`)}
          {(paged || now.format === 'html') && now.layout !== 'none' && check(now.lines, (v) => set({ lines: v }), 'Draw the links', now.lines ? 'Lines between cards and passages, as in the app' : links ? 'Small tags instead; they can still be clicked' : 'No lines; cards still lead to their passages')}
          {(paged || now.format === 'html') && check(now.annotations, (v) => set({ annotations: v }), 'Highlights, ink and comments', now.annotations ? 'On the pages, as you made them' : 'The pages stay clean')}
          {counts.others > 0 && (paged || now.format === 'html') && now.layout !== 'none' && check(now.others, (v) => set({ others: v }), `The ${counts.others === 1 ? 'other PDF' : `${counts.others} other PDFs`} on this workspace`, 'So links into it work too')}
          {now.format === 'mystudy' && bundle.options}
          {busy && (
            <div className="nbx-bar" role="progressbar" aria-valuemin={0} aria-valuemax={busy.total} aria-valuenow={busy.done}>
              <i style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} />
              <span>{busy.what}…</span>
            </div>
          )}
          <div className="modal-acts">
            <button className="btn ghost" onClick={onClose} disabled={!!busy}>
              Cancel
            </button>
            {share && (
              <button className={`btn ${NATIVE ? 'primary' : ''}`} disabled={!!busy} onClick={() => void run('share')}>
                <Icon name="upload" size={14} /> Share…
              </button>
            )}
            {!NATIVE && (
              <button className="btn primary" disabled={!!busy} onClick={() => void run('save')}>
                <Icon name="download" size={14} /> {busy ? 'Exporting…' : 'Export'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** the first page with cards on it as it will come out, '' while it is drawn */
function usePreview(item: Item, all: Item[], c: DocChoices) {
  const [url, setUrl] = useState('');
  const run = useRef(0);
  const items = useRef(all);
  items.current = all;
  const key = useMemo(() => (c.format === 'pdf' || c.format === 'images' ? [c.layout, c.lines, c.annotations, c.others].join() : ''), [c]);
  useEffect(() => {
    if (!key) return;
    const me = ++run.current;
    setUrl('');
    const t = window.setTimeout(async () => {
      try {
        const { buildPdf } = await import('../lib/documentExport');
        const { bytes, firstWithCards } = await buildPdf(item, items.current, c);
        if (me !== run.current) return;
        const { pdfjs } = await import('../lib/pdfjs');
        const task = pdfjs.getDocument({ data: bytes });
        const page = await (await task.promise).getPage(firstWithCards);
        const v = page.getViewport({ scale: 1 });
        const canvas = document.createElement('canvas');
        const vp = page.getViewport({ scale: 900 / Math.max(v.width, v.height * 0.8) });
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        await page.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
        void task.destroy();
        if (me === run.current) setUrl(canvas.toDataURL('image/png'));
      } catch {
        /* no preview: the export itself says what is wrong */
      }
    }, 120);
    return () => {
      window.clearTimeout(t);
      run.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, item]);
  return url;
}
