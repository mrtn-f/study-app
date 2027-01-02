/*
 * Design B: what moves when a switch changes what the sidebar shows (barClasses in lib/bold.ts), in the bar itself and in
 * its preview in Settings. Names of the closed bar that stay slide to their new height, new ones grow in, the others
 * shrink away; the open bar's tree fades and its rows come in one after the other. The names are the rows' ::after
 * (styles/bold.css), so a name that goes is drawn once more as a copy, because its row is already gone.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** which names slide (and from how far away), come and go; maps hold the height of each name that shows */
export function nameMoves<K>(before: Map<K, number>, after: Map<K, number>) {
  const slide = [...after].filter(([k, y]) => before.has(k) && Math.abs(before.get(k)! - y) > 0.5).map(([k, y]) => ({ k, dy: before.get(k)! - y }));
  return { slide, come: [...after.keys()].filter((k) => !before.has(k)), go: [...before.keys()].filter((k) => !after.has(k)) };
}

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const ID = 'bar-motion';
const late = (i: number, step: number) => Math.min(i * step, 160);

/** the height of every name drawn in the closed bar, with the way a running slide still has to go */
function namesIn(bar: HTMLElement): Map<HTMLElement, number> {
  const out = new Map<HTMLElement, number>();
  for (const el of bar.querySelectorAll<HTMLElement>('.bs-tree :is([data-short], [data-soft])')) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const s = getComputedStyle(el, '::after');
    if (s.content === 'none' || s.visibility !== 'visible') continue;
    out.set(el, r.top + r.height / 2 + (s.transform === 'none' ? 0 : new DOMMatrix(s.transform).m42));
  }
  return out;
}

const shown = (tree: HTMLElement) => getComputedStyle(tree).display !== 'none';

/** a name whose row is gone, in the same place and look */
function ghost(el: HTMLElement, y: number, look: CSSStyleDeclaration, box: HTMLElement, i: number) {
  const g = document.createElement('span');
  const top = box.getBoundingClientRect().top;
  g.className = 'bs-ghost';
  g.setAttribute('aria-hidden', 'true');
  g.textContent = el.dataset.short ?? el.dataset.soft ?? '';
  Object.assign(g.style, { top: `${y - top}px`, font: look.font, color: look.color, opacity: look.opacity });
  box.append(g);
  const a = g.animate([{}, { opacity: 0, transform: 'translateY(-50%) scale(0.6)' }], { duration: 200, delay: late(i, 8), easing: 'ease-in', fill: 'forwards' });
  a.onfinish = a.oncancel = () => g.remove();
}

/** `cls` = what the switches put on the bar; any change of it is animated */
export function useBarMotion(ref: RefObject<HTMLElement | null>, cls: string) {
  const last = useRef<{ cls: string; full: string } | null>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const was = last.current;
    const full = bar.className;
    last.current = { cls, full };
    if (!was || was.cls === cls || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = bar.querySelector<HTMLElement>('.bs-mid');
    const tree = bar.querySelector<HTMLElement>('.bs-tree');
    if (!box || !tree) return;

    // both states are measured here, before anything is painted
    tree.style.display = '';
    bar.className = was.full;
    const before = namesIn(bar);
    const open = bar.classList.contains('open');
    const wasTree = open && shown(tree);
    const looks = new Map([...before.keys()].map((el) => {
      const { font, color, opacity } = getComputedStyle(el, '::after');
      return [el, { font, color, opacity } as CSSStyleDeclaration];
    }));
    bar.className = full;
    for (const a of tree.getAnimations({ subtree: true })) if (a.id === ID) a.cancel();
    const after = namesIn(bar);
    const isTree = bar.classList.contains('open') && shown(tree);

    const { slide, come, go } = nameMoves(before, after);
    const name = (el: HTMLElement, from: Keyframe, duration: number, delay = 0) => el.animate([from, {}], { id: ID, pseudoElement: '::after', duration, delay, easing: EASE, fill: 'backwards' });
    for (const { k, dy } of slide) name(k, { transform: `translateY(${dy}px)` }, 460);
    come.forEach((el, i) => name(el, { opacity: 0, transform: 'scale(0.6)' }, 300, (slide.length ? 140 : 0) + late(i, 14)));
    go.forEach((el, i) => ghost(el, before.get(el)!, looks.get(el)!, box, i));

    if (wasTree && !isTree && open) {
      tree.style.display = 'flex';
      const a = tree.animate([{}, { opacity: 0, transform: 'translateY(-10px)' }], { id: ID, duration: 220, easing: 'ease-in' });
      a.onfinish = () => (tree.style.display = '');
    } else if (isTree && open && !wasTree) {
      tree.querySelectorAll<HTMLElement>('.k, .tr, .os-row').forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(-10px)' }, {}], { id: ID, duration: 320, delay: late(i, 16), easing: EASE, fill: 'backwards' }));
    }
  });
}
