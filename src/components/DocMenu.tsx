/*
 * The ⋯ button in a Library window's tab bar for the open document (page, PDF, notebook, image, file): show it in
 * the navigator, rename, duplicate, move, export (page: Markdown / PDF; PDF, image, file: the original; notebook:
 * PDF or page images through the export sheet, NotebookExport.tsx, or the print window), copy its text, mark it for review, close, delete (asks first, to the Bin).
 */
import { useState } from 'react';
import type { Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useWorkspace } from '../workspace';
import { binEntries, copyEntries, moveEntries, renameEntry, revealInNavigator, trail } from '../lib/explorer';
import { restore } from '../lib/bin';
import { downloadText, fileUrl } from '../lib/api';
import { itemDetail } from '../lib/derived';
import { timeAgo } from '../lib/actions';
import { printMarkdown } from './notes/ShareMenu';
import { NB_RENDER_ALL } from '../lib/notebook';
import { FolderList, Popover } from './FolderPicker';
import { openNotebookExport } from './NotebookExport';
import { openPdfExport } from './PdfExport';
import { openBundleExport } from './BundleExport';
import { openUniLink, toggleReview } from './ReviewStatus';
import { toReview } from '../lib/uniLinks';
import { openNoteExport } from './notes/ExportDialog';
import { canShareFiles } from '../lib/notebookExport';
import { NATIVE } from '../native/platform';
import { Icon } from './Icon';
import { toast } from './Toast';
import { confirmDialog } from './Confirm';

