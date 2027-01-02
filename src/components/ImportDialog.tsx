/*
 * The import window: drop files or whole folders onto the dashed area (or click it to choose them: in the Mac app files and folders
 * in one window, elsewhere files; ⌘K "Import a folder" chooses a folder everywhere), pick the Library folder under "Sort into", see
 * what goes in below, then Import. A folder is imported either with everything inside it at any depth (its subfolders become Library
 * folders) or only with the files directly in it. Flashcard files (.cards.md, CSV, Anki) go on to the Workshop's import instead.
 * Open it from anywhere with openImport({ folderId, dropped, staged }): `dropped` = the DataTransfer of a drop elsewhere.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Folder } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { importLibraryFiles, isCardFile } from '../lib/actions';
import { inLibrary } from '../lib/spaces';
import { uid } from '../lib/ids';
import { DECK_COLORS } from '../lib/palette';
import { entriesOf, fromFileList, pickBoth, readDrop, readEntries, type Staged } from '../lib/readFolder';
import { Icon } from './Icon';
import { useFolderRows } from './FolderPicker';
import { pendingImport } from './Workshop';
import { toast } from './Toast';

type Mode = 'deep' | 'top';
const many = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const mb = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`);
/** "PDF, 2.4 MB" */
const aboutFile = (f: File) => [/\.([a-z0-9]{1,8})$/i.exec(f.name)?.[1].toUpperCase(), mb(f.size)].filter(Boolean).join(', ');

const EVENT = 'mystudy:import';
let handoff: { folderId: string | null; entries?: FileSystemEntry[]; files?: File[]; staged?: Staged[] } | null = null;

export function openImport(opts: { folderId?: string | null; dropped?: DataTransfer; staged?: Staged[] } = {}) {
  handoff = { folderId: opts.folderId ?? null, staged: opts.staged };
  if (opts.dropped) {
    // entries must be taken while the drop event is running
    const entries = entriesOf(opts.dropped);
    if (entries.length) handoff.entries = entries;
    else handoff.files = Array.from(opts.dropped.files);
  }
  window.dispatchEvent(new Event(EVENT));
}

