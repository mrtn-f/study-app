/** the app's side of cloud sync (the engine itself runs in the local server: server/sync.ts) */
import { api } from './api';

export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  url: string;
  host: string | null;
  hasToken: boolean;
  lastSync: number | null;
  lastError: string | null;
}

export const syncStatus = () => api<SyncStatus>('/api/sync/status');
export const syncNow = () => api<SyncStatus>('/api/sync/now', { method: 'POST' });
export const saveSync = (patch: { url?: string; token?: string; enabled?: boolean }) => api<SyncStatus>('/api/sync/config', { method: 'POST', json: patch });
