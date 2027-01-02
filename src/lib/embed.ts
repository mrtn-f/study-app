/*
 * A document shown inside the text of another (pure; components/EmbedLayer.tsx draws it). Alone on its line:
 *   ![[id:ITEM#section|Title]]         a window to scroll in; `section` = a heading's slug, or p12 for a page of a PDF
 *   ![[id:ITEM|Title|520]]             the same, 520 px high
 *   ![[id:ITEM|Title|card]]            only a small card
 * The id keeps it working when the document is renamed or moved; ![[Title#Heading]] written by hand works as well. The HTML is
 * a block with the title as a link: that is all an export, a flashcard or an embedded document itself shows.
 */
import { headingsOf } from './ids';
import { linkText } from './links';

export interface Embed {
  /** id:ITEM#section, or Title#Heading */
  target: string;
  /** '' = none written */
  title: string;
  /** px, 'card', or none = the usual height */
  size?: number | 'card';
}

export const EMBED_H = 420;
/** pages and pictures without a chosen height are shown whole, but never higher than this */
export const EMBED_PAGE = 560;
export const EMBED_MIN = 160;
export const EMBED_MAX = 1400;
export const clampH = (h: number) => Math.round(Math.max(EMBED_MIN, Math.min(EMBED_MAX, h)));

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** what stands between ![[ and ]] */
export function parseEmbed(inner: string): Embed | null {
  const [target, ...rest] = inner.split('|').map((p) => p.trim());
  if (!target || target.startsWith('#')) return null;
  const last = rest[rest.length - 1] ?? '';
  const size = last === 'card' ? 'card' : /^\d{2,4}$/.test(last) ? clampH(Number(last)) : undefined;
  if (size) rest.pop();
  return { target, title: rest.join(' '), size };
}
/** how it reads: its title, or the name it was found by */
export const embedName = (e: Embed) => e.title || e.target.replace(/^id:[\w-]+/, '').split('#')[0].trim() || 'Document';

export const embedInner = (e: Embed) => `${e.target}${e.title ? `|${linkText(e.title)}` : ''}${e.size ? `|${e.size}` : ''}`;
export const embedMd = (e: Embed) => `![[${embedInner(e)}]]`;

/** an embedded document alone on its line */
export const EMBED_LINE = /^!\[\[([^\]\n]+)\]\][ \t]*(?:\n+|$)/;
/** where the next one starts (for the Markdown reader) */
export function nextEmbedLine(src: string): number | undefined {
  for (const m of src.matchAll(/^!\[\[/gm)) if (EMBED_LINE.test(src.slice(m.index))) return m.index;
  return undefined;
}

export const embedHtml = (e: Embed, editable = false) =>
  `<div class="emb-block ${e.size === 'card' ? 'card' : 'win'}" data-emb="${esc(embedInner(e))}"${e.size === 'card' ? '' : ` style="--h:${e.size ?? EMBED_H}px"`}${editable ? ' contenteditable="false"' : ''}><a class="wiki emb-face" href="#" data-wiki="${esc(e.target)}">${esc(embedName(e))}</a></div>`;

export const embedOfElement = (el: HTMLElement): Embed | null => parseEmbed(el.dataset.emb ?? '');

/** embedded documents as plain links: for texts that leave the app, search and previews in lists */
export const embedsAsLinks = (md: string) =>
  md.replace(/!\[\[([^\]\n]+)\]\]/g, (all, inner: string) => {
    const e = parseEmbed(inner);
    return e ? `[[${e.target}|${linkText(embedName(e))}]]` : all;
  });

/** the part of a note under one heading (with it), up to the next heading of the same or a higher level; '' when it isn't there */
export function sectionOf(md: string, section: string): string {
  const heads = headingsOf(md);
  const low = section.trim().toLowerCase();
  const n = heads.findIndex((h) => h.slug === section || h.text.trim().toLowerCase() === low);
  if (n < 0) return '';
  const end = heads.slice(n + 1).find((h) => h.level <= heads[n].level);
  return md.split('\n').slice(heads[n].line, end?.line).join('\n').trim();
}
