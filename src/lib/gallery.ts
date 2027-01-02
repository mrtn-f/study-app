/*
 * Gallery blocks in notes and pages (the "/gallery" block): a grid of pictures with uniform previews, each with an
 * optional header and caption. In Markdown:
 *
 *   ::: gallery m
 *   ![Header](file:b_abc) Caption text
 *   ![](https://example.com/x.png)
 *   :::
 *
 * Size: s (small tiles), m (medium, default) or l (large). One picture per line: the alt text is its header, the rest
 * of the line its caption. A picture whose cutout was moved / zoomed (double-click in the editor) carries it as the
 * link title: ![Header](file:b_abc "crop:30,60,1.5") = focus at 30 % / 60 % of the picture, zoomed 1.5×; a frame past the
 * picture's edges is "crop:free,l,t,w,h" (in % of the picture). Pure (no DOM), shared by markdown.ts (render) and htmlToMarkdown.ts (the editor's DOM back
 * to Markdown).
 */

export type GallerySize = 's' | 'm' | 'l';
export const GALLERY_SIZES: { id: GallerySize; label: string }[] = [
  { id: 's', label: 'Small' },
  { id: 'm', label: 'Medium' },
  { id: 'l', label: 'Large' },
];
/**
 * The tile's cutout. Inside the picture: x / y = focus point in % of the picture (50 / 50 = centred), z = zoom (1 = the
 * whole tile filled). Past the picture's edges ("free", the cutout editor's toggle): the frame itself in % of the
 * picture (l / t may be negative, w / h over 100); the tile fills what lies outside the picture with a soft colour of the theme.
 */
export type GalleryCrop = { free?: false; x: number; y: number; z: number } | { free: true; l: number; t: number; w: number; h: number };
export interface GalleryPic {
  src: string;
  head: string;
  cap: string;
  crop?: GalleryCrop;
}
export const Z_MAX = 6;
/** how far the free frame may grow: this many times the biggest frame that fits in the picture */
export const FREE_MAX = 4;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
/** a tidy crop, or undefined when it is the default (centred, not zoomed) */
export function normCrop(c: GalleryCrop | undefined | null): GalleryCrop | undefined {
  if (!c) return undefined;
  if (c.free) {
    if (![c.l, c.t, c.w, c.h].every(Number.isFinite) || c.w <= 0 || c.h <= 0) return undefined;
    return { free: true, l: round(clamp(c.l, -1000, 1000), 2), t: round(clamp(c.t, -1000, 1000), 2), w: round(clamp(c.w, 0.5, 2000), 2), h: round(clamp(c.h, 0.5, 2000), 2) };
  }
  if (![c.x, c.y, c.z].every(Number.isFinite)) return undefined;
  const n = { x: round(clamp(c.x, 0, 100), 1), y: round(clamp(c.y, 0, 100), 1), z: round(clamp(c.z, 1, Z_MAX), 2) };
  return n.x === 50 && n.y === 50 && n.z === 1 ? undefined : n;
}
/** the cutout that shows the whole picture in a 4:3 tile (`ratio` = its height / width), nothing cut off */
export function wholeCrop(ratio: number): GalleryCrop | undefined {
  if (!(ratio > 0) || Math.abs(ratio - 0.75) < 0.01) return undefined;
  const [w, h] = ratio < 0.75 ? [100, 75 / ratio] : [(ratio / 0.75) * 100, 100];
  return normCrop({ free: true, l: (100 - w) / 2, t: (100 - h) / 2, w, h });
}
export const cropText = (c: GalleryCrop) => (c.free ? `free,${c.l},${c.t},${c.w},${c.h}` : `${c.x},${c.y},${c.z}`);
export function parseCrop(s: string | null | undefined): GalleryCrop | undefined {
  const n = '\\s*(-?[\\d.]+)\\s*';
  const f = new RegExp(`^\\s*free\\s*,${n},${n},${n},${n}$`).exec(s ?? '');
  if (f) return normCrop({ free: true, l: +f[1], t: +f[2], w: +f[3], h: +f[4] });
  const m = new RegExp(`^${n},${n},${n}$`).exec(s ?? '');
  return m ? normCrop({ x: +m[1], y: +m[2], z: +m[3] }) : undefined;
}
const pc = (v: number) => `${round(v, 3)}%`;
/**
 * The CSS for a cropped picture in its tile. Inside the picture (object-fit: cover): the focus point via
 * object-position, the zoom as a scale around that same point, so the visible part is exactly the cutout the crop
 * editor shows. Free: the picture placed and sized so the frame fills the tile (the tile's background shows around it).
 */
export const cropStyle = (c: GalleryCrop | undefined) =>
  !c
    ? ''
    : c.free
      ? `position:absolute;max-width:none;object-fit:fill;transform:none;left:${pc((-c.l / c.w) * 100)};top:${pc((-c.t / c.h) * 100)};width:${pc(10000 / c.w)};height:${pc(10000 / c.h)}`
      : `object-position:${c.x}% ${c.y}%;transform-origin:${c.x}% ${c.y}%;transform:scale(${c.z})`;
