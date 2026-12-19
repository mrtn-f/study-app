/** the app's side of cloud sync (the engine itself runs in the local server: server/sync.ts; on the iPad / iPhone in
 *  src/native/sync.ts). Storage modes: src/lib/storageModes.ts */
import { api } from './api';
import type { DownloadMode, StorageMode } from './storageModes';

export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  url: string;
  host: string | null;
  hasToken: boolean;
  lastSync: number | null;
  lastError: string | null;
  /** files on this device */
  storage: StorageMode;
  download: DownloadMode;
  /** this Mac owns the cloud and decides about cross-device sync */
  primary: boolean;
  /** other devices may sync (set on the owner, stored in the dataset) */
  crossDevice: boolean;
  /** not the owner and cross-device sync is off: nothing is synced */
  paused: boolean;
  files: { total: number; local: number; cloudOnly: number };
  /** files still being downloaded in the background */
  downloading: number;
}

export interface SyncPatch {
  url?: string;
  token?: string;
  enabled?: boolean;
  storage?: StorageMode;
  download?: DownloadMode;
  crossDevice?: boolean;
  /** joining: take the cloud's data instead of combining it with this device's */
  takeRemote?: boolean;
}

export const syncStatus = () => api<SyncStatus>('/api/sync/status');
export const syncNow = () => api<SyncStatus>('/api/sync/now', { method: 'POST' });
export const saveSync = (patch: SyncPatch) => api<SyncStatus>('/api/sync/config', { method: 'POST', json: patch });
/** fetch every file this device's storage mode keeps, in the background */
export const downloadAllFiles = () => api<SyncStatus & { queued: number }>('/api/sync/download-all', { method: 'POST' });
/** Mac: the code the iPad / iPhone app connects with */
export const connectionCode = () => api<{ code: string }>('/api/sync/code').then((r) => r.code);
/** iPad / iPhone: connect with a code from the Mac (src/native/api.ts); takeRemote = replace this device's data */
export const connectWithCode = (code: string, takeRemote?: boolean) => api<SyncStatus>('/api/sync/config', { method: 'POST', json: { code, takeRemote } });

/* the app asks for a round as soon as the connection is back (the Mac's server can't see the network state) */
if (typeof window !== 'undefined') window.addEventListener('online', () => void syncNow().catch(() => undefined));
