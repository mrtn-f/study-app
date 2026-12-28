/*
 * Exporting a PDF with its workspace, the browser side (components/PdfExport.tsx): loads the files, draws what a PDF font can't
 * show, and turns the choices of the export window into one file. The PDF itself is built by lib/pdfExport.ts, the web page by
 * lib/pdfHtml.ts, MyStudy's own file by lib/studyFile.ts, page pictures by lib/notebookExport.ts.
 */
import { htmlWithDiagrams } from './mermaid';
import type { Item } from '../types';
import { withMathMl, renderMarkdown } from './markdown';
import { exportName } from './nbExport';
import { loadPdf } from './notebook';
import { canvasBytes, fileBytes, pdfImages, rasterPdf, toPng, type ExportResult } from './notebookExport';
import type { PdfExportSources, WsLayout } from './pdfExport';
import { boardOf, workspaceMarkdown } from './pdfWorkspace';
import { itemsWith } from './studyFile';

/** 'mystudy' is packed by the bundle part of the window (components/BundleExport.tsx) */
export type DocFormat = 'pdf' | 'annotated' | 'original' | 'html' | 'images' | 'markdown' | 'mystudy';
export interface DocChoices {
  format: DocFormat;
  layout: WsLayout;
  lines: boolean;
  annotations: boolean;
  /** the other PDFs on the workspace too */
  others: boolean;
}
type Progress = (done: number, total: number, what: string) => void;

