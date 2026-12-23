/*
 * Small motions that show where a thing went (PDF view): a pressed button implodes, a removed card shrinks away, a new
 * excerpt flies from its passage to its place. They work on copies laid over the page, so React may take the real
 * element away at once. All of it is skipped with "reduce motion".
 */
export const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** highlights that were just made: PdfPage lets their colour run over the words */
export const sweeping = new Set<string>();
export function sweep(id: string) {
  sweeping.add(id);
  window.setTimeout(() => sweeping.delete(id), 900);
}

const layer = (cls: string, x: number, y: number) => {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.append(el);
  return el;
};
const gone = (a: Animation, el: Element) => {
  a.onfinish = a.oncancel = () => el.remove();
};

/** a ring closes on the point, then a few sparks leave it */
export function burst(x: number, y: number, size = 34) {
  if (calm()) return;
  const el = layer('pop-burst', x, y);
  const ring = document.createElement('i');
  ring.className = 'ring';
  ring.style.width = ring.style.height = `${size}px`;
  ring.style.margin = `${-size / 2}px`;
  el.append(ring);
  ring.animate([{ transform: 'scale(1.25)', opacity: 0 }, { opacity: 0.9, offset: 0.35 }, { transform: 'scale(0)', opacity: 1 }], { duration: 230, easing: 'cubic-bezier(.6,0,.9,.5)', fill: 'both' });
  const N = 7;
  let last: Animation | null = null;
  for (let i = 0; i < N; i++) {
    const s = document.createElement('i');
    el.append(s);
    const a = (i / N) * Math.PI * 2 + 0.4, d = size * (0.55 + 0.25 * (i % 2));
    last = s.animate([{ transform: 'translate(0,0) scale(0)' }, { transform: `translate(${Math.cos(a) * d * 0.6}px,${Math.sin(a) * d * 0.6}px) scale(1)`, offset: 0.4 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(0)` }], { duration: 300, delay: 200, easing: 'cubic-bezier(.1,.7,.3,1)', fill: 'both' });
  }
  if (last) gone(last, el);
}

const IMPLODE: Keyframe[] = [{ transform: 'scale(1)' }, { transform: 'scale(1.1)', offset: 0.25 }, { transform: 'scale(0) rotate(-12deg)', opacity: 0.4 }];

/** the button caves in; the rest of its bar fades. Returns its middle, where the string or card starts */
export function implode(btn: Element | null | undefined): { x: number; y: number } | null {
  if (!btn?.isConnected) return null;
  const r = btn.getBoundingClientRect();
  const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  if (calm()) return at;
  const bar = btn.closest<HTMLElement>('.excerpt-pop');
  if (bar) {
    const i = Array.from(bar.querySelectorAll('button')).indexOf(btn as HTMLButtonElement);
    const copy = bar.cloneNode(true) as HTMLElement;
    copy.classList.add('leaving');
    copy.setAttribute('aria-hidden', 'true');
    copy.removeAttribute('role');
    copy.inert = true;
    document.body.append(copy);
    const b = copy.querySelectorAll<HTMLElement>('button')[i];
    b?.classList.add('went');
    b?.animate(IMPLODE, { duration: 230, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'both' });
    window.setTimeout(() => copy.remove(), 240);
  } else btn.firstElementChild?.animate(IMPLODE, { duration: 230, easing: 'cubic-bezier(.5,0,.8,.4)' });
  burst(at.x, at.y, Math.min(44, Math.max(26, r.height * 1.15)));
  return at;
}

/** a copy of `el` lying exactly over it, at the zoom it is shown with */
function copyOf(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const k = r.width / (el.offsetWidth || 1);
  const c = el.cloneNode(true) as HTMLElement;
  c.removeAttribute('data-x');
  c.querySelectorAll('.wc-bar, .wc-knob, .wc-size, audio, video, iframe').forEach((x) => x.remove());
  c.classList.remove('sel', 'pulse', 'snap-before', 'snap-after');
  c.classList.add('ws-flying');
  c.inert = true;
  Object.assign(c.style, { left: '0', top: '0', width: `${el.offsetWidth}px`, visibility: 'visible' });
  document.body.append(c);
  return { c, r, k };
}

/** a thing that was removed: it shrinks to nothing where it was */
export function vanish(el: HTMLElement | null, sparks = true) {
  if (!el || calm()) return;
  const { c, r, k } = copyOf(el);
  const p = `translate(${r.left}px,${r.top}px) scale(${k})`;
  const m = `translate(${r.left + r.width / 2}px,${r.top + r.height / 2}px) scale(0) rotate(-6deg)`;
  gone(c.animate([{ transform: p }, { transform: m, opacity: 0.3 }], { duration: 210, easing: 'cubic-bezier(.5,0,.85,.4)', fill: 'both' }), c);
  if (sparks) window.setTimeout(() => burst(r.left + r.width / 2, r.top + r.height / 2, 30), 60);
}

/** a new card flies from where it was picked to its place (which may still scroll into view) */
export function fly(find: () => HTMLElement | null, from: { left: number; top: number; width: number; height: number }) {
  if (calm()) return;
  const t0 = performance.now();
  const look = () => {
    const el = find();
    const late = performance.now() - t0 > 500;
    if (!el) return late ? undefined : void requestAnimationFrame(look);
    el.style.visibility = 'hidden';
    const img = el.querySelector<HTMLImageElement>('.wc-pic img');
    if (!late && el.querySelector('.wc-pic') && !(img?.complete && img.naturalWidth)) return void requestAnimationFrame(look);
    const { c } = copyOf(el);
    const start = performance.now(), T = 430;
    const frame = () => {
      const to = find();
      const t = Math.min(1, (performance.now() - start) / T);
      if (!to || t >= 1) {
        c.remove();
        if (to) (to.style.visibility = ''), settle(to);
        return;
      }
      to.style.visibility = 'hidden';
      const r = to.getBoundingClientRect(), k = r.width / (to.offsetWidth || 1);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      const s0 = Math.max(0.25, Math.min(k, from.width / (to.offsetWidth || 1)));
      const x = from.left + (r.left - from.left) * e, y = from.top + (r.top - from.top) * e - Math.sin(Math.PI * t) * Math.min(46, Math.hypot(r.left - from.left, r.top - from.top) * 0.15);
      c.style.transform = `translate(${x}px,${y}px) scale(${s0 + (k - s0) * e}) rotate(${Math.sin(Math.PI * t) * -3}deg)`;
      c.style.opacity = String(Math.min(1, 0.35 + t * 3));
      requestAnimationFrame(frame);
    };
    frame();
  };
  look();
}

/** something new on the workspace: it grows out of its place */
export function appear(el: HTMLElement | null) {
  if (el && !calm()) el.animate([{ opacity: 0, scale: '0.82' }, { opacity: 1, scale: '1.025', offset: 0.65 }, { opacity: 1, scale: '1' }], { duration: 230, easing: 'ease-out' });
}

/** a card that was just put down gives a little */
export function settle(el: HTMLElement | null) {
  if (el && !calm()) el.animate([{ scale: '1.035' }, { scale: '0.985', offset: 0.45 }, { scale: '1' }], { duration: 260, easing: 'ease-out' });
}
