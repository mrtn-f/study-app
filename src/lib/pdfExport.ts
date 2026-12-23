/*
 * A PDF together with its workspace as one PDF (components/PdfExport.tsx, connector `pdf_export`). The original pages stay
 * what they are (text, own links); the workspace comes
 *   beside   on wider paper right of the page its cards belong to (A4 becomes A3)
 *   between  on a page of its own after each PDF page
 *   end      on pages after the document, laid out like the canvas
 * Cards are real text (Helvetica; other signs as sharp pictures through `textImage`) and pictures, drawing is vector.
 * Everything that is linked can be clicked: a card goes to its passage, a passage to its card, links to their other end;
 * `lines` also draws them. Links to a place on another sheet end in a small tag that says where they go.
 * Pure (pdf-lib), tested in tests/pdfExport.test.ts; the layout of the cards is lib/pdfBoard.ts.
 */
import { concatTransformationMatrix, LineCapStyle, PDFArray, PDFDocument, PDFHexString, PDFName, PDFPage, popGraphicsState, pushGraphicsState, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFRef } from 'pdf-lib';
import type { Item, LinkEnd, PageRect } from '../types';
import { blocksOf, fitBlocks, linkLine, PAD_X, pageKey, pagesOfBlocks, type Block, type Placed, type PrintCard, type Rect, type Run, type TextPart } from './pdfBoard';
import { annotate, drawInk } from './pdfComments';
import { addAnnots, drawIn, frameOf, pointIn, rectIn, widen, type Frame } from './pdfFrame';
import { parseColor } from './nbExport';
import { boardOf, cardTitle, WS_H, WS_W } from './pdfWorkspace';

export type WsLayout = 'beside' | 'between' | 'end' | 'none';
export interface PdfExportOptions {
  layout: WsLayout;
  /** draw the links as lines */
  lines: boolean;
  /** highlights, ink and comments on the pages */
  annotations: boolean;
  onPage?: (done: number, total: number) => void;
}
export interface PdfExportSources {
  /** a stored file (files/<id>), null when it is missing */
  file: (fileId: string) => Promise<Uint8Array | null>;
  /** any picture → PNG / JPEG */
  toPngOrJpeg?: (b: Uint8Array, mime?: string) => Promise<Uint8Array | null>;
  /** a PDF page as a picture, for PDFs that are locked against changes */
  rasterPdf?: (fileId: string, page: number) => Promise<Uint8Array | null>;
  /** lines of text as a transparent PNG (`w` × `h` px at 100 %) for signs Helvetica doesn't have */
  textImage?: (t: { lines: Run[][]; size: number; lead: number; color: string; w: number; h: number }) => Promise<Uint8Array | null>;
  /** the width of such text at 1 px */
  measure?: (s: string, bold: boolean) => number;
}
export interface PdfExportInput {
  /** the PDF whose workspace it is */
  home: Item;
  /** other PDFs on the same workspace that go into the file too */
  others: Item[];
  title: (itemId: string) => string | undefined;
}

