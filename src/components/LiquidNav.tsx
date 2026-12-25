/*
 * The navigator's "open on hover" mode: the slim bar itself stretches out into the full navigator like a liquid.
 *
 * - Opening starts the moment the pointer touches the bar and reverses the moment it leaves, so sweeping across the bar
 *   only makes it swell a little and fall back. The width follows a well-damped spring (no wobble).
 * - While it grows or shrinks the middle of the edge leads a little (a smooth bow that relaxes, never oscillates).
 * - A pointer crossing the right edge breaks the surface only where it touches: a small dent at the contact point
 *   that heals quickly, plus a soft ripple ring running a short way up and down from it and fading out. Ripples are
 *   computed from time (not a spring chain), so the rest of the edge stays perfectly still.
 * - The bar's own width follows the liquid, so the content to its right is pushed aside (not covered).
 * - The wrapper draws the background and is shaped with `clip-path: path()` every frame (clip also limits hit-testing,
 *   so the hidden part of the panel can't be clicked); the panel inside is transparent and fades in with `--p`.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useOpenOnReveal } from '../lib/reveal';

const SLIM = 17;
const FULL = 248;
const ROOM = 64; // extra width so bulges are not cut off
const N = 140; // edge points (fine enough for a ~40 px ripple)
const R = 20; // corner radius when open (9 when slim)

/* ripple shape (px, seconds) */
const DENT_W = 11; // half-width of the dent at the contact point
const DENT_T = 0.16; // dent heals in ~this long
const RING_SPEED = 150; // how fast the ring travels away from the contact point
const RING_W = 16; // width of the ring
const RING_T = 0.42; // ring fades in ~this long
const REACH = 70; // ripples die out within ~this distance
const LIFE = 1.4;

interface Ripple {
  y: number;
  t0: number;
  amp: number;
}