const fileName = (t: string) => (t.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled').slice(0, 80);

/** download a stored file under its title */
export function downloadFile(i: Item) {
  if (!i.fileId) return;
  const a = document.createElement('a');
  a.href = fileUrl(i.fileId, i.mime);
  a.download = i.title;
  document.body.append(a);
  a.click();
  a.remove();
}

/** print a notebook's pages (the system dialog offers "Save as PDF"); every page is rendered first */
export function printNotebook(root: HTMLElement | null, title: string) {
  const pages = root?.querySelector<HTMLElement>('.nb-pages');
  if (!pages) return toast('Open the notebook to export it');
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) return toast('The print window was blocked');
  window.dispatchEvent(new CustomEvent(NB_RENDER_ALL));
  toast('Preparing the pages…');
  window.setTimeout(() => {
    const clone = pages.cloneNode(true) as HTMLElement;
    // canvases (PDF pages as paper) don't survive cloning: copy their pixels as images
    const src = pages.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((c, n) => {
      const img = document.createElement('img');
      try {
        img.src = src[n].toDataURL('image/png');
      } catch {
        /* tainted canvas: leave it out */
      }
      img.className = c.className;
      img.setAttribute('style', c.getAttribute('style') ?? '');
      c.replaceWith(img);
    });
    clone.querySelectorAll('.nb-sheet-foot, .nb-add-end, .nb-handle, .nb-objbar, .nb-grip').forEach((n) => n.remove());
    clone.querySelectorAll('textarea').forEach((t, n) => {
      const div = document.createElement('div');
      div.className = t.className;
      div.style.whiteSpace = 'pre-wrap';
      div.textContent = pages.querySelectorAll('textarea')[n]?.value ?? '';
      t.replaceWith(div);
    });
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((n) => n.outerHTML)
      .join('\n');
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>${styles}
<style>body{background:#fff;margin:0;padding:0}.nb-pages{transform:none!important;padding:0;gap:0}.nb-sheet{box-shadow:none!important;border-radius:0;break-after:page;print-color-adjust:exact;-webkit-print-color-adjust:exact}.nb-sheet-wrap{break-inside:avoid}</style></head>
<body>${clone.outerHTML}</body></html>`);
    w.document.close();
    w.focus();
    window.setTimeout(() => w.print(), 500);
  }, 1500);
}

export const annotated = (i: Item) => i.kind === 'pdf' && !!(i.comments?.length || i.marks?.length || Object.values(i.ink ?? {}).some((k) => k.length));
/** the original PDF with ink, highlights and comments in it (as PDF annotations), lib/pdfComments.ts */
export async function downloadAnnotatedPdf(i: Item) {
  if (!i.fileId) return;
  try {
    const r = await fetch(fileUrl(i.fileId, i.mime));
    const { pdfWithComments } = await import('../lib/pdfComments');
    const out = await pdfWithComments(await r.arrayBuffer(), i.comments ?? [], { marks: i.marks, ink: i.ink });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
    a.download = `${i.title.replace(/\.pdf$/i, '')} (annotated).pdf`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (err) {
    toast(`Export failed: ${(err as Error).message}`);
  }
}

export function DocMenu({ item, tabId, at, root, onClose }: { item: Item; tabId: string; at: DOMRect; root: HTMLElement | null; onClose: () => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const w = useWorkspace();
  const [step, setStep] = useState<'main' | 'rename' | 'move'>('main');
  const [name, setName] = useState(item.title);
  const where = trail(data, item.folderId).map((f) => f.name).join(' / ') || 'Library';
  const done = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const duplicate = () => {
    let id = '';
    update((d) => {
      const r = copyEntries(d, { items: [item.id], folders: [] }, item.folderId);
      id = r.ids.items[0] ?? '';
      return r.data;
    });
    if (id) nav.openItem(id);
  };
  const del = async () => {
    const ok = await confirmDialog({ title: `Delete “${item.title}”?`, body: 'It moves to the Bin, where it stays for 14 days.', ok: 'Delete', danger: true });
    if (!ok) return;
    let entryIds: string[] = [];
    update((d) => {
      const r = binEntries(d, { items: [item.id], folders: [] });
      entryIds = r.entryIds;
      return r.data;
    });
    w.close(tabId);
    toast(`“${item.title}” moved to the Bin`, { label: 'Undo', run: () => entryIds.forEach((id) => restore(update, id)) });
  };

  const row = (icon: string, label: string, run: () => void, extra = '') => (
    <button role="menuitem" className={extra} onClick={run}>
      <Icon name={icon} size={14} /> {label}
    </button>
  );

  return (
    <Popover at={at} onClose={onClose} width={260}>
      {step === 'rename' ? (
        <form
          className="dm-rename"
          onSubmit={(e) => {
            e.preventDefault();
            update((d) => renameEntry(d, 'item', item.id, name));
            onClose();
          }}
        >
          <p className="fp-k">Rename</p>
          <input className="fp-title" autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          <div className="fp-acts">
            <button type="button" className="btn ghost small" onClick={() => setStep('main')}>
              Back
            </button>
            <button className="btn primary small">Rename ↵</button>
          </div>
        </form>
      ) : step === 'move' ? (
        <>
          <p className="fp-k">Move to</p>
          <FolderList
            space="library"
            value={item.folderId}
            noneLabel="Library (top level)"
            onPick={(id) => {
              update((d) => moveEntries(d, { items: [item.id], folders: [] }, id).data);
              onClose();
              revealInNavigator(item.id);
            }}
          />
        </>
      ) : (
        <div className="ctx-menu dm" role="menu">
          <div className="dm-head">
            <b title={item.title}>{item.title}</b>
            <span>
              {itemDetail(item)} · {where} · {timeAgo(item.updatedAt)}
            </span>
          </div>
          {row('folder', 'Show in navigator', done(() => revealInNavigator(item.id, true)))}
          {row('edit', 'Rename…', () => setStep('rename'))}
          {row('copy', 'Duplicate', done(duplicate))}
          {row('folder', 'Move to…', () => setStep('move'))}
          <p className="dm-k">Export</p>
          {item.kind === 'note' && (
            <>
              {item.comments?.length
                ? row('download', 'Markdown or PDF… (with comments)', done(() => openNoteExport([item.id], null)))
                : null}
              {row('download', 'Markdown (.md)', done(() => downloadText(`${fileName(item.title)}.md`, item.content ?? '')))}
              {row('pdf', 'PDF…', done(() => printMarkdown(item)))}
              {row(
                'copy',
                'Copy as Markdown',
                done(() => void navigator.clipboard?.writeText(item.content ?? '').then(() => toast('Copied'))),
              )}
            </>
          )}
          {item.kind === 'notebook' && (
            <>
              {row('pdf', 'PDF…', done(() => openNotebookExport(item.id, { format: 'pdf' })))}
              {row('image', 'Images (PNG / JPEG)…', done(() => openNotebookExport(item.id, { format: 'images' })))}
              {canShareFiles() && row('upload', 'Share…', done(() => openNotebookExport(item.id)))}
              {!NATIVE && row('print', 'Print…', done(() => printNotebook(root, item.title)))}
            </>
          )}
          {(item.kind === 'pdf' || item.kind === 'image' || item.kind === 'file') && row('download', `Download ${item.kind === 'pdf' ? 'the PDF' : 'the file'}`, done(() => downloadFile(item)))}
          {item.kind === 'pdf' && item.fileId && row('download', 'Export with the workspace…', done(() => openPdfExport(item.id)))}
          {annotated(item) && row('marker', 'PDF with my annotations', done(() => void downloadAnnotatedPdf(item)))}
          {row('layers', 'Bundle with its cards and quizzes…', done(() => openBundleExport({ items: [item.id], folders: [] })))}
          <p className="dm-k" />
          {row('check', toReview(item) ? 'Mark as reviewed' : 'Mark for review (Up next)', done(() => toggleReview(data, update, item)))}
          {row('calendar', 'Link to a uni task…', done(() => openUniLink([item.id])))}
          {row('x', 'Close tab', done(() => w.close(tabId)))}
          {row('trash', 'Delete…', done(() => void del()), 'danger')}
        </div>
      )}
    </Popover>
  );
}
