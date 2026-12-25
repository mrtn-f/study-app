/* The one way to export a Library document: opens the export window of its kind, with every format and setting in it. */
import type { Item } from '../types';
import { openBundleExport } from './BundleExport';
import { openNotebookExport } from './NotebookExport';
import { openPdfExport } from './PdfExport';
import { openNoteExport } from './notes/ExportDialog';

/** `bundle` = with the MyStudy file (cards and quizzes) picked; `root` = the open document's window (to print a notebook) */
export function openExport(item: Item, o: { bundle?: boolean; root?: HTMLElement | null; page?: HTMLElement | null } = {}) {
  if (item.kind === 'note') return openNoteExport([item.id], o.page ?? null, o.bundle ? 'mystudy' : undefined);
  if (item.kind === 'notebook') return openNotebookExport(item.id, { format: o.bundle ? 'mystudy' : undefined, root: o.root });
  if (item.kind === 'pdf' && item.fileId) return openPdfExport(item.id, o.bundle ? 'mystudy' : undefined);
  openBundleExport({ items: [item.id], folders: [] }, !o.bundle);
}
