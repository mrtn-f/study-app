/*
 * One tooltip for the whole app, in the theme's colours, instead of the system's grey box: whatever has a `title` gets
 * it, nothing has to be changed where the title is written. While the pointer is on an element its title is put aside
 * (set to '', which also keeps a titled parent quiet) and given back when the pointer leaves; React changing it
 * meanwhile is picked up. Mouse only: a finger never shows one. (TypedHints, `data-hint`, is something else.)
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { placeTip, TIP_DELAY, tipParts, type Box } from '../lib/tooltip';

const ID = 'app-tip';

export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; at: Box } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let el: Element | null = null;
    let text = '';
    let timer = 0;
    let watch = 0;
    let named = false;
    let described = false;

    const changes = new MutationObserver(() => {
      if (!el) return;
      const now = el.getAttribute('title');
      if (now === '') return;
      // taken away: there is nothing to give back
      text = now ?? '';
      if (now === null) return hide();
      el.setAttribute('title', '');
      if (named) el.setAttribute('aria-label', text);
      setTip((t) => t && { ...t, text });
    });

    /** the box goes; the title stays aside as long as the pointer is on the element */
    const hide = () => {
      window.clearTimeout(timer);
      window.clearInterval(watch);
      if (described) el?.removeAttribute('aria-describedby');
      described = false;
      setTip(null);
    };
    const release = () => {
      hide();
      changes.disconnect();
      if (el?.getAttribute('title') === '') el.setAttribute('title', text);
      if (named) el?.removeAttribute('aria-label');
      named = false;
      el = null;
    };

    const show = () => {
      if (!el?.isConnected) return release();
      const r = el.getBoundingClientRect();
      if (!r.width || el.checkVisibility?.({ visibilityProperty: true }) === false) return;
      if (!el.hasAttribute('aria-describedby')) {
        el.setAttribute('aria-describedby', ID);
        described = true;
      }
      setTip({ text, at: { left: r.left, top: r.top, width: r.width, height: r.height } });
      // gone with its element: removed, hidden, moved or shrunk from under the pointer
      watch = window.setInterval(() => {
        const n = el?.getBoundingClientRect();
        if (!el?.isConnected || !n?.width || !el.matches(':hover') || el.checkVisibility?.({ visibilityProperty: true }) === false) hide();
        else if (Math.abs(n.left - r.left) + Math.abs(n.top - r.top) > 6) hide();
      }, 150);
    };

    // pointermove, not pointerover: content scrolling under a resting pointer must not bring a new one up
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const on = (e.target as Element).closest?.('[title]') ?? null;
      if (on === el) return;
      release();
      const title = on?.getAttribute('title');
      // a frame's title is its name only: the pointer is inside it long before a box would be of use
      if (!on || !title?.trim() || on.tagName === 'IFRAME') return;
      el = on;
      text = title;
      on.setAttribute('title', '');
      // an icon button's title is its name: keep one while the title is away
      if (!on.hasAttribute('aria-label') && !on.hasAttribute('aria-labelledby') && !on.textContent?.trim() && !(on as HTMLInputElement).labels?.length) {
        on.setAttribute('aria-label', title);
        named = true;
      }
      changes.observe(on, { attributes: true, attributeFilter: ['title'] });
      timer = window.setTimeout(show, TIP_DELAY);
    };
    const out = (e: PointerEvent) => !e.relatedTarget && release();
    const scroll = (e: Event) => el && (e.target as Node).contains(el) && hide();

    const on: [string, (e: never) => void][] = [
      ['pointermove', move],
      ['pointerout', out],
      ['pointerdown', hide],
      ['wheel', hide],
      ['scroll', scroll],
      ['keydown', hide],
      ['dragstart', release],
    ];
    for (const [type, fn] of on) document.addEventListener(type, fn as EventListener, { capture: true, passive: true });
    window.addEventListener('blur', release);
    return () => {
      release();
      for (const [type, fn] of on) document.removeEventListener(type, fn as EventListener, { capture: true });
      window.removeEventListener('blur', release);
    };
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) return;
    const view = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    const p = placeTip(tip.at, { width: el.offsetWidth, height: el.offsetHeight }, view);
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={box} id={ID} className="app-tip" role="tooltip">
      {tipParts(tip.text).map((p, i) => (p.key ? <span key={i} className="app-tip-key">{p.text}</span> : p.text))}
    </div>,
    document.body,
  );
}
