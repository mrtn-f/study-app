/*
 * Slowly moving light, used in small places of design C (Ribbed Glass): the ring of the Review button (Home, Cards) and the
 * progress bar of a review; in design B with "Moving metal" on, the open page in the sidebar and the New button. A small WebGL shader; its four colours are the theme's --liq-1 … --liq-4. Without WebGL the
 * CSS gradient behind the canvas stays (styles/ribbed.css). It stands still with "reduce motion", and pauses while it
 * is out of sight or the window is hidden.
 */
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useStore } from '../store';
import { themeOf } from '../lib/themes';
import { BOLD_ACCENTS, BOLD_METAL } from '../lib/bold';

const FRAG = `precision highp float; uniform vec2 r; uniform float t,wide; uniform vec3 c1,c2,c3,c4;
float h(vec2 p){ p+=1.; p.y+=.55*sin(p.x*1.25+t*.21)+.22*sin(p.x*2.7-t*.17); p.x+=.5*sin(p.y*1.5-t*.13)+.2*sin(p.y*3.3+t*.19);
  return .62*sin(p.y*1.9+.6*sin(p.x*.9+t*.11))+.38*sin(p.x*1.4-p.y*1.1+t*.16); }
vec3 pal(float x){ x=clamp(x,0.,1.)*3.; return x<1.?mix(c1,c2,x):x<2.?mix(c2,c3,x-1.):mix(c3,c4,x-2.); }
void main(){ vec2 q=gl_FragCoord.xy/r; float asp=wide>0.?wide:r.x/r.y; vec2 p=vec2(q.x*asp,q.y)*vec2(.9,1.35);
  float e=.013; vec3 v=vec3(h(p-vec2(0.,e)),h(p),h(p+vec2(0.,e)));
  float g=smoothstep(-.42,.8,v.y); vec3 body=pal(.18+.62*(.5+.5*sin(p.x*.8+t*.09+1.))+.3*v.y);
  vec3 rim=exp(-abs(v+.12)*22.)+.55*exp(-abs(v-.42)*30.)+.3*exp(-abs(v+.55)*26.);
  gl_FragColor=vec4(mix(body,vec3(1.),.12)*(.62+.5*g)+rim*.75,1.); }`;
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

const rgb = (hex: string): [number, number, number] => {
  const m = /^#([0-9a-f]{6})/i.exec(hex.trim());
  const n = parseInt(m ? m[1] : '4f7fe8', 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** paints into `el` (and a blurred copy into `glow`) until the returned function is called */
function paint(el: HTMLCanvasElement, glow: HTMLCanvasElement | null, wide: number): () => void {
  const gl = el.getContext('webgl', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) return () => {};
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const pr = gl.createProgram()!;
  gl.attachShader(pr, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(pr, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return () => {};
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(pr, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const at = (k: string) => gl.getUniformLocation(pr, k);
  gl.viewport(0, 0, el.width, el.height);
  gl.uniform2f(at('r'), el.width, el.height);
  gl.uniform1f(at('wide'), wide);
  const css = getComputedStyle(el);
  for (const n of [1, 2, 3, 4]) gl.uniform3f(at(`c${n}`), ...rgb(css.getPropertyValue(`--liq-${n}`)));
  const T = at('t');
  const g2 = glow?.getContext('2d') ?? null;
  const draw = (s: number) => {
    gl.uniform1f(T, s);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (g2 && glow) g2.drawImage(el, 0, 0, glow.width, glow.height);
  };

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0;
  let last = 0;
  let seen = true;
  const loop = (ms: number) => {
    raf = requestAnimationFrame(loop);
    if (ms - last < 33) return; // 30 frames a second are plenty for something this slow
    last = ms;
    draw(6 + ms / 1000);
  };
  const run = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    if (seen && !still.matches) raf = requestAnimationFrame(loop);
  };
  const io = new IntersectionObserver((e) => {
    seen = e[e.length - 1].isIntersecting;
    run();
  });
  draw(6);
  io.observe(el);
  still.addEventListener('change', run);
  return () => {
    cancelAnimationFrame(raf);
    io.disconnect();
    still.removeEventListener('change', run);
    // the browser keeps only a few WebGL contexts alive: give this one back
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

export function Liquid({ width, height, wide = 0, glow = false, className = '' }: { width: number; height: number; wide?: number; glow?: boolean; className?: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const { data } = useStore();
  const theme = themeOf(data.settings).id;
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    // a fresh canvas per run: a canvas whose context was given back can't be painted again
    const make = (cls: string, w: number, h: number) => {
      const c = document.createElement('canvas');
      c.className = cls;
      c.width = w;
      c.height = h;
      el.append(c);
      return c;
    };
    const soft = glow ? make('liq-glow', 24, 8) : null;
    const main = make('liq', width * 2, height * 2);
    const stop = paint(main, soft, wide);
    return () => {
      stop();
      main.remove();
      soft?.remove();
    };
  }, [width, height, wide, glow, theme]);
  return <span ref={host} className={`liq-host ${className}`} aria-hidden="true" />;
}

/** a dark button with a thin ring of moving light. `still`: only the gradient, no canvas (previews) */
export function LiquidButton({ children, onClick, title, width, still, disabled }: { children: ReactNode; onClick: (e: MouseEvent<HTMLButtonElement>) => void; title?: string; width?: number; still?: boolean; disabled?: boolean }) {
  return (
    <button className="liq-btn" onClick={onClick} title={title} disabled={disabled} style={width ? { width } : undefined}>
      {still ? <span className="liq-host" aria-hidden="true" /> : <Liquid width={width ?? 124} height={42} glow />}
      <span className="liq-core">{children}</span>
    </button>
  );
}

/** the page's main button: the ring of light in design C and with design B's moving metal, else the theme's primary button */
export function MainButton({ children, onClick, title, disabled, width = 124, still }: { children: ReactNode; onClick: (e: MouseEvent<HTMLButtonElement>) => void; title?: string; disabled?: boolean; width?: number; still?: boolean }) {
  const { data } = useStore();
  const { design, ui } = data.settings;
  if (!disabled && (design === 'ribbed' || (design === 'bold' && ui[BOLD_METAL] === '1')))
    return (
      <LiquidButton key={`${ui[BOLD_ACCENTS] ?? ''}${width}`} width={width} onClick={onClick} title={title} still={still}>
        <span className="liq-in">{children}</span>
      </LiquidButton>
    );
  return (
    <button className="btn primary" disabled={disabled} onClick={onClick} title={title}>
      {children}
    </button>
  );
}
