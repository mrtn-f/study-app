/*
 * Import notes into the Notes section: drop or choose Markdown, text or HTML files (or a .zip of them, e.g. an export
 * from here: its folders become collections, its pictures come along), or paste text. Pick the collection they go
 * into, then Import. Open it with `openNoteImport({ collectionId, files })` — from the Notes sidebar ("Import"),
 * the Notes screen, a drop of files onto either, or ⌘K "Import notes".
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Dataset, Item } from '../../types';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { useFolderRows } from '../FolderPicker';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { htmlToMarkdown } from '../../lib/htmlToMarkdown';
import { newNote, storeImage } from '../../lib/notes';
import { ensureCollectionPath, NOTE_FILE_RE, parseNoteFile } from '../../lib/noteBatch';
import { COLLECTION_EVENT } from './Collections';
import { keepLines } from '../RichEditor';

const EVENT = 'mystudy:note-import';
let handoff: { collectionId: string | null; files: File[] } = { collectionId: null, files: [] };

export function openNoteImport(opts: { collectionId?: string | null; files?: File[] } = {}) {
  handoff = { collectionId: opts.collectionId ?? null, files: opts.files ?? [] };
  window.dispatchEvent(new Event(EVENT));
}

const ACCEPT = '.md,.markdown,.mdown,.txt,.text,.html,.htm,.zip,text/markdown,text/plain,text/html,application/zip';
const usable = (f: File) => NOTE_FILE_RE.test(f.name) || /\.zip$/i.test(f.name) || f.type === 'text/plain' || f.type === 'text/markdown' || f.type === 'text/html';

export function NoteImportHost() {
  const [req, setReq] = useState<typeof handoff | null>(null);
  useEffect(() => {
    const go = () => setReq({ ...handoff });
    window.addEventListener(EVENT, go);
    return () => window.removeEventListener(EVENT, go);
  }, []);
  if (!req) return null;
  return <ImportNotes start={req} onClose={() => setReq(null)} />;
}

/** a note's text from a file's contents */
function toMarkdown(name: string, text: string): string {
  // plain text keeps its lines (Markdown would join single line breaks), like pasting into a note
  if (/\.(txt|text)$/i.test(name) || name === 'Pasted text') return keepLines(text);
  if (!/\.html?$/i.test(name)) return text;
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const t = doc.querySelector('title')?.textContent?.trim();
  const md = htmlToMarkdown(doc.body);
  return t && !/^#\s/.test(md) ? `# ${t}\n\n${md}` : md;
}

interface Entry {
  /** folders above the file (inside a zip) */
  path: string[];
  name: string;
  text: string;
  /** pictures next to it (inside a zip), by their path in the zip */
  image?: (rel: string) => Promise<Blob | null>;
}

async function readFiles(files: File[]): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(await f.arrayBuffer());
      for (const z of Object.values(zip.files)) {
        if (z.dir || !NOTE_FILE_RE.test(z.name) || /(^|\/)(__MACOSX|\.)/.test(z.name)) continue;
        const parts = z.name.split('/');
        const name = parts.pop()!;
        const dir = parts.join('/');
        out.push({
          path: parts.filter((p) => p && p.toLowerCase() !== 'images'),
          name,
          text: await z.async('string'),
          image: async (rel) => {
            const full = new URL(rel, `https://z/${dir ? `${dir}/` : ''}`).pathname.slice(1);
            const hit = zip.file(decodeURIComponent(full));
            return hit ? await hit.async('blob') : null;
          },
        });
      }
    } else out.push({ path: [], name: f.name, text: await f.text() });
  }
  return out;
}

/** pictures with a relative path inside a zip become the app's own pictures */
async function bringImages(md: string, e: Entry): Promise<string> {
  if (!e.image) return md;
  let out = md;
  for (const m of md.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    const src = m[2];
    if (/^(file:|data:|https?:)/i.test(src)) continue;
    const blob = await e.image(src);
    if (!blob) continue;
    const type = /\.png$/i.test(src) ? 'image/png' : /\.gif$/i.test(src) ? 'image/gif' : /\.webp$/i.test(src) ? 'image/webp' : /\.svg$/i.test(src) ? 'image/svg+xml' : 'image/jpeg';
    const id = await storeImage(new Blob([blob], { type }));
    out = out.replace(m[0], `![${m[1]}](${id})`);
  }
  return out;
}

