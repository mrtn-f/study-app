/* A graphic Claude drew (lib/drawing.ts) as a stored PNG. Only in a window: an SVG inside an <img> can't run or load anything. */
import { uploadFile } from './api';
import { cleanSvg, withDrawings } from './drawing';
import { uid } from './ids';

export async function storeDrawing(raw: string): Promise<{ id: string; ratio: number }> {
  const s = cleanSvg(raw);
  if (!s) throw new Error('This is no drawing');
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = s.w;
  c.height = s.h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, s.w, s.h);
  g.drawImage(img, 0, 0, s.w, s.h);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made'))), 'image/png'));
  const id = uid('b');
  await uploadFile(id, blob);
  return { id, ratio: s.h / s.w };
}

/** cards or quiz questions from Claude, their drawings stored */
export const drawnCards = async (md: string) => (await withDrawings(md, async (svg) => (await storeDrawing(svg)).id)).md;
