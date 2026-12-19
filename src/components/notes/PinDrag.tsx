/*
 * Reordering pinned notes by dragging: the Pinned section of the Notes sidebar and the Pinned shelf on the Notes screen.
 * The order is the notes' own `pinOrder` (placePinned in lib/notes.ts), shared by both places. Dropping onto Pinned only
 * changes that order (a note dropped there from elsewhere gets pinned at that spot): the collection a note is in stays,
 * because the Pinned list catches the drop before the collection tree below it sees it.
 */
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useStore } from '../../store';
import { placePinned } from '../../lib/notes';
import { ITEM_MIME } from '../WindowManager';

/** set (besides ITEM_MIME) when the dragged note comes from a Pinned list */
export const PIN_MIME = 'application/x-mystudy-pin';

type Mark = { id: string | null; after: boolean } | null;

/**
 * `order` = the pinned notes' ids as shown; `axis` = how the list runs ('y' sidebar rows, 'x' a grid of cards).
 * Spread `box` on the list's element, give every entry `data-pin={id}` and the class `cls(id)` (pin-before / pin-after).
 */
export function usePinDrag(order: string[], axis: 'x' | 'y') {
  const { update } = useStore();
  const [mark, setMark] = useState<Mark>(null);
  const markRef = useRef<Mark>(null);
  markRef.current = mark;
  useEffect(() => {
    if (!mark) return;
    const clear = () => setMark(null);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => (window.removeEventListener('dragend', clear), window.removeEventListener('drop', clear));
  }, [mark]);

  const ours = (e: DragEvent) => e.dataTransfer.types.includes(ITEM_MIME);
  const onDragOver = (e: DragEvent) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pin]');
    let next: Mark;
    if (!el) next = { id: order[order.length - 1] ?? null, after: true };
    else {
      const r = el.getBoundingClientRect();
      next = { id: el.dataset.pin!, after: axis === 'y' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2 };
    }
    const m = markRef.current;
    if (!m || m.id !== next.id || m.after !== next.after) setMark(next);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMark(null);
  };
  const onDrop = (e: DragEvent) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData(ITEM_MIME);
    const m = markRef.current;
    setMark(null);
    if (!id) return;
    let before: string | null = null;
    if (m?.id) {
      const k = order.indexOf(m.id);
      before = m.after ? (order.slice(k + 1).find((x) => x !== id) ?? null) : m.id;
    }
    if (before === id) return;
    update((d) => placePinned(d, id, before));
  };
  return {
    box: { onDragOver, onDragLeave, onDrop },
    cls: (id: string) => (mark?.id === id ? (mark.after ? 'pin-after' : 'pin-before') : ''),
    start: (e: DragEvent, id: string) => {
      e.dataTransfer.setData(ITEM_MIME, id);
      e.dataTransfer.setData(PIN_MIME, id);
      e.dataTransfer.effectAllowed = 'move';
    },
  };
}
