/*
 * Pictures on the clipboard, both ways.
 *   in:  pasted image files (screenshots, "Copy image"), and HTML with <img> (a selection copied in MyStudy or from a
 *        web page / another app) → Markdown with the pictures stored as 'file:<id>' where possible
 *   out: copied notes carry their pictures as data: URLs, so other apps (Mail, Pages, Word, Docs …) can show them
 */
import { htmlToMarkdown } from './htmlToMarkdown';
import { sanitize } from './markdown';

const isImage = (f: File | null): f is File => !!f && f.type.startsWith('image/');

/** image files on a clipboard / drop (Safari and some apps only list them in `items`) */
export function imageFilesOf(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const files = Array.from(dt.files ?? []).filter(isImage);
  if (files.length) return files;
  return Array.from(dt.items ?? [])
    .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter(isImage);
}

/** true when pasted HTML holds a list (copied bullet points, numbered lines, to-dos) */
export const isListHtml = (html: string) => /<li[\s>]/i.test(html);

/** true when pasted HTML holds pictures worth keeping */
export const htmlHasImages = (html: string) => /<img\b[^>]*\bsrc\s*=/i.test(html);

/** a picture's own file: MyStudy's editor keeps it in data-src, a plain copy has the file URL */
function ownSource(img: Element): string {
  const ds = img.getAttribute('data-src') ?? '';
  if (/^file:[A-Za-z0-9_-]{4,64}$/.test(ds)) return ds;
  const m = /\/api\/files\/([A-Za-z0-9_-]{4,64})(?:[?#]|$)/.exec(img.getAttribute('src') ?? '');
  return m ? `file:${m[1]}` : '';
}

/** a data: URL → Blob without fetch (fetching data: URLs can be blocked by a page's content security policy) */
export function dataUrlBlob(url: string): Blob | null {
  const m = /^data:([^;,]+)((?:;[^;,]*)*),(.*)$/s.exec(url);
  if (!m) return null;
  try {
    const bytes = /;base64/i.test(m[2]) ? Uint8Array.from(atob(m[3].replace(/\s/g, '')), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]));
    return new Blob([bytes], { type: m[1] });
  } catch {
    return null;
  }
}

/** a picture drawn into a canvas (works where fetch is refused but the picture itself may be shown) */
function canvasBlob(url: string): Promise<Blob | null> {
  return new Promise((res) => {
    const img = new Image();
    window.setTimeout(() => res(null), 8000);
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 1;
        c.height = img.naturalHeight || 1;
        c.getContext('2d')!.drawImage(img, 0, 0);
        c.toBlob((b) => res(b), 'image/png');
      } catch {
        res(null);
      }
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}

/** where web pictures can be fetched without CORS (the Mac's server: /api/image-proxy); '' = nowhere */
let proxy: (url: string) => string = () => '';
export const setImageProxy = (fn: (url: string) => string) => void (proxy = fn);

/** the bytes of a picture: data: decoded directly, else fetched (directly, then through the Mac's server), else drawn
 *  through a canvas */
export async function fetchBlob(url: string): Promise<Blob | null> {
  if (url.startsWith('data:')) return dataUrlBlob(url);
  try {
    const r = await fetch(url);
    if (r.ok) {
      const b = await r.blob();
      if (b.type.startsWith('image/')) return b;
    }
  } catch {
    /* refused (CORS, content security policy): try the server, then the canvas */
  }
  const via = /^https?:/i.test(url) ? proxy(url) : '';
  if (via) {
    try {
      const r = await fetch(via);
      if (r.ok) return await r.blob();
    } catch {
      /* no server */
    }
  }
  return typeof document === 'undefined' ? null : canvasBlob(url);
}

/**
 * Pasted HTML → Markdown for the editor. Pictures: our own stay what they are, data: / blob: pictures are stored with
 * `store`, web pictures are stored too when they can be fetched, else kept as links. `extra` are image files that came
 * along on the clipboard (used for <img> tags whose source can't be read, e.g. file:// paths from other apps).
 */
export async function pastedHtmlToMarkdown(html: string, store?: (b: Blob) => Promise<string>, extra: File[] = []): Promise<string> {
  const doc = new DOMParser().parseFromString(`<body>${sanitize(html)}</body>`, 'text/html');
  const body = doc.body;
  // the HTML source's own line breaks are not line breaks on the page (except in code)
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const t of texts) if (!t.parentElement?.closest('pre')) t.data = t.data.replace(/\s*\n\s*/g, ' ');
  let spare = 0;
  for (const img of Array.from(body.querySelectorAll('img'))) {
    // a video's preview picture belongs to its block
    if (img.closest('.vid-block')) continue;
    let src = ownSource(img);
    const raw = img.getAttribute('src') ?? '';
    if (!src && store) {
      // the picture's own bytes, else an image file that came along on the clipboard
      const blob = (/^(data:image\/|blob:|https?:)/i.test(raw) ? await fetchBlob(raw) : null) ?? extra[spare++] ?? null;
      if (blob) {
        try {
          src = await store(blob);
        } catch {
          src = '';
        }
      }
    }
    if (!src && /^https?:/i.test(raw)) src = raw;
    if (!src) {
      img.remove();
      continue;
    }
    img.setAttribute('data-src', src);
    const w = Number(img.getAttribute('width'));
    if (!(w >= 10 && w <= 9999)) img.removeAttribute('width');
  }
  return htmlToMarkdown(body);
}

