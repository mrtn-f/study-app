/*
 * Markdown → HTML for notes and cards (marked + KaTeX), with the MyStudy additions:
 *   ==highlight== / =={green}highlight==   <mark class="hl hl-green" style="--i:n">   (n = order, for the sweep delay)
 *   $inline$ / $$display$$                 KaTeX
 *   [[Note#Section]]                       <a class="wiki" data-wiki="Note#Section">
 *   ::: gallery m … :::                    a picture grid (lib/gallery.ts)
 *   ![Title](YouTube / Vimeo link)         alone on its line: a video (lib/video.ts); links to a moment in one: timestamps
 *   ![[id:ITEM|Title]]                     alone on its line: a document inside the text (lib/embed.ts)
 *   ```mermaid                             a diagram (lib/mermaidMd.ts, drawn by lib/mermaid.ts)
 *   headings get ids = slugify(text) with -2, -3 … for repeats (same as headingsOf in ids.ts, which card links use)
 * The HTML is sanitised (no scripts, event attributes or javascript: links) because imported decks come from anywhere.
 */
import { Marked, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import katex from 'katex';
import { slugify } from './ids';
import { highlightCode } from './highlight';
import { GALLERY_RE, galleryHtml, parseGallery } from './gallery';
import { LINEGEN, lineGenHtml } from './lineGen';
import { isMermaidLang, mermaidHtml } from './mermaidMd';
import { EMBED_LINE, embedHtml, nextEmbedLine, parseEmbed } from './embed';
import { nextVideoLine, parseVideo, timeLink, VIDEO_LINE, videoHtml, videoUrl } from './video';

let hlIndex = 0;
/** rendering for the rich text editor: math and page links become non-editable atoms that keep their source */
let editable = false;
let slugCount = new Map<string, number>();

const HL_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'orange', 'purple']);

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const highlight: TokenizerAndRendererExtension = {
  name: 'hl',
  level: 'inline',
  start: (src) => src.indexOf('=='),
  tokenizer(src) {
    const m = /^==(?:\{(\w+)\})?(?=\S)([\s\S]*?\S)==/.exec(src);
    if (!m) return undefined;
    return { type: 'hl', raw: m[0], color: m[1], tokens: this.lexer.inlineTokens(m[2]) };
  },
  renderer(t) {
    const color = HL_COLORS.has((t.color ?? '').toLowerCase()) ? t.color.toLowerCase() : 'yellow';
    return `<mark class="hl hl-${color}" style="--i:${hlIndex++}">${this.parser.parseInline(t.tokens ?? [])}</mark>`;
  },
};

const mathBlock: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start: (src) => src.indexOf('$$'),
  tokenizer(src) {
    const m = /^\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/.exec(src);
    if (!m) return undefined;
    return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
  },
  renderer: (t) =>
    editable
      ? `<div class="math-block math-atom" contenteditable="false" data-tex="${escapeHtml(t.text)}" data-display="1">${tex(t.text, true)}</div>`
      : `<div class="math-block">${tex(t.text, true)}</div>`,
};

const mathInline: TokenizerAndRendererExtension = {
  name: 'mathInline',
  level: 'inline',
  start: (src) => src.indexOf('$'),
  tokenizer(src) {
    const d = /^\$\$([\s\S]+?)\$\$/.exec(src);
    if (d) return { type: 'mathInline', raw: d[0], text: d[1].trim(), display: true };
    const m = /^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    if (!m) return undefined;
    return { type: 'mathInline', raw: m[0], text: m[1], display: false };
  },
  renderer: (t) =>
    editable
      ? `<span class="math-atom" contenteditable="false" data-tex="${escapeHtml(t.text)}" data-display="${t.display ? 1 : 0}">${tex(t.text, !!t.display)}</span>`
      : tex(t.text, !!t.display),
};

/** ::: gallery m … ::: (see lib/gallery.ts) */
const gallery: TokenizerAndRendererExtension = {
  name: 'gallery',
  level: 'block',
  start: (src) => src.match(/^:::[ \t]*gallery/m)?.index,
  tokenizer(src) {
    const m = GALLERY_RE.exec(src);
    if (!m) return undefined;
    return { type: 'gallery', raw: m[0], size: m[1], scroll: !!m[2], body: m[3] ?? '' };
  },
  renderer: (t) => galleryHtml(parseGallery(t.size, t.body, t.scroll), resolveImage, editable),
};

/** ![Title](YouTube / Vimeo link or an own clip) alone on its line (see lib/video.ts) */
const video: TokenizerAndRendererExtension = {
  name: 'video',
  level: 'block',
  start: nextVideoLine,
  tokenizer(src) {
    const m = VIDEO_LINE.exec(src);
    const v = m && parseVideo(m[2], m[3], m[1]);
    return m && v ? { type: 'video', raw: m[0], video: v } : undefined;
  },
  renderer: (t) => videoHtml(t.video, resolveImage, editable),
};

/** ![[id:ITEM|Title]] alone on its line: a document inside the text (see lib/embed.ts) */
const embed: TokenizerAndRendererExtension = {
  name: 'embed',
  level: 'block',
  start: nextEmbedLine,
  tokenizer(src) {
    const m = EMBED_LINE.exec(src);
    const e = m && parseEmbed(m[1]);
    return m && e ? { type: 'embed', raw: m[0], embed: e } : undefined;
  },
  renderer: (t) => embedHtml(t.embed, editable),
};

