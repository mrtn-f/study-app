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
/** Mac: the code the iPad / iPhone app connects with */
export const connectionCode = () => api<{ code: string }>('/api/sync/code').then((r) => r.code);
/** iPad / iPhone: connect with a code from the Mac (src/native/api.ts) */
export const connectWithCode = (code: string) => api<SyncStatus>('/api/sync/config', { method: 'POST', json: { code } });
