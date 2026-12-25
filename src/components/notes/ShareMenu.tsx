/*
 * The share button of a note: send it (system share sheet where the platform has one, WhatsApp, Mail, Message — round
 * buttons on top; PDFs, pictures and files go as files), then Copy, Export… (the export window: Markdown / PDF / text) and Move to Library as rows.
 * Library documents of every kind use the same menu (WindowManager.tsx) with the exports of their kind and the bundle
 * with their cards and quizzes (BundleExport.tsx).
 */
import { useEffect, useState } from 'react';
import type { Item } from '../../types';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { FolderList, Popover } from '../FolderPicker';
import { toast } from '../Toast';
import { openNoteExport } from './ExportDialog';
import { moveToLibrary, splitTitleLine } from '../../lib/notes';
import { imageSrc, renderMarkdown } from '../../lib/markdown';
import { htmlWithDataUrls, imageFiles } from '../../lib/clipboard';
import { canShareFiles, fileBytes, shareBlob } from '../../lib/notebookExport';
import { openNotebookExport } from '../NotebookExport';
import { openPdfExport } from '../PdfExport';
import { openBundleExport } from '../BundleExport';
import { annotated, downloadAnnotatedPdf, downloadFile } from '../DocMenu';
import { Glyph } from './glyphs';

/** the note as text for messages: title + its Markdown without pictures */
export function shareText(item: Item): string {
  const body = splitTitleLine(item.content ?? '', item.title, item.autoTitle)
    .body.replace(/!\[[^\]]*\]\([^)]*\)\n?/g, '')
    .replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1')
    .trim();
  return `${item.title}\n\n${body}`.trim();
}

/** the note as HTML for the clipboard: title, text, its pictures (in the text, galleries and free ones) as data: URLs */
export async function shareHtml(item: Item): Promise<string> {
  const md = item.content ?? '';
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const free = (item.floats ?? []).map((f) => `<p><img src="${imageSrc(f.src).replace(/"/g, '&quot;')}" width="${Math.round(f.w)}" alt=""></p>`).join('');
  return htmlWithDataUrls(`${item.autoTitle ? '' : `<h1>${esc(item.title)}</h1>`}${renderMarkdown(splitTitleLine(md, item.title, item.autoTitle).body)}${free}`);
}

/** URLs of every picture of a note (text, galleries, free pictures) */
export function noteImageUrls(item: Item): string[] {
  const out: string[] = [];
  for (const m of (item.content ?? '').matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) out.push(imageSrc(m[1]));
  for (const f of item.floats ?? []) out.push(imageSrc(f.src));
  return [...new Set(out.filter(Boolean))];
}

/** print the note page (its live DOM: text, free images, drawing) — the system dialog offers "Save as PDF" */
export function printNote(page: HTMLElement | null, title: string, addTitle = false) {
  if (!page) return;
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) return toast('The print window was blocked');
  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((n) => n.outerHTML)
    .join('\n');
  const clone = page.cloneNode(true) as HTMLElement;
  if (addTitle) clone.prepend(Object.assign(document.createElement('h1'), { className: 'ne-print-title', textContent: title }));
  clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
  // the title row of the editor (lib/titleRow.ts) prints as the title, also when it only shows the ghost title
  clone.querySelectorAll('input.ne-title, .ne-title-row, .rt-code-lang').forEach((n) => n.replaceWith(Object.assign(document.createElement(n.classList.contains('rt-code-lang') ? 'span' : 'h1'), { className: n.classList.contains('rt-code-lang') ? '' : 'ne-print-title', textContent: n.classList.contains('rt-code-lang') ? '' : title })));
  w.document.write(`<!DOCTYPE html><html data-design="launcher" data-theme="daylight" data-dark="false" data-cards="light"><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>${styles}
<style>body{background:#fff;color:#15161c;margin:0;padding:32px}.ne-page{box-shadow:none!important;background:none!important;margin:0 auto}.nf-bar,.nf-size{display:none}.ne-print-title{font-size:30px;margin:0 0 12px}@media print{body{padding:0}}</style></head>
<body>${clone.outerHTML}</body></html>`);
  w.document.close();
  w.focus();
  window.setTimeout(() => w.print(), 400);
}

/** print a note that isn't open (from its Markdown) */
export function printMarkdown(item: Item) {
  const div = document.createElement('div');
  div.className = 'ne-page md';
  div.innerHTML = renderMarkdown(splitTitleLine(item.content ?? '', item.title, item.autoTitle).body);
  printNote(div, item.title, !item.autoTitle);
}

