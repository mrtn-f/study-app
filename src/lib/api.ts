/** calls to the local API (server/api.ts). VITE_API_BASE empty = same origin. */
import { useEffect, useState } from 'react';
import { DEMO, demoFileUrl, demoUpload } from '../demo';
import { demoState, hasDemoFile } from './demoData';
import { NATIVE } from '../native/platform';
import { deviceStore } from '../native/storage';
import { ensureFile as ensureDeviceFile } from '../native/sync';
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(BASE + path, {
    ...rest,
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers ?? {}) } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = new Error((body as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`) as Error & { status: number; body: unknown };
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
}

/** download text as a file */
export function downloadText(name: string, text: string, mime = 'text/markdown') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
