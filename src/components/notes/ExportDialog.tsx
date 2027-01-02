/*
 * Export one note or several (right-click a note → Export…, the share menu, the selection bar, ⌘K "Export notes"):
 * a small window with the format — Markdown, PDF or plain text — and its options: title on top, pictures, and for
 * several notes one file each (a .zip, folders = collections, pictures in images/) or all in one file.
 * A Library page (openExport.ts) also has the MyStudy file with its cards and quizzes; Markdown and text can be copied
 * instead of saved. The choices are remembered (`ui['notes.export']`). PDF goes through the print window ("Save as PDF"), in the Mac app it is saved right away.
 * Open it with `openNoteExport(ids, page?)` — `page` = the open note's page, printed as it is (free pictures, drawing).
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Item } from '../../types';
import { useStore, useUi } from '../../store';
import { fileUrl } from '../../lib/api';
import { imageSrc, renderMarkdown } from '../../lib/markdown';
import { galleryOfElement, wholeGalleryHtml, wholeHeight } from '../../lib/gallery';
import { isNote, splitTitleLine } from '../../lib/notes';
import { EXPORT_DEFAULTS, exportFiles, hasGallery, imageIdsOf, relinkImages, safeName, upTo, type ExportFormat, type ExportOptions } from '../../lib/noteBatch';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { printNote, shellPdf } from './ShareMenu';
import { useBundle } from '../BundleExport';
import { downloadBlob } from '../../lib/notebookExport';
import { Glyph } from './glyphs';
import { commentBody, findQuote, indexParts, onWhat } from '../../lib/comments';
import '../../styles/comments.css';

const EVENT = 'mystudy:note-export';
/** 'mystudy' = the bundle with the cards and quizzes made from a Library page (BundleExport.tsx) */
type Format = ExportFormat | 'mystudy';
let handoff: { ids: string[]; page: HTMLElement | null; format?: Format } = { ids: [], page: null };

/** show the export window for these notes (optionally with a format picked) */
export function openNoteExport(ids: string[], page: HTMLElement | null = null, format?: Format) {
  handoff = { ids, page, format };
  window.dispatchEvent(new Event(EVENT));
}

const FORMATS: { id: Format; label: string; ext: string; glyph: string; hint: string }[] = [
  { id: 'md', label: 'Markdown', ext: '.md', glyph: 'export', hint: 'Keeps headings, lists, to-dos and math. Opens in any editor.' },
  { id: 'pdf', label: 'PDF', ext: '.pdf', glyph: 'pdf', hint: 'Looks like the page. Choose “Save as PDF” in the print window.' },
  { id: 'txt', label: 'Plain text', ext: '.txt', glyph: 'clipboard', hint: 'Just the words, no formatting.' },
  { id: 'mystudy', label: 'MyStudy', ext: '.mystudy', glyph: 'library', hint: 'With its cards and quizzes, to import into MyStudy.' },
];

function readOpts(raw: string | undefined): ExportOptions {
  try {
    return { ...EXPORT_DEFAULTS, ...(raw ? (JSON.parse(raw) as Partial<ExportOptions>) : {}) };
  } catch {
    return EXPORT_DEFAULTS;
  }
}

export function NoteExportHost() {
  const [req, setReq] = useState<typeof handoff | null>(null);
  useEffect(() => {
    const go = () => setReq({ ...handoff });
    window.addEventListener(EVENT, go);
    return () => window.removeEventListener(EVENT, go);
  }, []);
  if (!req) return null;
  return <ExportDialog ids={req.ids} page={req.page} format={req.format} onClose={() => setReq(null)} />;
}