const wiki: TokenizerAndRendererExtension = {
  name: 'wiki',
  level: 'inline',
  start: (src) => src.indexOf('[['),
  tokenizer(src) {
    const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
    if (!m) return undefined;
    return { type: 'wiki', raw: m[0], target: m[1].trim() };
  },
  renderer(t) {
    const [target, alias] = String(t.target).split('|');
    const [note, section] = target.split('#');
    const label = alias ?? (note ? (section ? `${note} › ${section}` : note) : section);
    return `<a class="wiki" href="#" data-wiki="${escapeHtml(String(t.target))}"${editable ? ' contenteditable="false"' : ''}>${escapeHtml(label ?? target)}</a>`;
  },
};

/** [sound:src] (flashcards, lib/sounds.ts) → a play button; CardView plays it (lib/audio.ts) */
const SOUND_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z M15.5 9a4 4 0 0 1 0 6 M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const sound: TokenizerAndRendererExtension = {
  name: 'sound',
  level: 'inline',
  start: (src) => {
    const i = src.indexOf('[sound:');
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    const m = /^\[sound:([^\]\n]+)\]/.exec(src);
    if (!m) return undefined;
    return { type: 'sound', raw: m[0], src: m[1].trim() };
  },
  renderer: (t) =>
    editable
      ? escapeHtml(String(t.raw))
      : `<button type="button" class="snd" data-sound="${escapeHtml(String(t.src))}" aria-label="Play audio" title="Play audio">${SOUND_SVG}</button>`,
};

/** image sources: 'file:<id>' is a binary in files/ (Notes images) */
let resolveImage: (src: string) => string = (s) => s;
export const setImageResolver = (fn: (src: string) => string) => (resolveImage = fn);
export const imageSrc = (src: string) => resolveImage(src);

let mathAs: 'html' | 'mathml' = 'html';
/** formulas as MathML, which browsers draw without KaTeX's fonts and styles (exported web pages) */
export function withMathMl<T>(fn: () => T): T {
  mathAs = 'mathml';
  try {
    return fn();
  } finally {
    mathAs = 'html';
  }
}

function tex(src: string, display: boolean) {
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, output: mathAs, strict: 'ignore' });
  } catch {
    return `<code>${escapeHtml(src)}</code>`;
  }
}

const md = new Marked({
  gfm: true,
  breaks: false,
  extensions: [gallery, video, embed, mathBlock, mathInline, highlight, wiki, sound],
  renderer: {
    heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, { tokens, depth, text }: Tokens.Heading) {
      const base = slugify(text) || 'section';
      const n = (slugCount.get(base) ?? 0) + 1;
      slugCount.set(base, n);
      const id = n > 1 ? `${base}-${n}` : base;
      return `<h${depth} id="h-${id}" data-anchor="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    code({ text, lang }: Tokens.Code) {
      const l = (lang ?? '').trim().split(/\s+/)[0];
      // a line generator (```linegen): an input in the editor, nothing when the page is read
      if (l === LINEGEN) return editable ? lineGenHtml((lang ?? '').trim().split(/\s+/)[1], text) : '';
      if (isMermaidLang(l) && text.trim()) return `${mermaidHtml(text, editable)}\n`;
      const html = highlightCode(text, l) ?? escapeHtml(text);
      return `<pre${l ? ` data-lang="${escapeHtml(l)}"` : ''}><code class="hljs${l ? ` language-${escapeHtml(l)}` : ''}">${html}\n</code></pre>\n`;
    },
    image({ href, title, text }: Tokens.Image) {
      // a video in the middle of a line: a link to it
      const v = parseVideo(href, title ?? '', text);
      if (v) return v.kind === 'clip' ? escapeHtml(text || 'Video') : `<a href="${escapeHtml(videoUrl(v))}" target="_blank" rel="noreferrer">${escapeHtml(text || 'Video')}</a>`;
      // ![alt|320](src) = 320 px wide (as in Obsidian)
      const m = /^(.*?)\|(\d{2,4})$/.exec(text ?? '');
      const alt = m ? m[1] : (text ?? '');
      const safe = /^(https?:|data:image\/|file:|blob:|\/)/i.test(href) ? href : '';
      return `<img class="note-img" src="${escapeHtml(resolveImage(safe))}" data-src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}"${m ? ` width="${m[2]}"` : ''}${editable ? ' draggable="false"' : ''}>`;
    },
    link({ href, title, tokens }: Tokens.Link) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inner = (this as any).parser.parseInline(tokens);
      // a moment in a video of the page (its player jumps there, components/VideoLayer.tsx)
      const time = timeLink(href);
      const safe = time || /^(https?:|mailto:|#|\/)/i.test(href) ? href : '#';
      return `<a${time ? ' class="vid-time"' : ''} href="${escapeHtml(safe)}" target="_blank" rel="noreferrer"${title ? ` title="${escapeHtml(title)}"` : ''}>${inner}</a>`;
    },
  },
});

export function renderMarkdown(src: string, opts: { inline?: boolean; editable?: boolean } = {}): string {
  hlIndex = 0;
  slugCount = new Map();
  editable = !!opts.editable;
  try {
    const html = opts.inline ? (md.parseInline(src, { async: false }) as string) : (md.parse(src, { async: false }) as string);
    return sanitize(html);
  } finally {
    editable = false;
  }
}

export { tex as renderTex };

/** removes scripts, frames, event handlers and javascript: urls */
export function sanitize(html: string): string {
  if (typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,style,link,meta,form').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(a.name);
      else if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text)/i.test(a.value)) el.removeAttribute(a.name);
    }
  });
  return doc.body.innerHTML;
}

/** plain text of a card field (for lists, search, distractors) */
export function plainText(src: string): string {
  return src
    .replace(/\{\{([^}|/]+)[^}]*\}\}/g, '$1')
    .replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1')
    .replace(/\[\[([^\]|#]*)#?([^\]|]*)\|?([^\]]*)\]\]/g, (_, a, b, c) => c || b || a)
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
