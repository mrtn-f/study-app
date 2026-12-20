/**
 * Pictures handed to Claude (Ask Claude about a picture): base64 data in a type the Claude API takes (PNG, JPEG, GIF,
 * WebP), at most about 3.5 MB; bigger or other pictures are redrawn smaller as JPEG.
 */
import { fetchBlob } from './clipboard';

const TAKES = /^image\/(png|jpeg|gif|webp)$/;
const MAX_BYTES = 3_500_000;
const MAX_SIDE = 1568;

const base64Of = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('That picture could not be loaded'));
    i.src = src;
  });
}

export async function pictureData(src: string): Promise<{ mime: string; data: string }> {
  const blob = await fetchBlob(src);
  if (blob && TAKES.test(blob.type) && blob.size <= MAX_BYTES) return { mime: blob.type, data: await base64Of(blob) };
  const img = await load(blob ? URL.createObjectURL(blob) : src);
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((img.naturalWidth || 1) * k));
  c.height = Math.max(1, Math.round((img.naturalHeight || 1) * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  const out = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.88));
  if (!out) throw new Error('That picture could not be read');
  return { mime: 'image/jpeg', data: await base64Of(out) };
}
