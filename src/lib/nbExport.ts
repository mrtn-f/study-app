/*
 * Notebook export, the part that runs anywhere (the app, the iPad, the connector in Node): a notebook's pages as a
 * PDF built with pdf-lib, straight from the data, so a notebook exports without being open and nothing on screen
 * (zoom, selection, menus, pages not rendered yet) can leak in.
 *
 *   paper     template lines / dots / Cornell frame as vector shapes, the same geometry as the CSS papers (ink.css)
 *   PDF bg    an imported PDF page is embedded as the original page (vector, its text stays selectable); if the PDF
 *             can't be embedded (encrypted …) the caller's `rasterPdf` draws it as a high-resolution picture instead
 *   images    pictures (paper or placed) are embedded at their full resolution
 *   text      text boxes are real PDF text (Helvetica, selectable); a box with characters Helvetica can't show
 *             (emoji, Greek, arrows …) goes through the caller's `textImage` (the app draws it on a canvas)
 *   ink       vector paths in page order on top, from `inkPaths` (the on-screen look of each stroke)
 *
 * Coordinates: every page is drawn in "page units": 1000 across, 1000 × ratio down, y downwards (like InkSurface's SVG).
 * The browser side (canvas, file loading, the zip of images, saving / sharing) is lib/notebookExport.ts.
 */
import type { InkStroke, Sheet, SheetText } from '../types';

export const PAGE_W_PT = 595.28; // A4 width in PDF points
export type ExportFormat = 'pdf' | 'png' | 'jpeg';

/* ------------------------------------------------------------------ ink */
export interface InkPath {
  /** SVG path data in page units */
  d: string;
  mode: 'fill' | 'stroke';
  color: string;
  /** stroke width in page units */
  width?: number;
  opacity: number;
  blend?: 'multiply';
  cap?: 'round' | 'butt';
}
/**
 * How a stroke looks: the same as InkSurface's <path>s (pen: round, width from pressure; marker: translucent,
 * multiplied, butt ends). When the ink renderer gains its own shared helper (lib/inkRender.ts `inkPaths`), use it here.
 */