export interface Gallery {
  size: GallerySize;
  /** at most two rows high, scrolling inside ("::: gallery m scroll") */
  scroll?: boolean;
  pics: GalleryPic[];
}

/** the whole block, from the opening ":::" line to the closing one */
export const GALLERY_RE = /^:::[ \t]*gallery(?:[ \t]+([sml]))?(?:[ \t]+(scroll))?[ \t]*(?:\n([\s\S]*?))?\n:::[ \t]*(?:\n|$)/;
const LINE_RE = /^!\[((?:\\.|[^\]\\])*)\]\(([^)\s]*)(?:[ \t]+"crop:([^"]*)")?\)[ \t]*(.*)$/;

const unescape = (s: string) => s.replace(/\\([\\\]])/g, '$1');
const escapeHead = (s: string) => s.replace(/[\\\]]/g, (c) => `\\${c}`);
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

export function parseGallery(size: string | undefined, body = '', scroll = false): Gallery {
  const pics: GalleryPic[] = [];
  for (const line of body.split('\n')) {
    const m = LINE_RE.exec(line.trim());
    if (m) pics.push({ head: unescape(m[1]), src: m[2], cap: m[4].trim(), ...(parseCrop(m[3]) ? { crop: parseCrop(m[3]) } : {}) });
  }
  return { size: size === 's' || size === 'l' ? size : 'm', ...(scroll ? { scroll: true } : {}), pics };
}

/** the whole blocks of a text, for titles and previews */
const ALL_RE = /^:::[ \t]*gallery(?:[ \t]+[sml])?(?:[ \t]+scroll)?[ \t]*(?:\n([\s\S]*?))?\n:::[ \t]*$/gm;
/** what a gallery is called in a note without a title: its first header, else how many pictures it has ('' = empty) */
export const galleryName = (g: Gallery) =>
  g.pics.find((p) => p.head.trim())?.head.trim() ?? (g.pics.length ? `Gallery, ${g.pics.length} ${g.pics.length === 1 ? 'picture' : 'pictures'}` : '');
/** Markdown with each gallery replaced by a line of its own (`name` decides what it says) */
export const galleriesAs = (md: string, name: (g: Gallery) => string) => md.replace(ALL_RE, (_, body: string | undefined) => name(parseGallery('m', body)));
/** its headers and captions as plain text, for previews */
export const galleryWords = (g: Gallery) => g.pics.flatMap((p) => [p.head, p.cap]).filter((t) => t.trim()).join(' ');

