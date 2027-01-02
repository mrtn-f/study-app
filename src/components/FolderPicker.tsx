/*
 * Picking a folder: a nested folder list (Library or Pages, see lib/spaces.ts) used by "New page" (choose where it
 * goes before it is created), "Copy to Library" and the import window. `Popover` places a small panel under a button,
 * portalled to <body> so panes with backdrop-filter don't break its fixed position.
 */
import { LIBRARY_LEFT } from '../lib/onScreen';
import { viewH } from '../lib/viewport';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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

/** on the iPhone app a Popover given `sheet` (its title) opens as a bottom sheet instead (drag the grabber down to close) */
const phoneSheets = () => document.documentElement.dataset.native === '1' && document.documentElement.dataset.device === 'phone';

export function Popover({
  at,
  onClose,
  children,
  width = 280,
  sheet,
  hold,
  down,
}: {
  /** never open above the point: move up just far enough to fit (right-click menus) */
  down?: boolean;
  /** true while something above it (a question) has the clicks and Esc */
  hold?: () => boolean;
  at: DOMRect | { left: number; bottom: number; top?: number };
  onClose: () => void;
  children: ReactNode;
  width?: number;
  sheet?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // pointerdown in the capture phase: drawing surfaces cancel the pointer's default, so no mousedown ever comes
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      // the button that opened it toggles it itself (closing here would let its click open it again)
      if (t.closest?.('[data-pop-toggle]') || hold?.()) return;
      if (ref.current && !ref.current.contains(t)) {
        // a tap on a page to close the menu doesn't also draw a dot there
        if (t.closest?.('.nb-sheet, .pdf-page')) e.stopPropagation();
        onClose();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hold?.()) {
        e.stopPropagation();
        onClose();
      }
    };
    const t = window.setTimeout(() => document.addEventListener('pointerdown', down, true), 0);
    window.addEventListener('keydown', key, true);
    window.addEventListener(LIBRARY_LEFT, onClose);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener(LIBRARY_LEFT, onClose);
    };
  }, [onClose, hold]);
  const [fit, setFit] = useState<{ top: number; max?: number }>();
  const anchorTop = ('top' in at && at.top) || at.bottom;
  const anchorBottom = at.bottom;
  // place it by its real height: pushed into the window, and scrolling when it is taller than the window
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.classList.contains('sheet')) return;
    const place = () => {
      const h = el.scrollHeight;
      const view = viewH();
      const below = anchorBottom + 6;
      // upwards near the bottom, unless there is even less room above
      const up = !down && below + h > view - 8 && anchorTop > view - below;
      const top = Math.max(8, Math.min(up ? anchorTop - 6 - h : below, view - 8 - h));
      const max = h > view - 16 ? view - 16 : undefined;
      setFit((f) => (f && f.top === top && f.max === max ? f : { top, max }));
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  });
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef<number | null>(null);
  if (sheet && phoneSheets())
    return createPortal(
      <div className="sheet-back">
        <div ref={ref} className="fp-pop sheet" role="dialog" aria-label={sheet} style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}>
          <div
            className="sheet-head"
            onPointerDown={(e) => {
              if ((e.target as Element).closest('button')) return;
              dragFrom.current = e.clientY;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => dragFrom.current !== null && setDrag(Math.max(0, e.clientY - dragFrom.current))}
            onPointerUp={() => {
              dragFrom.current = null;
              if (drag > 90) onClose();
              setDrag(0);
            }}
          >
            <span className="sheet-grab" />
            <h2>{sheet}</h2>
            <button className="sheet-x" onClick={onClose} aria-label="Close">
              <Icon name="x" size={17} stroke={2.2} />
            </button>
          </div>
          {children}
        </div>
      </div>,
      document.body,
    );
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8));
  return createPortal(
    <div ref={ref} className="fp-pop" style={{ left, width, top: fit?.top ?? anchorBottom + 6, ...(fit?.max ? { maxHeight: fit.max, overflowY: 'auto', overscrollBehavior: 'contain' } : {}) }} role="dialog">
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
    <Popover at={{ left: x, bottom: y - 6, top: y }} onClose={onClose} width={200} down>
      <div className="ctx-menu" role="menu">
        {items.map((m) => (
          <button
            key={m.label}
            role="menuitem"
            title={m.label}
            className={m.danger ? 'danger' : ''}
            onClick={() => {
              onClose();
              m.run();
            }}
          >
            {m.icon && <Icon name={m.icon} size={14} />}
            <span className="ctx-label">{m.label}</span>
          </button>
        ))}
      </div>
    </Popover>
  );
}
