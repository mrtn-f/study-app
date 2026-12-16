/*
 * The navigator's "open on hover" mode: the slim bar itself stretches out into the full navigator like a liquid.
 *
 * - Opening starts the moment the pointer touches the bar and reverses the moment it leaves, so sweeping across the bar
 *   only makes it swell a little and fall back.
 * - The right edge is a damped 1-D string (N points): while the bar grows its middle leads (a soft bulge), and a pointer
 *   crossing the edge pushes it like a finger pressing into a water surface, sending a wave up and down.
 * - The wrapper draws the background and is shaped with `clip-path: path()` every frame (clip also limits hit-testing,
 *   so the hidden part of the panel can't be clicked); the panel inside is transparent and fades in with `--p`.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

const SLIM = 17;
const FULL = 248;
const ROOM = 64; // extra width so bulges and overshoot are not cut off
const N = 56;
const R = 20; // corner radius when open (9 when slim)

export function LiquidNav({ children, hold }: { children: ReactNode; hold: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const liquid = useRef<HTMLDivElement>(null);
  const s = useRef({
    w: SLIM,
    v: 0,
    target: SLIM,
    d: new Float32Array(N),
    vel: new Float32Array(N),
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
    const { d, vel } = st;
    // width: a slightly under-damped spring → a small overshoot, like a liquid settling
    const prevW = st.w;
    st.v += (st.target - st.w) * 0.085;
    st.v *= 0.76;
    st.w += st.v;
    const grow = st.w - prevW;
    // edge string: neighbours pull together, a weak spring pulls back to straight, damping calms it
    for (let i = 0; i < N; i++) {
      const l = i > 0 ? d[i - 1] : 0;
      const rr = i < N - 1 ? d[i + 1] : 0;
      // the middle leads while the bar grows or shrinks
      const lead = grow * 0.42 * Math.sin((Math.PI * (i + 0.5)) / N);
      vel[i] += (l + rr - 2 * d[i]) * 0.3 - d[i] * 0.03 + lead * 0.25;
      vel[i] *= 0.93;
    }
    let busy = Math.abs(st.target - st.w) > 0.3 || Math.abs(st.v) > 0.05;
    for (let i = 0; i < N; i++) {
      d[i] += vel[i];
      if (Math.abs(d[i]) > 0.05 || Math.abs(vel[i]) > 0.05) busy = true;
    }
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

  // closing waits while something inside holds it open (renaming); once released, close if the pointer is gone
  useEffect(() => {
    if (!hold && host.current && !host.current.matches(':hover')) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

  // a pointer crossing the right edge presses into it and sends a wave along the edge
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const st = s.current;
      const el = host.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const { px, py } = st;
      st.px = e.clientX;
      st.py = e.clientY;
      if (px < 0 || e.clientY < box.top || e.clientY > box.bottom) return;
      const yRel = e.clientY - box.top;
      const i = Math.round((yRel / Math.max(1, st.h)) * (N - 1));
      const edge = box.left + st.w + st.d[Math.max(0, Math.min(N - 1, i))];
      const was = px - edge;
      const now = e.clientX - edge;
      if (was * now > 0) return; // did not cross the edge
      const dx = e.clientX - px;
      const dy = e.clientY - py;
      const speed = Math.max(-26, Math.min(26, dx)) * 0.55 + Math.sign(dx) * Math.min(6, Math.abs(dy) * 0.1);
      // push the edge the way the pointer moves: inward when entering from the right, outward when leaving
      for (let k = -6; k <= 6; k++) {
        const j = i + k;
        if (j < 0 || j >= N) continue;
        st.vel[j] += speed * Math.exp(-(k * k) / 8);
      }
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
