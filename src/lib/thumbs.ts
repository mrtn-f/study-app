/*
 * Preview pictures of documents (PDF first pages, pictures), kept on every device and synced even when the file itself
 * lives only in the cloud (src/lib/storageModes.ts). Mac: thumbs/<fileId> through /api/thumbs (server/store.ts);
 * iPad / iPhone: the device store's th_<fileId> (src/native/api.ts). Made by the first device that shows the
 * document, then everyone uses that one.
 */
import { DEMO } from '../demo';
import { demoState, hasDemoFile } from './demoData';
import { canThumb } from './storageModes';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
const known = new Map<string, string | null>();
const off = (fileId: string) => DEMO || demoState.on || hasDemoFile(fileId) || !canThumb(fileId);

/** the stored preview as an object URL, or null when there is none (yet) */
export async function loadThumb(fileId: string): Promise<string | null> {
  if (off(fileId)) return null;
  if (known.has(fileId)) return known.get(fileId) ?? null;
  try {
    const r = await fetch(`${BASE}/api/thumbs/${encodeURIComponent(fileId)}`);
    const url = r.ok ? URL.createObjectURL(await r.blob()) : null;
    if (url) known.set(fileId, url);
    return url;
  } catch {
    return null;
  }
}

/** store a preview drawn from the real file (a canvas), about 260 px wide */
export async function storeThumb(fileId: string, from: HTMLCanvasElement | HTMLImageElement) {
  if (off(fileId) || known.get(fileId)) return;
  try {
    let c: HTMLCanvasElement;
    if (from instanceof HTMLCanvasElement && from.width <= 560) c = from;
    else {
      const w = from instanceof HTMLImageElement ? from.naturalWidth : from.width;
      const h = from instanceof HTMLImageElement ? from.naturalHeight : from.height;
      if (!w || !h) return;
      const k = Math.min(1, 520 / w);
      c = document.createElement('canvas');
      c.width = Math.round(w * k);
      c.height = Math.round(h * k);
      c.getContext('2d')!.drawImage(from, 0, 0, c.width, c.height);
    }
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.72));
    if (!blob) return;
    const r = await fetch(`${BASE}/api/thumbs?id=${encodeURIComponent(fileId)}`, { method: 'POST', body: blob });
    if (r.ok) known.set(fileId, URL.createObjectURL(blob));
  } catch {
    /* a missing preview is only cosmetic */
  }
}
