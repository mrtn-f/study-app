/*
 * The menu of an open Library document (page, PDF, notebook, image, file), behind the three-lines button in its row of
 * buttons (DocButtons.tsx): show it in the navigator, rename, duplicate, move, Export… (one window with every format and
 * setting, openExport.ts), mark it for review, link a uni task, close, delete (asks first, to the Bin).
 */
import { lectureOf } from '../lib/lectures';
import { useState } from 'react';
import type { Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useWorkspace } from '../workspace';
import { binEntries, copyEntries, moveEntries, renameEntry, revealInNavigator } from '../lib/explorer';
import { restore } from '../lib/bin';
import { downloadBlob } from '../lib/notebookExport';
import { NB_RENDER_ALL } from '../lib/notebook';
import { FolderList, Popover } from './FolderPicker';
import { openExport } from './openExport';
import { openVersions } from './Versions';
import { openUniLink, toggleReview } from './ReviewStatus';
import { fileDue } from '../lib/projectPlan';
import { projectOfItem } from '../lib/projects';
import { toggleDarkPages } from '../lib/pdfDark';
import { Icon } from './Icon';
import { BacklinkList, linkedFrom, useBacklinks } from './Backlinks';
import { toast } from './Toast';
import { openWriter } from './Writer';
import { writable } from '../lib/writer';
import { confirmDialog } from './Confirm';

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
    const { annotatedPdf } = await import('../lib/documentExport');
    const r = await annotatedPdf(i);
    downloadBlob(r.blob, r.name);
  } catch (err) {
    toast(`Export failed: ${(err as Error).message}`);
  }
}

export function DocMenu({ item, tabId, at, root, onClose }: { item: Item; tabId: string; at: DOMRect; root: HTMLElement | null; onClose: () => void }) {
  const { data, update } = useStore();
  const project = projectOfItem(data, item);
  const nav = useNav();
  const w = useWorkspace();
  const [step, setStep] = useState<'main' | 'rename' | 'move' | 'links'>('main');
  const linked = useBacklinks(item);
  const [name, setName] = useState(item.title);
  const done = (fn: () => void) => () => {
    onClose();
    fn();
  };

  // a workspace can show another PDF than the tab's: dark pages are the shown one's
  const shown = item.kind === 'pdf' ? (data.items.find((i) => i.id === root?.querySelector('.pdf-view')?.getAttribute('data-ask-item')) ?? item) : null;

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
      ) : step === 'links' ? (
        <div className="bl bl-pop">
          <p className="fp-k">{linkedFrom(linked.length)}</p>
          <BacklinkList list={linked} onPick={onClose} />
          <button type="button" className="btn ghost small" onClick={() => setStep('main')}>
            Back
          </button>
        </div>
      ) : (
        <div className="ctx-menu dm" role="menu">
          {row('folder', 'Show in navigator', done(() => revealInNavigator(item.id, true)))}
          {lectureOf(data, item.id) && row('layers', 'Lecture page', done(() => nav.openStudy('lecture', item.id)))}
          {project && row('layers', `Project ${project.title}`, done(() => nav.openStudy('project', project.id)))}
          {row('edit', 'Rename…', () => setStep('rename'))}
          {row('copy', 'Duplicate', done(duplicate))}
          {row('folder', 'Move to…', () => setStep('move'))}
          {writable(item) && row('sparkle', 'Summary or exercises…', done(() => openWriter({ itemIds: [item.id] })))}
          {row('download', 'Export…', done(() => openExport(item, { root })))}
          {item.kind === 'note' && row('undo', 'Earlier versions', done(() => openVersions(item.id)))}
          {item.kind !== 'note' && linked.length > 0 && row('layers', `${linkedFrom(linked.length)}…`, () => setStep('links'))}
          {shown && (
            <button role="menuitemcheckbox" aria-checked={!!shown.darkPages} onClick={done(() => toggleDarkPages(update, shown.id))}>
              <Icon name="moon" size={14} /> Dark pages
              {shown.darkPages && <Icon name="check" size={14} className="dm-tick" />}
            </button>
          )}
          <p className="dm-k" aria-hidden="true" />
          {row('check', fileDue(data, item) ? 'Finished' : 'Mark for review', done(() => toggleReview(data, update, item)))}
          {row('calendar', 'Link to a uni task…', done(() => openUniLink([item.id])))}
          {row('x', 'Close tab', done(() => w.close(tabId)))}
          {row('trash', 'Delete…', done(() => void del()), 'danger')}
        </div>
      )}
    </Popover>
  );
}
