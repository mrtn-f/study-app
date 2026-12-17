/*
 * The iPad / iPhone share sheet for a file the app made (a notebook exported as PDF or images, lib/notebookExport.ts):
 * written to the app's cache folder, then handed to the system sheet (Save to Files, AirDrop, Mail, GoodNotes …).
 * In the browser preview of the native build it is a download.
 */
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { IN_SHELL } from './platform';

const base64 = async (blob: Blob) => {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
};

/** false when the person closed the sheet without picking anything */
export async function shareFile(blob: Blob, name: string): Promise<boolean> {
  if (!IN_SHELL) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    return true;
  }
  const path = `exports/${name}`;
  const { uri } = await Filesystem.writeFile({ path, directory: Directory.Cache, data: await base64(blob), recursive: true });
  try {
    await Share.share({ title: name, files: [uri] });
    return true;
  } catch (e) {
    // the plugin rejects with "Share canceled" when the sheet is closed
    if (/cancel/i.test(String((e as Error)?.message ?? e))) return false;
    throw e;
  } finally {
    // the sheet has copied it by now; keep the cache small
    window.setTimeout(() => void Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined), 120_000);
  }
}
