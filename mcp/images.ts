/*
 * Pictures for the connector: read one from this Mac (path), the web (https) or a data: URL, check that it is one, and
 * store it in files/ like the app does. `storePictures` does it for every local picture a Markdown text names.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { FILES_DIR } from '../server/paths';
import { uid } from '../src/lib/ids';
import { withDrawings } from '../src/lib/drawing';
import { drawSvg } from './draw';
import type { Picture } from './tools';

const MAX = 40 * 1024 * 1024;

/** kind and size of a PNG, JPEG, GIF or WebP; null for anything else */
export function pictureInfo(b: Uint8Array): { mime: string; w: number; h: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number, s: string) => at + s.length <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (b.length < 30) return null;
  if (b[0] === 0x89 && tag(1, 'PNG')) return { mime: 'image/png', w: v.getUint32(16), h: v.getUint32(20) };
  if (tag(0, 'GIF8')) return { mime: 'image/gif', w: v.getUint16(6, true), h: v.getUint16(8, true) };
  if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
    const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
    if (tag(12, 'VP8X')) return { mime: 'image/webp', w: u24(24) + 1, h: u24(27) + 1 };
    if (tag(12, 'VP8L')) return { mime: 'image/webp', w: (v.getUint32(21, true) & 0x3fff) + 1, h: ((v.getUint32(21, true) >> 14) & 0x3fff) + 1 };
    return { mime: 'image/webp', w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let turned = false;
    for (let p = 2; p + 9 < b.length && b[p] === 0xff; ) {
      const m = b[p + 1];
      if (m === 0xff) {
        p++;
        continue;
      }
      // a phone photo lying on its side (EXIF orientation 5–8) is shown upright
      if (m === 0xe1 && tag(p + 4, 'Exif')) {
        const t = p + 10;
        const le = tag(t, 'II');
        const dir = t + v.getUint32(t + 4, le);
        for (let i = 0; dir + 2 <= b.length && i < v.getUint16(dir, le) && dir + 14 + i * 12 <= b.length; i++)
          if (v.getUint16(dir + 2 + i * 12, le) === 0x0112) turned = v.getUint16(dir + 10 + i * 12, le) >= 5;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        const h = v.getUint16(p + 5);
        const w = v.getUint16(p + 7);
        return { mime: 'image/jpeg', w: turned ? h : w, h: turned ? w : h };
      }
      p += 2 + v.getUint16(p + 2);
    }
  }
  return null;
}

async function read(src: string): Promise<Uint8Array> {
  const data = /^data:image\/[\w.+-]+;base64,(.+)$/is.exec(src);
  if (data) return new Uint8Array(Buffer.from(data[1], 'base64'));
  if (/^https:\/\//i.test(src)) {
    const r = await fetch(src, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }
  const path = /^file:\/\//i.test(src) ? fileURLToPath(src) : src.replace(/^~(?=\/)/, homedir());
  if (!path.startsWith('/')) throw new Error('pass a full path, an https address or a data: URL');
  if (!existsSync(path)) throw new Error('there is no such file on this Mac');
  if (statSync(path).size > MAX) throw new Error('it is larger than 40 MB');
  return new Uint8Array(readFileSync(path));
}

/** store a picture; throws with the reason when it can't */
export async function storePicture(src: string): Promise<Picture> {
  let bytes = await read(src.trim());
  if (bytes.length > MAX) throw new Error('it is larger than 40 MB');
  // an SVG is kept as the picture it draws
  if (/^\uFEFF?\s*(?:<\?xml[\s\S]{0,300}?)?(?:<!--[\s\S]{0,2000}?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg\b/i.test(new TextDecoder().decode(bytes.subarray(0, 3000)))) bytes = await drawSvg(new TextDecoder().decode(bytes));
  return keep(bytes);
}
function keep(bytes: Uint8Array): Picture {
  const info = pictureInfo(bytes);
  if (!info || !info.w || !info.h) throw new Error('it is not a PNG, JPEG, GIF, WebP or SVG picture');
  const fileId = uid('b');
  mkdirSync(FILES_DIR, { recursive: true });
  writeFileSync(join(FILES_DIR, fileId), bytes);
  return { fileId, mime: info.mime, ratio: info.h / info.w };
}

const short = (s: string) => (s.length > 80 ? `${s.slice(0, 60)}…` : s);

/** Markdown whose ```svg drawings (lib/drawing.ts) and pictures from this Mac (full path, ~/…, file://…) or data: URLs are stored and linked as file:<id> */
export async function storePictures(text: string): Promise<{ md: string; stored: number; problems: string[] }> {
  const problems: string[] = [];
  const drawn = await withDrawings(text, async (svg) => {
    try {
      return keep(await drawSvg(svg)).fileId;
    } catch (e) {
      problems.push(`drawing ${short(svg.replace(/\s+/g, ' '))}: ${(e as Error).message}`);
      throw e;
    }
  });
  const md = drawn.md;
  const found = [...md.matchAll(/!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|((?:file:\/\/|~?\/|data:image\/)[^)\n]*?))(?=\s*(?:"[^"\n]*"\s*)?\))/gi)];
  const done = new Map<string, string>();
  let out = '';
  let at = 0;
  for (const m of found) {
    const src = m[1] ?? m[2];
    if (!/^(?:file:\/\/|~?\/|data:image\/)/i.test(src)) continue;
    if (!done.has(src)) {
      try {
        done.set(src, `file:${(await storePicture(src)).fileId}`);
      } catch (e) {
        problems.push(`picture ${short(src)}: ${(e as Error).message}`);
        done.set(src, '');
      }
    }
    const id = done.get(src);
    if (!id) continue;
    const start = m.index + m[0].lastIndexOf(m[1] ? `<${src}>` : src);
    out += md.slice(at, start) + id;
    at = start + src.length + (m[1] ? 2 : 0);
  }
  return { md: out + md.slice(at), stored: drawn.stored + [...done.values()].filter(Boolean).length, problems };
}