function ExportDialog({ ids, page, format, onClose }: { ids: string[]; page: HTMLElement | null; format?: Format; onClose: () => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const [o, setO] = useState(() => ({ ...readOpts(ui['notes.export']), ...(format && format !== 'mystudy' ? { format } : {}) }));
  const [bundled, setBundled] = useState(format === 'mystudy');
  const bundle = useBundle({ items: ids, folders: [] });
  const [busy, setBusy] = useState(false);
  const notes = ids.map((id) => data.items.find((i) => i.id === id && (isNote(i) || i.kind === 'note'))).filter((i): i is Item => !!i);
  const many = notes.length > 1;
  /** the Mac app saves a PDF without the print window */
  const direct = !!shellPdf();
  const pics = notes.some((n) => imageIdsOf(n.content ?? '').length);
  const galleries = notes.some(hasGallery);
  const cms = notes.reduce((k, n) => k + (n.comments?.length ?? 0), 0);
  const library = notes.length > 0 && notes.every((n) => !n.space);
  const mystudy = bundled && library;
  const fmt: Format = mystudy ? 'mystudy' : o.format;
  const set = (patch: Partial<ExportOptions>) => setO((x) => ({ ...x, ...patch }));

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose());
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  if (!notes.length) return null;
  const run = async () => {
    setUi('notes.export', JSON.stringify(o));
    setBusy(true);
    try {
      if (mystudy) {
        const { blob, name, problems } = await bundle.pack();
        downloadBlob(blob, name);
        toast(problems.length ? `Exported, but ${[...new Set(problems)].join('; ')}` : `Exported “${name}”`);
      } else await exportNotes(notes, data.folders, o, page, data.items);
      onClose();
    } catch (err) {
      toast(`Export failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const copy = () =>
    void navigator.clipboard
      ?.writeText(exportFiles(notes, data.folders, { ...o, together: true }, data.items)[0].text)
      .then(() => (setUi('notes.export', JSON.stringify(o)), toast(o.format === 'md' ? 'Copied as Markdown' : 'Copied'), onClose()))
      .catch(() => toast('Copying isn’t allowed here'));
  const folder = o.format === 'md' && pics && o.images && !!o.picsFolder;
  const zip = !mystudy && ((many && !o.together && o.format !== 'pdf') || folder);
  const pick = <T extends string>(label: string, hint: string, value: T, options: [T, string][], change: (v: T) => void) => (
    <div className="nx-row">
      <span>
        <b>{label}</b>
        <small className="muted">{hint}</small>
      </span>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={v} className={`tb-seg ${v === value ? 'on' : ''}`} role="radio" aria-checked={v === value} onClick={() => change(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  const what = many ? `${notes.length} notes` : `“${notes[0].title}”`;

  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal nx-modal" role="dialog" aria-label={`Export ${what}`}>
        <h2>Export {what}</h2>
        <p className="muted nx-sub">{many ? notes.map((n) => n.title).slice(0, 4).join(' · ') + (notes.length > 4 ? ` and ${notes.length - 4} more` : '') : 'Choose a format and what goes in.'}</p>
        <div className={`nx-formats ${library ? 'four' : ''}`} role="radiogroup" aria-label="Format">
          {FORMATS.filter((f) => f.id !== 'mystudy' || library).map((f) => (
            <button key={f.id} role="radio" aria-checked={fmt === f.id} className={`nx-format ${fmt === f.id ? 'on' : ''}`} onClick={() => (setBundled(f.id === 'mystudy'), f.id !== 'mystudy' && set({ format: f.id }))}>
              <Glyph name={f.glyph} size={26} />
              <b>
                {f.label} <small>{f.ext}</small>
              </b>
              <span>{f.id === 'pdf' && direct ? 'Looks like the page.' : f.hint}</span>
            </button>
          ))}
        </div>
        {mystudy ? (
          bundle.options
        ) : (
        <div className="nx-opts">
          <Toggle on={o.title} onChange={(v) => set({ title: v })} label="Title on top" hint={o.format === 'md' ? 'As a “# Title” heading' : 'The note’s name above the text'} />
          {o.format === 'md' &&
            pics &&
            (many && !o.together ? (
              <Toggle on={o.images} onChange={(v) => set({ images: v })} label="Pictures" hint="In an images folder inside the .zip" />
            ) : (
              pick(
                'Pictures',
                !o.images ? 'Only the text' : o.picsFolder ? 'In an images folder beside the text, as a .zip' : 'Put inside the file, so it works anywhere',
                !o.images ? 'none' : o.picsFolder ? 'folder' : 'in',
                [
                  ['in', 'In the file'],
                  ['folder', 'Folder'],
                  ['none', 'None'],
                ],
                (v) => set({ images: v !== 'none', picsFolder: v === 'folder' }),
              )
            ))}
          {cms > 0 && (
            <Toggle
              on={!!o.comments}
              onChange={(v) => set({ comments: v })}
              label={`Comments (${cms})`}
              hint={o.format === 'pdf' ? 'Beside the words they are on, done ones greyed, all listed at the end with times' : 'Listed at the end with the words they are on and their times, done ones too'}
            />
          )}
          {o.format === 'pdf' && (
            <>
              {galleries &&
                pick(
                  'Gallery pictures',
                  o.galleries === 'whole' ? 'Each picture whole, one below the other, its header and caption below it' : 'Small previews side by side, as on the page',
                  o.galleries ?? 'grid',
                  [
                    ['grid', 'Previews'],
                    ['whole', 'Whole'],
                  ],
                  (v) => set({ galleries: v }),
                )}
              {pick('Paper', direct ? 'How large the pages are' : 'You can still change it in the print window', o.paper ?? 'A4', [['A4', 'A4'], ['A5', 'A5'], ['Letter', 'Letter']], (v) => set({ paper: v }))}
              {pick('Direction', o.landscape ? 'Wide pages' : 'Tall pages', o.landscape ? 'l' : 'p', [['p', 'Portrait'], ['l', 'Landscape']], (v) => set({ landscape: v === 'l' }))}
              {pick('Text size', 'Everything on the page grows or shrinks with it', o.textSize ?? 'normal', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']], (v) => set({ textSize: v }))}
            </>
          )}
          {many && o.format !== 'pdf' && (
            <div className="nx-row">
              <span>
                <b>Several notes</b>
                <small className="muted">{o.together ? 'One file, notes split by a line' : 'One file each, in a .zip; collections become folders'}</small>
              </span>
              <div className="seg" role="radiogroup" aria-label="Several notes">
                <button className={`tb-seg ${!o.together ? 'on' : ''}`} aria-checked={!o.together} role="radio" onClick={() => set({ together: false })}>
                  One each
                </button>
                <button className={`tb-seg ${o.together ? 'on' : ''}`} aria-checked={o.together} role="radio" onClick={() => set({ together: true })}>
                  All in one
                </button>
              </div>
            </div>
          )}
          {many && o.format === 'pdf' && <p className="muted nx-note">All {notes.length} notes go into one PDF, each starting on a new page.</p>}
        </div>
        )}
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {!mystudy && o.format !== 'pdf' && (
            <button className="btn" onClick={copy} disabled={busy}>
              <Icon name="copy" size={14} /> {o.format === 'md' ? 'Copy as Markdown' : 'Copy text'}
            </button>
          )}
          <button className="btn primary" autoFocus onClick={() => void run()} disabled={busy}>
            <Icon name="download" size={14} /> {busy ? 'Exporting…' : fmt === 'pdf' && !direct ? 'Print / Save as PDF' : zip ? 'Export .zip' : 'Export'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button className="nx-row nx-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>
        <b>{label}</b>
        <small className="muted">{hint}</small>
      </span>
      <span className={`nm-switch ${on ? 'on' : ''}`} aria-hidden="true" />
    </button>
  );
}

/* ------------------------------------------------------------------------------------------------ doing it */

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const extOf = (type: string) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' })[type] ?? 'png';
async function fetchImage(id: string): Promise<Blob | null> {
  try {
    const r = await fetch(fileUrl(id));
    return r.ok ? await r.blob() : null;
  } catch {
    return null;
  }
}
const dataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

export async function exportNotes(notes: Item[], folders: Parameters<typeof exportFiles>[1], o: ExportOptions, page: HTMLElement | null = null, all: Item[] = notes) {
  if (o.format === 'pdf') return printNotes(notes, o.title, page, !!o.comments, printCss(o), o);
  const files = exportFiles(notes, folders, o, all);
  const withPics = o.format === 'md' && o.images;
  const ids = withPics ? [...new Set(files.flatMap((f) => imageIdsOf(f.text)))] : [];
  const blobs = new Map<string, Blob>();
  for (const id of ids) {
    const b = await fetchImage(id);
    if (b) blobs.set(id, b);
  }
  const mime = o.format === 'txt' ? 'text/plain' : 'text/markdown';
  if (files.length === 1 && !(blobs.size && o.picsFolder)) {
    let text = files[0].text;
    if (blobs.size) {
      const urls = new Map<string, string>();
      for (const [id, b] of blobs) urls.set(id, await dataUrl(b));
      text = relinkImages(text, (id) => urls.get(id));
    }
    download(files[0].path, new Blob([text], { type: `${mime};charset=utf-8` }));
    return;
  }
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const f of files) zip.file(f.path, blobs.size ? relinkImages(f.text, (id) => (blobs.has(id) ? `${upTo(f.path)}images/${id}.${extOf(blobs.get(id)!.type)}` : undefined)) : f.text);
  for (const [id, b] of blobs) zip.file(`images/${id}.${extOf(b.type)}`, b);
  const one = notes.length === 1 ? safeName(notes[0].title) : '';
  download(`${one || `Notes ${new Date().toISOString().slice(0, 10)}`}.zip`, await zip.generateAsync({ type: 'blob' }));
  toast(one ? `Exported “${one}”` : `Exported ${notes.length} notes`);
}

/** one print window: the open note as it is on screen, or the notes rendered from Markdown, each on its own page */
/** comments in a printed note: the words underlined with a small number, the comments listed at the end */
function printComments(div: HTMLElement, n: Item) {
  const list = [...(n.comments ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  const ns: Text[] = [];
  const w = document.createTreeWalker(div, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement?.closest('.ne-print-title, .katex-mathml') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  while (w.nextNode()) ns.push(w.currentNode as Text);
  const ix = indexParts(ns.map((t) => t.data));
  // mark from the last match backwards, so earlier text nodes stay where the index says
  const hits = list
    .map((c, k) => ({ c, k, f: findQuote(ix.text, c) }))
    .filter((h) => h.f)
    .sort((a, b) => b.f![0] - a.f![0]);
  for (const { c, k, f } of hits) {
    const s = ix.at[f![0]];
    const e = ix.at[f![1] - 1];
    const r = document.createRange();
    r.setStart(ns[s[0]], s[1]);
    r.setEnd(ns[e[0]], e[1] + 1);
    const mark = document.createElement('span');
    mark.className = `cm-print ${c.resolved ? 'done' : ''}`;
    try {
      r.surroundContents(mark);
    } catch {
      // the words cross an element boundary: only the number then
      r.collapse(false);
    }
    const sup = document.createElement('sup');
    sup.className = 'cm-print-n';
    sup.textContent = String(k + 1);
    (mark.isConnected ? mark : r.startContainer.parentElement)?.after(sup);
  }
  const sec = document.createElement('section');
  sec.className = 'cm-print-list';
  const stamp = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  sec.innerHTML = '<h2>Comments</h2>';
  const ol = document.createElement('ol');
  for (const c of list) {
    const li = document.createElement('li');
    if (c.resolved) li.className = 'done';
    li.append(
      Object.assign(document.createElement('i'), { textContent: `${onWhat(c)} ` }),
      Object.assign(document.createElement('span'), { textContent: commentBody(c) }),
      Object.assign(document.createElement('small'), { textContent: ` · added ${stamp(c.createdAt)}${c.resolved && c.resolvedAt ? ` · done ${stamp(c.resolvedAt)}` : ''}` }),
    );
    ol.append(li);
  }
  sec.append(ol);
  div.append(sec);
}

/** paper, direction and text size for the print window */
export const printCss = (o: Pick<ExportOptions, 'paper' | 'landscape' | 'textSize'>) =>
  `@page{size:${o.paper ?? 'A4'} ${o.landscape ? 'landscape' : 'portrait'}}` + (o.textSize && o.textSize !== 'normal' ? `.ne-page{zoom:${o.textSize === 'small' ? 0.85 : 1.2}}` : '');

/** the galleries of a page made for paper: every picture whole, one below the other (lib/gallery.ts) */
export function wholeGalleries(root: HTMLElement, o: Pick<ExportOptions, 'paper' | 'landscape' | 'textSize'>) {
  const zoom = o.textSize === 'small' ? 0.85 : o.textSize === 'large' ? 1.2 : 1;
  root.querySelectorAll('.gallery').forEach((el) => {
    const box = document.createElement('div');
    box.innerHTML = wholeGalleryHtml(galleryOfElement(el), imageSrc, (p) => `${wholeHeight(p, o.paper, o.landscape, zoom)}mm`);
    el.replaceWith(...Array.from(box.childNodes));
  });
}

function printNotes(notes: Item[], title: boolean, page: HTMLElement | null, comments = false, css = '', o: Partial<ExportOptions> = {}) {
  if (notes.length === 1 && page && !comments) {
    const clone = page.cloneNode(true) as HTMLElement;
    if (!title) clone.querySelectorAll('input.ne-title').forEach((n) => n.remove());
    if (o.galleries === 'whole') wholeGalleries(clone, o);
    return printNote(clone, notes[0].title, false, css);
  }
  const made = printPage(notes, title, comments);
  if (o.galleries === 'whole') wholeGalleries(made, o);
  printNote(made, notes.length === 1 ? notes[0].title : `Notes (${notes.length})`, false, css);
}
/** notes laid out for paper, each on its own page */
export function printPage(notes: Item[], title = true, comments = false): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'nx-print';
  notes.forEach((n, k) => {
    const div = document.createElement('div');
    div.className = 'ne-page md';
    if (k > 0) div.style.breakBefore = 'page';
    div.innerHTML = renderMarkdown(splitTitleLine(n.content ?? '', n.title, n.autoTitle).body);
    if (title && !n.autoTitle) div.prepend(Object.assign(document.createElement('h1'), { className: 'ne-print-title', textContent: n.title }));
    if (comments && n.comments?.length) printComments(div, n);
    wrap.append(div);
  });
  return wrap;
}
