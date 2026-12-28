/*
 * The links inside a PDF itself (its link annotations): web addresses, and places in the same document such as a table
 * of contents. components/pdf/PdfPage.tsx lays them over the page.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { PageRect } from '../types';
import { webAddress } from './links';

export interface PdfLink {
  rect: PageRect;
  url?: string;
  /** a named or explicit destination in the document */
  dest?: string | unknown[];
}

export async function linksOf(page: PDFPageProxy): Promise<PdfLink[]> {
  const vp = page.getViewport({ scale: 1 });
  const out: PdfLink[] = [];
  for (const a of await page.getAnnotations()) {
    if (a.subtype !== 'Link' || !Array.isArray(a.rect)) continue;
    // `url` is only set for safe addresses; anything but the web and mail is left out
    const url = webAddress(a.url ?? '') || undefined;
    if (!url && !a.dest) continue;
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
    const rect: PageRect = [Math.min(x1, x2) / vp.width, Math.min(y1, y2) / vp.height, Math.abs(x2 - x1) / vp.width, Math.abs(y2 - y1) / vp.height];
    out.push(url ? { rect, url } : { rect, dest: a.dest });
  }
  return out;
}

/** page (from 1) and height on it (0 – 1, undefined = its top) of a destination */
export async function placeOfDest(doc: PDFDocumentProxy, dest: string | unknown[]): Promise<{ page: number; y?: number } | null> {
  const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(d) || d[0] == null) return null;
  const n = typeof d[0] === 'number' ? d[0] + 1 : (await doc.getPageIndex(d[0] as never)) + 1;
  if (!(n >= 1 && n <= doc.numPages)) return null;
  const how = (d[1] as { name?: string } | undefined)?.name;
  const top = how === 'XYZ' ? d[3] : how === 'FitH' || how === 'FitBH' ? d[2] : how === 'FitR' ? d[5] : null;
  if (typeof top !== 'number') return { page: n };
  const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
  const y = vp.convertToViewportPoint(0, top)[1] / vp.height;
  return { page: n, y: y > 0.02 && y < 1 ? y : undefined };
}
