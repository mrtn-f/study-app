/*
 * "PDF with comments" (DocMenu → Export): the original PDF with each comment added as a real PDF annotation, so
 * Preview, Acrobat and others show them: a highlight over the words (page + rects, like in the app) and a note icon
 * in the margin beside them holding the comment, its times and whether it was done. Pure (pdf-lib), tested in
 * tests/comments.test.ts.
 */
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';
import type { NoteComment } from '../types';
import { commentBody, onWhat } from './comments';

const AMBER = [0.94, 0.65, 0.23];
const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const pdfDate = (t: number) => PDFString.fromDate(new Date(t));

export async function pdfWithComments(bytes: ArrayBuffer | Uint8Array, comments: NoteComment[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  for (const c of comments) {
    const page = c.page ? pages[c.page - 1] : undefined;
    if (!page) continue;
    const { width: W, height: H } = page.getSize();
    const rects = (c.rects ?? []).filter((r) => r[2] > 0 && r[3] > 0);
    const top = c.rects?.[0] ? H - c.rects[0][1] * H : H - 40;
    const body = `${commentBody(c)}\n\n${onWhat(c)}\nAdded ${stamp(c.createdAt)}${c.resolved && c.resolvedAt ? ` · done ${stamp(c.resolvedAt)}` : ''}`;
    const common = {
      T: PDFHexString.fromText('MyStudy'),
      Contents: PDFHexString.fromText(c.resolved ? `✓ Done: ${body}` : body),
      C: AMBER,
      M: pdfDate(c.updatedAt ?? c.createdAt),
      CreationDate: pdfDate(c.createdAt),
    };
    const refs = [];
    if (rects.length) {
      const quads: number[] = [];
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const [x, y, w, h] of rects) {
        const L = x * W;
        const R = (x + w) * W;
        const T = H - y * H;
        const B = H - (y + h) * H;
        quads.push(L, T, R, T, L, B, R, B);
        x1 = Math.min(x1, L);
        x2 = Math.max(x2, R);
        y1 = Math.min(y1, B);
        y2 = Math.max(y2, T);
      }
      refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [x1, y1, x2, y2], QuadPoints: quads, CA: c.resolved ? 0.2 : 0.45, F: 4, ...common })));
    }
    // the note icon in the right margin, level with the words
    const nx = W - 26;
    const ny = Math.max(4, Math.min(H - 24, top - 20));
    refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [nx, ny, nx + 20, ny + 20], Name: 'Comment', Open: false, F: 4, ...common })));
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots) refs.forEach((r) => annots.push(r));
    else page.node.set(PDFName.of('Annots'), doc.context.obj(refs));
  }
  return doc.save();
}