export function ShareMenu({ item, at, page, onClose, onMoved }: { item: Item; at: DOMRect; page: HTMLElement | null; onClose: () => void; onMoved?: () => void }) {
  const { update } = useStore();
  const nav = useNav();
  const [step, setStep] = useState<'main' | 'library'>('main');
  const text = shareText(item);
  const isText = item.kind === 'note';
  const stored = !isText && item.kind !== 'notebook' && !!item.fileId;
  const canShare = isText ? typeof navigator !== 'undefined' && typeof navigator.share === 'function' : stored && canShareFiles();
  const [blob, setBlob] = useState<Blob | null>(null);
  // the pictures for the share sheet are read in when the menu opens, so sharing runs straight in the click
  const [files, setFiles] = useState<File[]>([]);
  useEffect(() => {
    if (!canShare) return;
    let live = true;
    if (stored)
      void fileBytes(item.fileId!)
        .then((b) => live && b && setBlob(new Blob([b as BlobPart], { type: item.mime ?? (item.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream') })))
        .catch(() => undefined);
    else void imageFiles(noteImageUrls(item)).then((f) => live && setFiles(f));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, canShare]);

  const copy = async () => {
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        // pictures are read in first: handed over as a promise, so the click still counts as the user's (Safari)
        const html = shareHtml(item).then((h) => new Blob([h], { type: 'text/html' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': html })]);
      } else await navigator.clipboard.writeText(text);
      toast('Copied. Paste it anywhere');
    } catch {
      toast('Copying isn’t allowed here');
    }
    onClose();
  };
  const send: { id: string; label: string; glyph: string; run: () => void; hide?: boolean }[] = [
    {
      id: 'share',
      label: 'Share…',
      glyph: 'share',
      hide: !canShare,
      run: () => {
        if (stored) {
          if (!blob) return toast('Still reading the file. Try again in a moment');
          void shareBlob(blob, item.title).catch((e: Error) => toast(`Sharing failed: ${e.message}`));
          return onClose();
        }
        // with the note's pictures where the share sheet takes files
        const withFiles = files.length && navigator.canShare?.({ files }) ? { files } : {};
        void navigator.share({ title: item.title, text, ...withFiles }).catch(() => undefined);
        onClose();
      },
    },
    { id: 'wa', hide: !isText, label: 'WhatsApp', glyph: 'whatsapp', run: () => (window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noreferrer'), onClose()) },
    { id: 'mail', hide: !isText, label: 'Mail', glyph: 'mail', run: () => ((window.location.href = `mailto:?subject=${encodeURIComponent(item.title)}&body=${encodeURIComponent(text)}`), onClose()) },
    { id: 'sms', hide: !isText, label: 'Message', glyph: 'message', run: () => ((window.location.href = `sms:?&body=${encodeURIComponent(text)}`), onClose()) },
  ];
  type Row = { id: string; label: string; hint: string; glyph: string; run: () => void; show?: boolean };
  const then = (fn: () => void) => () => (onClose(), fn());
  const rows: Row[] = (
    [
      { id: 'copy', label: 'Copy', hint: 'Text and formatting, ready to paste', glyph: 'clipboard', show: isText, run: () => void copy() },
      { id: 'export', label: 'Export…', hint: 'Markdown, PDF or plain text', glyph: 'export', show: isText, run: then(() => openNoteExport([item.id], page)) },
      { id: 'pdf', label: 'Export…', hint: 'PDF with your workspace, web page, images, Markdown', glyph: 'export', show: item.kind === 'pdf' && stored, run: then(() => openPdfExport(item.id)) },
      { id: 'marked', label: 'PDF with my annotations', hint: 'Ink, highlights and comments, for any PDF app', glyph: 'pdf', show: annotated(item), run: then(() => void downloadAnnotatedPdf(item)) },
      { id: 'nb', label: 'Export…', hint: 'PDF or page images', glyph: 'export', show: item.kind === 'notebook', run: then(() => openNotebookExport(item.id)) },
      { id: 'file', label: item.kind === 'pdf' ? 'Download the original' : 'Download', hint: item.title, glyph: 'export', show: stored, run: then(() => downloadFile(item)) },
      { id: 'bundle', label: 'Bundle with cards and quizzes…', hint: 'One file that keeps the links between them', glyph: 'library', show: !item.space, run: then(() => openBundleExport({ items: [item.id], folders: [] })) },
      { id: 'lib', label: 'Move to Library', hint: 'File it with your course material', glyph: 'library', show: item.space === 'pages', run: () => setStep('library') },
    ] as Row[]
  ).filter((r) => r.show);

  return (
    <Popover at={at} onClose={onClose} width={step === 'main' ? 320 : 280}>
      {step === 'main' ? (
        <div className="sh-menu">
          <div className="sh-head">
            <span className="sh-icon">
              <Glyph name="share" size={18} stroke={2} />
            </span>
            <span className="sh-title">
              <b>Share</b>
              <small>{item.title}</small>
            </span>
          </div>
          {send.some((t) => !t.hide) && (
            <>
              <p className="sh-k">Send</p>
              <div className="sh-send">
                {send
                  .filter((t) => !t.hide)
                  .map((t) => (
                    <button key={t.id} className={`sh-app ${t.id}`} onClick={t.run}>
                      <span className="sh-bubble">
                        <Glyph name={t.glyph} size={22} stroke={1.8} />
                      </span>
                      <span>{t.label}</span>
                    </button>
                  ))}
              </div>
            </>
          )}
          <div className="sh-rows">
            {rows.map((r) => (
              <button key={r.id} className="sh-row" onClick={r.run}>
                <span className="sh-ri">
                  <Glyph name={r.glyph} size={19} stroke={1.9} />
                </span>
                <span className="sh-rt">
                  <b>{r.label}</b>
                  <small>{r.hint}</small>
                </span>
                {r.id === 'lib' && <span className="sh-chev">›</span>}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <button className="sh-backbtn" onClick={() => setStep('main')}>
            ‹ Back
          </button>
          <p className="fp-k">Move into which Library folder?</p>
          <FolderList
            space="library"
            value={null}
            onPick={(f) => {
              update((d) => moveToLibrary(d, item.id, f));
              onClose();
              onMoved?.();
              toast(`“${item.title}” is in the Library now`, { label: 'Open', run: () => nav.openItem(item.id) });
            }}
          />
        </>
      )}
    </Popover>
  );
}
