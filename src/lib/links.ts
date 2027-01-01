/*
 * Links in the text of notes and pages. Pure.
 *   [Text](https://…)                a web address (or mailto:)
 *   [[id:ITEM#section|Text]]         a page, note or file of the app, found by its id, so it can be renamed on either side
 *   [[#section|Text]]                a section of the same page
 *   [[Title#Section]]                written by hand (or by Claude): found by its title
 * `section` = a heading's slug, or p12 for a page of a PDF. The text is always the person's own.
 */
import type { Dataset, Item, ItemKind } from '../types';
import { headingsOf } from './ids';
import { asUrl } from './pdfWorkspace';

/** something in the app a link can lead to */
export interface LinkPlace {
  id: string;
  title: string;
  kind: ItemKind;
  notes?: boolean;
  headings: { text: string; slug: string }[];
}

/** a web or mail address from what was typed ("example.com/a" → https://example.com/a), '' when it isn't one */
export function webAddress(s: string): string {
  const t = s.trim();
  if (!t || /\s/.test(t)) return '';
  let u = '';
  if (/^mailto:\S+@\S+$/i.test(t)) u = t;
  else if (/^[^\s@/:]+@[\w-]+(\.[\w-]+)+$/.test(t)) u = `mailto:${t}`;
  else if (/^https?:\/\/[^/?#]/i.test(t)) {
    try {
      u = new URL(t).href;
    } catch {
      return '';
    }
  } else u = asUrl(t);
  // brackets would end the link in Markdown
  return u.replace(/[()<>]/g, (c) => ({ '(': '%28', ')': '%29', '<': '%3C', '>': '%3E' })[c]!);
}

/** an address as it reads best: no https://, no www., no / at the end */
export const shortAddress = (u: string) => u.replace(/^(https?:\/\/(www\.)?|mailto:)/i, '').replace(/\/$/, '');

/** a link's text without the signs that would end [[…]] */
export const linkText = (s: string) => s.replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').replace(/\|/g, '/').trim();

/** what stands between [[ and ]] */
export const wikiOf = (id: string | null, section: string | undefined, text: string) => `${id ? `id:${id}` : ''}${section ? `#${section}` : ''}|${linkText(text)}`;

export function parseWiki(w: string): { id?: string; title: string; section?: string; text?: string } {
  const bar = w.indexOf('|');
  const target = bar < 0 ? w : w.slice(0, bar);
  const hash = target.indexOf('#');
  const note = (hash < 0 ? target : target.slice(0, hash)).trim();
  const id = /^id:([\w-]+)$/.exec(note)?.[1];
  return { id, title: id ? '' : note, section: hash < 0 ? undefined : target.slice(hash + 1).trim() || undefined, text: bar < 0 ? undefined : w.slice(bar + 1).replace(/\|(?:card|\d{2,4})\s*$/, '').trim() || undefined };
}

export const linkPlaces = (items: Item[]): LinkPlace[] =>
  items.map((i) => ({
    id: i.id,
    title: i.title,
    kind: i.kind,
    notes: i.space === 'pages' || undefined,
    headings: i.kind === 'note' ? headingsOf(i.content ?? '').filter((h) => h.level > 1).map((h) => ({ text: h.text, slug: h.slug })) : [],
  }));

export interface LinkHit {
  id: string | null;
  section?: string;
  label: string;
  sub: string;
  kind: ItemKind;
}
const WHAT: Record<string, string> = { note: 'Page', pdf: 'PDF', image: 'Picture', notebook: 'Notebook', file: 'File' };

/** the places for what was typed; "Slides 12" and "Slides p. 12" also offer that page of a PDF */
export function linkHits(q: string, places: LinkPlace[], self?: string, max = 8): LinkHit[] {
  const t = q.trim().toLowerCase();
  const pg = /^(.*\S)\s+(?:p(?:age)?\.?\s*)?(\d{1,4})$/.exec(t);
  const titles: LinkHit[] = [];
  const pages: LinkHit[] = [];
  const own: LinkHit[] = [];
  const sections: LinkHit[] = [];
  for (const p of places) {
    const title = p.title.toLowerCase();
    if (p.id === self) {
      for (const h of p.headings) if (!t || h.text.toLowerCase().includes(t)) own.push({ id: null, section: h.slug, label: h.text, sub: 'On this page', kind: 'note' });
      continue;
    }
    if (pg && p.kind === 'pdf' && title.includes(pg[1])) pages.push({ id: p.id, section: `p${pg[2]}`, label: `${p.title}, page ${pg[2]}`, sub: 'Page of a PDF', kind: 'pdf' });
    if (!t || title.includes(t)) titles.push({ id: p.id, label: p.title || 'Untitled', sub: p.notes ? 'Note' : (WHAT[p.kind] ?? 'File'), kind: p.kind });
    if (t) for (const h of p.headings) if (h.text.toLowerCase().includes(t)) sections.push({ id: p.id, section: h.slug, label: h.text, sub: `in ${p.title}`, kind: 'note' });
  }
  if (t) titles.sort((a, b) => Number(b.label.toLowerCase().startsWith(t)) - Number(a.label.toLowerCase().startsWith(t)));
  return [...titles.slice(0, own.length + sections.length ? max - 3 : max), ...pages, ...own, ...sections].slice(0, max);
}

/** what a [[…]] leads to, in words; null = it isn't there anymore */
export function placeOf(wiki: string, places: LinkPlace[], self?: string): { place: LinkPlace; name: string; section?: string } | null {
  const w = parseWiki(wiki);
  const low = w.title.toLowerCase();
  const place = w.id
    ? places.find((p) => p.id === w.id)
    : low
      ? (places.find((p) => p.title.trim().toLowerCase() === low) ?? places.find((p) => p.title.trim().toLowerCase().replace(/\.(pdf|md)$/, '') === low))
      : places.find((p) => p.id === self);
  if (!place) return null;
  const page = /^p(\d+)$/.exec(w.section ?? '');
  const head = place.headings.find((h) => h.slug === w.section || h.text === w.section)?.text ?? w.section;
  const sec = !w.section ? '' : page ? `page ${page[1]}` : head;
  return { place, section: w.section, name: !sec ? place.title || 'Untitled' : place.id === self ? sec! : `${place.title} › ${sec}` };
}

/** for Markdown that leaves the app: ids become titles, [[id:…#slug|Text]] → [[Title#Heading|Text]] */
export function linksByTitle(md: string, items: Dataset['items']): string {
  if (!md.includes('[[id:')) return md;
  return md.replace(/(!?)\[\[(id:[^\]\n]+)\]\]/g, (_all, bang: string, w: string) => {
    const { id, section, text } = parseWiki(w);
    const it = items.find((i) => i.id === id);
    if (!it) return text ?? '';
    const head = section && it.kind === 'note' ? (headingsOf(it.content ?? '').find((h) => h.slug === section)?.text ?? section) : section;
    const name = linkText(it.title);
    // an embedded document keeps its height (lib/embed.ts)
    const size = bang ? (/\|(?:card|\d{2,4})\s*$/.exec(w)?.[0].trim() ?? '') : '';
    return `${bang}[[${name}${head ? `#${linkText(head)}` : ''}${text && text !== name ? `|${text}` : ''}${size}]]`;
  });
}

/** [[Note#Section]] or [[id:…#section]] (lib/links.ts) → item + anchor */
export function resolveWiki(d: Dataset, target: string, fromItemId?: string): { itemId: string; anchor?: string } | null {
  const [note, section] = target.split('|')[0].split('#');
  const t = note.trim().toLowerCase();
  const byId = /^id:([\w-]+)$/.exec(note.trim())?.[1];
  const item = byId
    ? d.items.find((i) => i.id === byId)
    : t
    ? d.items.find((i) => i.title.trim().toLowerCase() === t) ?? d.items.find((i) => i.title.trim().toLowerCase().replace(/\.(pdf|md)$/, '') === t)
    : d.items.find((i) => i.id === fromItemId);
  if (!item) return null;
  if (!section) return { itemId: item.id };
  const pm = /^p(?:age)?\s*(\d+)$/i.exec(section.trim());
  if (pm) return { itemId: item.id, anchor: `p${pm[1]}` };
  const want = section
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9À-ɏͰ-Ͽ]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return { itemId: item.id, anchor: want };
}