const INK = '#2a2536';
const col = (c: string) => {
  const [r, g, b] = parseColor(c);
  return rgb(r, g, b);
};
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
/** a rounded box as an SVG path, from its top left corner */
const rounded = (w: number, h: number, r: number) => `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;

/** where something is in the new file: the page and its box as seen (points, y downwards) */
interface Place {
  page: PDFPage;
  box: Rect;
}

export async function pdfWithWorkspace(input: PdfExportInput, src: PdfExportSources, opts: PdfExportOptions): Promise<{ bytes: Uint8Array; problems: string[]; pages: number; firstWithCards: number }> {
  const { home } = input;
  const problems: string[] = [];
  const problem = (p: string) => void (problems.includes(p) || problems.push(p));

  /* ------------------------------------------------ the document's own pages */
  const load = async (i: Item): Promise<PDFDocument> => {
    const bytes = i.fileId ? await src.file(i.fileId) : null;
    if (!bytes) throw new Error(`the file of “${i.title}” is missing`);
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (!doc.isEncrypted || !src.rasterPdf) return doc;
    // locked against changes: its pages come along as pictures
    const flat = await PDFDocument.create();
    for (let n = 1; n <= doc.getPageCount(); n++) {
      const pic = await src.rasterPdf(i.fileId!, n);
      const { W, H } = frameOf(doc.getPage(n - 1));
      const page = flat.addPage([W, H]);
      if (pic) page.drawImage(isPng(pic) ? await flat.embedPng(pic) : await flat.embedJpg(pic), { x: 0, y: 0, width: W, height: H });
    }
    problem(`“${i.title}” is locked, so its pages are pictures in the export`);
    return flat;
  };
  const pdf = await load(home);
  pdf.setTitle(home.title.replace(/\.pdf$/i, ''));
  /** the PDF pages in their order: which document, which page there */
  const own: { item: Item; n: number; page: PDFPage }[] = pdf.getPages().map((page, i) => ({ item: home, n: i + 1, page }));
  for (const o of opts.layout === 'none' ? [] : input.others) {
    try {
      const doc = await load(o);
      const copies = await pdf.copyPages(doc, doc.getPageIndices());
      copies.forEach((c, i) => own.push({ item: o, n: i + 1, page: pdf.addPage(c) }));
    } catch (e) {
      problem((e as Error).message);
    }
  }
  if (opts.annotations)
    for (const i of [home, ...input.others]) {
      const pages = own.filter((o) => o.item === i).map((o) => o.page);
      if (pages.length) annotate(pdf, pages, i.comments ?? [], { marks: i.marks, ink: i.ink });
    }
  const done = async (firstWithCards = 1) => ({ bytes: await pdf.save(), problems, pages: pdf.getPageCount(), firstWithCards });
  const { excerpts, links } = boardOf(home);
  if (opts.layout === 'none' || (!excerpts.length && !home.wsInk?.length)) return done();

  /* ------------------------------------------------ fonts and cards */
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fits = new Map<string, boolean>();
  const canShow = (s: string) => {
    let ok = fits.get(s);
    if (ok === undefined) {
      try {
        font.encodeText(s);
        ok = true;
      } catch {
        ok = false;
      }
      fits.set(s, ok);
    }
    return ok;
  };
  const measure = (s: string, bold: boolean) => (canShow(s) ? (bold ? boldFont : font).widthOfTextAtSize(s, 1) : (src.measure?.(s, bold) ?? [...s].length * 0.62));

  const first = frameOf(own[0].page);
  const M = 24;
  const HEAD = 18;
  const blocks = blocksOf(home, { title: input.title, measure }, Math.min(1500, (first.H - 2 * M - HEAD) / 0.45));
  const known = new Set(own.map((o) => pageKey(o.item.id, o.n)));
  const belongs = opts.layout === 'end' ? new Map<string, string>() : pagesOfBlocks(blocks, home, (k) => known.has(k));

  /* ------------------------------------------------ sheets: which blocks go where */
  interface Sheet {
    page: PDFPage;
    f: Frame;
    /** the area for the cards */
    x: number;
    y: number;
    items: Placed[];
    head: string;
    /** the PDF page the head leads to */
    of?: string;
  }
  const sheets: Sheet[] = [];
  /** PDF page → where its content is now (a page can be there again when its cards need more room) */
  const pageAt = new Map<string, { page: PDFPage; W: number; H: number }[]>();
  const label = (o: { item: Item; n: number }) => `${o.item === home ? '' : `${o.item.title.replace(/\.pdf$/i, '')} · `}page ${o.n}`;
  const indexOf = (p: PDFPage) => pdf.getPages().indexOf(p);
  const sheetPages = (list: Block[], size: Frame, head: string, of?: string, at = pdf.getPageCount()) => {
    const chunks = fitBlocks(list, size.W - 2 * M, size.H - 2 * M - HEAD);
    chunks.forEach((items, i) => {
      const page = pdf.insertPage(at + i, [size.W, size.H]);
      sheets.push({ page, f: frameOf(page), x: M, y: M + HEAD, items, head: i ? `${head}, continued` : head, of });
    });
  };
  for (const [i, o] of own.entries()) {
    const key = pageKey(o.item.id, o.n);
    const f0 = frameOf(o.page);
    const mine = blocks.filter((b) => belongs.get(b.id) === key);
    pageAt.set(key, [{ page: o.page, W: f0.W, H: f0.H }]);
    opts.onPage?.(i, own.length + 1);
    if (opts.layout === 'between') sheetPages(mine, f0, `Workspace, ${label(o)}`, key, indexOf(o.page) + 1);
    if (opts.layout !== 'beside') continue;
    // as near as possible beside the passages
    const ids = new Set(mine.flatMap((b) => b.cards.map((c) => c.e.id)));
    const spots = [
      ...mine.flatMap((b) => b.cards.filter((c) => c.e.page === o.n && c.e.rects?.[0]).map((c) => c.e.rects![0][1])),
      ...links.flatMap((l) => [[l.a, l.b], [l.b, l.a]]).flatMap(([a, b]) => ('card' in a && ids.has(a.card) && !('card' in b) && pageKey(b.doc ?? home.id, b.page) === key ? [b.rects?.[0]?.[1] ?? b.y] : [])),
    ].map((y) => y * f0.H);
    const chunks = fitBlocks(mine, f0.W - 1.5 * M, f0.H - 2 * M, spots.length ? Math.max(0, Math.min(...spots) - M - 12) : undefined);
    // more cards than fit: the page comes again with the rest beside it
    const again: PDFPage[] = [];
    for (let c = 1; c < chunks.length; c++) again.push(samePage(pdf, o.page));
    [o.page, ...again].forEach((page, c) => {
      if (c) pdf.insertPage(indexOf(o.page) + c, page), pageAt.get(key)!.push({ page, W: f0.W, H: f0.H });
      const f = widen(page, f0.W);
      drawIn(page, f, () => {
        page.drawRectangle({ x: f0.W, y: 0, width: f0.W, height: f.H, color: col('#faf9f6') });
        page.drawLine({ start: { x: f0.W, y: 0 }, end: { x: f0.W, y: f.H }, thickness: 0.6, color: col('#d9d6cf') });
      });
      if (chunks[c]) sheets.push({ page, f, x: f0.W + 0.75 * M, y: M, items: chunks[c], head: '' });
    });
  }
  const rest = blocks.filter((b) => !belongs.has(b.id));
  const size = opts.layout === 'beside' ? { ...first, W: first.W * 2 } : first;
  sheetPages(rest, size, opts.layout === 'end' ? 'Workspace' : 'Workspace, not tied to a page');

  /* ------------------------------------------------ where every card is */
  const cardAt = new Map<string, Place & { sheet: Sheet; card: PrintCard; scale: number }>();
  for (const s of sheets)
    for (const p of s.items)
      for (const c of p.b.cards) cardAt.set(c.e.id, { page: s.page, sheet: s, card: c, scale: p.scale, box: { x: s.x + p.x + c.x * p.scale, y: s.y + p.y + c.y * p.scale, w: c.w * p.scale, h: c.h * p.scale } });

  /* ------------------------------------------------ drawing the sheets */
  const images = new Map<string, Promise<PDFImage | null>>();
  const picture = (fileId: string, mime?: string) => {
    let p = images.get(fileId);
    if (!p)
      images.set(
        fileId,
        (p = (async () => {
          let b = await src.file(fileId).catch(() => null);
          if (b && !isPng(b) && !isJpeg(b)) b = (await src.toPngOrJpeg?.(b, mime).catch(() => null)) ?? null;
          if (!b) return null;
          return isPng(b) ? pdf.embedPng(b) : pdf.embedJpg(b);
        })().catch(() => null)),
      );
    return p;
  };
  const write = (page: PDFPage, s: string, x: number, y: number, size: number, f: PDFFont, color: string, opacity = 1) => page.drawText(s, { x, y, size, font: f, color: col(color), opacity });
  /** some words that fit on one line; signs Helvetica doesn't have are left out */
  const short = (s: string, max: number, size: number, f = font) => {
    let t = [...s.replace(/\s+/g, ' ')].filter((c) => canShow(c)).join('').trim();
    if (f.widthOfTextAtSize(t, size) <= max) return t;
    while (t && f.widthOfTextAtSize(`${t}…`, size) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  const drawCard = async (page: PDFPage, f: Frame, c: PrintCard, X: number, Y: number, k: number) => {
    const white = c.e.color === '#ffffff';
    page.drawSvgPath(rounded(c.w, c.h, 9), { x: X, y: f.H - Y, scale: k, color: col(c.e.color), borderColor: col(white ? '#cfcbd8' : '#00000022'), borderOpacity: white ? 1 : 0.14, borderWidth: 1 });
    for (const p of c.parts) {
      const y = Y + p.y * k;
      if (p.kind === 'pic') {
        const img = await picture(p.fileId, c.e.mime);
        const box = { x: X + 6 * k, y: f.H - y - p.h * k, width: (c.w - 12) * k, height: p.h * k };
        page.drawRectangle({ ...box, color: rgb(1, 1, 1) });
        if (!img) {
          problem('a picture on the workspace is missing');
          continue;
        }
        // whole, in the middle of its place
        const z = Math.min(box.width / img.width, box.height / img.height);
        page.drawImage(img, { x: box.x + (box.width - img.width * z) / 2, y: box.y + (box.height - img.height * z) / 2, width: img.width * z, height: img.height * z });
        continue;
      }
      await drawText(page, f, p, X + PAD_X * k, y, (c.w - 2 * PAD_X) * k, k);
    }
  };
  const drawText = async (page: PDFPage, f: Frame, p: TextPart, X: number, Y: number, w: number, k: number) => {
    const color = p.look === 'small' ? '#6d687b' : INK;
    let x = X;
    if (p.look === 'quote') {
      page.drawRectangle({ x: X, y: f.H - Y - p.h * k, width: 2 * k, height: p.h * k, color: col('#00000055'), opacity: 0.35 });
      x += 11 * k;
      w -= 11 * k;
    }
    if (p.lines.every((l) => l.every((r) => canShow(r.s)))) {
      p.lines.forEach((line, i) => {
        let at = x;
        const base = f.H - Y - (i * p.lead + (p.lead - p.size) / 2 + p.size * 0.8) * k;
        for (const r of line) {
          const ft = r.bold ? boldFont : font;
          write(page, r.s, at, base, p.size * k, ft, color);
          at += ft.widthOfTextAtSize(r.s, p.size * k);
        }
      });
      return;
    }
    const png = await src.textImage?.({ lines: p.lines, size: p.size, lead: p.lead, color, w: w / k, h: p.h });
    if (!png) return problem('some words use signs that can’t be written here');
    page.drawImage(await pdf.embedPng(png), { x, y: f.H - Y - p.h * k, width: w, height: p.h * k });
  };

  const goTo = (page: PDFPage, y: number): PDFRef => {
    const f = frameOf(page);
    const [ux, uy] = pointIn(f, 0, Math.max(0, y - 40));
    return pdf.context.register(pdf.context.obj({ Type: 'Action', S: 'GoTo', D: [page.ref, 'XYZ', ux, uy, null] }));
  };
  const linkOn = (page: PDFPage, r: Rect, action: PDFRef) => {
    const f = frameOf(page);
    addAnnots(pdf, page, [pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rectIn(f, r.x, r.y, r.w, r.h), Border: [0, 0, 0], H: 'P', F: 4, A: action }))]);
  };
  const toWeb = (url: string): PDFRef => pdf.context.register(pdf.context.obj({ Type: 'Action', S: 'URI', URI: PDFHexString.fromText(url) }));
  const toPlace = (p: Place) => goTo(p.page, p.box.y);

  for (const [i, s] of sheets.entries()) {
    opts.onPage?.(own.length + (i + 1) / (sheets.length + 1), own.length + 1);
    const { page, f } = s;
    if (s.head) write(page, short(s.head, f.W - 2 * M, 9.5, boldFont), M, f.H - M - 6, 9.5, boldFont, '#8a8598');
    const jobs: (() => Promise<void>)[] = [];
    for (const p of s.items) {
      const X = s.x + p.x, Y = s.y + p.y, k = p.scale;
      jobs.push(async () => {
        if (p.b.title !== undefined) {
          page.drawSvgPath(rounded(p.b.w, p.b.h, 13), { x: X, y: f.H - Y, scale: k, color: col('#e9e7ee'), borderColor: col('#d5d2dd'), borderWidth: 1 });
          write(page, short(p.b.title || 'Group', (p.b.w - 24) * k, 13 * k, boldFont), X + 12 * k, f.H - Y - 20 * k, 13 * k, boldFont, '#4a4559');
        }
        for (const c of p.b.cards) await drawCard(page, f, c, X + c.x * k, Y + c.y * k, k);
        if (p.b.ink.length) drawInk(page, p.b.ink, WS_H / WS_W, X - p.b.x * k, f.H - (Y - p.b.y * k), (k * WS_W) / 1000);
      });
    }
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...f.m));
    for (const j of jobs) await j();
    page.pushOperators(popGraphicsState());
    if (s.of && pageAt.get(s.of)) linkOn(page, { x: M, y: M - 6, w: 220, h: 16 }, goTo(pageAt.get(s.of)![0].page, 0));
  }

  /* ------------------------------------------------ passages, links */
  /** the box around a passage on the sheet where it is wanted: the one with `near` on it, else the first */
  const passage = (doc: string | undefined, n: number, rects: PageRect[] | undefined, at: { x: number; y: number }, near?: PDFPage): Place | null => {
    const all = pageAt.get(pageKey(doc ?? home.id, n));
    if (!all) return null;
    const p = all.find((a) => a.page === near) ?? all[0];
    const R = rects?.length ? rects : ([[at.x, at.y, 0, 0]] as PageRect[]);
    const x = Math.min(...R.map((r) => r[0])), y = Math.min(...R.map((r) => r[1]));
    return { page: p.page, box: { x: x * p.W, y: y * p.H, w: (Math.max(...R.map((r) => r[0] + r[2])) - x) * p.W, h: (Math.max(...R.map((r) => r[1] + r[3])) - y) * p.H } };
  };
  const near = (e: LinkEnd) => ('card' in e ? cardAt.get(e.card)?.page : undefined);
  const placeOf = (e: LinkEnd, other: LinkEnd): Place | null => ('card' in e ? (cardAt.get(e.card) ?? null) : passage(e.doc, e.page, e.rects, e, near(other)));
  const nameOf = (e: LinkEnd) => {
    if (!('card' in e)) return `${e.doc && e.doc !== home.id ? `${short((input.title(e.doc) ?? 'PDF').replace(/\.pdf$/i, ''), 50, 6.5)} ` : ''}p. ${e.page}`;
    const x = excerpts.find((c) => c.id === e.card);
    return x ? cardTitle(x, input.title) : '';
  };
  /** draw on a page that may be turned */
  const on = (page: PDFPage, draw: (f: Frame) => void) => {
    const f = frameOf(page);
    drawIn(page, f, () => draw(f));
  };
  const curve = (page: PDFPage, a: Place, b: Place, color: string, width: number, words: [boolean, boolean], thin = false) => {
    const l = linkLine({ ...a.box, words: words[0] }, { ...b.box, words: words[1] });
    const n = (v: number) => v.toFixed(2);
    on(page, (f) => {
      page.drawSvgPath(`M${n(l.from[0])} ${n(l.from[1])}C${n(l.c1[0])} ${n(l.c1[1])} ${n(l.c2[0])} ${n(l.c2[1])} ${n(l.to[0])} ${n(l.to[1])}`, { x: 0, y: f.H, borderColor: col(color), borderWidth: width, borderLineCap: LineCapStyle.Round, borderOpacity: thin ? 0.55 : 0.85, ...(thin ? { borderDashArray: [2.5, 2.5] } : {}) });
      if (!thin) for (const [x, y] of [l.from, l.to]) page.drawCircle({ x, y: f.H - y, size: 2.6, color: col(color) });
    });
    return l;
  };
  /** small tags at the edge of a card or passage: how much of the edge is taken */
  const taken = new Map<string, number>();
  const tag = (p: Place, key: string, words: string, color: string, action: PDFRef) => {
    const size = 6.5;
    const f0 = frameOf(p.page);
    const card = 'card' in p;
    // tags of a passage sit in the left margin, so they cover no words
    const margin = card ? 0 : p.box.x - 6;
    const beside = margin >= 24;
    const t = short(words, beside ? Math.min(84, margin - 17) : 84, size, boldFont);
    // an arrow of its own: Helvetica has none
    const w = boldFont.widthOfTextAtSize(t, size) + 15, h = 10.5;
    const used = taken.get(key) ?? 0;
    taken.set(key, used + (beside ? h + 1.5 : w + 3));
    const x = beside ? margin - w + 2 : Math.max(2, Math.min(f0.W - 2, p.box.x + p.box.w - (card ? 6 : 0)) - w - used);
    const y = Math.max(1, Math.min(f0.H - h - 1, card ? p.box.y + p.box.h - 4 : beside ? p.box.y + 1 + used : p.box.y + p.box.h + 0.5));
    on(p.page, (f) => {
      p.page.drawSvgPath(rounded(w, h, h / 2), { x, y: f.H - y, color: col(color) });
      p.page.drawSvgPath('M0 0H5M2.8 -2L5 0L2.8 2', { x: x + 4.5, y: f.H - y - h / 2, borderColor: rgb(1, 1, 1), borderWidth: 1, borderLineCap: LineCapStyle.Round });
      write(p.page, t, x + 11.5, f.H - y - 7.6, size, boldFont, '#ffffff');
    });
    linkOn(p.page, { x, y, w, h }, action);
  };

  // cards ↔ their passages
  const ofPassage = new Set<string>();
  const spot = (doc: string | undefined, n: number, r?: PageRect[]) => `${doc ?? home.id}#${n}#${JSON.stringify(r?.[0] ?? [])}`;
  const linked = new Map<string, LinkEnd[]>();
  for (const l of links) for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) if ('card' in a) linked.set(a.card, [...(linked.get(a.card) ?? []), b]);
  for (const e of excerpts) {
    const c = cardAt.get(e.id);
    if (!c) continue;
    if (e.kind === 'link' && e.url) linkOn(c.page, c.box, toWeb(e.url));
    else if (e.kind === 'link' && e.itemId && own.some((o) => o.item.id === e.itemId)) linkOn(c.page, c.box, goTo(own.find((o) => o.item.id === e.itemId)!.page, 0));
    if (!e.page) {
      // a note with one link leads there as a whole
      const to = linked.get(e.id);
      const p = e.kind !== 'link' && to?.length === 1 ? placeOf(to[0], { card: e.id }) : null;
      if (p) linkOn(c.page, c.box, toPlace(p));
      continue;
    }
    const p = passage(e.doc, e.page, e.rects, { x: 0, y: 0 }, c.page);
    if (!p) continue;
    linkOn(c.page, c.box, toPlace(p));
    const key = spot(e.doc, e.page, e.rects);
    if (!e.rects?.length || ofPassage.has(key)) continue;
    ofPassage.add(key);
    for (const a of pageAt.get(pageKey(e.doc ?? home.id, e.page))!) {
      const boxes = e.rects.map((r) => ({ x: r[0] * a.W, y: r[1] * a.H, w: r[2] * a.W, h: r[3] * a.H }));
      // a passage without a highlight of its own shows where the card is from
      if (!(opts.annotations && e.markId))
        on(a.page, (f) => {
          for (const b of boxes)
            if (e.fileId) a.page.drawRectangle({ x: b.x, y: f.H - b.y - b.h, width: b.w, height: b.h, borderColor: col(shade(e.color)), borderWidth: 1, borderOpacity: 0.9 });
            else a.page.drawRectangle({ x: b.x, y: f.H - b.y - b.h - 1.4, width: b.w, height: 1.4, color: col(shade(e.color)) });
        });
      for (const b of boxes) linkOn(a.page, b, toPlace(c));
      if (opts.lines && a.page === c.page) curve(a.page, { page: a.page, box: p.box }, c, shade(e.color), 0.9, [!e.fileId, false], true);
    }
  }
  // links
  for (const l of links) {
    const a = placeOf(l.a, l.b), b = placeOf(l.b, l.a);
    if (!a || !b) continue;
    for (const [e, p, to] of [[l.a, a, b], [l.b, b, a]] as [LinkEnd, Place, Place][]) {
      if ('card' in e || !e.rects?.length) continue;
      on(p.page, (f) => {
        for (const r of e.rects!) {
          const z = pageAt.get(pageKey(e.doc ?? home.id, e.page))![0];
          p.page.drawRectangle({ x: r[0] * z.W, y: f.H - (r[1] + r[3]) * z.H - 1.2, width: r[2] * z.W, height: 1.1, color: col(l.color) });
        }
      });
      if (!ofPassage.has(spot(e.doc, e.page, e.rects))) linkOn(p.page, p.box, toPlace(to));
    }
    const words = [!('card' in l.a), !('card' in l.b)] as [boolean, boolean];
    if (opts.lines && a.page === b.page) {
      const g = curve(a.page, a, b, l.color, 1.5, words);
      // the dots at its ends lead to the other one
      for (const [[x, y], to] of [[g.from, b], [g.to, a]] as [[number, number], Place][]) linkOn(a.page, { x: x - 5, y: y - 5, w: 10, h: 10 }, toPlace(to));
      if (l.label) {
        const t = short(l.label, 120, 7.5, boldFont);
        const w = boldFont.widthOfTextAtSize(t, 7.5) + 10;
        on(a.page, (f) => {
          a.page.drawSvgPath(rounded(w, 12, 6), { x: g.mid[0] - w / 2, y: f.H - g.mid[1] + 6, color: rgb(1, 1, 1), borderColor: col(l.color), borderWidth: 0.8 });
          write(a.page, t, g.mid[0] - w / 2 + 5, f.H - g.mid[1] - 2.7, 7.5, boldFont, l.color);
        });
      }
      continue;
    }
    const say = (to: LinkEnd) => (l.label ? `${l.label}: ${nameOf(to)}` : nameOf(to));
    const keyOf = (e: LinkEnd, p: Place) => ('card' in e ? e.card : `${indexOf(p.page)}#${e.x}#${e.y}`);
    tag(a, keyOf(l.a, a), say(l.b), l.color, toPlace(b));
    tag(b, keyOf(l.b, b), say(l.a), l.color, toPlace(a));
  }

  // recordings travel along as attachments
  for (const e of excerpts)
    if (e.kind === 'media' && e.fileId) {
      const b = await src.file(e.fileId).catch(() => null);
      if (!b) problem('a recording is missing');
      else await pdf.attach(b, `${(e.text || 'Recording').replace(/[\\/:*?"<>|]+/g, ' ')}.${ext(e.mime)}`, { mimeType: e.mime, description: 'From the workspace' });
    }
  const with1 = sheets.length ? Math.min(...sheets.filter((s) => s.items.some((p) => p.b.cards.length)).map((s) => indexOf(s.page)), pdf.getPageCount() - 1) : 0;
  return done(with1 + 1);
}

/** the same page once more: it shares fonts and pictures, but has a content list and notes of its own */
function samePage(doc: PDFDocument, page: PDFPage): PDFPage {
  const node = page.node.clone();
  for (const k of ['Contents', 'Annots']) {
    const list = page.node.lookup(PDFName.of(k));
    if (list instanceof PDFArray) node.set(PDFName.of(k), list.clone());
  }
  return PDFPage.of(node, doc.context.register(node), doc);
}
/** a card's pale colour, strong enough for a line on white paper */
export function shade(c: string): string {
  const strong: Record<string, string> = { '#ffe9a8': '#e0b322', '#c9f2d6': '#43b56c', '#cfe6ff': '#4a94dd', '#ffd6e8': '#e069a0', '#e4dcff': '#8a6fe0', '#ffffff': '#8f8a9c' };
  return strong[c.toLowerCase()] ?? c;
}
export const ext = (mime = '') => ({ 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'image/svg+xml': 'svg', 'image/jpeg': 'jpg', 'application/pdf': 'pdf' })[mime.split(';')[0]] ?? (mime.split(';')[0].split('/')[1] || 'bin').replace(/^x-/, '');
