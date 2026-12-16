/*
 * Picking a folder: a nested folder list (Library or Pages, see lib/spaces.ts) used by "New page" (choose where it
 * goes before it is created), "Copy to Library" and the import window. `Popover` places a small panel under a button,
 * portalled to <body> so panes with backdrop-filter don't break its fixed position.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Folder } from '../types';
import { useStore } from '../store';
import { inLibrary, inPages } from '../lib/spaces';
import { Icon } from './Icon';

export type Space = 'library' | 'pages';

/** folders of one space in tree order with their depth */
export function useFolderRows(space: Space) {
  const { data } = useStore();
  return useMemo(() => {
    const mine = data.folders.filter(space === 'pages' ? inPages : inLibrary);
    const rows: { f: Folder; depth: number; path: string }[] = [];
    const walk = (parent: string | null, depth: number, path: string) => {
      for (const f of mine.filter((x) => x.parentId === parent).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path ? `${path} / ${f.name}` : f.name;
        rows.push({ f, depth, path: p });
        walk(f.id, depth + 1, p);
      }
    };
    walk(null, 0, '');
    return rows;
  }, [data.folders, space]);
}

export function FolderList({
  space,
  value,
  onPick,
  onConfirm,
  noneLabel,
}: {
  space: Space;
  value: string | null;
  onPick: (id: string | null) => void;
  onConfirm?: (id: string | null) => void;
  noneLabel?: string;
}) {
  const rows = useFolderRows(space);
  return (
    <div className="fp-list" role="listbox" aria-label="Folders">
      <button role="option" aria-selected={value === null} className={`fp-row ${value === null ? 'on' : ''}`} onClick={() => onPick(null)} onDoubleClick={() => onConfirm?.(null)}>
        <Icon name="page" size={14} /> {noneLabel ?? (space === 'pages' ? 'No folder' : 'Unsorted')}
      </button>
      {rows.map(({ f, depth }) => (
        <button
          key={f.id}
          role="option"
          aria-selected={value === f.id}
          className={`fp-row ${value === f.id ? 'on' : ''}`}
          style={{ paddingLeft: 10 + depth * 16 }}
          onClick={() => onPick(f.id)}
          onDoubleClick={() => onConfirm?.(f.id)}
        >
          <span className="dot" style={{ background: f.color }} /> {f.name}
        </button>
      ))}
    </div>
  );
}

export function Popover({ at, onClose, children, width = 280 }: { at: DOMRect | { left: number; bottom: number; top?: number }; onClose: () => void; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const t = window.setTimeout(() => document.addEventListener('mousedown', down), 0);
    window.addEventListener('keydown', key, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8));
  const below = at.bottom + 6;
  const up = below > window.innerHeight - 320;
  return createPortal(
    <div ref={ref} className="fp-pop" style={up ? { left, bottom: window.innerHeight - (('top' in at && at.top) || at.bottom) + 6, width } : { left, top: below, width }} role="dialog">
      {children}
    </div>,
    document.body,
  );
}

/** "New page": name it and choose its folder before it exists */
export function NewPagePop({
  at,
  space,
  folderId,
  onClose,
  onCreate,
  label = 'New page',
}: {
  label?: string;
  at: DOMRect;
  space: Space;
  folderId: string | null;
  onClose: () => void;
  onCreate: (title: string, folderId: string | null) => void;
}) {
  const [title, setTitle] = useState('');
  const [where, setWhere] = useState<string | null>(folderId);
  const go = (f = where) => {
    onCreate(title.trim(), f);
    onClose();
  };
  return (
    <Popover at={at} onClose={onClose}>
      <p className="fp-k">{label}</p>
      <input
        className="fp-title"
        autoFocus
        placeholder="Title (optional)"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go();
        }}
      />
      <p className="fp-k">Put it in</p>
      <FolderList space={space} value={where} onPick={setWhere} onConfirm={go} />
      <div className="fp-acts">
        <button className="btn ghost small" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary small" onClick={() => go()}>
          Create ↵
        </button>
      </div>
    </Popover>
  );
}

/** a right-click menu */
export interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  run: () => void;
}
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  return (
    <Popover at={{ left: x, bottom: y - 6, top: y }} onClose={onClose} width={200}>
      <div className="ctx-menu" role="menu">
        {items.map((m) => (
          <button
            key={m.label}
            role="menuitem"
            className={m.danger ? 'danger' : ''}
            onClick={() => {
              onClose();
              m.run();
            }}
          >
            {m.icon && <Icon name={m.icon} size={14} />} {m.label}
          </button>
        ))}
      </div>
    </Popover>
  );
}
