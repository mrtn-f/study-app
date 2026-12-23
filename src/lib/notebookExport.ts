/*
 * Export a notebook (browser / Mac app / iPad): as a PDF (lib/nbExport.ts, vector ink and paper, embedded PDF pages
 * and pictures at full resolution) or as page images in a zip (PNG or JPEG, rendered from that PDF with pdf.js so both
 * look exactly the same). Then saved (download; the Mac app asks where) or handed to the share sheet (iPad / iPhone:
 * the system one with Files, AirDrop, Mail …; browsers that can share files: navigator.share).
 * The dialog is components/NotebookExport.tsx.
 */
import type { Item, Sheet, SheetText } from '../types';
import { ensureFile, fileUrl } from './api';
import { notebookPdf, exportName, pageFileName, TEXT_LEADING, TEXT_SIZE, textColor, type ExportFormat } from './nbExport';
import { loadPdf } from './notebook';
import { NATIVE } from '../native/platform';

export interface ExportOptions {
  format: ExportFormat;
  /** 1-based page numbers; all when empty */
  pages?: number[];
  /** images: pixels per PDF point (2 ≈ 144 dpi, 3 ≈ 216 dpi, 4 ≈ 288 dpi) */
  scale?: number;
  noPaper?: boolean;
  onProgress?: (done: number, total: number, what: string) => void;
}
export interface ExportResult {
  blob: Blob;
  name: string;
  problems: string[];
}

/* ------------------------------------------------------------------ helpers for the PDF builder (canvas, files) */
export async function fileBytes(fileId: string): Promise<Uint8Array | null> {
  if (!(await ensureFile(fileId))) return null;
  const r = await fetch(fileUrl(fileId));
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}
export const canvasBytes = (c: HTMLCanvasElement, type = 'image/png', q?: number) =>
  new Promise<Uint8Array | null>((res) => c.toBlob((b) => (b ? void b.arrayBuffer().then((a) => res(new Uint8Array(a))) : res(null)), type, q));

/** any picture the browser can show → PNG (keeps transparency) */
export async function toPng(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    return canvasBytes(c);
  } catch {
    return null;
  }
}

/** a PDF page that can't be embedded, as a sharp picture (~300 dpi, capped for the iPad's canvas limit) */
export async function rasterPdf(fileId: string, page: number): Promise<Uint8Array | null> {
  try {
    const p = await (await loadPdf(fileId)).getPage(page);
    const v1 = p.getViewport({ scale: 1 });
    const scale = Math.min(300 / 72, Math.sqrt(16e6 / (v1.width * v1.height)));
    const vp = p.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    await p.render({ canvas: c, viewport: vp }).promise;
    return canvasBytes(c, 'image/jpeg', 0.92);
  } catch {
    return null;
  }
}

/** a text box Helvetica can't show (emoji, Greek, arrows …), drawn in the app's font at 4 px per page unit */
async function textImage(t: SheetText, s: Sheet, lines: string[]) {
  const S = 4;
  const size = (t.size ?? 1) * TEXT_SIZE;
  const lead = size * TEXT_LEADING;
  const w = (t.w || 0.5) * 1000;
  const h = Math.max(lead, lines.length * lead);
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * S);
  c.height = Math.ceil(h * S);
  const g = c.getContext('2d')!;
  g.scale(S, S);
  g.font = `${size}px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`;
  g.fillStyle = textColor(t, s);
  g.textBaseline = 'middle';
  // re-wrap with the real font so nothing runs out of the box
  const { wrapText } = await import('./nbExport');
  wrapText(t.text, w, (x) => g.measureText(x).width).forEach((ln, i) => g.fillText(ln, 0, i * lead + lead / 2));
  const png = await canvasBytes(c);
  return png ? { png, h } : null;
}

