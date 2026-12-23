/* a voice note: records the microphone until stopped (PDF workspace). MP4 first, because the iPad plays it everywhere. */
export interface Recording {
  stop: () => Promise<File>;
}

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser can’t record sound');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.start(1000);
  return {
    stop: () =>
      new Promise((ok) => {
        const done = () => {
          stream.getTracks().forEach((t) => t.stop());
          const type = (rec.mimeType || mime || 'audio/mp4').split(';')[0];
          ok(new File(parts, `Voice note ${new Date().toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, { type }));
        };
        if (rec.state === 'inactive') return done();
        rec.onstop = done;
        rec.stop();
      }),
  };
}

/** a drawing (SVG) has no pixels of its own: only an <img> can read it */
async function bitmapOf(f: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(f);
  } catch (e) {
    if (f.type !== 'image/svg+xml') throw e;
    const img = new Image();
    img.src = URL.createObjectURL(f);
    await img.decode();
    if (!img.width || !img.height) throw e;
    return img;
  }
}
/** a photo from the iPad can be 12 MB of HEIC: anything big, or that other devices can't show, becomes a JPEG */
export async function tidyPicture(f: File): Promise<{ blob: Blob; ratio: number }> {
  const bmp = await bitmapOf(f);
  const ratio = bmp.height / bmp.width;
  const web = /^image\/(png|jpeg|gif|webp|svg\+xml|avif)$/.test(f.type);
  if (web && f.size < 1_500_000) return { blob: f, ratio };
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88));
  return { blob: blob ?? f, ratio };
}
