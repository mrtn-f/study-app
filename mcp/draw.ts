/*
 * SVG → PNG for the connector (Node has no canvas): resvg as WebAssembly, lying beside the bundle like sql-wasm.wasm
 * (build:mcp copies it). Text needs a font file: Arial or Helvetica of the Mac, Liberation / DejaVu elsewhere.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { cleanSvg } from '../src/lib/drawing';

const FONTS = [
  ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Italic.ttf', '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'],
  ['/System/Library/Fonts/Helvetica.ttc'],
  ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'],
  ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
  ['C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\arialbd.ttf'],
];

let ready: Promise<Uint8Array[]> | null = null;
const load = async () => {
  const here = join(dirname(fileURLToPath(import.meta.url)), 'resvg.wasm');
  await initWasm(readFileSync(existsSync(here) ? here : createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')));
  return (FONTS.find((f) => existsSync(f[0])) ?? []).filter((f) => existsSync(f)).map((f) => new Uint8Array(readFileSync(f)));
};

export async function drawSvg(raw: string): Promise<Uint8Array> {
  const s = cleanSvg(raw);
  if (!s) throw new Error('it is not an SVG with a viewBox');
  const fontBuffers = await (ready ??= load());
  if (!fontBuffers.length && /<text\b/i.test(s.svg)) throw new Error('no font was found to draw its text');
  return new Resvg(s.svg, { background: '#ffffff', fitTo: { mode: 'width', value: s.w }, font: { fontBuffers, defaultFontFamily: 'Arial', sansSerifFamily: existsSync(FONTS[0][0]) ? 'Arial' : undefined } }).render().asPng();
}