/** pictures of a piece of the editor → data: URLs (synchronous, for a copy event: the pictures are already loaded) */
export function inlineLoadedImages(root: Element): void {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    // pasted back into MyStudy, the picture's own file is used again (not stored a second time)
    const own = ownSource(img);
    if (own) img.setAttribute('data-src', own);
    const url = dataUrlOf(img as HTMLImageElement);
    if (url) img.setAttribute('src', url);
  }
}

/** the data: URL of a loaded picture (same origin, so the canvas isn't tainted); '' when that isn't possible */
function dataUrlOf(img: HTMLImageElement): string {
  const src = img.getAttribute('src') ?? '';
  if (src.startsWith('data:')) return src;
  // the copy is a clone: find the picture on the page that shows the same source (already decoded)
  const shown = Array.from(document.images).find((i) => i.getAttribute('src') === src && i.complete && i.naturalWidth);
  if (!shown) return '';
  try {
    const c = document.createElement('canvas');
    c.width = shown.naturalWidth;
    c.height = shown.naturalHeight;
    c.getContext('2d')!.drawImage(shown, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return '';
  }
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => res('');
    r.readAsDataURL(b);
  });

/** HTML with every picture as a data: URL (for copying a whole note out of the app) */
export async function htmlWithDataUrls(html: string): Promise<string> {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  await Promise.all(
    Array.from(doc.body.querySelectorAll('img')).map(async (img) => {
      const src = img.getAttribute('src') ?? '';
      if (!src || src.startsWith('data:')) return;
      const b = await fetchBlob(new URL(src, location.href).href);
      const url = b ? await blobToDataUrl(b) : '';
      if (url) img.setAttribute('src', url);
      else if (!/^https?:/i.test(src)) img.setAttribute('src', new URL(src, location.href).href);
    }),
  );
  return doc.body.innerHTML;
}

/** the picture files of a note (for the system share sheet) */
export async function imageFiles(urls: string[]): Promise<File[]> {
  const out: File[] = [];
  let n = 1;
  for (const u of urls) {
    const b = await fetchBlob(new URL(u, location.href).href);
    if (!b) continue;
    const ext = (b.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace(/\+.*/, '');
    out.push(new File([b], `Picture ${n++}.${ext}`, { type: b.type }));
  }
  return out;
}

/** a picture as PNG, the only kind every clipboard takes */
export async function asPng(b: Blob): Promise<Blob | null> {
  if (b.type === 'image/png') return b;
  const url = URL.createObjectURL(b);
  try {
    return await canvasBlob(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** words and maybe a picture onto the clipboard, outside of a copy event (buttons, or when the browser sent none) */
export async function writeClipboard(text: string, picture?: Promise<Blob | null>): Promise<boolean> {
  try {
    if (picture && typeof ClipboardItem !== 'undefined') {
      // the promise goes in as it is: Safari only allows writing right after the tap
      const png = picture.then(async (b) => (b && (await asPng(b))) ?? Promise.reject(new Error('no picture')));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}

/** what is on the clipboard, for a Paste button; null = the browser doesn't let us look */
export async function readClipboard(): Promise<{ text: string; html: string; files: File[] } | null> {
  try {
    const out = { text: '', html: '', files: [] as File[] };
    for (const item of await navigator.clipboard.read())
      for (const type of item.types) {
        const b = await item.getType(type);
        if (type === 'text/plain') out.text = await b.text();
        else if (type === 'text/html') out.html = await b.text();
        else if (type.startsWith('image/') && !out.files.length) out.files.push(new File([b], 'Picture', { type }));
      }
    return out;
  } catch {
    try {
      return { text: await navigator.clipboard.readText(), html: '', files: [] };
    } catch {
      return null;
    }
  }
}

/** pasted or dragged HTML → its words, and its pictures as files (those that can be fetched) */
export async function partsOfHtml(html: string): Promise<{ text: string; files: File[] }> {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const srcs = [...new Set(Array.from(body.querySelectorAll('img')).map((i) => i.getAttribute('src') ?? ''))].filter((s) => /^(data:image\/|blob:|https?:|\/)/i.test(s));
  const files: File[] = [];
  for (const s of srcs.slice(0, 20)) {
    const b = await fetchBlob(new URL(s, location.href).href);
    if (b?.type.startsWith('image/')) files.push(new File([b], 'Picture', { type: b.type }));
  }
  body.querySelectorAll('style, script').forEach((n) => n.remove());
  return { text: (body.textContent ?? '').replace(/\s+/g, ' ').trim(), files };
}