export function inkPaths(s: InkStroke, ratio: number): InkPath[] {
  if (!s.pts.length) return [];
  const pts = s.pts.length === 1 ? [s.pts[0], s.pts[0]] : s.pts;
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(2)} ${(y * 1000 * ratio).toFixed(2)}`).join(' ');
  const avg = s.pts.reduce((a, p) => a + p[2], 0) / s.pts.length;
  const width = s.width * 1000 * (s.tool === 'pen' ? 0.6 + avg * 0.8 : 1);
  return s.tool === 'marker'
    ? [{ d, mode: 'stroke', color: s.color, width, opacity: 0.38, blend: 'multiply', cap: 'butt' }]
    : [{ d, mode: 'stroke', color: s.color, width, opacity: 1, cap: 'round' }];
}

/* ------------------------------------------------------------------ paper */
export const PAPER_COLORS = {
  light: { bg: '#fffefb', rule: '#c3cfe4', margin: '#f0a3a3', dot: '#9aa7c0', frame: '#9db0d6' },
  dark: { bg: '#1d2030', rule: '#39415c', margin: '#8a4a58', dot: '#59627e', frame: '#56618a' },
};
export type PaperMark = { kind: 'rect'; x: number; y: number; w: number; h: number; color: string } | { kind: 'dot'; x: number; y: number; r: number; color: string };

/** the lines / dots of a page's paper in page units (nothing for an imported PDF page or image); matches ink.css */
export function paperMarks(s: Sheet): PaperMark[] {
  if (s.bg) return [];
  const c = s.dark ? PAPER_COLORS.dark : PAPER_COLORS.light;
  const H = 1000 * s.ratio;
  const line = 1.2; // a 1 px CSS line at a ~800 px wide page
  const out: PaperMark[] = [];
  const rules = (from: number) => {
    // repeating every 34 units, the 1 px rule at the end of each period (CSS repeating-linear-gradient)
    let y = from % 34;
    if (y <= 0) y += 34;
    for (; y <= H; y += 34) out.push({ kind: 'rect', x: 0, y: y - line, w: 1000, h: line, color: c.rule });
  };
  switch (s.template) {
    case 'lined':
      rules(110);
      out.push({ kind: 'rect', x: 90, y: 0, w: 1.5, h: H, color: c.margin });
      break;
    case 'grid':
      for (let x = 6; x <= 1000; x += 28) out.push({ kind: 'rect', x, y: 0, w: line, h: H, color: c.rule });
      for (let y = 6; y <= H; y += 28) out.push({ kind: 'rect', x: 0, y, w: 1000, h: line, color: c.rule });
      break;
    case 'dotted':
      for (let y = 20; y <= H; y += 30) for (let x = 20; x <= 1000; x += 30) out.push({ kind: 'dot', x, y, r: 1.7, color: c.dot });
      break;
    case 'cornell':
      rules(34);
      out.push(
        { kind: 'rect', x: 280, y: 0.07 * H, w: 1.9, h: 0.73 * H, color: c.frame },
        { kind: 'rect', x: 0, y: 0.07 * H, w: 1000, h: 1.9, color: c.frame },
        { kind: 'rect', x: 0, y: 0.8 * H, w: 1000, h: 1.9, color: c.frame },
      );
      break;
  }
  return out;
}

/* ------------------------------------------------------------------ text boxes */
export const TEXT_SIZE = 22; // font size in page units at size 1 (NotebookView: size × width × 0.022)
export const TEXT_LEADING = 1.35;
/** break text into lines no wider than `max` (newlines kept, long words split), like a pre-wrap textarea */
export function wrapText(text: string, max: number, width: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = para.split(/(\s+)/).filter((w) => w !== '');
    let line = '';
    for (const w of words) {
      const next = line + w;
      if (line.trim() && width(next.trimEnd()) > max) {
        out.push(line.trimEnd());
        line = /^\s+$/.test(w) ? '' : w;
      } else line = next;
      // a word wider than the box is split by characters
      while (width(line.trimEnd()) > max && line.trimEnd().length > 1) {
        let n = line.length - 1;
        while (n > 1 && width(line.slice(0, n)) > max) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
export const textColor = (t: SheetText, s: Sheet) => t.color || (s.dark ? '#f4f4f8' : '#1f2340');

/* ------------------------------------------------------------------ colours */
/** '#rgb' | '#rrggbb' | '#rrggbbaa' | 'rgb(a)(…)' → [r, g, b, a] (0..1); unknown → black */
export function parseColor(c: string): [number, number, number, number] {
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return [n(0), n(2), n(4), h.length === 8 ? n(6) : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v)));
    const a = m[1].includes('/') || p.length > 3 ? (/%/.test(m[1].split(/[,/]/).pop() ?? '') ? p[3] / 255 : p[3]) : 1;
    return [p[0] / 255, p[1] / 255, p[2] / 255, Number.isFinite(a) ? a : 1];
  }
  return [0, 0, 0, 1];
}

/* ------------------------------------------------------------------ names, pages */
/** a file name from a title: no characters Finder / Windows refuse */
export const exportName = (t: string) => (t.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled notebook').slice(0, 80);
/** "Title - 03.png" with enough zeros to keep the files in order */
export const pageFileName = (title: string, n: number, total: number, ext: string) => `${exportName(title)} - ${String(n).padStart(Math.max(2, String(total).length), '0')}.${ext}`;

/* ------------------------------------------------------------------ the PDF */
export interface PdfSources {
  /** the bytes of a stored file (files/<id>) or null when it's missing */
  file: (fileId: string) => Promise<Uint8Array | null>;
  /** any picture as PNG / JPEG bytes (the app converts WebP, HEIC, GIF … on a canvas); without it those are left out */
  toPngOrJpeg?: (bytes: Uint8Array) => Promise<Uint8Array | null>;
  /** a PDF page as a picture when the PDF can't be embedded */
  rasterPdf?: (fileId: string, page: number) => Promise<Uint8Array | null>;
  /** a text box as a PNG (w × h page units, drawn at `scale` px per unit) when Helvetica can't show it */
  textImage?: (t: SheetText, s: Sheet, lines: string[]) => Promise<{ png: Uint8Array; h: number } | null>;
}
export interface PdfOptions {
  title: string;
  /** leave the paper (colour, lines, dots) out: only what was written / placed */
  noPaper?: boolean;
  onPage?: (done: number, total: number) => void;
}

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;

/** the notebook pages as one PDF; `problems` lists what couldn't be included (missing files …) */
export async function notebookPdf(sheets: Sheet[], src: PdfSources, opts: PdfOptions): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const L = await import('pdf-lib');
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, setLineJoin, LineJoinStyle, LineCapStyle, drawSvgPath, setFillingRgbColor, rectangle, fill, moveTo, appendBezierCurve, closePath } = L;
  const pdf = await PDFDocument.create();
  pdf.setTitle(opts.title);
  pdf.setCreator('MyStudy');
  pdf.setProducer('MyStudy');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const problems: string[] = [];
  const note = (p: string) => !problems.includes(p) && problems.push(p);

  /* shared resources: each file is read and embedded once */
  const bytesOf = new Map<string, Promise<Uint8Array | null>>();
  const read = (id: string) => {
    let p = bytesOf.get(id);
    if (!p) bytesOf.set(id, (p = src.file(id).catch(() => null)));
    return p;
  };
  const images = new Map<string, Promise<import('pdf-lib').PDFImage | null>>();
  const embedImage = (key: string, get: () => Promise<Uint8Array | null>) => {
    let p = images.get(key);
    if (!p) {
      p = (async () => {
        let b = await get();
        if (!b) return null;
        if (!isPng(b) && !isJpeg(b)) b = (await src.toPngOrJpeg?.(b)) ?? null;
        if (!b) return null;
        try {
          return isPng(b) ? await pdf.embedPng(b) : await pdf.embedJpg(b);
        } catch {
          return null;
        }
      })();
      images.set(key, p);
    }
    return p;
  };
  const srcPdfs = new Map<string, Promise<import('pdf-lib').PDFDocument | null>>();
  const sourcePdf = (id: string) => {
    let p = srcPdfs.get(id);
    if (!p) {
      p = read(id).then(async (b) => (b ? await PDFDocument.load(b, { updateMetadata: false }) : null)).catch(() => null);
      srcPdfs.set(id, p);
    }
    return p;
  };
  const gstates = new Map<string, import('pdf-lib').PDFRef>();
  const gstate = (page: import('pdf-lib').PDFPage, opacity: number, multiply: boolean) => {
    const key = `${opacity.toFixed(3)}${multiply ? 'm' : ''}`;
    let ref = gstates.get(key);
    if (!ref) {
      ref = pdf.context.register(pdf.context.obj({ Type: 'ExtGState', CA: opacity, ca: opacity, ...(multiply ? { BM: 'Multiply' } : {}) }));
      gstates.set(key, ref);
    }
    return page.node.newExtGState('GS', ref);
  };

  for (let n = 0; n < sheets.length; n++) {
    const s = sheets[n];
    let W = PAGE_W_PT;
    // an imported PDF page keeps its own size
    let embedded: import('pdf-lib').PDFEmbeddedPage | null = null;
    if (s.bg?.kind === 'pdf') {
      const doc = await sourcePdf(s.bg.fileId);
      const idx = (s.bg.page ?? 1) - 1;
      if (doc && idx < doc.getPageCount()) {
        try {
          [embedded] = await pdf.embedPdf(doc, [idx]);
          // embedding is lazy in pdf-lib: do it now so a page it can't take falls back here, not in save()
          await embedded.embed();
          W = embedded.width;
        } catch {
          embedded = null;
        }
      }
    }
    const H = W * s.ratio;
    const k = W / 1000; // points per page unit
    const page = pdf.addPage([W, H]);
    const box = (x: number, y: number, w: number, h: number) => ({ x: x * k, y: H - (y + h) * k, width: w * k, height: h * k });

    // paper colour (also behind a PDF page or picture, as on screen)
    if (!opts.noPaper) {
      const c = parseColor(s.dark ? PAPER_COLORS.dark.bg : PAPER_COLORS.light.bg);
      page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(c[0], c[1], c[2]) });
    }
    // the imported page or picture
    if (s.bg?.kind === 'pdf') {
      if (embedded) page.drawPage(embedded, { x: 0, y: 0, width: W, height: H });
      else {
        const img = await embedImage(`pdf:${s.bg.fileId}:${s.bg.page ?? 1}`, async () => (src.rasterPdf ? src.rasterPdf(s.bg!.fileId, s.bg!.page ?? 1) : null));
        if (img) page.drawImage(img, { x: 0, y: 0, width: W, height: H });
        else note(`PDF page ${s.bg.page ?? 1} on page ${n + 1} couldn't be read`);
      }
    } else if (s.bg?.kind === 'image') {
      const img = await embedImage(s.bg.fileId, () => read(s.bg!.fileId));
      if (img) page.drawImage(img, { x: 0, y: 0, width: W, height: H });
      else note(`the picture on page ${n + 1} is missing`);
    }
    // paper lines, in page units
    const ops: import('pdf-lib').PDFOperator[] = [];
    if (!opts.noPaper) {
      const marks = paperMarks(s);
      if (marks.length) {
        ops.push(pushGraphicsState(), concatTransformationMatrix(k, 0, 0, -k, 0, H));
        let last = '';
        for (const m of marks) {
          if (m.color !== last) {
            const c = parseColor(m.color);
            ops.push(setFillingRgbColor(c[0], c[1], c[2]));
            last = m.color;
          }
          if (m.kind === 'rect') ops.push(rectangle(m.x, m.y, m.w, m.h), fill());
          else {
            const { x, y, r } = m;
            const q = r * 0.5523;
            ops.push(
              moveTo(x + r, y),
              appendBezierCurve(x + r, y + q, x + q, y + r, x, y + r),
              appendBezierCurve(x - q, y + r, x - r, y + q, x - r, y),
              appendBezierCurve(x - r, y - q, x - q, y - r, x, y - r),
              appendBezierCurve(x + q, y - r, x + r, y - q, x + r, y),
              closePath(),
              fill(),
            );
          }
        }
        ops.push(popGraphicsState());
        page.pushOperators(...ops.splice(0));
      }
    }
    // placed pictures
    for (const m of s.images ?? []) {
      const img = await embedImage(m.fileId, () => read(m.fileId));
      if (img) page.drawImage(img, box(m.x * 1000, m.y * 1000 * s.ratio, m.w * 1000, m.h * 1000 * s.ratio));
      else note(`a picture on page ${n + 1} is missing`);
    }
    // text boxes
    for (const t of s.texts ?? []) {
      if (!t.text.trim()) continue;
      const size = (t.size ?? 1) * TEXT_SIZE;
      const maxW = (t.w || 0.5) * 1000;
      const x = t.x * 1000, y = t.y * 1000 * s.ratio;
      let ok = true;
      try {
        font.encodeText(t.text.replace(/\n/g, ' '));
      } catch {
        ok = false;
      }
      const lines = wrapText(t.text, maxW, (str) => (ok ? font.widthOfTextAtSize(str, size) : str.length * size * 0.5));
      if (ok) {
        const c = parseColor(textColor(t, s));
        // the first baseline sits where a 1.35 line box puts it (half-leading + ascent)
        const lead = size * TEXT_LEADING;
        const base0 = y + (lead - size) / 2 + font.heightAtSize(size, { descender: false });
        lines.forEach((ln, i) => {
          if (!ln) return;
          page.drawText(ln, { x: x * k, y: H - (base0 + i * lead) * k, size: size * k, font, color: rgb(c[0], c[1], c[2]), opacity: c[3] });
        });
      } else {
        const r = await src.textImage?.(t, s, lines);
        if (!r) {
          note(`a text box on page ${n + 1} uses characters that can't be exported here`);
          continue;
        }
        const img = await pdf.embedPng(r.png);
        page.drawImage(img, box(x, y, maxW, r.h));
      }
    }
    // ink on top
    if (s.ink.length) {
      ops.push(pushGraphicsState(), concatTransformationMatrix(k, 0, 0, k, 0, H), setLineJoin(LineJoinStyle.Round));
      for (const st of s.ink) {
        for (const p of inkPaths(st, s.ratio)) {
          const c = parseColor(p.color);
          const alpha = p.opacity * c[3];
          const color = rgb(c[0], c[1], c[2]);
          const gs = alpha < 1 || p.blend ? gstate(page, alpha, p.blend === 'multiply') : undefined;
          ops.push(
            ...drawSvgPath(p.d, {
              x: 0,
              y: 0,
              scale: 1,
              color: p.mode === 'fill' ? color : undefined,
              borderColor: p.mode === 'stroke' ? color : undefined,
              borderWidth: p.mode === 'stroke' ? (p.width ?? 1) : 0,
              borderLineCap: p.cap === 'butt' ? LineCapStyle.Butt : LineCapStyle.Round,
              graphicsState: gs,
            }),
          );
        }
      }
      ops.push(popGraphicsState());
      page.pushOperators(...ops.splice(0));
    }
    opts.onPage?.(n + 1, sheets.length);
  }
  return { bytes: await pdf.save(), problems };
}
