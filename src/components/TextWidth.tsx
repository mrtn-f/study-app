/*
 * How wide the text of a note or page is: the ↔ button opens a small menu with a slider, "Full width" (no margins) and
 * "Default". Kept per document (`Item.width` in px of text, `Item.wide`), so it is the same on every device. The slider
 * shows each step at once (`live`) and stores it once, when it is let go.
 */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { NOTE_WIDE_EVENT } from '../lib/editorBus';
import { MIN_TEXT, pickWidth, textWidthOf, type TextWidth } from '../lib/textWidth';
import { useStore } from '../store';
import type { Item } from '../types';
import { Popover } from './FolderPicker';
import { Icon } from './Icon';
import { toast } from './Toast';
import '../styles/textWidth.css';

/** room for the text in a pane without any margins, and the width it has by default */
type Measure = () => { max: number; base: number };

/** `pad`: the page's own padding, left + right (a Notes page); `off`: why there is nothing to set here (said when ⌘K asks) */
export function useTextWidth(item: Item, root: RefObject<HTMLElement | null>, measure: Measure, pad = 0, off?: string) {
  const on = off === undefined;
  const { update } = useStore();
  const [at, setAt] = useState<DOMRect | null>(null);
  const [live, setLive] = useState<TextWidth | null>(null);
  const now = live ?? textWidthOf(item);
  const id = item.id;
  const store = (w: TextWidth) => {
    setLive(null);
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, width: w.width, wide: w.wide } : i)) }));
  };
  // ⌘K: the event comes from this document's editor ("menu" opens the menu, otherwise full width on / off)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const go = (e: Event) => {
      if (off !== undefined) return toast(off);
      if ((e as CustomEvent).detail === 'menu') {
        const r = el.getBoundingClientRect();
        return setAt(new DOMRect(r.right - 300, r.top + 8, 0, 40));
      }
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, wide: !i.wide || undefined } : i)) }));
    };
    el.addEventListener(NOTE_WIDE_EVENT, go);
    return () => el.removeEventListener(NOTE_WIDE_EVENT, go);
  }, [id, off, root, update]);
  const px = on && !now.wide ? now.width : undefined;
  return {
    wide: on && !!now.wide,
    /** anything but the default */
    changed: !!now.wide || !!now.width,
    className: `${on && now.wide ? 'tw-wide' : ''} ${live ? 'tw-live' : ''}`,
    style: (px ? { '--text-w': `${px}px`, '--page-w': `${px + pad}px` } : undefined) as CSSProperties | undefined,
    button: {
      'data-pop-toggle': true,
      title: 'Text width',
      'aria-label': 'Text width',
      'aria-haspopup': 'dialog' as const,
      'aria-expanded': !!at,
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onClick: (e: React.MouseEvent) => setAt(at ? null : e.currentTarget.getBoundingClientRect()),
    },
    menu: at && <WidthMenu at={at} now={now} measure={measure} onLive={setLive} onPick={store} onClose={() => (live && store(live), setAt(null))} />,
  };
}

function WidthMenu({ at, now, measure, onLive, onPick, onClose }: { at: DOMRect; now: TextWidth; measure: Measure; onLive: (w: TextWidth) => void; onPick: (w: TextWidth) => void; onClose: () => void }) {
  const { max, base } = measure();
  const shown = Math.round(now.wide ? max : Math.min(max, now.width ?? base));
  const isDefault = !now.wide && !now.width;
  const keys = useRef(false);
  const pick = (v: string) => pickWidth(Number(v), max, base, keys.current);
  const room = max - MIN_TEXT;
  const spot = (w: number) => (w - MIN_TEXT) / room;
  return (
    <Popover at={at} onClose={onClose} width={264} sheet="Text width">
      <div className="tw" onMouseDown={(e) => (e.target as HTMLElement).tagName !== 'INPUT' && e.preventDefault()}>
        <p className="tw-head">
          <span>Text width</span>
          <b>{now.wide ? 'Full width' : isDefault ? 'Default' : `${shown} px`}</b>
        </p>
        {room >= 60 ? (
          <div className="tw-slide" style={{ '--p': spot(shown), '--d': spot(Math.min(max, base)) } as CSSProperties}>
            {base < max - 12 && <i className="tw-tick" aria-hidden="true" />}
            <input
              type="range"
              min={MIN_TEXT}
              max={Math.round(max)}
              step={10}
              value={shown}
              aria-label="Text width"
              aria-valuetext={now.wide ? 'Full width' : `${shown} pixels`}
              onChange={(e) => onLive(pick(e.target.value))}
              onPointerDown={() => (keys.current = false)}
              onPointerUp={(e) => onPick(pick(e.currentTarget.value))}
              onKeyDown={() => (keys.current = true)}
              onKeyUp={(e) => /^(Arrow|Page|Home|End)/.test(e.key) && onPick(pick(e.currentTarget.value))}
            />
          </div>
        ) : (
          <p className="tw-note">This window is too narrow for margins: the text fills it already.</p>
        )}
        <div className="tw-btns">
          <button className={now.wide ? 'on' : ''} aria-pressed={!!now.wide} onClick={() => onPick({ wide: true })}>
            <Icon name="columns" size={15} /> Full width
          </button>
          <button className={isDefault ? 'on' : ''} aria-pressed={isDefault} onClick={() => onPick({})}>
            <Icon name="undo" size={15} /> Default
          </button>
        </div>
      </div>
    </Popover>
  );
}
