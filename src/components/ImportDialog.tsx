/*
 * The import window: drop files or whole folders onto the big dashed area (or click it to choose files, or choose a
 * folder), pick the Library folder they go into, then Import. A folder is imported either with everything inside it
 * at any depth (its subfolders become Library folders) or only with the files directly in it.
 * Flashcard files (.cards.md, CSV, Anki) go on to the Workshop's import instead.
 * Open it from anywhere with openImport({ folderId, dropped }) — `dropped` = the DataTransfer of a drop elsewhere.
 */
import { useEffect, useRef, useState } from 'react';
import type { Folder } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { importLibraryFiles, isCardFile } from '../lib/actions';
import { uid } from '../lib/ids';
import { DECK_COLORS } from '../lib/palette';
import { Icon } from './Icon';
import { FolderList, useFolderRows } from './FolderPicker';
import { pendingImport } from './Workshop';
import { toast } from './Toast';

interface Staged {
  /** folder names from the dropped / chosen folder down to the file ('' parts never) */
  path: string[];
  file: File;
}
type Mode = 'deep' | 'top';

const EVENT = 'mystudy:import';
let handoff: { folderId: string | null; entries?: FileSystemEntry[]; files?: File[] } | null = null;

export function openImport(opts: { folderId?: string | null; dropped?: DataTransfer } = {}) {
  handoff = { folderId: opts.folderId ?? null };
  if (opts.dropped) {
    // entries must be taken while the drop event is running
    const entries = Array.from(opts.dropped.items ?? [])
      .map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
      .filter((e): e is FileSystemEntry => !!e);
    if (entries.length) handoff.entries = entries;
    else handoff.files = Array.from(opts.dropped.files);
  }
  window.dispatchEvent(new Event(EVENT));
}

const hidden = (name: string) => name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';

async function readEntries(entries: FileSystemEntry[]): Promise<Staged[]> {
  const out: Staged[] = [];
  const walk = async (e: FileSystemEntry, path: string[]) => {
    if (hidden(e.name)) return;
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ path, file });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      const kids: FileSystemEntry[] = [];
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        kids.push(...batch);
      }
      for (const k of kids) await walk(k, [...path, e.name]);
    }
  };
  for (const e of entries) await walk(e, []);
  return out;
}

const fromFileList = (files: File[]): Staged[] =>
  files
    .filter((f) => !hidden(f.name))
    .map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const parts = rel.split('/').filter(Boolean);
      return { path: parts.slice(0, -1), file };
    })
    .filter((s) => !s.path.some(hidden));