const family = () => getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
let pen: CanvasRenderingContext2D | null = null;
const sources: PdfExportSources = {
  file: fileBytes,
  rasterPdf,
  toPngOrJpeg: async (b, mime) => (mime?.includes('svg') || b[0] === 0x3c ? svgPng(b) : toPng(b)),
  measure: (s, bold) => {
    pen ??= document.createElement('canvas').getContext('2d')!;
    pen.font = `${bold ? 700 : 400} 100px ${family()}`;
    return pen.measureText(s).width / 100;
  },
  textImage: async ({ lines, size, lead, color, w, h }) => {
    const S = 4;
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * S);
    c.height = Math.ceil(h * S);
    const g = c.getContext('2d')!;
    g.scale(S, S);
    g.fillStyle = color;
    g.textBaseline = 'middle';
    lines.forEach((line, i) => {
      let x = 0;
      for (const r of line) {
        g.font = `${r.bold ? 700 : 400} ${size}px ${family()}`;
        g.fillText(r.s, x, (i + 0.5) * lead);
        x += g.measureText(r.s).width;
      }
    });
    return canvasBytes(c);
  },
};
/** a drawing (SVG) as a sharp picture */
async function svgPng(b: Uint8Array): Promise<Uint8Array | null> {
  const url = URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
    const k = Math.min(6, 1600 / w);
    const c = document.createElement('canvas');
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await canvasBytes(c);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** the other PDFs on the workspace (tabs, and those excerpts or links lead to) */
export const otherPdfs = (home: Item, all: Item[]) => itemsWith(home, all, false).filter((i) => i.id !== home.id && i.kind === 'pdf' && i.fileId);

/** a stored file as it was imported */
export async function original(i: Item): Promise<Blob> {
  const b = i.fileId ? await fileBytes(i.fileId) : null;
  if (!b) throw new Error('the file is missing');
  return new Blob([b as BlobPart], { type: i.mime ?? (i.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream') });
}
/** the original PDF with ink, highlights and comments as PDF annotations, which other PDF apps can edit */
export async function annotatedPdf(i: Item): Promise<ExportResult> {
  const { pdfWithComments } = await import('./pdfComments');
  const out = await pdfWithComments(await (await original(i)).arrayBuffer(), i.comments ?? [], { marks: i.marks, ink: i.ink });
  return { blob: new Blob([out as BlobPart], { type: 'application/pdf' }), name: `${exportName(i.title.replace(/\.pdf$/i, ''))} (annotated).pdf`, problems: [] };
}

export async function buildPdf(home: Item, all: Item[], c: DocChoices, onProgress?: Progress) {
  const { pdfWithWorkspace } = await import('./pdfExport');
  return pdfWithWorkspace(
    { home, others: c.others ? otherPdfs(home, all) : [], title: (id) => all.find((i) => i.id === id)?.title },
    sources,
    { layout: c.layout, lines: c.lines, annotations: c.annotations, onPage: (d, t) => onProgress?.(d, t, 'Putting the pages together') },
  );
}

export async function exportDocument(home: Item, all: Item[], c: DocChoices, onProgress?: Progress): Promise<ExportResult> {
  const title = exportName(home.title.replace(/\.pdf$/i, ''));
  const name = (id: string) => all.find((i) => i.id === id)?.title;
  if (c.format === 'annotated') return annotatedPdf(home);
  if (c.format === 'original') return { blob: await original(home), name: `${title}.pdf`, problems: [] };
  if (c.format === 'markdown') return markdownFile(home, title, name);
  if (c.format === 'html') return htmlFile(home, all, c, title, name, onProgress);
  const { bytes, problems } = await buildPdf(home, all, c, onProgress);
  if (c.format === 'pdf') return { blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), name: `${title}${c.layout === 'none' ? (c.annotations ? ' (annotated)' : '') : ' (with workspace)'}.pdf`, problems };
  const r = await pdfImages(bytes, { format: 'png', scale: 2.5, title, onPage: (d, t) => onProgress?.(d, t, 'Drawing images') });
  return { ...r, problems };
}

/** the workspace as Markdown; with pictures or recordings it is a zip with a folder for them */
async function markdownFile(home: Item, title: string, name: (id: string) => string | undefined): Promise<ExportResult> {
  const { ext } = await import('./pdfExport');
  let md = workspaceMarkdown(home, name);
  const files = boardOf(home).excerpts.filter((e) => e.fileId);
  if (!files.length) return { blob: new Blob([md], { type: 'text/markdown' }), name: `${title} - workspace.md`, problems: [] };
  const zip = new (await import('jszip')).default();
  const problems: string[] = [];
  for (const [i, e] of files.entries()) {
    const b = await fileBytes(e.fileId!).catch(() => null);
    const path = `files/${i + 1}.${ext(e.mime)}`;
    if (b) zip.file(path, b);
    else problems.push('a picture is missing');
    md = md.replaceAll(`(file:${e.fileId})`, `(${path})`);
    if (e.kind === 'media') md = md.replace(`Recording: ${e.text || 'untitled'}`, `[Recording: ${e.text || 'untitled'}](${path})`);
  }
  zip.file(`${title} - workspace.md`, md);
  return { blob: await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' }), name: `${title} - workspace.zip`, problems };
}

const dataUrl = (b: Uint8Array, mime: string) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => no(r.error);
    r.readAsDataURL(new Blob([b as BlobPart], { type: mime }));
  });

async function htmlFile(home: Item, all: Item[], c: DocChoices, title: string, name: (id: string) => string | undefined, onProgress?: Progress): Promise<ExportResult> {
  const { workspaceHtml } = await import('./pdfHtml');
  const others = c.others ? otherPdfs(home, all) : [];
  const problems: string[] = [];
  const pages: import('./pdfHtml').HtmlPage[] = [];
  const canvas = document.createElement('canvas');
  for (const i of [home, ...others]) {
    const doc = await loadPdf(i.fileId!);
    for (let n = 1; n <= doc.numPages; n++) {
      onProgress?.(n - 1, doc.numPages, `Drawing the pages of “${i.title}”`);
      const p = await doc.getPage(n);
      const v = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: Math.min(3, 1500 / v.width) });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      await p.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
      const jpg = await canvasBytes(canvas, 'image/jpeg', 0.88);
      const words = (await p.getTextContent()).items.flatMap((t) => {
        if (!('str' in t) || !t.str.trim()) return [];
        const m = t.transform as number[];
        // upright text only; turned words stay part of the picture
        const [x, y] = v.convertToViewportPoint(m[4], m[5]);
        return Math.abs(m[1]) > 0.01 && v.rotation === 0 ? [] : [{ s: t.str, x, y, w: Math.max(1, t.width), size: Math.hypot(m[2], m[3]) }];
      });
      pages.push({ doc: i.id, n, w: v.width, h: v.height, src: jpg ? await dataUrl(jpg, 'image/jpeg') : '', words: v.rotation ? [] : words });
      p.cleanup();
    }
  }
  const data = new Map<string, string>();
  if (c.layout !== 'none')
    for (const e of boardOf(home).excerpts) {
      const inText = [...`${e.text} ${e.note ?? ''}`.matchAll(/file:([A-Za-z0-9_-]{4,64})/g)].map((m) => [m[1], 'image/png'] as const);
      for (const [id, mime] of [...(e.fileId ? [[e.fileId, e.mime ?? 'image/png'] as const] : []), ...inText]) {
        const b = await fileBytes(id).catch(() => null);
        if (b) data.set(id, await dataUrl(b, mime));
        else problems.push('a file is missing');
      }
    }
  const html = await htmlWithDiagrams(workspaceHtml({
    home,
    others,
    pages,
    workspace: c.layout !== 'none',
    lines: c.lines,
    annotations: c.annotations,
    title: name,
    data: (id) => data.get(id),
    md: (s) => withMathMl(() => renderMarkdown(s.replace(/([^\n])\n(?=[^\n])/g, '$1  \n').replace(/file:([A-Za-z0-9_-]{4,64})/g, (m, id: string) => data.get(id) ?? m))),
  }));
  return { blob: new Blob([html], { type: 'text/html' }), name: `${title}.html`, problems };
}