export function galleryMarkdown(g: Gallery): string {
  const lines = g.pics.filter((p) => p.src).map((p) => `![${escapeHead(oneLine(p.head))}](${p.src}${normCrop(p.crop) ? ` "crop:${cropText(normCrop(p.crop)!)}"` : ''})${p.cap.trim() ? ` ${oneLine(p.cap)}` : ''}`);
  return [`::: gallery ${g.size}${g.scroll ? ' scroll' : ''}`, ...lines, ':::'].join('\n');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const safeSrc = (s: string) => (/^(https?:|data:image\/|file:|blob:|\/)/i.test(s) ? s : '');

/**
 * HTML of a gallery. Editable (the Text editor): a non-editable block with its own fields (header, caption), size
 * buttons, a remove button per picture and an "Add pictures" tile; the data lives in data attributes, which is what
 * htmlToMarkdown reads back.
 */
export function galleryItemHtml(p: GalleryPic, resolve: (src: string) => string, editable: boolean): string {
  const src = safeSrc(p.src);
  const crop = normCrop(p.crop);
  const img = `<div class="g-frame${crop?.free ? ' g-free' : ''}"><img class="g-pic" src="${esc(resolve(src))}" data-src="${esc(src)}" alt="${esc(p.head)}" loading="lazy" draggable="false"${crop ? ` style="${cropStyle(crop)}"` : ''}></div>`;
  if (!editable)
    return `<figure class="g-item"${crop ? ` data-crop="${cropText(crop)}"` : ''}>${p.head ? `<p class="g-head">${esc(p.head)}</p>` : ''}${img}${p.cap ? `<figcaption class="g-cap">${esc(p.cap)}</figcaption>` : ''}</figure>`;
  return (
    `<figure class="g-item" data-src="${esc(src)}" data-head="${esc(p.head)}" data-cap="${esc(p.cap)}"${crop ? ` data-crop="${cropText(crop)}"` : ''}>` +
    `<input class="g-head" value="${esc(p.head)}" placeholder="Header" aria-label="Picture header" spellcheck="false">` +
    img +
    `<textarea class="g-cap" rows="1" placeholder="Caption" aria-label="Picture caption">${esc(p.cap)}</textarea>` +
    `<button type="button" class="g-del" title="Remove this picture" aria-label="Remove this picture">×</button>` +
    `</figure>`
  );
}

export function galleryHtml(g: Gallery, resolve: (src: string) => string, editable: boolean): string {
  const pics = g.pics.map((p) => galleryItemHtml(p, resolve, editable)).join('');
  const sc = g.scroll ? ' g-scroll' : '';
  if (!editable) return `<div class="gallery g-${g.size}${sc}">${pics}</div>`;
  const sizes = GALLERY_SIZES.map((s) => `<button type="button" data-size="${s.id}" class="${s.id === g.size ? 'on' : ''}">${s.label}</button>`).join('');
  return (
    `<div class="gallery g-${g.size}${sc} g-edit" contenteditable="false" data-size="${g.size}"${g.scroll ? ' data-scroll="1"' : ''}>` +
    `<div class="g-bar"><span class="g-k">Gallery</span>` +
    `<button type="button" class="g-scroll-t${g.scroll ? ' on' : ''}" role="switch" aria-checked="${g.scroll ? 'true' : 'false'}" title="Two rows high, scroll inside for the rest"><span class="g-sw" aria-hidden="true"></span>Scroll</button>` +
    `<span class="g-sizes" role="group" aria-label="Preview size">${sizes}</span>` +
    `<button type="button" class="g-remove" title="Remove the gallery">Remove</button></div>` +
    `<div class="g-grid">${pics}<button type="button" class="g-add" title="Add pictures (or drop them here)"><b>+</b><span>Add pictures</span></button></div>` +
    `</div>`
  );
}

/**
 * For paper: every picture whole (its cutout doesn't count), one below the other, its header and caption below it.
 * `height` = how high a picture may be (CSS length), so that it and its words stay on one page.
 */
export function wholeGalleryHtml(g: Gallery, resolve: (src: string) => string, height: (p: GalleryPic) => string): string {
  const pics = g.pics
    .filter((p) => safeSrc(p.src))
    .map(
      (p) =>
        `<figure><img src="${esc(resolve(p.src))}" alt="${esc(p.head)}" style="max-height:${height(p)}">` +
        (p.head || p.cap ? `<figcaption>${p.head ? `<b>${esc(p.head)}</b>` : ''}${p.cap ? `<span>${esc(p.cap)}</span>` : ''}</figcaption>` : '') +
        `</figure>`,
    );
  return `<div class="g-whole">${pics.join('')}</div>`;
}

const PAPER = { A4: [210, 297], A5: [148, 210], Letter: [216, 279] } as const;
/**
 * How high a picture may be on this paper (mm): the page without its margins and the lines its header and caption
 * take (estimated from their length), at least a third of the page. `zoom` = the text size the page is printed in.
 */
export function wholeHeight(p: Pick<GalleryPic, 'head' | 'cap'>, paper: keyof typeof PAPER = 'A4', landscape = false, zoom = 1): number {
  const [w, h] = landscape ? [PAPER[paper][1], PAPER[paper][0]] : PAPER[paper];
  const perLine = Math.max(20, (w - 50) / (2.1 * zoom));
  const rows = (t: string) => Math.ceil(t.length / perLine);
  const page = h - 34;
  const words = (rows(p.head) + rows(p.cap)) * 6 * zoom + 8;
  return Math.round(Math.max(page / 3, page - words) / zoom);
}

/** an empty gallery for the "/gallery" block */
export const NEW_GALLERY: Gallery = { size: 'm', pics: [] };

/**
 * The gallery of an editable block (the DOM the Text editor holds), from its data attributes. A read-only gallery
 * (copied from read mode, Share → Copy, or cleaned up by the editor's copy) has none: then the size comes from its
 * class, header / caption from their elements and the picture from its <img> (`data-src` = the file it was stored as
 * when pasted, else its src).
 */
export function galleryOfElement(el: Element): Gallery {
  const cls = /\bg-([sml])\b/.exec(el.getAttribute('class') ?? '')?.[1];
  const size = el.getAttribute('data-size') ?? cls;
  const text = (f: Element, sel: string) => {
    const n = f.querySelector(sel);
    return n ? ((n as HTMLInputElement).value ?? n.textContent ?? '').trim() : '';
  };
  return {
    size: size === 's' || size === 'l' ? size : 'm',
    ...(el.getAttribute('data-scroll') || (!el.hasAttribute('data-size') && el.classList.contains('g-scroll')) ? { scroll: true } : {}),
    pics: Array.from(el.querySelectorAll('figure.g-item')).map((f) => {
      const img = f.querySelector('img');
      return {
        src: f.getAttribute('data-src') ?? img?.getAttribute('data-src') ?? img?.getAttribute('src') ?? '',
        head: f.getAttribute('data-head') ?? text(f, '.g-head'),
        cap: f.getAttribute('data-cap') ?? text(f, '.g-cap'),
        ...(parseCrop(f.getAttribute('data-crop')) ? { crop: parseCrop(f.getAttribute('data-crop')) } : {}),
      };
    }),
  };
}
