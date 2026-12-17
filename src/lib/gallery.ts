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
 * of the line its caption. Pure (no DOM), shared by markdown.ts (render) and htmlToMarkdown.ts (the editor's DOM back
 * to Markdown).
 */

export type GallerySize = 's' | 'm' | 'l';
export const GALLERY_SIZES: { id: GallerySize; label: string }[] = [
  { id: 's', label: 'Small' },
  { id: 'm', label: 'Medium' },
  { id: 'l', label: 'Large' },
];
export interface GalleryPic {
  src: string;
  head: string;
  cap: string;
}
export interface Gallery {
  size: GallerySize;
  pics: GalleryPic[];
}

/** the whole block, from the opening ":::" line to the closing one */
export const GALLERY_RE = /^:::[ \t]*gallery(?:[ \t]+([sml]))?[ \t]*(?:\n([\s\S]*?))?\n:::[ \t]*(?:\n|$)/;
const LINE_RE = /^!\[((?:\\.|[^\]\\])*)\]\(([^)\s]*)\)[ \t]*(.*)$/;

const unescape = (s: string) => s.replace(/\\([\\\]])/g, '$1');
const escapeHead = (s: string) => s.replace(/[\\\]]/g, (c) => `\\${c}`);
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

export function parseGallery(size: string | undefined, body = ''): Gallery {
  const pics: GalleryPic[] = [];
  for (const line of body.split('\n')) {
    const m = LINE_RE.exec(line.trim());
    if (m) pics.push({ head: unescape(m[1]), src: m[2], cap: m[3].trim() });
  }
  return { size: size === 's' || size === 'l' ? size : 'm', pics };
}

export function galleryMarkdown(g: Gallery): string {
  const lines = g.pics.filter((p) => p.src).map((p) => `![${escapeHead(oneLine(p.head))}](${p.src})${p.cap.trim() ? ` ${oneLine(p.cap)}` : ''}`);
  return [`::: gallery ${g.size}`, ...lines, ':::'].join('\n');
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
  const img = `<div class="g-frame"><img class="g-pic" src="${esc(resolve(src))}" alt="${esc(p.head)}" loading="lazy" draggable="false"></div>`;
  if (!editable)
    return `<figure class="g-item">${p.head ? `<p class="g-head">${esc(p.head)}</p>` : ''}${img}${p.cap ? `<figcaption class="g-cap">${esc(p.cap)}</figcaption>` : ''}</figure>`;
  return (
    `<figure class="g-item" data-src="${esc(src)}" data-head="${esc(p.head)}" data-cap="${esc(p.cap)}">` +
    `<input class="g-head" value="${esc(p.head)}" placeholder="Header" aria-label="Picture header" spellcheck="false">` +
    img +
    `<textarea class="g-cap" rows="1" placeholder="Caption" aria-label="Picture caption">${esc(p.cap)}</textarea>` +
    `<button type="button" class="g-del" title="Remove this picture" aria-label="Remove this picture">×</button>` +
    `</figure>`
  );
}

export function galleryHtml(g: Gallery, resolve: (src: string) => string, editable: boolean): string {
  const pics = g.pics.map((p) => galleryItemHtml(p, resolve, editable)).join('');
  if (!editable) return `<div class="gallery g-${g.size}">${pics}</div>`;
  const sizes = GALLERY_SIZES.map((s) => `<button type="button" data-size="${s.id}" class="${s.id === g.size ? 'on' : ''}">${s.label}</button>`).join('');
  return (
    `<div class="gallery g-${g.size} g-edit" contenteditable="false" data-size="${g.size}">` +
    `<div class="g-bar"><span class="g-k">Gallery</span><span class="g-sizes" role="group" aria-label="Preview size">${sizes}</span>` +
    `<button type="button" class="g-remove" title="Remove the gallery">Remove</button></div>` +
    `<div class="g-grid">${pics}<button type="button" class="g-add" title="Add pictures (or drop them here)"><b>+</b><span>Add pictures</span></button></div>` +
    `</div>`
  );
}

/** an empty gallery for the "/gallery" block */
export const NEW_GALLERY: Gallery = { size: 'm', pics: [] };

/** the gallery of an editable block (the DOM the Text editor holds), from its data attributes */
export function galleryOfElement(el: Element): Gallery {
  const size = el.getAttribute('data-size');
  return {
    size: size === 's' || size === 'l' ? size : 'm',
    pics: Array.from(el.querySelectorAll('figure.g-item')).map((f) => ({
      src: f.getAttribute('data-src') ?? '',
      head: f.getAttribute('data-head') ?? '',
      cap: f.getAttribute('data-cap') ?? '',
    })),
  };
}
