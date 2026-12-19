/*
 * The quick menu beside a Text editor that lists its line generators (lib/lineGen.ts): one entry per generator,
 * named after the heading (or block) above it, with its shortcut. A click (or the shortcut) puts the cursor into
 * that generator. Sits right of the text column; where there is no room it shrinks to numbered buttons at the pane's
 * right edge, which open into the full list on hover. Portalled to <body> like the editor's other popovers.
 */
import { useUi } from '../store';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { lineGenKeyLabel, MAX_LINEGEN_KEYS } from '../lib/lineGen';

export interface DockEntry {
  el: HTMLElement;
  label: string;
  kind: string;
}

const KIND: Record<string, string> = { todo: 'To-dos', ul: 'Bullets', ol: 'Numbered', quote: 'Quote', code: 'Code', text: 'Text' };
const W = 216;

function scrollPane(el: HTMLElement): HTMLElement | null {
  // the pane that scrolls; a short page's pane doesn't scroll yet, but still bounds the dock (sidebars beside it)
  let first: HTMLElement | null = null;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o !== 'auto' && o !== 'scroll') continue;
    if (p.scrollHeight > p.clientHeight) return p;
    first ??= p;
  }
  return first;
}

export function LineGenDock({ root, gens, onJump }: { root: HTMLElement | null; gens: DockEntry[]; onJump: (el: HTMLElement) => void }) {
  const [pos, setPos] = useState<{ left: number; top: number; narrow: boolean; right: number } | null>(null);
  const [focused, setFocused] = useState<HTMLElement | null>(null);
  // the comment history sidebar and the comment column take the space on the right: fold into the slim dock then
  const sideOpen = useUi().ui['comments.side'] === '1';

  useEffect(() => {
    if (!root || !gens.length) return setPos(null);
    let raf = 0;
    const place = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = root.getBoundingClientRect();
        const pane = scrollPane(root);
        const pr = pane ? pane.getBoundingClientRect() : { top: 0, bottom: window.innerHeight, right: window.innerWidth };
        const top = Math.max(r.top, pr.top, 0) + 14;
        if (!root.isConnected || !r.width || r.bottom < top + 60 || top > Math.min(pr.bottom, window.innerHeight) - 60) return setPos(null);
        const first = root.firstElementChild as HTMLElement | null;
        const contentRight = first ? first.getBoundingClientRect().right : r.right;
        const cmRoom = pane ? parseFloat(pane.style.getPropertyValue('--cm-room')) || 0 : 0;
        const edge = Math.min(pr.right - cmRoom, window.innerWidth);
        const room = edge - contentRight;
        const narrow = room < W + 28 || sideOpen || cmRoom > 0;
        setPos({ left: contentRight + Math.min(44, (room - W) / 2), right: window.innerWidth - edge + 10, top, narrow });
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    const ro = new ResizeObserver(place);
    ro.observe(root);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      ro.disconnect();
    };
  }, [root, gens.length, sideOpen]);

  useEffect(() => {
    if (!root) return;
    const on = () => setFocused((document.activeElement?.closest('.linegen') as HTMLElement | null) ?? null);
    root.addEventListener('focusin', on);
    root.addEventListener('focusout', on);
    return () => {
      root.removeEventListener('focusin', on);
      root.removeEventListener('focusout', on);
    };
  }, [root]);

  if (!pos || !gens.length) return null;
  return createPortal(
    <nav className={`lg-dock ${pos.narrow ? 'narrow' : ''}`} style={pos.narrow ? { right: pos.right, top: pos.top } : { left: pos.left, top: pos.top }} aria-label="Line generators" onMouseDown={(e) => e.preventDefault()}>
      <p className="lg-dock-k">Line generators</p>
      {gens.map((g, n) => (
        <button
          key={n}
          className={`lg-dock-item ${focused === g.el ? 'on' : ''}`}
          onClick={() => onJump(g.el)}
          title={`${g.label} · adds ${KIND[g.kind]?.toLowerCase() ?? 'text'}${n < MAX_LINEGEN_KEYS ? ` · ${lineGenKeyLabel(n)}` : ''}`}
        >
          <span className="lg-dock-n">{n + 1}</span>
          <span className="lg-dock-lab">
            {g.label}
            <small>{KIND[g.kind] ?? 'Text'}</small>
          </span>
          {n < MAX_LINEGEN_KEYS && <kbd>{lineGenKeyLabel(n)}</kbd>}
        </button>
      ))}
    </nav>,
    document.body,
  );
}