export function ImportHost() {
  const [open, setOpen] = useState<{ folderId: string | null; key: number } | null>(null);
  const [initial, setInitial] = useState<Staged[] | Promise<Staged[]>>([]);
  useEffect(() => {
    const show = () => {
      const h = handoff;
      handoff = null;
      setOpen({ folderId: h?.folderId ?? null, key: Date.now() });
      setInitial(h?.entries ? readEntries(h.entries) : h?.files ? fromFileList(h.files) : []);
    };
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  if (!open) return null;
  return <ImportDialog key={open.key} folderId={open.folderId} initial={initial} onClose={() => setOpen(null)} />;
}

function ImportDialog({ folderId, initial, onClose }: { folderId: string | null; initial: Staged[] | Promise<Staged[]>; onClose: () => void }) {
  const { update } = useStore();
  const nav = useNav();
  const rows = useFolderRows('library');
  const [staged, setStaged] = useState<Staged[]>([]);
  const [reading, setReading] = useState(false);
  const [mode, setMode] = useState<Mode>('deep');
  const [dest, setDest] = useState<string | null>(folderId);
  const [pickDest, setPickDest] = useState(false);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const filesIn = useRef<HTMLInputElement>(null);
  const dirIn = useRef<HTMLInputElement>(null);

  const add = async (s: Staged[] | Promise<Staged[]>) => {
    setReading(true);
    const list = await s;
    setStaged((cur) => [...cur, ...list]);
    setReading(false);
  };
  useEffect(() => {
    void add(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);

  const hasFolders = staged.some((s) => s.path.length > 0);
  const chosen = staged.filter((s) => mode === 'deep' || s.path.length <= 1);
  const cards = chosen.filter((s) => isCardFile(s.file.name));
  const lib = chosen.filter((s) => !isCardFile(s.file.name));
  // what was added, grouped: loose files and top folders
  const tops = new Map<string, { files: number; deeper: number }>();
  for (const s of staged) {
    if (!s.path.length) continue;
    const t = tops.get(s.path[0]) ?? { files: 0, deeper: 0 };
    if (s.path.length === 1) t.files++;
    else t.deeper++;
    tops.set(s.path[0], t);
  }
  const loose = staged.filter((s) => !s.path.length);
  const destName = dest ? (rows.find((r) => r.f.id === dest)?.path ?? 'Folder') : 'Unsorted';

  const run = async () => {
    setBusy({ done: 0, total: lib.length });
    // folders for the paths (subfolders only in "deep" mode), created in one go
    const made = new Map<string, string>();
    const newFolders: Folder[] = [];
    const folderFor = (path: string[]): string | null => {
      let parent = dest;
      for (let n = 1; n <= path.length; n++) {
        const key = path.slice(0, n).join('/');
        let id = made.get(key);
        if (!id) {
          id = uid('f');
          made.set(key, id);
          newFolders.push({ id, name: path[n - 1], parentId: parent, color: DECK_COLORS[(rows.length + newFolders.length) % DECK_COLORS.length], createdAt: Date.now() });
        }
        parent = id;
      }
      return parent;
    };
    const byFolder = new Map<string | null, File[]>();
    for (const s of lib) {
      const f = folderFor(s.path);
      byFolder.set(f, [...(byFolder.get(f) ?? []), s.file]);
    }
    if (newFolders.length) update((d) => ({ ...d, folders: [...d.folders, ...newFolders] }));
    let done = 0;
    let first = '';
    try {
      for (const [f, files] of byFolder) {
        for (const file of files) {
          const [id] = await importLibraryFiles(update, [file], f);
          first ||= id;
          setBusy({ done: ++done, total: lib.length });
        }
      }
    } catch (e) {
      toast(`Import stopped: ${(e as Error).message}`);
    }
    onClose();
    if (lib.length) toast(`Imported ${done} file${done === 1 ? '' : 's'}${newFolders.length ? ` and ${newFolders.length} folder${newFolders.length === 1 ? '' : 's'}` : ''}`);
    if (cards.length) {
      pendingImport.files = cards.map((s) => s.file);
      nav.openWorkshop({ panel: 'import' });
    } else if (lib.length === 1 && first) nav.openItem(first);
    else nav.go('library');
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal import-modal" role="dialog" aria-label="Import files">
        <h2>Import into the Library</h2>
        <div
          className={`imp-drop ${over ? 'over' : ''} ${staged.length ? 'has' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => filesIn.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && filesIn.current?.click()}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setOver(true);
            }
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const entries = Array.from(e.dataTransfer.items)
              .map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
              .filter((x): x is FileSystemEntry => !!x);
            void add(entries.length ? readEntries(entries) : fromFileList(Array.from(e.dataTransfer.files)));
          }}
        >
          <Icon name="upload" size={30} stroke={1.8} />
          <b>{reading ? 'Reading…' : 'Drop files or folders here'}</b>
          <span>or click to choose files · PDFs, images, Markdown, text, card files, MyStudy files</span>
        </div>
        <div className="imp-row">
          <button className="btn small" onClick={() => dirIn.current?.click()}>
            <Icon name="folder" size={14} /> Choose a folder…
          </button>
          <span className="imp-dest">
            Into{' '}
            <button className="btn ghost small" onClick={() => setPickDest(!pickDest)}>
              <Icon name="folder" size={13} /> {destName} <Icon name="chevronDown" size={12} />
            </button>
          </span>
        </div>
        {pickDest && (
          <div className="imp-destlist">
            <FolderList
              space="library"
              value={dest}
              onPick={(id) => {
                setDest(id);
                setPickDest(false);
              }}
            />
          </div>
        )}
        {staged.length > 0 && (
          <div className="imp-list">
            {[...tops].map(([name, t]) => (
              <div key={name} className="imp-item">
                <Icon name="folder" size={15} />
                <b>{name}</b>
                <span className="muted">
                  {t.files} file{t.files === 1 ? '' : 's'} directly inside{t.deeper ? ` · ${t.deeper} more in subfolders` : ''}
                </span>
              </div>
            ))}
            {loose.length > 0 && (
              <div className="imp-item">
                <Icon name="file" size={15} />
                <b>{loose.length === 1 ? loose[0].file.name : `${loose.length} files`}</b>
              </div>
            )}
            <button className="imp-clear" onClick={() => setStaged([])}>
              Clear
            </button>
          </div>
        )}
        {hasFolders && (
          <div className="imp-mode" role="radiogroup" aria-label="Folders">
            <button role="radio" aria-checked={mode === 'deep'} className={mode === 'deep' ? 'on' : ''} onClick={() => setMode('deep')}>
              <b>Everything inside</b>
              <span>Every subfolder at any depth, kept as folders</span>
            </button>
            <button role="radio" aria-checked={mode === 'top'} className={mode === 'top' ? 'on' : ''} onClick={() => setMode('top')}>
              <b>Only files directly in it</b>
              <span>Subfolders are skipped</span>
            </button>
          </div>
        )}
        {busy && (
          <div className="imp-progress">
            <span style={{ width: `${(busy.done / Math.max(1, busy.total)) * 100}%` }} />
            <em>
              {busy.done} of {busy.total}
            </em>
          </div>
        )}
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={!!busy}>
            Cancel
          </button>
          <button className="btn primary" disabled={!chosen.length || !!busy || reading} onClick={() => void run()}>
            {chosen.length ? `Import ${chosen.length} file${chosen.length === 1 ? '' : 's'}` : 'Import'}
          </button>
        </div>
        <input
          ref={filesIn}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void add(fromFileList(Array.from(e.target.files ?? [])));
            e.target.value = '';
          }}
        />
        <input
          ref={dirIn}
          type="file"
          multiple
          hidden
          {...({ webkitdirectory: '', directory: '' } as object)}
          onChange={(e) => {
            void add(fromFileList(Array.from(e.target.files ?? [])));
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
