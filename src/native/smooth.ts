/*
 * iPad / iPhone app: what a tap changes glides instead of jumping. A folder that opens pushes the rows below it down, a
 * sidebar slides away and the page follows it, things that go fade out where they were, a new page rises in.
 *
 * One place for all of it, so no list or panel needs code of its own: a tap notes where everything on the screen is, and
 * after React has changed the page (same frame, before it is painted) whatever moved starts from its old place. Only
 * `transform` and `opacity` are animated, on top of an element's own (composite: add), so the page lays out once and a
 * new tap picks everything up from where it is. Pages that are written or read (notebook, PDF, text) are left alone inside.
 * Off with "reduce motion". Popovers and windows have their own entrance (mobile.css).
 */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** moved as a whole, never looked into: documents, things that animate themselves */
const WHOLE = 'svg, canvas, img, video, iframe, input, textarea, select, button, [contenteditable], .katex, .nb-scroll, .pdf-scroll, .ws-scroll, .cw-stage, .card-view, .cv-card, .tl-track, [data-own-motion]';
const EASE = 'cubic-bezier(0.22, 0.8, 0.24, 1)';
const MOVE = 300;
const MAX = 500;

type Box = { x: number; y: number; w: number; h: number };
type Seen = Map<HTMLElement, Box>;
const running = new Map<HTMLElement, Animation>();

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** what is on the screen, down to rows, cards and buttons */
export function look(root: HTMLElement, W = innerWidth, H = innerHeight): Seen {
  const out: Seen = new Map();
  const queue: HTMLElement[] = [root];
  for (let i = 0; i < queue.length && out.size < MAX; i++) {
    for (const c of Array.from(queue[i].children)) {
      if (!(c instanceof HTMLElement) || c.dataset.ghost) continue;
      const b = boxOf(c);
      if (b.w && b.h) {
        if (b.y > H || b.y + b.h < 0 || b.x > W || b.x + b.w < 0) continue;
        out.set(c, b);
      }
      // a small thing moves as one
      if (c.childElementCount && !c.matches(WHOLE) && (b.h > 64 || b.w > 320 || !b.h)) queue.push(c);
    }
  }
  return out;
}

export interface Changes {
  moved: { el: HTMLElement; dx: number; dy: number }[];
  added: HTMLElement[];
  gone: HTMLElement[];
}
/** what differs (`known`: it was there before, only not measured: off the screen or inside something small); a thing inside another one that moved, came or went is part of it */
export function compare(before: Seen, after: Seen, known: (el: HTMLElement) => boolean = () => false): Changes {
  const shift = new Map<HTMLElement, [number, number]>();
  const moved: Changes['moved'] = [];
  const added: HTMLElement[] = [];
  const fresh = new Set<HTMLElement>();
  // parents come before their children
  for (const [el, b] of after) {
    const up = el.parentElement;
    const [px, py] = (up && shift.get(up)) || [0, 0];
    const a = before.get(el);
    if (!a && !fresh.has(up!) && known(el)) {
      shift.set(el, [px, py]);
      continue;
    }
    if (!a) {
      if (!up || !fresh.has(up)) added.push(el);
      fresh.add(el);
      continue;
    }
    if (up && fresh.has(up)) {
      fresh.add(el);
      continue;
    }
    // what moves with its middle (a centred line) is taken there, the rest by its corner
    const dx = Math.abs(a.x - b.x) < 1 ? 0 : a.x - b.x, dy = Math.abs(a.y - b.y) < 1 ? 0 : a.y - b.y;
    shift.set(el, [dx, dy]);
    if (Math.abs(dx - px) >= 1 || Math.abs(dy - py) >= 1) moved.push({ el, dx: dx - px, dy: dy - py });
  }
  const lost = new Set<HTMLElement>();
  const gone: HTMLElement[] = [];
  for (const el of before.keys()) {
    if (el.isConnected) continue;
    if (!el.parentElement || !lost.has(el.parentElement)) gone.push(el);
    lost.add(el);
  }
  return { moved, added, gone };
}

