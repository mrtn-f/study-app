/*
 * Storage on the iPad / iPhone. The dataset, the sync state and the imported files (PDFs, images) live in the app's
 * own Documents folder (Capacitor Filesystem), so iOS never clears them like web storage and they are part of the
 * device backup. Files are shown straight from disk (Capacitor.convertFileSrc), so a big PDF is never held in memory.
 *
 * In a desktop browser (`npm run ios:preview`, for testing the native build without Xcode) the same calls go to
 * IndexedDB instead.
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { IN_SHELL } from './platform';

const DIR = Directory.Data;
const ROOT = 'MyStudy';

export interface DeviceStore {
  readText(name: string): Promise<string | null>;
  writeText(name: string, text: string): Promise<void>;
  removeText(name: string): Promise<void>;
  /** names of the texts in a folder */
  listTexts(dir: string): Promise<string[]>;
  hasFile(id: string): boolean;
  saveFile(id: string, blob: Blob): Promise<void>;
  fileBlob(id: string): Promise<Blob | null>;
  /** URL the web view can load right away ('' while the file isn't on this device) */
  fileUrl(id: string): string;
  /** take a file off this device (it lives in the cloud: src/lib/storageModes.ts) */
  removeFile(id: string): Promise<void>;
}

const blobToBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

async function shellStore(): Promise<DeviceStore> {
  await Filesystem.mkdir({ path: `${ROOT}/files`, directory: DIR, recursive: true }).catch(() => undefined);
  await Filesystem.mkdir({ path: `${ROOT}/versions`, directory: DIR, recursive: true }).catch(() => undefined);
  await Filesystem.mkdir({ path: `${ROOT}/parts`, directory: DIR, recursive: true }).catch(() => undefined);
  const base = (await Filesystem.getUri({ path: ROOT, directory: DIR })).uri;
  const have = new Set<string>();
  try {
    for (const f of (await Filesystem.readdir({ path: `${ROOT}/files`, directory: DIR })).files) have.add(f.name);
  } catch {
    /* empty */
  }
  const src = (id: string) => Capacitor.convertFileSrc(`${base}/files/${id}`);
  return {
    async readText(name) {
      try {
        return String((await Filesystem.readFile({ path: `${ROOT}/${name}`, directory: DIR, encoding: Encoding.UTF8 })).data);
      } catch {
        return null;
      }
    },
    async writeText(name, text) {
      // write next to it, then swap: a crash mid-write never leaves half a file
      await Filesystem.writeFile({ path: `${ROOT}/${name}.tmp`, directory: DIR, data: text, encoding: Encoding.UTF8 });
      await Filesystem.rename({ from: `${ROOT}/${name}.tmp`, to: `${ROOT}/${name}`, directory: DIR, toDirectory: DIR });
    },
    async removeText(name) {
      await Filesystem.deleteFile({ path: `${ROOT}/${name}`, directory: DIR }).catch(() => undefined);
    },
    async listTexts(dir) {
      const r = await Filesystem.readdir({ path: `${ROOT}/${dir}`, directory: DIR }).catch(() => ({ files: [] }));
      return r.files.map((f) => f.name);
    },
    hasFile: (id) => have.has(id),
    async saveFile(id, blob) {
      if (have.has(id)) return; // files never change
      await Filesystem.writeFile({ path: `${ROOT}/files/${id}`, directory: DIR, data: await blobToBase64(blob) });
      have.add(id);
    },
    async fileBlob(id) {
      if (!have.has(id)) return null;
      const r = await fetch(src(id));
      return r.ok ? r.blob() : null;
    },
    fileUrl: (id) => (have.has(id) ? src(id) : ''),
    async removeFile(id) {
      if (!have.has(id)) return;
      await Filesystem.deleteFile({ path: `${ROOT}/files/${id}`, directory: DIR }).catch(() => undefined);
      have.delete(id);
    },
  };
}

/* ------------------------------------------------------------ browser preview: IndexedDB */
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('mystudy-device', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('text');
      r.result.createObjectStore('files');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));

async function browserStore(): Promise<DeviceStore> {
  const db = await idb();
  const os = (s: 'text' | 'files', mode: IDBTransactionMode = 'readonly') => db.transaction(s, mode).objectStore(s);
  const urls = new Map<string, string>();
  const keys = (await req(os('files').getAllKeys())) as string[];
  for (const k of keys) {
    const b = (await req(os('files').get(k))) as Blob | undefined;
    if (b) urls.set(k, URL.createObjectURL(b));
  }
  return {
    readText: async (name) => ((await req(os('text').get(name))) as string | undefined) ?? null,
    writeText: async (name, text) => void (await req(os('text', 'readwrite').put(text, name))),
    removeText: async (name) => void (await req(os('text', 'readwrite').delete(name))),
    listTexts: async (dir) => ((await req(os('text').getAllKeys())) as string[]).filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
    hasFile: (id) => urls.has(id),
    async saveFile(id, blob) {
      if (urls.has(id)) return;
      await req(os('files', 'readwrite').put(blob, id));
      urls.set(id, URL.createObjectURL(blob));
    },
    fileBlob: async (id) => ((await req(os('files').get(id))) as Blob | undefined) ?? null,
    fileUrl: (id) => urls.get(id) ?? '',
    async removeFile(id) {
      await req(os('files', 'readwrite').delete(id));
      const u = urls.get(id);
      if (u) URL.revokeObjectURL(u);
      urls.delete(id);
    },
  };
}

let store: DeviceStore | null = null;
export async function openDeviceStore(): Promise<DeviceStore> {
  return (store ??= IN_SHELL ? await shellStore() : await browserStore());
}
/** only after openDeviceStore() resolved (main.tsx waits for it before the app renders) */
export const deviceStore = () => {
  if (!store) throw new Error('device store not open yet');
  return store;
};