export function LiquidNav({ children, hold }: { children: ReactNode; hold: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const liquid = useRef<HTMLDivElement>(null);
  const s = useRef({
    w: SLIM,
    v: 0,
    target: SLIM,
    d: new Float32Array(N),
    bow: 0,
    ripples: [] as Ripple[],
    h: 600,
    raf: 0,
    px: -1,
    py: -1,
    leaveTimer: 0,
  });
  const holdRef = useRef(hold);
  holdRef.current = hold;

  const draw = () => {
    const st = s.current;
    const el = liquid.current;
    if (!el) return;
    const { w, d, h } = st;
    const p = Math.max(0, Math.min(1, (w - SLIM) / (FULL - SLIM)));
    // the bar takes up its real width in the layout, so the page beside it moves aside instead of being covered
    if (host.current) host.current.style.width = `${Math.round(Math.max(SLIM, Math.min(FULL, w)))}px`;
    const r = 9 + (R - 9) * p;
    const xs = (i: number) => Math.max(r, w + d[i]);
    const y = (i: number) => r + ((h - 2 * r) * i) / (N - 1);
    let path = `M ${r} 0 L ${xs(0) - r} 0 Q ${xs(0)} 0 ${xs(0)} ${r}`;
    // smooth curve through the edge points (midpoint quadratic smoothing)
    for (let i = 1; i < N; i++) {
      const mx = (xs(i - 1) + xs(i)) / 2;
      const my = (y(i - 1) + y(i)) / 2;
      path += ` Q ${xs(i - 1).toFixed(2)} ${y(i - 1).toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
    }
    path += ` L ${xs(N - 1)} ${h - r} Q ${xs(N - 1)} ${h} ${xs(N - 1) - r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
    el.style.clipPath = `path('${path}')`;
    el.style.setProperty('--p', p.toFixed(3));
    const closed = st.target === SLIM && w < SLIM + 12;
    el.classList.toggle('closed', closed);
    if (closed) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  };

  const step = () => {
    const st = s.current;
    const { d } = st;
    const now = performance.now() / 1000;
    // width: a well-damped spring (settles without overshoot)
    const prevW = st.w;
    st.v += (st.target - st.w) * 0.075;
    st.v *= 0.66;
    st.w += st.v;
    const grow = st.w - prevW;
    // the middle leads while the bar grows or shrinks, then relaxes back to straight
    st.bow += (grow * 0.45 - st.bow) * 0.2;
    st.ripples = st.ripples.filter((r) => now - r.t0 < LIFE);
    const dy = (st.h - 2 * R) / (N - 1);
    for (let i = 0; i < N; i++) {
      let v = st.bow * Math.sin((Math.PI * (i + 0.5)) / N);
      const y = R + i * dy;
      for (const r of st.ripples) {
        const t = now - r.t0;
        const dist = Math.abs(y - r.y);
        if (dist > REACH * 1.6) continue;
        const reach = Math.exp(-dist / REACH);
        // the dent where the pointer broke through
        const dent = Math.exp(-(dist * dist) / (2 * DENT_W * DENT_W)) * Math.exp(-t / DENT_T);
        // a ring travelling outwards: a smooth crest followed by a gentle trough
        const x = dist - RING_SPEED * t;
        const ring = Math.exp(-(x * x) / (2 * RING_W * RING_W)) * Math.cos((x / RING_W) * 1.4) * Math.exp(-t / RING_T) * Math.min(1, t / 0.05);
        v += r.amp * reach * (dent - 0.45 * ring);
      }
      d[i] = v;
    }
    const busy = Math.abs(st.target - st.w) > 0.3 || Math.abs(st.v) > 0.05 || Math.abs(st.bow) > 0.05 || st.ripples.length > 0;
    if (!busy) d.fill(0);
    draw();
    st.raf = busy ? requestAnimationFrame(step) : 0;
  };
  const kick = () => {
    if (!s.current.raf) s.current.raf = requestAnimationFrame(step);
  };

  const open = () => {
    window.clearTimeout(s.current.leaveTimer);
    s.current.target = FULL;
    kick();
  };
  const close = () => {
    window.clearTimeout(s.current.leaveTimer);
    // a tiny grace so a pointer slipping over the gap between bar and edge doesn't flicker it
    s.current.leaveTimer = window.setTimeout(() => {
      if (holdRef.current) return;
      s.current.target = SLIM;
      kick();
    }, 60);
  };

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      s.current.h = el.clientHeight;
      draw();
    });
    ro.observe(el);
    s.current.h = el.clientHeight;
    draw();
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useOpenOnReveal(host, open, close);

  // closing waits while something inside holds it open (renaming); once released, close if the pointer is gone
  useEffect(() => {
    if (!hold && host.current && !host.current.matches(':hover')) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

  // a pointer crossing the right edge breaks the surface there: a local dent + a short ripple
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const st = s.current;
      const el = host.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const { px } = st;
      st.px = e.clientX;
      st.py = e.clientY;
      if (px < 0 || e.clientY < box.top || e.clientY > box.bottom) return;
      const yRel = e.clientY - box.top;
      const i = Math.round((yRel / Math.max(1, st.h)) * (N - 1));
      const edge = box.left + st.w + st.d[Math.max(0, Math.min(N - 1, i))];
      const was = px - edge;
      const is = e.clientX - edge;
      if (was * is > 0) return; // did not cross the edge
      const dx = e.clientX - px;
      // push the edge the way the pointer moves: inward when entering from the right, outward when leaving
      const amp = Math.max(-9, Math.min(9, dx * 0.45));
      if (Math.abs(amp) < 0.6) return;
      // a second crossing close by refreshes the ripple instead of stacking a new one on top
      const now = performance.now() / 1000;
      const near = st.ripples.find((r) => Math.abs(r.y - yRel) < DENT_W * 2 && now - r.t0 < 0.12);
      if (near) near.amp = amp;
      else st.ripples.push({ y: yRel, t0: now, amp });
      if (st.ripples.length > 6) st.ripples.shift();
      kick();
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      cancelAnimationFrame(s.current.raf);
      window.clearTimeout(s.current.leaveTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="nav-hover" ref={host} onPointerEnter={open} onPointerLeave={close} onFocus={open}>
      <div className="nav-liquid closed" ref={liquid} style={{ width: FULL + ROOM }}>
        <span className="nav-liquid-chev" aria-hidden="true">
          <Icon name="chevronRight" size={12} stroke={2.4} />
        </span>
        <div className="nav-liquid-panel" style={{ width: FULL }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export const LIQUID_NAV_SLIM = SLIM;
