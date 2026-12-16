/*
 * The file navigator from slide 3: search field, folders with their files, unsorted files. Collapses to a slim bar
 * (full height, about 17 px wide = 1.4 × the search field's 12 px inner padding); click the bar to open it again.
 * Files can be dragged onto a window of the workspace or onto a folder (moves them).
 */
import { useMemo, useRef, useState, type DragEvent } from 'react';
import type { Folder, Item } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { useWorkspace } from '../workspace';
import { createFolder, createNote, deleteFolder, deleteItem, importLibraryFiles, isCardFile } from '../lib/actions';
import { DECK_COLORS } from '../lib/palette';
import { Icon, itemIcon } from './Icon';
import { ITEM_MIME } from './WindowManager';
import { pendingImport } from './Workshop';

export function Navigator() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const { ws } = useWorkspace();
  const [q, setQ] = useState('');
  const [selFolder, setSelFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const collapsed = ui['nav.collapsed'] === '1';
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef(0);
  const open = useMemo(() => new Set((ui['nav.open'] ?? '').split(',').filter(Boolean)), [ui]);
  const toggle = (id: string) => {
    const s = new Set(open);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setUi('nav.open', [...s].join(','));
  };

  // the item shown in the focused window is highlighted
  const activeItem = useMemo(() => {
    const groups = [ws.root, ...ws.floats.map((f) => f.group)];
    const find = (n: typeof ws.root): string | undefined => {
      if (!n) return undefined;
      if (n.type === 'group') return n.id === ws.focus ? n.tabs.find((t) => t.id === n.active && t.kind === 'item')?.ref : undefined;
      return find(n.a) ?? find(n.b);
    };
    for (const g of groups) {
      const r = find(g);
      if (r) return r;
    }
    return undefined;
  }, [ws]);

  const items = data.items.filter((i) => (nav.libFilter === 'note' ? i.kind === 'note' : true));
  const query = q.trim().toLowerCase();
  const hits = query ? items.filter((i) => i.title.toLowerCase().includes(query) || (i.kind === 'note' && i.content?.toLowerCase().includes(query))) : [];

  const children = (parent: string | null) => data.folders.filter((f) => f.parentId === parent).sort((a, b) => a.name.localeCompare(b.name));
  const itemsIn = (folderId: string | null) => items.filter((i) => i.folderId === folderId).sort((a, b) => a.title.localeCompare(b.title));
  const countIn = (folderId: string): number => itemsIn(folderId).length + children(folderId).reduce((n, f) => n + countIn(f.id), 0);

  const moveTo = (e: DragEvent, folderId: string | null) => {
    const id = e.dataTransfer.getData(ITEM_MIME);
    if (id) {
      e.preventDefault();
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, folderId } : i)) }));
    }
  };

  const importFiles = async (files: File[]) => {
    const cardFiles = files.filter((f) => isCardFile(f.name));
    const lib = files.filter((f) => !isCardFile(f.name));
    if (lib.length) {
      const ids = await importLibraryFiles(update, lib, selFolder);
      if (ids[0]) nav.openItem(ids[0]);
    }
    if (cardFiles.length) {
      pendingImport.files = cardFiles;
      nav.openWorkshop({ panel: 'import' });
    }
  };

  // static: open / closed with the button; hover: a slim bar that opens over the workspace while the pointer is on it
  const hoverMode = ui['nav.mode'] === 'hover';
  const peekOpen = () => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => setPeek(true), 120);
  };
  const peekClose = () => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => !renaming && setPeek(false), 350);
  };

  if (hoverMode)
    return (
      <div className={`nav-hover ${peek ? 'open' : ''}`} onMouseEnter={peekOpen} onMouseLeave={peekClose} onFocus={() => setPeek(true)}>
        <button className="navigator slim" onClick={() => setPeek(true)} aria-label="Open the file navigator" title="Opens when you point at it">
          <Icon name="chevronRight" size={12} stroke={2.4} />
        </button>
        {peek && panel('overlay')}
      </div>
    );

  if (collapsed)
    return (
      <button className="navigator slim" onClick={() => setUi('nav.collapsed', '0')} aria-label="Open the file navigator" title="Open the file navigator">
        <Icon name="chevronRight" size={12} stroke={2.4} />
      </button>
    );
  return panel('');

  function panel(extra: string) {
    return full(extra);
  }

  function renderItem(i: Item, depth: number) {
    return (
    <div
      key={i.id}
      className={`tr file ${activeItem === i.id ? 'on' : ''}`}
      style={{ paddingLeft: 10 + depth * 18 }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ITEM_MIME, i.id);
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      onClick={() => nav.openItem(i.id)}
      onDoubleClick={() => setRenaming(i.id)}
      title={i.title}
    >
      <Icon name={itemIcon(i.kind)} size={14} />
      {renaming === i.id ? (
        <input
          autoFocus
          className="tr-rename"
          defaultValue={i.title}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v) update((d) => ({ ...d, items: d.items.map((x) => (x.id === i.id ? { ...x, title: v } : x)) }));
            setRenaming(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(null);
          }}
        />
      ) : (
        <span className="tr-label">{i.title}</span>
      )}
      <button
        className="tr-x"
        aria-label={`Delete ${i.title}`}
        onClick={(e) => {
          e.stopPropagation();
          deleteItem(update, i.id, i.title);
        }}
      >
        <Icon name="trash" size={13} />
      </button>
    </div>
  );
  }

  function renderFolder(f: Folder, depth: number) {
    const isOpen = open.has(f.id) || !!query;
    return (
      <div key={f.id}>
        <div
          className={`tr folder ${selFolder === f.id ? 'sel' : ''}`}
          style={{ paddingLeft: 10 + depth * 18 }}
          onClick={() => {
            toggle(f.id);
            setSelFolder(f.id);
          }}
          onDoubleClick={() => setRenaming(f.id)}
          onDragOver={(e) => e.dataTransfer.types.includes(ITEM_MIME) && e.preventDefault()}
          onDrop={(e) => moveTo(e, f.id)}
        >
          <span className="dot" style={{ background: f.color }} />
          {renaming === f.id ? (
            <input
              autoFocus
              className="tr-rename"
              defaultValue={f.name}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v) update((d) => ({ ...d, folders: d.folders.map((x) => (x.id === f.id ? { ...x, name: v } : x)) }));
                setRenaming(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(null);
              }}
            />
          ) : (
            <span className="tr-label">{f.name}</span>
          )}
          <span className="tr-count">{countIn(f.id)}</span>
          <button
            className="tr-x"
            aria-label={`Delete folder ${f.name}`}
            onClick={(e) => {
              e.stopPropagation();
              deleteFolder(update, f.id, f.name);
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
        {isOpen && (
          <>
            {children(f.id).map((c) => renderFolder(c, depth + 1))}
            {itemsIn(f.id).map((i) => renderItem(i, depth + 1))}
          </>
        )}
      </div>
    );
  }

  function full(extra: string) {
  return (
    <aside
      className={`navigator ${extra}`}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void importFiles(Array.from(e.dataTransfer.files));
        }
      }}
    >
      <div className="nav-top">
        <label className="nav-search">
          <Icon name="search" size={14} stroke={2.2} />
          <input placeholder={nav.libFilter === 'note' ? 'Find a page' : 'Find a file or page'} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {!hoverMode && (
          <button className="nav-collapse" onClick={() => setUi('nav.collapsed', '1')} aria-label="Collapse the navigator" title="Collapse">
            <Icon name="chevronLeft" size={14} stroke={2.2} />
          </button>
        )}
      </div>
      <div className="nav-actions">
        <button
          onClick={() => {
            const id = createNote(update, { folderId: selFolder });
            nav.openItem(id);
          }}
        >
          <Icon name="plus" size={14} /> Page
        </button>
        <button
          onClick={() => {
            const id = createFolder(update, 'New folder', null, DECK_COLORS[data.folders.length % DECK_COLORS.length]);
            setRenaming(id);
          }}
        >
          <Icon name="folder" size={14} /> Folder
        </button>
        <button onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={14} /> Import
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept=".pdf,.md,.markdown,.txt,.png,.jpg,.jpeg,.gif,.webp,.svg,.csv,.tsv,.apkg,.colpkg"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      <div className="nav-tree">
        {query ? (
          <>
            <p className="k">RESULTS</p>
            {hits.length ? hits.map((i) => renderItem(i, 0)) : <p className="nav-none">Nothing matches “{q}”.</p>}
          </>
        ) : (
          <>
            <p className="k">{nav.libFilter === 'note' ? 'PAGES' : 'FOLDERS'}</p>
            {children(null).map((f) => renderFolder(f, 0))}
            <div className="nav-unsorted" onDragOver={(e) => e.dataTransfer.types.includes(ITEM_MIME) && e.preventDefault()} onDrop={(e) => moveTo(e, null)}>
              {itemsIn(null).length > 0 && <p className="k">UNSORTED</p>}
              {itemsIn(null).map((i) => renderItem(i, 0))}
            </div>
            {!data.folders.length && !items.length && <p className="nav-none">No files yet. Import or drop files here.</p>}
          </>
        )}
      </div>
      <div className="nav-foot">
        <button
          className="nav-mode"
          onClick={() => {
            setUi('nav.mode', hoverMode ? 'static' : 'hover');
            setUi('nav.collapsed', '0');
            setPeek(false);
          }}
          title={hoverMode ? 'Now: opens when you point at it. Click to keep it open.' : 'Now: stays open. Click to open it on hover instead.'}
        >
          <span className={`nm-switch ${hoverMode ? 'on' : ''}`} aria-hidden="true" />
          Open on hover
        </button>
        <button className="nav-bin" onClick={() => nav.go('bin')} title="Deleted things, kept 14 days">
          <Icon name="trash" size={14} /> Bin{data.bin.length > 0 && <span className="cnt">{data.bin.length}</span>}
        </button>
      </div>
    </aside>
  );
  }
}
