/*
 * "PDF with annotations" (DocMenu → Export): the original PDF with ink drawn in, and each text highlight and comment
 * (on all its passages) added as a real PDF annotation, so
 * Preview, Acrobat and others show them: a highlight over the words (page + rects, like in the app) and a note icon
 * in the margin beside them holding the comment, its times and whether it was done. Pure (pdf-lib), tested in
 * tests/comments.test.ts.
 */
import { BlendMode, LineCapStyle, PDFArray, PDFDocument, PDFHexString, PDFName, PDFString, rgb, type PDFPage, type PDFRef } from 'pdf-lib';
import type { InkStroke, NoteComment, PageRect, PdfMark } from '../types';
import { inkPaths } from './inkRender';
import { parseColor } from './nbExport';
import { commentBody, onWhat } from './comments';

const AMBER = [0.94, 0.65, 0.23];
const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const pdfDate = (t: number) => PDFString.fromDate(new Date(t));

/** boxes on a page (0..1 from the top left) as a PDF highlight's rectangle and corner points */
function quadsOf(rects: PageRect[], W: number, H: number) {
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
  return { Rect: [x1, y1, x2, y2], QuadPoints: quads };
}

export async function pdfWithComments(bytes: ArrayBuffer | Uint8Array, comments: NoteComment[], extra: { marks?: PdfMark[]; ink?: Record<number, InkStroke[]> } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const add = (page: PDFPage, refs: PDFRef[]) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots) refs.forEach((r) => annots.push(r));
    else page.node.set(PDFName.of('Annots'), doc.context.obj(refs));
  };
  const solid = (rects?: PageRect[]) => (rects ?? []).filter((r) => r[2] > 0 && r[3] > 0);

  for (const [n, strokes] of Object.entries(extra.ink ?? {})) {
    const page = pages[Number(n) - 1];
    if (!page) continue;
    const { width: W, height: H } = page.getSize();
    for (const s of strokes)
      for (const p of inkPaths(s, H / W)) {
        const [r, g, b, a] = parseColor(p.color);
        const fill = p.mode === 'fill';
        page.drawSvgPath(p.d, {
          x: 0,
          y: H,
          scale: W / 1000,
          color: fill ? rgb(r, g, b) : undefined,
          borderColor: fill ? undefined : rgb(r, g, b),
          borderWidth: fill ? 0 : (p.width ?? 1),
          borderLineCap: p.cap === 'butt' ? LineCapStyle.Butt : LineCapStyle.Round,
          opacity: p.opacity * a,
          borderOpacity: p.opacity * a,
          blendMode: p.blend === 'multiply' ? BlendMode.Multiply : BlendMode.Normal,
        });
      }
  }
  for (const m of extra.marks ?? []) {
    const page = pages[m.page - 1];
    const rects = solid(m.rects);
    if (!page || !rects.length) continue;
    const { width: W, height: H } = page.getSize();
    add(page, [doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', ...quadsOf(rects, W, H), CA: 0.6, F: 4, C: parseColor(m.color).slice(0, 3), T: PDFHexString.fromText('MyStudy'), M: pdfDate(m.createdAt), CreationDate: pdfDate(m.createdAt) }))]);
  }
  for (const c of comments) {
    const body = `${commentBody(c)}\n\n${onWhat(c)}\nAdded ${stamp(c.createdAt)}${c.resolved && c.resolvedAt ? ` · done ${stamp(c.resolvedAt)}` : ''}`;
    const common = {
      T: PDFHexString.fromText('MyStudy'),
      Contents: PDFHexString.fromText(c.resolved ? `✓ Done: ${body}` : body),
      C: AMBER,
      M: pdfDate(c.updatedAt ?? c.createdAt),
      CreationDate: pdfDate(c.createdAt),
    };
    // the words it is on, and any further passages
    for (const at of [{ page: c.page, rects: c.rects }, ...(c.spots ?? [])]) {
      const page = at.page ? pages[at.page - 1] : undefined;
      if (!page) continue;
      const { width: W, height: H } = page.getSize();
      const rects = solid(at.rects);
      const top = at.rects?.[0] ? H - at.rects[0][1] * H : H - 40;
      const refs: PDFRef[] = [];
      if (rects.length) refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', ...quadsOf(rects, W, H), CA: c.resolved ? 0.2 : 0.45, F: 4, ...common })));
      // the note icon in the right margin, level with the words
      const nx = W - 26;
      const ny = Math.max(4, Math.min(H - 24, top - 20));
      refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [nx, ny, nx + 20, ny + 20], Name: 'Comment', Open: false, F: 4, ...common })));
      add(page, refs);
    }
  }
  return doc.save();
}
