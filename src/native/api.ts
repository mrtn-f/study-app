/*
 * The iPad / iPhone app has no local server. This answers the app's /api calls (src/lib/api.ts) on the device, the
 * same way src/demo.ts does for the browser preview, so the shared UI and store work unchanged:
 *   /api/data, /api/data/rev   the dataset in the app's Documents folder (rev + 409, only the changes, like server/api.ts)
 *   /api/files                 PDFs / images on the device (storage.ts), fetched from the cloud when missing
 *   /api/sync/*                cloud sync with the Azure backend (sync.ts), set up with the Mac's connection code
 *   /api/backup                "Back up now" = the share sheet with the data file (save it to Files, AirDrop …)
 *   /api/backup/list, /restore the automatic copies on the device (copies.ts)
 *   /api/claude                through the cloud backend when it has an API key (claude.ts), else questions wait in the synced data for the Mac (lib/wishes.ts)
 *   /api/calendar              not on the device
 * Installed by main.tsx before the app renders (only in the native build).
 */
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { IN_SHELL } from './platform';
import { openDeviceStore, deviceStore } from './storage';
import { decodeCode, downloadAll, ensureFile, kick, loadSync, localDoc, markSeeded, recoverWith, saveConf, saveLocal, saveThumb, syncStatus, thumbBlob, trouble, type Doc } from './sync';
import { copies, keepBeforeRestore, readCopy } from './copies';
import { keepState, versionList } from './versions';
import { versionsReply } from '../lib/versionsApi';
import { applyPatch, PatchMismatch, type Patch } from '../lib/patch';
import { emptyDataset } from '../types';
import { claudeRoute } from '../lib/claudeRoutes';
import { askInCloud, claudeStatus } from './claude';

const reply = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** the dataset as it is, not as text and back: both sides never change it in place (src/lib/api.ts) */
const whole = (doc: Doc, status = 200) => Object.assign(new Response(null, { status }), { direct: doc, text: async () => JSON.stringify(doc), json: async () => JSON.parse(JSON.stringify(doc)) as unknown });

const ON_MAC = 'This only runs on your Mac right now (Settings → Claude says why). What is made there syncs here.';

async function backupShare() {
  const name = `MyStudy backup ${new Date().toISOString().slice(0, 10)}.json`;
  const text = JSON.stringify(localDoc ?? {}, null, 1);
  if (!IN_SHELL) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    return { path: name, at: Date.now() };
  }
  const { uri } = await Filesystem.writeFile({ path: name, directory: Directory.Cache, data: text, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [uri] });
  return { path: 'the place you picked in the share sheet', at: Date.now() };
}

