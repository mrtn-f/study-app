/*
 * Draws Mermaid diagrams. The library (one chunk per kind of diagram) loads when the first diagram is shown.
 *
 * <mermaid-diagram data-mmd> draws into its shadow root: the page around it (editor undo, saving, comments) only ever
 * sees the element with its source. Colours are CSS variables (`--mermaid-*`, styles/mermaid.css), so a theme switch
 * needs no redraw. With `live` (the editing window) the last good drawing stays while the source has a mistake.
 */
import { diagramSource } from './mermaidMd';

export interface Drawing {
  svg: string;
  width: number;
  height: number;
}

/** calm colours for branches, sections and slices (kinds of diagram that need many), readable with dark text everywhere */
const PASTELS = ['#c9bdf5', '#a9d3f2', '#b5e0c3', '#f7d59c', '#f4b9c8', '#a8dcdc', '#dcc3ea', '#d5dfa2', '#f3c3a5', '#b8c5ee', '#e6d3b8', '#c3d9cf'];
const INK = '#1d1d22';
const palette = (): Record<string, unknown> => {
  const v: Record<string, unknown> = { xyChart: { plotColorPalette: PASTELS.join(',') } };
  PASTELS.forEach((c, i) => {
    v[`cScale${i}`] = c;
    v[`cScalePeer${i}`] = c;
    v[`cScaleLabel${i}`] = INK;
    if (i < 8) {
      v[`git${i}`] = c;
      v[`gitBranchLabel${i}`] = INK;
    }
  });
  return v;
};

let lib: Promise<typeof import('mermaid')> | null = null;
const load = () =>
  (lib ??= import('mermaid').then(
    (m) => {
      // strict: no HTML, scripts or click handlers from a diagram (imported decks come from anywhere)
      m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: palette() });
      return m;
    },
    (e) => {
      lib = null; // offline for a moment: tried again with the next diagram
      throw e;
    },
  ));

const MAX = 200;
const done = new Map<string, Drawing>();
const running = new Map<string, Promise<Drawing>>();
let count = 0;

/** the drawing of a source; rejects with a readable message when it has a mistake */
export function drawDiagram(src: string): Promise<Drawing> {
  const have = done.get(src);
  if (have) return Promise.resolve(have);
  const busy = running.get(src);
  if (busy) return busy;
  const p = load()
    .then((m) => m.render(`mmd-${++count}`, src))
    .then(({ svg, width, height }) => {
      const d = { svg, width, height };
      if (done.size >= MAX) done.delete(done.keys().next().value!);
      done.set(src, d);
      return d;
    })
    .finally(() => running.delete(src));
  running.set(src, p);
  return p;
}

/** a text without the diagrams that have a mistake (nobody looked at them yet) */
export async function workingDiagrams(md: string): Promise<string> {
  let out = md;
  for (const m of md.matchAll(/^```mermaid[^\n]*\n([\s\S]*?)\n```[ \t]*(?:\n|$)/gm))
    try {
      await drawDiagram(m[1]);
    } catch {
      out = out.replace(m[0], () => '');
    }
  return out;
}

/** colours on white paper, for everything that leaves the app */
const PAPER: Record<string, string> = {
  background: '#ffffff', primaryColor: '#eef1fb', mainBkg: '#eef1fb', primaryBorderColor: '#5b6fb5', nodeBorder: '#5b6fb5',
  primaryTextColor: '#17171b', nodeTextColor: '#17171b', textColor: '#17171b', titleColor: '#17171b', lineColor: '#5c5c66', arrowheadColor: '#5c5c66',
  edgeLabelBackground: '#ffffff', clusterBkg: '#f6f6f8', clusterBorder: '#c9c9d1', noteBkgColor: '#fff6d6', noteBorderColor: '#d9c27a', noteTextColor: '#17171b',
  pieSectionTextColor: INK, pieStrokeColor: '#ffffff', pieOuterStrokeColor: 'transparent', ...Object.fromEntries(PASTELS.map((c, i) => [`pie${i + 1}`, c])),
};

