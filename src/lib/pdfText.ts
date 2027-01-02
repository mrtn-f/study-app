/*
 * The text of every PDF, page by page, for the search (lib/searchInside.ts). Read once per file with pdf.js, one PDF
 * after the other in the background, and kept in this browser's / device's IndexedDB (never synced: every device reads
 * its own files; a PDF that isn't on the device yet is left alone until it is). The pages are joined like ⌘F joins
 * them (views/PdfView.tsx), so the n-th match on a page is the same one there.
 */
import { useEffect, useState } from 'react';
import type { Item } from '../types';
import { fileUrl } from './api';

const texts = new Map<string, string[]>();
const failed = new Set<string>();
const listeners = new Set<() => void>();
let loaded: Promise<void> | undefined;
let running = false;
let todo: Item[] = [];

const db = () =>
  new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('mystudy-pdf-text', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('text');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

const load = () =>
  (loaded ??= db()
    .then(
      (x) =>
        new Promise<void>((ok) => {
          const c = x.transaction('text').objectStore('text').openCursor();
          c.onsuccess = () => {
            if (!c.result) return ok();
            texts.set(String(c.result.key), c.result.value as string[]);
            c.result.continue();
          };
          c.onerror = () => ok();
        }),
    )
    .catch(() => {})); // private mode: read again next time

const put = (id: string, t: string[] | null) =>
  db()
    .then((x) => void (t ? x.transaction('text', 'readwrite').objectStore('text').put(t, id) : x.transaction('text', 'readwrite').objectStore('text').delete(id)))
    .catch(() => {});

async function read(url: string): Promise<string[]> {
  const { pdfjs } = await import('./pdfjs');
  const task = pdfjs.getDocument({ url });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      out.push(tc.items.map((t) => ('str' in t ? t.str + (t.hasEOL ? '\n' : '') : '')).join(''));
      page.cleanup();
    }
    return out;
  } finally {
    void task.destroy();
  }
}

/** the text of some pages only, and how many there are */
export async function pageTexts(url: string, from: number, to: number): Promise<{ texts: string[]; count: number }> {
  const { pdfjs } = await import('./pdfjs');
  const task = pdfjs.getDocument({ url });
  try {
    const doc = await task.promise;
    const texts: string[] = [];
    for (let p = from; p <= Math.min(to, doc.numPages); p++) texts.push((await (await doc.getPage(p)).getTextContent()).items.map((t) => ('str' in t ? t.str + (t.hasEOL ? '\n' : ' ') : '')).join(''));
    return { texts, count: doc.numPages };
  } finally {
    void task.destroy();
  }
}

/** the lines of the first page with the size of their letters (what a lecture is about: lib/lectureNames.ts) */
export async function firstSlide(url: string): Promise<{ text: string; size: number }[]> {
  const { pdfjs } = await import('./pdfjs');
  const task = pdfjs.getDocument({ url });
  try {
    const tc = await (await (await task.promise).getPage(1)).getTextContent();
    const out: { text: string; size: number; y: number }[] = [];
    for (const t of tc.items) {
      if (!('str' in t) || !t.str) continue;
      const size = Math.hypot(t.transform[2], t.transform[3]);
      const last = out[out.length - 1];
      if (last && Math.abs(last.y - t.transform[5]) < 2) ((last.text += t.str), t.str.trim() && (last.size = Math.max(last.size, size)));
      else if (t.str.trim()) out.push({ text: t.str, size, y: t.transform[5] });
    }
    return out.map(({ text, size }) => ({ text, size }));
  } finally {
    void task.destroy();
  }
}

const open = (items: Item[]) => items.filter((i) => i.kind === 'pdf' && i.fileId && !texts.has(i.fileId) && !failed.has(i.fileId) && fileUrl(i.fileId, i.mime));

/** the text of these PDFs, reading now what isn't read yet (for Claude; a PDF that can't be read is left out) */
export async function allPdfTexts(items: Item[]): Promise<ReadonlyMap<string, string[]>> {
  await load();
  for (const i of open(items)) {
    const id = i.fileId!;
    try {
      const t = await read(fileUrl(id, i.mime));
      texts.set(id, t);
      void put(id, t);
    } catch {
      failed.add(id);
    }
  }
  listeners.forEach((l) => l());
  return texts;
}

/** reads the PDFs that haven't been read yet; safe to call as often as you like */
export async function readPdfs(items: Item[]) {
  todo = items;
  if (running) return;
  running = true;
  try {
    await load();
    listeners.forEach((l) => l());
    for (let next = open(todo)[0]; next; next = open(todo)[0]) {
      const id = next.fileId!;
      try {
        const t = await read(fileUrl(id, next.mime));
        texts.set(id, t);
        void put(id, t);
      } catch {
        failed.add(id); // locked or broken: not again until the next start
      }
      listeners.forEach((l) => l());
      await new Promise((r) => setTimeout(r, 30));
    }
    // PDFs deleted for good
    const used = new Set(todo.map((i) => i.fileId));
    for (const id of [...texts.keys()]) if (!used.has(id) && todo.length) (texts.delete(id), void put(id, null));
  } finally {
    running = false;
  }
}

/** the texts read so far and how many PDFs are still to come; `on` starts reading */
export function usePdfTexts(items: Item[], on = true) {
  const [version, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    if (on) void readPdfs(items);
  }, [items, on]);
  return { texts: texts as ReadonlyMap<string, string[]>, version, waiting: open(items).length };
}