function ImportNotes({ start, onClose }: { start: typeof handoff; onClose: () => void }) {
  const { update } = useStore();
  const nav = useNav();
  const rows = useFolderRows('pages');
  const [files, setFiles] = useState<File[]>(() => start.files.filter(usable));
  const [paste, setPaste] = useState('');
  const [dest, setDest] = useState<string | null>(start.collectionId);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const skipped = start.files.length - start.files.filter(usable).length;
  useEffect(() => {
    if (skipped) toast(`${skipped} file${skipped === 1 ? ' isn’t' : 's aren’t'} Markdown, text or HTML and ${skipped === 1 ? 'was' : 'were'} left out`);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const add = (list: FileList | File[] | null) => {
    const all = Array.from(list ?? []);
    const ok = all.filter(usable);
    if (ok.length < all.length) toast('Only Markdown, text, HTML and .zip files can become notes');
    setFiles((f) => [...f, ...ok.filter((x) => !f.some((y) => y.name === x.name && y.size === x.size))]);
  };

  const run = async () => {
    setBusy(true);
    try {
      const entries = await readFiles(files);
      if (paste.trim()) {
        // the first line of pasted text is its title
        const [first, ...rest] = paste.trim().split('\n');
        entries.push({ path: [], name: 'Pasted text', text: /^#\s/.test(first) ? paste : `# ${first.trim()}\n\n${rest.join('\n')}` });
      }
      const made: { item: Item; path: string[] }[] = [];
      for (const e of entries) {
        const md = await bringImages(toMarkdown(e.name, e.text), e);
        const { title, content } = parseNoteFile(e.name, md);
        made.push({ item: newNote({ title, content, autoTitle: undefined }), path: e.path });
      }
      if (!made.length) return toast('Nothing to import');
      update((d0) => {
        let d: Dataset = d0;
        const items: Item[] = [];
        for (const m of made) {
          const r = ensureCollectionPath(d, dest, m.path);
          d = r.d;
          items.push({ ...m.item, folderId: r.id });
        }
        return { ...d, items: [...d.items, ...items] };
      });
      onClose();
      const n = made.length;
      const first = made[0].item.id;
      toast(`Imported ${n} note${n === 1 ? '' : 's'}`, {
        label: 'Open',
        run: () => {
          if (n === 1) return nav.openPage(first);
          sessionStorage.setItem('mystudy/collection', dest ?? '');
          nav.openPage('');
          window.dispatchEvent(new CustomEvent(COLLECTION_EVENT, { detail: dest ?? '' }));
        },
      });
    } catch (err) {
      toast(`Import failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const count = files.length + (paste.trim() ? 1 : 0);
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal ni-modal" role="dialog" aria-label="Import notes">
        <h2>Import notes</h2>
        <p className="muted">Markdown, text and HTML files become notes; a .zip keeps its folders as collections and its pictures.</p>
        <div
          className={`ni-drop ${over ? 'over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            add(e.dataTransfer.files);
          }}
        >
          <Icon name="upload" size={22} />
          <b>Drop files here</b>
          <span>or click to choose (.md, .txt, .html, .zip)</span>
        </div>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
        {files.length > 0 && (
          <div className="ni-list">
            {files.map((f, k) => (
              <div key={`${f.name}-${k}`} className="ni-item">
                <Icon name={/\.zip$/i.test(f.name) ? 'folder' : 'page'} size={14} />
                <span>{f.name}</span>
                <small>{f.size < 1024 ? `${f.size} B` : `${Math.round(f.size / 1024)} KB`}</small>
                <button onClick={() => setFiles((x) => x.filter((_, j) => j !== k))} aria-label={`Remove ${f.name}`}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea className="ni-paste" placeholder="…or paste text here. The first line becomes the title." value={paste} onChange={(e) => setPaste(e.target.value)} />
        <label className="ni-dest">
          <span>Into</span>
          <select value={dest ?? ''} onChange={(e) => setDest(e.target.value || null)} aria-label="Collection">
            <option value="">Notes (no collection)</option>
            {rows.map(({ f, depth }) => (
              <option key={f.id} value={f.id}>
                {'\u00a0\u00a0'.repeat(depth)}
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" disabled={!count || busy} onClick={() => void run()}>
            {busy ? 'Importing…' : `Import${count ? ` ${count} ${count === 1 ? 'item' : 'items'}` : ''}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