/** the drawing as an SVG that stands on its own (print, web page) */
const paperSvg = (d: Drawing) => {
  const vars = Object.entries(PAPER)
    .map(([k, v]) => `--mermaid-${k}:${v}`)
    .join(';');
  return d.svg.replace(/^<svg\b([^>]*?)\sstyle="/, `<svg$1 style="${vars};`);
};

async function pngUrl(d: Drawing): Promise<string> {
  const svg = paperSvg(d).replace(/^<svg\b([^>]*?)\swidth="100%"/, `<svg$1 width="${d.width}" height="${d.height}"`);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const k = Math.min(2, 4000 / Math.max(d.width, d.height));
  const c = document.createElement('canvas');
  c.width = Math.ceil(d.width * k);
  c.height = Math.ceil(d.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

/**
 * Diagrams in a copy of a page → drawings that show without this app: `svg` for print and web pages, `png` for the
 * clipboard and mail. One with a mistake becomes its source as a code block.
 */
export async function inlineDiagrams(root: ParentNode, as: 'svg' | 'png' = 'svg'): Promise<void> {
  await Promise.all(
    Array.from(root.querySelectorAll('mermaid-diagram')).map(async (el) => {
      const src = diagramSource(el);
      const doc = el.ownerDocument;
      try {
        const d = await drawDiagram(src);
        const fig = doc.createElement('div');
        fig.setAttribute('style', 'margin:14px 0;break-inside:avoid');
        if (as === 'svg') fig.innerHTML = paperSvg(d);
        else {
          const img = doc.createElement('img');
          img.src = await pngUrl(d);
          img.alt = 'Diagram';
          img.width = Math.round(d.width);
          fig.append(img);
        }
        el.replaceWith(fig);
      } catch {
        const pre = doc.createElement('pre');
        pre.append(Object.assign(doc.createElement('code'), { textContent: src }));
        el.replaceWith(pre);
      }
    }),
  );
}

/** the same for a piece of HTML */
export async function htmlWithDiagrams(html: string, as: 'svg' | 'png' = 'svg'): Promise<string> {
  if (!html.includes('<mermaid-diagram')) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  await inlineDiagrams(doc.body, as);
  return doc.body.innerHTML;
}

const STYLE = `
:host { display: block; }
.d { overflow-x: auto; overscroll-behavior-x: contain; }
.d > svg { display: block; margin: 0 auto; height: auto; }
${PASTELS.map((c, i) => `--mermaid-pie${i + 1}: ${c};`).join(' ').replace(/^/, ':host { ')} }
/* fixed greys of the library that would vanish on a dark page, and its loud underlines */
.mermaid-timeline .lineWrapper line { stroke: var(--mermaid-lineColor); }
.mermaid-timeline .lineWrapper .arrowhead { fill: var(--mermaid-lineColor); }
[class*='node-line-'] { display: none; }
.e { padding: 10px 12px; border-radius: 10px; background: var(--code-bg); color: var(--muted); font: 12.5px/1.45 var(--mono, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
.e b { display: block; margin-bottom: 4px; color: var(--text); font-family: var(--font, inherit); font-weight: 600; }
.d + .e { margin-top: 10px; }
`;

function define() {
  class MermaidDiagram extends HTMLElement {
    static observedAttributes = ['data-mmd'];
    private box: ShadowRoot;
    private turn = 0;
    private wait = 0;
    constructor() {
      super();
      this.box = this.attachShadow({ mode: 'open' });
      this.box.innerHTML = `<style>${STYLE}</style>`;
    }
    connectedCallback() {
      this.draw();
    }
    disconnectedCallback() {
      this.turn++;
      window.clearTimeout(this.wait);
    }
    attributeChangedCallback() {
      if (!this.isConnected) return;
      window.clearTimeout(this.wait);
      if (this.hasAttribute('live')) this.wait = window.setTimeout(() => this.draw(), 180);
      else this.draw();
    }
    private piece(cls: string, make: boolean) {
      let el = this.box.querySelector<HTMLElement>(`.${cls}`);
      if (!el && make) {
        el = document.createElement('div');
        el.className = cls;
        this.box.append(el);
      }
      return el;
    }
    private show(d: Drawing) {
      this.piece('e', false)?.remove();
      const box = this.piece('d', true)!;
      box.innerHTML = d.svg;
      const svg = box.querySelector('svg');
      // a wide diagram gets smaller with the window, but stays readable: from half its size on it scrolls sideways
      if (svg) svg.style.minWidth = `${Math.round(d.width * 0.5)}px`;
    }
    private fail(message: string, src: string) {
      const live = this.hasAttribute('live');
      if (!live) this.piece('d', false)?.remove();
      const box = this.piece('e', true)!;
      box.replaceChildren(Object.assign(document.createElement('b'), { textContent: live ? 'Not a diagram yet' : "This diagram can't be drawn" }), message + (live ? '' : `\n\n${src}`));
    }
    private draw() {
      const turn = ++this.turn;
      const src = diagramSource(this);
      if (!src.trim()) return void (this.piece('d', false)?.remove(), this.piece('e', false)?.remove());
      const have = done.get(src);
      if (have) return this.show(have);
      drawDiagram(src).then(
        (d) => turn === this.turn && this.show(d),
        (e) => turn === this.turn && this.fail(e instanceof Error ? e.message : String(e), src),
      );
    }
  }
  customElements.define('mermaid-diagram', MermaidDiagram);
}
if (typeof customElements !== 'undefined' && !customElements.get('mermaid-diagram')) define();

