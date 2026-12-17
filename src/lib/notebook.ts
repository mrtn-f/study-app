/*
 * Notebooks (GoodNotes-style): a Library item of kind 'notebook' with pages (`sheets`) of paper — blank, lined, grid,
 * dotted or Cornell — or an imported PDF page / image as the paper. Each page holds ink, placed images and text boxes,
 * all in page coordinates, so they stay in place at any size. The view is views/NotebookView.tsx.
 */
import type { Dataset, Item, PaperTemplate, Sheet } from '../types';
import { A4, COVERS, defaultPaper, newSheet, sheetOf } from './papers';
import { uid } from './ids';
import { ensureFile, fileUrl, uploadFile } from './api';

type Update = (fn: (d: Dataset) => Dataset) => void;

export * from './papers';

/** read an image or the first page of a PDF and store it as a custom paper (Settings → Notebooks, the Paper menu) */
export async function importPaper(f: File): Promise<PaperTemplate> {
  const fileId = await storeFile(f);
  const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  let ratio = A4;
  if (isPdf) {
    const v = (await (await loadPdf(fileId)).getPage(1)).getViewport({ scale: 1 });
    ratio = v.height / v.width;
  } else {
    const { w, h } = await imageSize(f);
    ratio = h / w;
  }
  return {
    id: uid('pp'),
    name: f.name.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'Custom paper',
    fileId,
    kind: isPdf ? 'pdf' : 'image',
    ...(isPdf ? { page: 1 } : {}),
    ratio: Math.max(0.3, Math.min(4, ratio || A4)),
    createdAt: Date.now(),
  };
}

export function createNotebook(update: Update, opts: { title?: string; folderId?: string | null; paper?: string } = {}): string {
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
      sheets: [sheetOf(opts.paper ?? defaultPaper(d), d.settings.notebook?.papers)],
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
      const { pdfjs } = await import('./pdfjs');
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
