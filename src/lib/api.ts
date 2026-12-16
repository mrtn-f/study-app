/** calls to the local API (server/api.ts). VITE_API_BASE empty = same origin. */
import { DEMO, demoFileUrl, demoUpload } from '../demo';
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
  DEMO ? demoFileUrl(fileId) :
  `${BASE}/api/files/${encodeURIComponent(fileId)}${mime ? `?type=${encodeURIComponent(mime)}` : ''}`;

export async function uploadFile(fileId: string, blob: Blob) {
  if (DEMO) return demoUpload(fileId, blob);
  const res = await fetch(`${BASE}/api/files?id=${encodeURIComponent(fileId)}`, { method: 'POST', body: blob });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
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