export async function installNativeApi() {
  await openDeviceStore();
  await loadSync();
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = /^(?:\.?\/|capacitor:\/\/localhost\/|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/)?(api\/[^?]*)/.exec(url);
    if (!m || /^(blob|data):/.test(url) || /^https?:\/\/(?!localhost|127\.0\.0\.1)/.test(url)) return realFetch(input, init);
    const path = '/' + m[1];
    const q = new URLSearchParams(url.split('?')[1] ?? '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = () => (typeof init?.body === 'string' ? JSON.parse(init.body) : {});
    try {
      if (path === '/api/data/rev') return reply({ rev: Number(localDoc?.rev ?? 0) });
      if (path === '/api/data' && method === 'GET') {
        // a fresh device that is already connected: wait for the first download instead of making example pages
        if (!localDoc && syncStatus().enabled) await kick();
        if (trouble) return reply({ error: 'MyStudy’s data on this device can’t be read. Nothing was changed.', trouble }, 503);
        return localDoc ? whole(localDoc) : new Response(null, { status: 204 });
      }
      if (path === '/api/data' && method === 'PUT') {
        const { baseRev, data, patch } = body() as { baseRev?: number; data?: Doc; patch?: Patch };
        if (trouble) return reply({ error: 'MyStudy’s data on this device can’t be read. Nothing was changed.', trouble }, 503);
        const cur = Number(localDoc?.rev ?? 0);
        if (localDoc && baseRev !== undefined && cur > baseRev) return whole(localDoc, 409);
        const first = !localDoc;
        let next = data;
        if (!next)
          try {
            if (!localDoc || !patch || cur !== baseRev) throw new PatchMismatch();
            next = applyPatch(localDoc, patch);
          } catch {
            return reply({ error: 'Send everything.' }, 422);
          }
        await saveLocal({ ...next, rev: cur + 1 });
        if (first) markSeeded(cur + 1);
        return reply({ rev: cur + 1 });
      }
      if (path.startsWith('/api/versions/')) {
        const r = await versionsReply(path, method, () => String(init?.body ?? ''), { list: versionList, keep: (id, s) => keepState(id, s, 'restore') });
        return reply(r.body, r.status);
      }
      if (path === '/api/files' && method === 'POST') {
        const id = q.get('id') ?? '';
        const b = init?.body;
        await deviceStore().saveFile(id, b instanceof Blob ? b : new Blob([b as BlobPart]));
        return reply({ ok: true });
      }
      if (path.startsWith('/api/thumbs/')) {
        const blob = await thumbBlob(decodeURIComponent(path.slice('/api/thumbs/'.length)));
        return blob ? new Response(blob, { status: 200, headers: { 'Content-Type': 'image/jpeg' } }) : new Response(null, { status: 404 });
      }
      if (path === '/api/thumbs' && method === 'POST') {
        const b = init?.body;
        await saveThumb(q.get('id') ?? '', b instanceof Blob ? b : new Blob([b as BlobPart]));
        return reply({ ok: true });
      }
      if (path.startsWith('/api/files/')) {
        const id = decodeURIComponent(path.slice('/api/files/'.length));
        await ensureFile(id);
        const blob = await deviceStore().fileBlob(id);
        return blob ? new Response(blob, { status: 200 }) : new Response(null, { status: 404 });
      }
      if (path === '/api/calendar/today') return reply({ connected: false, reason: 'MyCalendar is read on your Mac. Open MyStudy there to see today’s appointments.', events: [], habits: [] });
      if (path === '/api/calendar/exams') return reply({ connected: false, exams: [] });
      if (path === '/api/calendar/courses') return reply({ connected: false, courses: [] });
      if (path === '/api/calendar/uni') return reply({ connected: false, tasks: [] });
      if (path === '/api/calendar/tick') return reply({ ok: false });
      if (path === '/api/claude/status') return reply(await claudeStatus());
      if (path.startsWith('/api/claude/') && path !== '/api/claude/key' && method === 'POST') {
        const st = await claudeStatus();
        if (!st.available) return reply({ error: st.queue ? ON_MAC : st.reason }, 502);
        const r = await claudeRoute(path, body(), askInCloud);
        if (r) return reply(r.body, r.status);
      }
      if (path === '/api/backup' && method === 'GET') return reply({ defaultDir: 'Share sheet (Files, iCloud Drive, AirDrop …)', volumes: [], device: true });
      if (path === '/api/backup' && method === 'POST') return reply(await backupShare());
      if (path === '/api/backup/list') return reply({ backups: copies() });
      if (path === '/api/backup/restore' && method === 'POST') {
        const d = await readCopy(String((body() as { path?: string }).path ?? ''));
        if (!d) return reply({ error: 'That copy can’t be read. Try another one.' }, 400);
        if (localDoc) await keepBeforeRestore(localDoc);
        await recoverWith({ ...(d as Doc), rev: Math.max(Number(localDoc?.rev ?? 0), Number(d.rev ?? 0)) + 1 });
        return reply({ safety: '' });
      }
      if (path === '/api/backup/start-empty' && method === 'POST') {
        if (!trouble) return reply({ error: 'Your data is fine, so there is nothing to start over.' }, 400);
        await recoverWith({ ...emptyDataset(), rev: 1 } as unknown as Doc);
        return reply({ rev: 1 });
      }
      if (path === '/api/sync/status') return reply(syncStatus());
      if (path === '/api/sync/config' && method === 'POST') {
        const b = body() as { url?: string; token?: string; enabled?: boolean; code?: string; storage?: string; download?: string; takeRemote?: boolean };
        if (b.code !== undefined) {
          const c = decodeCode(b.code);
          if (!c) return reply({ error: 'That is not a MyStudy connection code.' }, 400);
          await saveConf({ ...c, enabled: true, takeRemote: b.takeRemote });
        } else
          await saveConf({
            url: b.url,
            token: b.token,
            enabled: b.enabled === undefined ? undefined : !!b.enabled,
            storage: b.storage as never,
            download: b.download as never,
            takeRemote: b.takeRemote,
          });
        return reply(syncStatus());
      }
      if (path === '/api/sync/download-all' && method === 'POST') return reply({ queued: downloadAll(), ...syncStatus() });
      if (path === '/api/sync/now' && method === 'POST') {
        await kick();
        return reply(syncStatus());
      }
      if (path === '/api/info') return reply({ dataDir: 'In the MyStudy app on this device', mcp: '', node: '', mcpBuilt: false, device: true });
      return reply({ error: 'not available on this device' }, 404);
    } catch (e) {
      return reply({ error: (e as Error).message }, 500);
    }
  };
}
