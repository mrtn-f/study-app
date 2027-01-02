/*
 * Files and whole folders from the computer, with everything in their subfolders: dropped somewhere, or chosen in the system's
 * window. Used by the Library's import (ImportDialog.tsx) and by study projects (DropZone), which keep the subfolders.
 */
export interface Staged {
  /** folder names from the dropped / chosen folder down to the file */
  path: string[];
  file: File;
}
const hidden = (name: string) => name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';

/** has to be called while the drop event is running */
export const entriesOf = (dt: DataTransfer): FileSystemEntry[] =>
  Array.from(dt.items ?? [])
    .map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
    .filter((e): e is FileSystemEntry => !!e);

export async function readEntries(entries: FileSystemEntry[]): Promise<Staged[]> {
  const out: Staged[] = [];
  const walk = async (e: FileSystemEntry, path: string[]) => {
    if (hidden(e.name)) return;
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ path, file });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      const kids: FileSystemEntry[] = [];
      for (;;) {
        // a folder comes in portions of 100
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        kids.push(...batch);
      }
      for (const k of kids) await walk(k, [...path, e.name]);
    }
  };
  for (const e of entries) await walk(e, []);
  return out;
}

export const fromFileList = (files: File[]): Staged[] =>
  files
    .filter((f) => !hidden(f.name))
    .map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      return { path: rel.split('/').filter(Boolean).slice(0, -1), file };
    })
    .filter((s) => !s.path.some(hidden));

/** files and folders of a drop */
export const readDrop = (dt: DataTransfer): Promise<Staged[]> => {
  const entries = entriesOf(dt);
  return entries.length ? readEntries(entries) : Promise.resolve(fromFileList(Array.from(dt.files)));
};

/** not in every browser: older iPads can't choose a folder */
export const canPickFolder = () => 'webkitdirectory' in document.createElement('input');
export const pickFolder = (): Promise<Staged[]> =>
  new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.onchange = () => resolve(fromFileList(Array.from(input.files ?? [])));
    input.click();
  });

interface Shell {
  pick?: () => Promise<{ path: string[]; name: string; full: string; changed: number }[]>;
  read?: (full: string) => Promise<Uint8Array>;
}
const TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic', avif: 'image/avif', md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain', csv: 'text/csv', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' };
/** in the Mac app one window takes files and folders (electron/pick.ts); undefined = there is none */
export const pickBoth = (): (() => Promise<Staged[]>) | undefined => {
  const s = (window as { mystudyShell?: Shell }).mystudyShell;
  const { pick, read } = s ?? {};
  if (!pick || !read) return undefined;
  return async () => {
    const out: Staged[] = [];
    for (const f of await pick()) if (!hidden(f.name)) out.push({ path: f.path, file: new File([(await read(f.full)) as BlobPart], f.name, { type: TYPES[f.name.split('.').pop()!.toLowerCase()] ?? '', lastModified: f.changed }) });
    return out;
  };
};

/* ---------------------------------------------------------------- for a study project */
const paths = new WeakMap<File, string[]>();
/** the subfolders a file was in, below the chosen folder */
export const pathOf = (f: File): string[] => paths.get(f) ?? [];
export const withPath = (f: File, path: string[]): File => (path.length && paths.set(f, path), f);

/**
 * The documents in it. A file chosen by itself is always taken; of a folder only what a project can use (`left` = how many others
 * it holds). One folder that holds everything is the project itself, so its name isn't a subfolder.
 */
export function documentsIn(list: Staged[]): { files: File[]; left: number } {
  const good = list.filter((s) => !s.path.length || /\.(pdf|md|markdown|txt)$/i.test(s.file.name));
  const top = list[0]?.path[0];
  const one = !!top && list.every((s) => s.path[0] === top);
  return { files: good.map((s) => withPath(s.file, one ? s.path.slice(1) : s.path)), left: list.length - good.length };
}
