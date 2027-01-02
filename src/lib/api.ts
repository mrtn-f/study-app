/** calls to the local API (server/api.ts). VITE_API_BASE empty = same origin. */
import { useEffect, useState } from 'react';
import { DEMO, demoFileUrl, demoUpload } from '../demo';
import { demoState, hasDemoFile } from './demoData';
import { setImageProxy } from './clipboard';
import { reachTrouble } from './claudeApi';
import { NATIVE } from '../native/platform';
import { deviceStore } from '../native/storage';
import { ensureFile as ensureDeviceFile } from '../native/sync';
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
const ASK_LIMIT_MS = 7 * 60_000;

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const claude = path.startsWith('/api/claude/') && rest.method === 'POST';
  // a question never waits for ever (the Mac's server gives up after 6 min; the iPad / iPhone keep their own time)
  const limit = claude && !NATIVE && /\/(ask|library)(\/|$)/.test(path) ? AbortSignal.timeout?.(ASK_LIMIT_MS) : undefined;
  let res: Response;
  let body: unknown;
  try {
    res = await fetch(BASE + path, {
      ...rest,
      signal: rest.signal ?? limit,
      headers: json !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers ?? {}) } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    // iPad / iPhone: the dataset itself, handed over inside the app (src/native/api.ts)
    const direct = (res as { direct?: unknown }).direct;
    const text = direct ? '' : await res.text();
    body = direct ?? (text ? JSON.parse(text) : undefined);
  } catch (e) {
    const why = claude ? reachTrouble(e, navigator.onLine) : undefined;
    throw why ? new Error(why) : e;
  }
  if (!res.ok) {
    const own = (body as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`;
    const err = new Error((claude ? reachTrouble(undefined, navigator.onLine) : undefined) ?? own) as Error & { status: number; body: unknown };
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body as T;
}

export const fileUrl = (fileId: string, mime?: string) =>
  DEMO || hasDemoFile(fileId) ? demoFileUrl(fileId) :
  NATIVE ? deviceStore().fileUrl(fileId) :
  `${BASE}/api/files/${encodeURIComponent(fileId)}${mime ? `?type=${encodeURIComponent(mime)}` : ''}`;

/** a file's address for a preview: on the Mac it doesn't count as opening the file (storage modes); on the iPad /
 *  iPhone '' when the file isn't on the device (a preview never downloads a whole document) */
export const previewSrc = (fileId: string, mime?: string) => {
  const u = fileUrl(fileId, mime);
  return DEMO || NATIVE || hasDemoFile(fileId) || !u ? u : `${u}${u.includes('?') ? '&' : '?'}preview=1`;
};

/** text + pictures of the Mac's clipboard that the page can't see (Apple Notes, Pages …): server/clipboard.ts.
 *  Only where the Mac's server runs (app, dev); {} in the browser preview, on the iPad / iPhone and in demo mode. */
export const richClipboardAvailable = () => !DEMO && !NATIVE && !demoState.on;
setImageProxy((url) => (richClipboardAvailable() ? `${BASE}/api/image-proxy?url=${encodeURIComponent(url)}` : ''));
export async function readRichClipboard(): Promise<{ text?: string; images?: { at: number; name: string; mime: string; b64: string }[] }> {
  if (!richClipboardAvailable()) return {};
  try {
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), 9000);
    const r = await fetch(`${BASE}/api/clipboard/rich`, { signal: ctl.signal });
    window.clearTimeout(t);
    return r.ok ? await r.json() : {};
  } catch {
    return {};
  }
}

export async function uploadFile(fileId: string, blob: Blob) {
  // demo mode: files stay in memory, never in your files/ folder or the cloud
  if (DEMO || demoState.on) return demoUpload(fileId, blob);
  if (NATIVE) return deviceStore().saveFile(fileId, blob);
  const res = await fetch(`${BASE}/api/files?id=${encodeURIComponent(fileId)}`, { method: 'POST', body: blob });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
}

/** make sure a file is on this device (iPad / iPhone: fetched from the cloud when it isn't yet); true when it is */
export const ensureFile = (fileId: string): Promise<boolean> => (NATIVE && !hasDemoFile(fileId) ? ensureDeviceFile(fileId) : Promise.resolve(true));

/** fileUrl that waits for the file on the iPad / iPhone ('' until it is there) */
export function useFileUrl(fileId: string | undefined, mime?: string): string {
  const [ok, setOk] = useState(() => !NATIVE || !fileId || hasDemoFile(fileId) || deviceStore().hasFile(fileId));
  useEffect(() => {
    if (!fileId || ok) return;
    let live = true;
    void ensureFile(fileId).then((r) => live && setOk(r));
    return () => void (live = false);
  }, [fileId, ok]);
  return fileId && ok ? fileUrl(fileId, mime) : '';
}

export interface CalendarToday {
  connected: boolean;
  /** it is there, but turned off in Settings → MyCalendar */
  off?: boolean;
  reason?: string;
  events: { id: string; title: string; start: number; end: number; allDay: boolean; location?: string; uni?: boolean }[];
  habits: { id: string; name: string; emoji?: string; done: boolean }[];
}

export interface ClaudeStatus {
  available: boolean;
  via?: 'cli' | 'api';
  cli?: string;
  hasKey: boolean;
  reason?: string;
  /** iPad / iPhone: what Claude on the cloud backend cost today and may cost a day, in US dollars */
  spent?: number;
  limit?: number;
  /** iPad / iPhone with sync: questions wait for the Mac (lib/wishes.ts) */
  queue?: boolean;
}

/** download text as a file */
export function downloadText(name: string, text: string, mime = 'text/markdown') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