export function ImportHost() {
  const [open, setOpen] = useState<{ folderId: string | null; key: number } | null>(null);
  const [initial, setInitial] = useState<Staged[] | Promise<Staged[]>>([]);
  useEffect(() => {
    const show = () => {
      const h = handoff;
      handoff = null;
      setOpen({ folderId: h?.folderId ?? null, key: Date.now() });
      setInitial(h?.entries ? readEntries(h.entries) : h?.files ? fromFileList(h.files) : (h?.staged ?? []));
    };
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  if (!open) return null;
  return <ImportDialog key={open.key} folderId={open.folderId} initial={initial} onClose={() => setOpen(null)} />;
}

function ImportDialog({ folderId, initial, onClose }: { folderId: string | null; initial: Staged[] | Promise<Staged[]>; onClose: () => void }) {
  const { data, update } = useStore();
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
  const pickBox = useRef<HTMLDivElement>(null);
  const openList = useRef(false);
  openList.current = pickDest;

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
        if (openList.current) setPickDest(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);

  const hasFolders = staged.some((s) => s.path.length > 1);
  const choose = () => {
    const both = pickBoth();
    if (both) void add(both().catch((e: Error) => (toast(`Could not read that: ${e.message}`), [])));
    else filesIn.current?.click();
  };
  useEffect(() => {
    if (!pickDest) return;
    const down = (e: PointerEvent) => !pickBox.current?.contains(e.target as Node) && setPickDest(false);
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [pickDest]);
  // how many documents each folder holds, next to its name
  const counts = useMemo(() => {
    const n = new Map<string | null, number>();
    for (const i of data.items) if (inLibrary(i)) n.set(i.folderId, (n.get(i.folderId) ?? 0) + 1);
    return n;
  }, [data.items]);
  const count = (id: string | null) => many(counts.get(id) ?? 0);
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
  const into = dest ? rows.find((r) => r.f.id === dest) : undefined;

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
        <header className="imp-top">
          <h2>Import into the Library</h2>
          <button className="tb-btn" onClick={onClose} disabled={!!busy} aria-label="Close" title="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <button
          type="button"
          className={`imp-drop ${over ? 'over' : ''} ${staged.length ? 'has' : ''}`}
          onClick={choose}
          disabled={!!busy}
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
            void add(readDrop(e.dataTransfer));
          }}
        >
          <Icon name="upload" size={28} stroke={1.8} />
          <b>{reading ? 'Reading…' : 'Drop files or folders here'}</b>
          <span>{pickBoth() ? 'or click to choose them' : 'or click to choose files'}</span>
        </button>
        <div className="imp-to" ref={pickBox}>
          <h3 id="imp-to">Sort into</h3>
          <button type="button" className="imp-pick" aria-expanded={pickDest} aria-describedby="imp-to" disabled={!!busy} onClick={() => setPickDest(!pickDest)}>
            <i className="imp-fd" style={{ '--fc': into?.f.color ?? 'var(--muted)' } as CSSProperties} />
            <b>{into?.path ?? 'No folder'}</b>
            <small>{into ? count(into.f.id) : 'Unsorted'}</small>
            <Icon name="chevronDown" size={16} />
          </button>
          {pickDest && <Folders rows={rows} value={dest} count={count} onPick={(id) => (setDest(id), setPickDest(false))} />}
        </div>
        {staged.length > 0 && (
          <ul className="imp-list">
            {[...tops].map(([name, t]) => (
              <li key={`/${name}`}>
                <Icon name="folder" size={18} />
                <b>{name}</b>
                <small>Folder, {many(mode === 'deep' ? t.files + t.deeper : t.files)}</small>
                <button type="button" disabled={!!busy} onClick={() => setStaged((cur) => cur.filter((s) => s.path[0] !== name))} aria-label={`Leave ${name} out`} title="Leave out">
                  <Icon name="x" size={15} />
                </button>
              </li>
            ))}
            {loose.map((s, i) => (
              <li key={`${s.file.name}${i}`}>
                <Icon name={/^image\//.test(s.file.type) ? 'image' : /\.pdf$/i.test(s.file.name) ? 'pdf' : 'file'} size={18} />
                <b>{s.file.name}</b>
                <small>{aboutFile(s.file)}</small>
                <button type="button" disabled={!!busy} onClick={() => setStaged((cur) => cur.filter((x) => x !== s))} aria-label={`Leave ${s.file.name} out`} title="Leave out">
                  <Icon name="x" size={15} />
                </button>
              </li>
            ))}
          </ul>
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
          {staged.length > 0 && (
            <button className="btn ghost" onClick={() => setStaged([])} disabled={!!busy}>
              Clear
            </button>
          )}
          <button className="btn primary" disabled={!chosen.length || !!busy || reading} onClick={() => void run()}>
            {chosen.length ? (lib.length ? `Import into ${into?.f.name ?? 'the Library'}` : 'Import cards') : 'Import'}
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
      </div>
    </div>
  );
}

/** the Library's folders with a search field, over what lies below */
function Folders({ rows, value, count, onPick }: { rows: ReturnType<typeof useFolderRows>; value: string | null; count: (id: string | null) => string; onPick: (id: string | null) => void }) {
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const hits = t ? rows.filter((r) => r.path.toLowerCase().includes(t)) : rows;
  const row = (id: string | null, name: string, hint: string, color: string, depth = 0) => (
    <button type="button" key={id ?? ''} role="option" aria-selected={value === id} className={value === id ? 'on' : ''} style={{ paddingLeft: 12 + depth * 18 }} onClick={() => onPick(id)}>
      <i className="imp-fd" style={{ '--fc': color } as CSSProperties} />
      <b>{name}</b>
      <small>{hint}</small>
    </button>
  );
  return (
    <div className="imp-folders">
      <input autoFocus placeholder="Find a folder" aria-label="Find a folder" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && hits[0] && (e.preventDefault(), onPick(hits[0].f.id))} />
      <div role="listbox" aria-label="Folders">
        {hits.map((r) => row(r.f.id, t ? r.path : r.f.name, count(r.f.id), r.f.color, t ? 0 : r.depth))}
        {(!t || 'no folder unsorted'.includes(t)) && row(null, 'No folder', 'Unsorted', 'var(--muted)')}
        {!!t && !hits.length && <p className="muted">No folder with that name.</p>}
      </div>
    </div>
  );
}