/* ------------------------------------------------------------------ export */
export async function exportNotebook(item: Item, o: ExportOptions): Promise<ExportResult> {
  const all = item.sheets ?? [];
  const want = o.pages?.length ? o.pages.filter((p) => p >= 1 && p <= all.length) : all.map((_, i) => i + 1);
  const sheets = want.map((p) => all[p - 1]);
  if (!sheets.length) throw new Error('No pages to export');
  const title = item.title || 'Untitled notebook';
  const { bytes, problems } = await notebookPdf(
    sheets,
    { file: fileBytes, toPngOrJpeg: toPng, rasterPdf, textImage },
    { title, noPaper: o.noPaper, onPage: (d, t) => o.onProgress?.(d, o.format === 'pdf' ? t : t * 2, 'Preparing pages') },
  );
  const suffix = want.length < all.length ? (want.length === 1 ? ` (page ${want[0]})` : ` (pages ${rangeLabel(want)})`) : '';
  if (o.format === 'pdf') return { blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), name: `${exportName(title)}${suffix}.pdf`, problems };

  // page images: render the PDF we just made, so the pictures match it exactly
  const { blob, name } = await pdfImages(bytes, { format: o.format, scale: o.scale, title, numbers: want, total: all.length, suffix, clear: o.noPaper, onPage: (d, t) => o.onProgress?.(t + d, t * 2, 'Drawing images') });
  return { blob, name, problems };
}

/** a PDF's pages as pictures: one page = the picture itself, several = a zip. `numbers` = what the pages are called */
export async function pdfImages(bytes: Uint8Array, o: { format: 'png' | 'jpeg'; scale?: number; title: string; numbers?: number[]; total?: number; suffix?: string; clear?: boolean; onPage?: (done: number, total: number) => void }): Promise<{ blob: Blob; name: string }> {
  const { pdfjs } = await import('./pdfjs');
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const ext = o.format === 'png' ? 'png' : 'jpg';
  const mime = o.format === 'png' ? 'image/png' : 'image/jpeg';
  const c = document.createElement('canvas');
  const singles: Blob[] = [];
  const total = o.total ?? doc.numPages;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const v1 = p.getViewport({ scale: 1 });
    const scale = Math.min(o.scale ?? 3, Math.sqrt(16e6 / (v1.width * v1.height)));
    const vp = p.getViewport({ scale });
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    // without paper, PNGs stay transparent behind the writing
    await p.render({ canvas: c, canvasContext: c.getContext('2d', { alpha: true })!, viewport: vp, background: o.clear && o.format === 'png' ? 'rgba(0,0,0,0)' : '#ffffff' }).promise;
    const b = await canvasBytes(c, mime, 0.92);
    if (!b) throw new Error(`Page ${o.numbers?.[n - 1] ?? n} couldn't be drawn`);
    const name = pageFileName(o.title, o.numbers?.[n - 1] ?? n, total, ext);
    zip.file(name, b);
    if (doc.numPages === 1) singles.push(new Blob([b as BlobPart], { type: mime }));
    o.onPage?.(n, doc.numPages);
    p.cleanup();
  }
  void task.destroy();
  // one page = the picture itself, no zip around it
  if (singles.length === 1) return { blob: singles[0], name: pageFileName(o.title, o.numbers?.[0] ?? 1, total, ext) };
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: 'application/zip' });
  return { blob, name: `${exportName(o.title)}${o.suffix ?? ''} - ${ext.toUpperCase()} images.zip` };
}

/** [1, 2, 3, 5] → "1-3, 5" */
export function rangeLabel(pages: number[]): string {
  const s = [...pages].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`);
    i = j;
  }
  return out.join(', ');
}

/* ------------------------------------------------------------------ deliver */
/** can this device hand a file to the system share sheet? (the iPad / iPhone app always; browsers that share files) */
export function canShareFiles(): boolean {
  if (NATIVE) return true;
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] });
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** the share sheet (Files, AirDrop, Mail, GoodNotes …); false when it was cancelled */
export async function shareBlob(blob: Blob, name: string): Promise<boolean> {
  if (NATIVE) {
    const { shareFile } = await import('../native/share');
    return shareFile(blob, name);
  }
  try {
    await navigator.share({ files: [new File([blob], name, { type: blob.type })], title: name });
    return true;
  } catch (e) {
    if ((e as Error).name === 'AbortError') return false;
    throw e;
  }
}
