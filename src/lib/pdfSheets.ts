/*
 * The pages of PDFs as pictures for the lecture reviews (lib/writerJobs.ts): small ones, several on a sheet, for Claude to
 * look at, and a sharp one of a page that goes into the review. Only in a window (canvas).
 */
import type { Item } from '../types';
import { fileUrl } from './api';
import type { Place } from './writer';

/** more pages than this are only read, not looked at */
const MAX_PAGES = 90;
const PER_SHEET = 6;
const SIDE = 1540;
const LABEL = 26;

type Doc = Awaited<ReturnType<(typeof import('./pdfjs'))['pdfjs']['getDocument']>['promise']>;

const withDoc = <T,>(item: Item, fn: (doc: Doc) => Promise<T>) => withUrl(fileUrl(item.fileId!, item.mime), fn);
async function withUrl<T>(url: string, fn: (doc: Doc) => Promise<T>): Promise<T> {
  const { pdfjs } = await import('./pdfjs');
  const task = pdfjs.getDocument({ url });
  try {
    return await fn(await task.promise);
  } finally {
    void task.destroy();
  }
}

/** a page drawn as large as fits into w × h */
async function draw(doc: Doc, no: number, w: number, h: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(no);
  const v = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(w / v.width, h / v.height) });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(viewport.width));
  c.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvas: c, viewport, background: '#ffffff' }).promise;
  page.cleanup();
  return c;
}

const jpeg = (c: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made'))), 'image/jpeg', q));

/** the pages that are places, `PER_SHEET` on a sheet, each under its [src N]. A PDF that can't be drawn is left out */
export async function pageSheets(items: Item[], places: Place[]): Promise<{ mime: string; data: string }[]> {
  const out: { mime: string; data: string }[] = [];
  let left = MAX_PAGES;
  for (const item of items) {
    const pages = item.kind === 'pdf' && item.fileId ? places.filter((p) => p.itemId === item.id).slice(0, left) : [];
    if (!pages.length) continue;
    left -= pages.length;
    try {
      await withDoc(item, async (doc) => {
        const v = (await doc.getPage(1)).getViewport({ scale: 1 });
        // slides lie on their side, scripts stand
        const cols = v.width > v.height ? 2 : 3;
        const rows = PER_SHEET / cols;
        const w = Math.floor(SIDE / cols);
        const h = Math.min(Math.round((w * v.height) / v.width), Math.floor(SIDE / rows) - LABEL);
        for (let at = 0; at < pages.length; at += PER_SHEET) {
          const part = pages.slice(at, at + PER_SHEET);
          const c = document.createElement('canvas');
          c.width = cols * w;
          c.height = Math.ceil(part.length / cols) * (h + LABEL);
          const g = c.getContext('2d')!;
          g.fillStyle = '#d9d9de';
          g.fillRect(0, 0, c.width, c.height);
          g.font = 'bold 18px sans-serif';
          for (const [k, p] of part.entries()) {
            const x = (k % cols) * w;
            const y = Math.floor(k / cols) * (h + LABEL);
            g.fillStyle = '#000';
            g.fillText(`[src ${p.n}]`, x + 6, y + 19);
            g.drawImage(await draw(doc, Number(p.section.slice(1)), w - 6, h), x + 3, y + LABEL);
          }
          const { pictureData } = await import('./pictureData');
          const url = URL.createObjectURL(await jpeg(c, 0.8));
          out.push(await pictureData(url).finally(() => URL.revokeObjectURL(url)));
        }
      });
    } catch {
      /* the text is still there */
    }
  }
  return out;
}

/** a page for Claude to read, when it has no text (lib/readPart.ts) */
export const pictureOfPage = (url: string, no: number): Promise<{ mime: string; data: string }> =>
  withUrl(url, async (doc) => {
    const { pictureData } = await import('./pictureData');
    const at = URL.createObjectURL(await jpeg(await draw(doc, no, 1100, 1100), 0.75));
    return pictureData(at).finally(() => URL.revokeObjectURL(at));
  });

/** one page, sharp enough to read when it is opened large */
export const pagePicture = (item: Item, no: number): Promise<{ blob: Blob; ratio: number }> =>
  withDoc(item, async (doc) => {
    const c = await draw(doc, no, 1600, 1600);
    return { blob: await jpeg(c, 0.88), ratio: c.height / c.width };
  });