function play(el: HTMLElement, frames: Keyframe[], ms: number, delay = 0, add = true) {
  if (!el.animate) return;
  const a = el.animate(frames, { duration: ms, delay, easing: EASE, fill: 'backwards', ...(add ? { composite: 'add' as const } : {}) });
  running.set(el, a);
  a.onfinish = a.oncancel = () => running.get(el) === a && running.delete(el);
}

/** a side panel: it slides out of the edge it sits at */
const side = (b: Box, W: number, H: number) => (b.h > H * 0.55 && b.w < W * 0.45 && b.w > 20 ? (b.x + b.w / 2 < W / 2 ? -1 : 1) : 0);

/** a copy of something that went, fading out where it was */
function ghost(el: HTMLElement, at: Box, parent: HTMLElement, W: number, H: number) {
  const g = el.cloneNode(true) as HTMLElement;
  for (const x of [g, ...Array.from(g.querySelectorAll<HTMLElement>('*'))]) {
    x.removeAttribute('id');
    for (const k of Object.keys(x.dataset ?? {})) if (k !== 'v') delete x.dataset[k];
  }
  g.dataset.ghost = '1';
  g.setAttribute('aria-hidden', 'true');
  g.inert = true;
  Object.assign(g.style, { position: 'absolute', left: '0', top: '0', width: `${at.w}px`, height: `${at.h}px`, margin: '0', pointerEvents: 'none', transition: 'none', animation: 'none', boxSizing: 'border-box' });
  parent.append(g);
  const r = g.getBoundingClientRect();
  g.style.left = `${at.x - r.left}px`;
  g.style.top = `${at.y - r.top}px`;
  const s = side(at, W, H);
  const a = g.animate(s ? [{ transform: 'none' }, { transform: `translateX(${s * (at.w + 20)}px)`, opacity: 0.3 }] : [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: s ? MOVE : 150, easing: EASE, fill: 'forwards' });
  a.onfinish = a.oncancel = () => g.remove();
}

function run(root: HTMLElement, before: Seen, parents: Map<HTMLElement, HTMLElement>, all: Set<Element>) {
  const W = innerWidth, H = innerHeight;
  // measured without what is still gliding from the last tap
  for (const a of [...running.values()]) a.cancel();
  running.clear();
  const { moved, added, gone } = compare(before, look(root), (el) => all.has(el));
  if (!moved.length && !added.length && !gone.length) return;
  // another page: it rises in as one
  const page = added.filter((el) => el.parentElement === root);
  if (page.length) {
    for (const el of page) play(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 240, 0, false);
    return;
  }
  gone.slice(0, 40).forEach((el) => {
    const parent = parents.get(el);
    if (parent?.isConnected) ghost(el, before.get(el)!, parent, W, H);
  });
  for (const { el, dx, dy } of moved) {
    // jumped further than the screen (a list scrolled to its top): no flight across everything
    if (Math.abs(dx) > W * 0.7 || Math.abs(dy) > H) continue;
    play(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], MOVE);
  }
  added.slice(0, 60).forEach((el, i) => {
    const s = side(boxOf(el), W, H);
    if (s) play(el, [{ transform: `translateX(${s * (el.offsetWidth + 20)}px)` }, { transform: 'translateX(0)' }], MOVE);
    else {
      const wait = Math.min(i * 16, 130);
      play(el, [{ transform: 'translateY(-10px)' }, { transform: 'translateY(0)' }], 260, wait);
      el.animate([{ opacity: 0 }, {}], { duration: 200, delay: wait, easing: 'ease-out', fill: 'backwards' });
    }
  });
}

export function installSmooth() {
  let waiting = false;
  window.addEventListener(
    'click',
    () => {
      const root = document.querySelector<HTMLElement>('.stage');
      if (waiting || !root || calm()) return;
      const before = look(root);
      const parents = new Map([...before.keys()].map((el) => [el, el.parentElement!]));
      const all = new Set(root.getElementsByTagName('*'));
      waiting = true;
      // React has changed the page by then, and nothing has been painted yet
      requestAnimationFrame(() => {
        waiting = false;
        run(root, before, parents, all);
      });
    },
    true,
  );
}
