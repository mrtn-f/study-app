/*
 * Notebooks (GoodNotes-style): a Library item of kind 'notebook' with pages (`sheets`) of paper — blank, lined, grid,
 * dotted or Cornell — or an imported PDF page / image as the paper. Each page holds ink, placed images and text boxes,
 * all in page coordinates, so they stay in place at any size. The view is views/NotebookView.tsx.
 */
import type { Dataset, Item, Sheet, SheetTemplate } from '../types';
import { uid } from './ids';
import { uploadFile } from './api';

type Update = (fn: (d: Dataset) => Dataset) => void;

export const A4 = Math.SQRT2; // height / width of A4 portrait
export const TEMPLATES: { id: SheetTemplate; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'lined', label: 'Lined' },
  { id: 'grid', label: 'Squared' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'cornell', label: 'Cornell' },
];
export const COVERS = ['#4fb99f', '#8b7cf0', '#e9a05a', '#5b9df0', '#e0679a', '#3d3a52'];

export const newSheet = (template: SheetTemplate = 'lined', ratio = A4): Sheet => ({ id: uid('s'), template, ratio, ink: [] });

export function createNotebook(update: Update, opts: { title?: string; folderId?: string | null; template?: SheetTemplate } = {}): string {
  const id = uid('i');
  const now = Date.now();
  update((d) => {
    const n = d.items.filter((i) => i.kind === 'notebook').length;
    const item: Item = {
      id,
      kind: 'notebook',
      title: opts.title?.trim() || 'Untitled notebook',
      folderId: opts.folderId ?? null,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      sheets: [newSheet(opts.template ?? 'lined')],
      cover: COVERS[n % COVERS.length],
    };
    return { ...d, items: [...d.items, item] };
  });
  return id;
}

/** the pages of a PDF file as notebook pages (paper = the PDF page); `pages` 1-based, all when omitted */
export async function pdfSheets(fileId: string, pages?: number[]): Promise<Sheet[]> {
  const doc = await loadPdf(fileId);
  const want = pages?.length ? pages.filter((p) => p >= 1 && p <= doc.numPages) : Array.from({ length: doc.numPages }, (_, i) => i + 1);
  const out: Sheet[] = [];
  for (const p of want) {
    const v = (await doc.getPage(p)).getViewport({ scale: 1 });
    out.push({ ...newSheet('blank', v.height / v.width), bg: { fileId, kind: 'pdf', page: p } });
  }
  return out;
}

/** store a picked file (PDF or image) so notebook pages can use it */
export async function storeFile(f: Blob): Promise<string> {
  const fileId = uid('b');
  await uploadFile(fileId, f);
  return fileId;
}

export const imageSize = (f: Blob) =>
  new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(f);
    img.onload = () => {
      resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => resolve({ w: 1, h: 1 });
    img.src = url;
  });

/** "1-3, 5" → [1, 2, 3, 5] */
export function parsePages(s: string, max: number): number[] {
  const out: number[] = [];
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b) && p <= max; p++) if (p >= 1 && !out.includes(p)) out.push(p);
  }
  return out;
}

/* one pdf.js document per file, shared by every page that shows it */
const docs = new Map<string, Promise<import('pdfjs-dist').PDFDocumentProxy>>();
export async function loadPdf(fileId: string) {
  let p = docs.get(fileId);
  if (!p) {
    p = (async () => {
      const pdfjs = await import('pdfjs-dist');
      const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const { ensureFile, fileUrl } = await import('./api');
      await ensureFile(fileId);
      return pdfjs.getDocument({ url: fileUrl(fileId) }).promise;
    })();
    p.catch(() => docs.delete(fileId));
    docs.set(fileId, p);
  }
  return p;
}

/** the system file picker (must run inside a tap / click handler); on the iPad it also offers the camera for images */
export function pickFiles(accept = '', multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    if (accept) input.accept = accept;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}
