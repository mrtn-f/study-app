/*
 * Graphics Claude draws itself (a filled-in scoring matrix, a small plot …): a ```svg block with its header and caption
 * on the first line. Before the text is kept, each one becomes a stored PNG (in the app lib/drawPicture.ts, for the
 * connector mcp/draw.ts), so nothing but a picture gets in. Pure: finding the blocks, cleaning the SVG, its size.
 */

/** how Claude is told to do it; `place` = where the block may stand */
export const drawHow = (place: string) =>
  `A graphic of your own is an svg code block ${place}, its first line with a short header and a caption:
\`\`\`svg Scoring matrix | Every cell takes the best of its three neighbours.
<svg viewBox="0 0 800 600">…</svg>
\`\`\`
It is stored as a picture. Draw a light background over the whole viewBox, soft colours and dark text, with font-family="sans-serif" and font-size 18 or more in a viewBox about 800 wide. Keep the labels clear of each other and inside the picture. Only shapes and <text>: no scripts, styles, images or links. Every number in it has to be right, so work it out first. Use one only where it explains more than words, a table or a \`\`\`mermaid diagram would.`;

export interface Drawing {
  svg: string;
  head: string;
  cap: string;
}
const BLOCK = /^([ \t]*)```svg\b[ \t]*([^\n|]*)(?:\|([^\n]*))?\n([\s\S]*?)\n?[ \t]*```[ \t]*$/gim;
const words = (s: string | undefined) => (s ?? '').replace(/[[\]<>`\\*_|=]/g, '').replace(/:\/\/|\bwww\./gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

/** every drawing of a text replaced by what `fn` gives for it */
export function replaceDrawings(md: string, fn: (d: Drawing, no: number) => string): string {
  let no = 0;
  return md.replace(BLOCK, (_, _pad: string, head: string, cap: string | undefined, svg: string) => fn({ svg, head: words(head), cap: words(cap) }, no++));
}
export function drawingsOf(md: string): Drawing[] {
  const out: Drawing[] = [];
  replaceDrawings(md, (d) => (out.push(d), ''));
  return out;
}

/** the long side of the stored picture, in px */
const SIDE = 1600;
/** an SVG that only draws, with its size for the picture; null when it isn't one */
export function cleanSvg(raw: string): { svg: string; w: number; h: number } | null {
  if (raw.length > 300_000) return null;
  const m = /<svg\b([^>]*)>([\s\S]*)<\/svg>/i.exec(raw);
  if (!m) return null;
  const attr = (n: string) => new RegExp(`(?:^|\\s)${n}\\s*=\\s*["']\\s*([^"']*?)\\s*["']`, 'i').exec(m[1])?.[1];
  const box = (attr('viewBox') ?? `0 0 ${parseFloat(attr('width') ?? '')} ${parseFloat(attr('height') ?? '')}`).split(/[\s,]+/).map(Number);
  const [, , bw, bh] = box;
  if (box.length !== 4 || !box.every(Number.isFinite) || bw <= 0 || bh <= 0 || Math.max(bw / bh, bh / bw) > 12) return null;
  const k = SIDE / Math.max(bw, bh);
  const [w, h] = [Math.round(bw * k), Math.round(bh * k)];
  const inner = m[2]
    .replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[!?][^>]*>/g, '')
    .replace(/<(script|style|foreignObject|image|iframe|a|animate\w*|set|metadata)\b[^>]*\/>/gi, '')
    .replace(/<(script|style|foreignObject|image|iframe|animate\w*|set|metadata)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:script|style|foreignObject|image|iframe|a|animate\w*|set|metadata)\b[^>]*>/gi, '')
    .replace(/\s(?:on\w+|style)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
    .replace(/url\(\s*(?!#)[^)]*\)/gi, 'none')
    // a lone & would end the picture
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/gi, '&amp;');
  const keep = ['font-family', 'font-size', 'font-weight', 'text-anchor', 'fill', 'stroke', 'stroke-width'].map((n) => [n, attr(n)]).filter(([, v]) => v && !/[<&]|url/i.test(v!)).map(([n, v]) => ` ${n}="${v}"`).join('');
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${box.join(' ')}" width="${w}" height="${h}"${keep}>${inner}</svg>`, w, h };
}

/** a text with its drawings as stored pictures (`store` gives the file's id); one that can't be drawn is left out and counted */
export async function withDrawings(md: string, store: (svg: string) => Promise<string>, gap = '\n'): Promise<{ md: string; stored: number; failed: number }> {
  const ids: (string | null)[] = [];
  for (const d of drawingsOf(md)) ids.push(await store(d.svg).catch(() => null));
  const out = replaceDrawings(md, (d, k) => (ids[k] ? `![${d.head || 'Graphic'}](file:${ids[k]})${d.cap ? `${gap}*${d.cap}*` : ''}` : ''));
  const stored = ids.filter(Boolean).length;
  return { md: out, stored, failed: ids.length - stored };
}
