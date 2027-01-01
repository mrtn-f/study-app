/*
 * MyStudy's local API (relative URLs under /api, called by src/lib/api.ts). Mounted by the Vite dev/preview server
 * (vite.config.ts); a Mac app shell would mount the same handler.
 *   GET/PUT /api/data            the dataset (PUT {baseRev, patch} → 409 when Claude/the connector saved in between, 422 when
 *                                the changes don't fit: the window sends {baseRev, data}). GET ?since=<rev> answers
 *                                {rev, patch} when it still knows that version (src/lib/patch.ts)
 *                                503 {trouble: damaged | missing} while the data file can't be read (server/store.ts)
 *   GET     /api/data/rev        cheap change check (the app polls it)
 *   GET     /api/versions/<itemId>[/<versionId>]  earlier versions of a note;  POST keeps a state before a restore
 *   POST    /api/files?id=…      upload bytes of an imported file;  GET /api/files/<id> serves it
 *   GET     /api/calendar/today  MyCalendar's appointments + habits for today
 *   GET     /api/calendar/exams  appointments ahead that look like exams (exam plan)
 *   POST    /api/calendar/tick   tick the chosen review habit in MyCalendar
 *   GET     /api/calendar/uni    ticks the uni tasks whose linked files were reviewed, then MyCalendar's uni tasks
 *   (PUT /api/data and the minute timer also write finished focus rounds to MyCalendar, server/calendar.ts)
 *   GET     /api/claude/status   which way to Claude is available;  POST /api/claude/key  save / remove the API key
 *   POST    /api/claude/tailor   Deck Tailor: text in → Card Markdown out
 *   POST    /api/claude/quiz     Create quiz: document texts in → quiz in Card Markdown out
 *   POST    /api/claude/write    a summary / exercises from documents → { markdown } (claudeWrite.ts)
 *   POST    /api/claude/library/words, /api/claude/library   Ask your library: search words, then the answer
 *   POST    /api/claude/ask      Ask Claude about a card / quiz question / document / selection → { answer }
 *   POST    /api/claude/ask/summary   a shorter question + answer for saving → { question, answer }
 *   POST    /api/claude/labels   a picture and boxes on it → { labels } (server/labels.ts)
 *   GET     /api/info            data folder + connector path (Settings)
 *   GET     /api/backup          default folder + connected drives;  POST /api/backup {dir}  make a backup now
 *   GET     /api/image-proxy?url=…  a web picture for a paste (no CORS on the server), local only
 *   GET     /api/clipboard/rich  text + pictures of the Mac's clipboard (RTFD from Notes, Pages …), Mac only
 *   POST    /api/backup/pick     the Mac's folder window → {path} ('' = cancelled)
 *   GET     /api/backup/list?dir=…  backups found there (+ default folder, drives);  POST /api/backup/restore {path}
 *   POST    /api/backup/start-empty   only while the data file is damaged or missing: begin with an empty library
 *   GET     /api/sync/status     cloud sync state;  POST /api/sync/config {url?, token?, enabled?};  POST /api/sync/now
 *   GET     /api/thumbs/<id>     preview picture of a document (always local, synced);  POST /api/thumbs?id=… saves one
 *   POST    /api/sync/config     also {storage: local|recent|cloud, download: complete|dynamic, crossDevice (owner
 *                                only), takeRemote};  POST /api/sync/download-all  fetch every file the mode keeps
 *   GET     /api/sync/code       connection code for the iPad / iPhone app (url + token, this Mac only)
 * Only the app's own page may call it (`ownPage`): a website open in a browser on this Mac can reach 127.0.0.1 too.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { askClaude, askImages, askPrompt, askSummaryPrompt, claudeStatus, cleanMarkdown, quizImages, quizPrompt, saveKey, tailorPrompt, type AskRequestBody, type QuizRequestBody, type TailorRequest } from './claude';
import { readLabels, type LabelsRequest } from './labels';
import { libraryAnswerPrompt, libraryWordsPrompt, parseWords, type LibraryAnswerBody } from './claudeLibrary';
import { writeImages, writePrompt, type WriteRequestBody } from './claudeWrite';
import { parseSummary } from '../src/lib/asks';
import { calendarCourses, calendarExams, calendarToday, linkOn, syncFocus, syncUniTasks, tickHabit } from './calendar';
import { currentRev, dataFor, dataTrouble, DataTrouble, filePath, peekData, saveFile, saveFrom, saveThumb, thumbPath, withLock, writeData } from './store';
import { emptyDataset } from '../src/types';
import { resolve } from 'node:path';
import { keepState, versionList } from './versions';
import { versionsReply } from '../src/lib/versionsApi';
import { DATA_DIR, DATA_FILE } from './paths';
import { backupNow, chooseFolder, DEFAULT_BACKUP_DIR, listBackups, listVolumes, restoreBackup } from './backup';
import { downloadAll, ensureLocal, kick, noteUse, readSyncConf, saveSyncConf, setCrossDevice, startSync, syncAfterRecovery, syncStatus, windowSeen } from './sync';
import { readRichClipboard } from './clipboard';

startSync();
// reviews that arrive from the iPad / iPhone while no window is open still tick their uni tasks
setInterval(() => {
  try {
    if (existsSync(DATA_FILE)) syncUniTasks(peekData());
    syncFocus();
  } catch {
    /* next time */
  }
}, 60_000).unref?.();

type Next = () => void;

function readBody(req: IncomingMessage, limit = 300 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

const isLocal = (req: IncomingMessage) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

/**
 * The request comes from MyStudy's own page, or from a program without a page (the connector's tests, curl):
 *   Host             localhost, an IP address or a .local name, never a domain (a website can point its own at 127.0.0.1)
 *   Origin           sent by every page that writes: must be this server's own
 *   Sec-Fetch-Site   sent with everything a browser loads: another site's page or picture tag is refused
 */
export function ownPage(h: IncomingMessage['headers']): boolean {
  const host = h.host ?? '';
  const name = host.replace(/:\d+$/, '').toLowerCase();
  if (host && !(name === 'localhost' || name.endsWith('.local') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || /^\[[0-9a-f:.]+\]$/.test(name))) return false;
  if (h.origin !== undefined && h.origin !== `http://${host}` && h.origin !== `https://${host}`) return false;
  const site = h['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

export function apiHandler(req: IncomingMessage, res: ServerResponse, next: Next) {
  const url = req.url ?? '';
  if (!url.startsWith('/api/')) return next();
  if (!ownPage(req.headers)) return json(res, { error: 'Only MyStudy itself can use this.' }, 403);
  void route(req, res, url).catch((e) => (e instanceof DataTrouble ? json(res, { error: e.message, trouble: e.kind }, 503) : json(res, { error: (e as Error).message }, 500)));
}

async function route(req: IncomingMessage, res: ServerResponse, url: string) {
  const path = url.split('?')[0];
  const q = new URLSearchParams(url.split('?')[1] ?? '');

  if (path === '/api/data/rev') {
    windowSeen();
    return json(res, { rev: currentRev() });
  }
  if (path === '/api/data' && req.method === 'GET') {
    const d = dataFor(Number(q.get('since')) || undefined); // throws (→ 503) when the file is damaged or gone
    if (!existsSync(DATA_FILE)) {
      res.statusCode = 204;
      return void res.end();
    }
    return json(res, d);
  }
  if (path === '/api/data' && req.method === 'PUT') {
    const { baseRev, data, patch } = JSON.parse((await readBody(req)).toString('utf8'));
    const r = saveFrom(baseRev, data ?? null, patch);
    if ('newer' in r) return json(res, dataFor(), 409);
    if ('again' in r) return json(res, { error: 'Send everything.' }, 422);
    dataFor(); // the window has this version now
    if (r.healed) syncAfterRecovery();
    // a focus round that just ended goes to MyCalendar right after this save
    if (peekData().focus?.some((x) => !x.eventId))
      setImmediate(() => {
        try {
          syncFocus();
        } catch {
          /* the minute timer tries again */
        }
      });
    return json(res, { rev: r.rev });
  }

  if (path.startsWith('/api/versions/')) {
    const r = await versionsReply(path, req.method, async () => (await readBody(req)).toString('utf8'), {
      list: versionList,
      // under the data file's lock like every other version write
      keep: (id, s) => withLock(() => keepState(id, s, 'restore')),
    });
    return json(res, r.body, r.status);
  }

  if (path === '/api/files' && req.method === 'POST') {
    const id = q.get('id') ?? '';
    if (!filePath(id)) return json(res, { error: 'bad id' }, 400);
    saveFile(id, await readBody(req));
    return json(res, { ok: true });
  }
  if (path.startsWith('/api/thumbs/') && req.method === 'GET') {
    const p = thumbPath(decodeURIComponent(path.slice('/api/thumbs/'.length)));
    if (!p || !existsSync(p)) {
      res.statusCode = 404;
      res.setHeader('Cache-Control', 'no-store');
      return void res.end();
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' });
    return void createReadStream(p).pipe(res);
  }
  if (path === '/api/thumbs' && req.method === 'POST') {
    try {
      saveThumb(q.get('id') ?? '', await readBody(req));
      return json(res, { ok: true });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 400);
    }
  }
  if (path.startsWith('/api/files/') && req.method === 'GET') {
    const id = decodeURIComponent(path.slice('/api/files/'.length));
    const p = filePath(id);
    // not on this Mac (dynamic download, or it lives in the cloud): fetch it first
    if (p && !existsSync(p)) await ensureLocal(id);
    if (p && q.get('preview') !== '1') noteUse(id);
    if (!p || !existsSync(p)) {
      res.statusCode = 404;
      return void res.end();
    }
    res.setHeader('Content-Length', String(statSync(p).size));
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    const mime = q.get('type');
    if (mime && /^[\w.+-]+\/[\w.+-]+$/.test(mime)) res.setHeader('Content-Type', mime);
    return void createReadStream(p).pipe(res);
  }

  if (path === '/api/info')
    return json(res, { dataDir: DATA_DIR, mcp: resolve(process.cwd(), 'mcp/study-mcp.mjs'), node: process.execPath, mcpBuilt: existsSync(resolve(process.cwd(), 'mcp/study-mcp.mjs')) });
  // Settings → MyCalendar decides what is linked; `?setup=1` = the setup itself looks whether MyCalendar is there
  const setup = q.get('setup') === '1';
  if (path === '/api/calendar/today') {
    return json(res, setup || linkOn('calendarToday') ? calendarToday() : { connected: false, off: true, reason: 'Turned off in Settings', events: [], habits: [] });
  }
  if (path === '/api/calendar/exams') return json(res, setup || linkOn('calendarExams') ? calendarExams() : { connected: false, exams: [] });
  if (path === '/api/calendar/courses') return json(res, setup || linkOn('calendarCourses') ? calendarCourses() : { connected: false, courses: [] });
  if (path === '/api/calendar/uni') {
    const r = syncUniTasks(existsSync(DATA_FILE) ? peekData() : { items: [] });
    return json(res, r ? { connected: true, tasks: r.tasks } : { connected: false, tasks: [] });
  }
  if (path === '/api/calendar/tick' && req.method === 'POST') {
    const { habitId } = JSON.parse((await readBody(req)).toString('utf8'));
    return json(res, { ok: linkOn() && tickHabit(String(habitId)) });
  }

  // a picture from the web for a paste (Notion, web pages): the page itself is stopped by CORS, this server isn't
  if (path === '/api/image-proxy' && req.method === 'GET') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const target = new URL(req.url ?? '', 'http://x').searchParams.get('url') ?? '';
    if (!/^https?:\/\//i.test(target)) return json(res, { error: 'bad url' }, 400);
    try {
      const r = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
      const type = r.headers.get('content-type') ?? '';
      if (!r.ok || !type.startsWith('image/')) return json(res, { error: `not a picture (${r.status})` }, 502);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 40 * 1024 * 1024) return json(res, { error: 'too big' }, 413);
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
      return void res.end(buf);
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  // pictures on the Mac's clipboard that the page can't see (Apple Notes, Pages, TextEdit …); server/clipboard.ts
  if (path === '/api/clipboard/rich') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    return json(res, await readRichClipboard());
  }
  if (path === '/api/claude/status') return json(res, await claudeStatus());
  if (path === '/api/claude/key' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const { key } = JSON.parse((await readBody(req)).toString('utf8'));
    saveKey(String(key ?? '').trim());
    return json(res, await claudeStatus());
  }
  if (path === '/api/claude/tailor' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 20 * 1024 * 1024)).toString('utf8')) as TailorRequest;
    const { system, prompt } = tailorPrompt(r);
    try {
      return json(res, { markdown: cleanMarkdown(await askClaude(system, prompt)) });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/claude/quiz' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 60 * 1024 * 1024)).toString('utf8')) as QuizRequestBody;
    const { system, prompt } = quizPrompt(r);
    try {
      return json(res, { markdown: cleanMarkdown(await askClaude(system, prompt, quizImages(r))) });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/claude/write' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 40 * 1024 * 1024)).toString('utf8')) as WriteRequestBody;
    const { system, prompt } = writePrompt(r);
    try {
      return json(res, { markdown: cleanMarkdown(await askClaude(system, prompt, writeImages(r), r.kind === 'review' ? 20 * 60_000 : undefined /* a whole lecture explained takes longer */)) });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if ((path === '/api/claude/library/words' || path === '/api/claude/library') && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8')) as LibraryAnswerBody;
    if (!r.question?.trim()) return json(res, { error: 'Write a question first.' }, 400);
    try {
      const words = path.endsWith('words');
      const { system, prompt } = words ? libraryWordsPrompt(r) : libraryAnswerPrompt(r);
      const out = await askClaude(system, prompt);
      return json(res, words ? { words: parseWords(out) } : { answer: out.trim() });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/claude/ask' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 40 * 1024 * 1024)).toString('utf8')) as AskRequestBody;
    if (!r.question?.trim()) return json(res, { error: 'Write a question first.' }, 400);
    const { system, prompt } = askPrompt(r);
    try {
      return json(res, { answer: (await askClaude(system, prompt, askImages(r))).trim() });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/claude/ask/summary' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req)).toString('utf8')) as { question: string; answer: string };
    const { system, prompt } = askSummaryPrompt(r);
    try {
      const s = parseSummary(await askClaude(system, prompt));
      return s ? json(res, { question: s.q, answer: s.a }) : json(res, { error: 'Claude’s summary could not be read. Try again.' }, 502);
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/claude/labels' && req.method === 'POST') {
    const r = JSON.parse((await readBody(req, 20 * 1024 * 1024)).toString('utf8')) as LabelsRequest;
    try {
      return json(res, { labels: await readLabels(r) });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 502);
    }
  }
  if (path === '/api/backup' && req.method === 'GET') return json(res, { defaultDir: DEFAULT_BACKUP_DIR, volumes: listVolumes() });
  if (path === '/api/backup' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const { dir } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    try {
      return json(res, backupNow(typeof dir === 'string' ? dir : undefined));
    } catch (e) {
      return json(res, { error: (e as Error).message }, 400);
    }
  }
  if (path === '/api/backup/pick' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    try {
      return json(res, { path: await chooseFolder() });
    } catch (e) {
      return json(res, { error: (e as Error).message }, 400);
    }
  }
  if (path === '/api/backup/list' && req.method === 'GET') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const q = new URL(url, 'http://x').searchParams;
    return json(res, { backups: listBackups(q.getAll('dir')) });
  }
  if (path === '/api/backup/restore' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const { path: p } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    if (typeof p !== 'string' || !p.trim()) return json(res, { error: 'Choose a backup' }, 400);
    try {
      const r = restoreBackup(p);
      if (r.recovered) syncAfterRecovery();
      return json(res, r);
    } catch (e) {
      return json(res, { error: (e as Error).message }, 400);
    }
  }
  if (path === '/api/backup/start-empty' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    if (!dataTrouble()) return json(res, { error: 'Your data is fine, so there is nothing to start over.' }, 400);
    const rev = writeData(emptyDataset(), { rev: 100_000 });
    syncAfterRecovery();
    return json(res, { rev });
  }
  if (path === '/api/sync/status') return json(res, syncStatus());
  if (path === '/api/sync/config' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const b = JSON.parse((await readBody(req)).toString('utf8') || '{}') as {
      url?: string;
      token?: string;
      enabled?: boolean;
      storage?: string;
      download?: string;
      crossDevice?: boolean;
      takeRemote?: boolean;
    };
    if (b.crossDevice !== undefined) {
      if (!syncStatus().primary) return json(res, { error: 'Only the Mac that owns the cloud can change this.' }, 403);
      setCrossDevice(!!b.crossDevice);
    }
    saveSyncConf({
      url: b.url,
      token: b.token,
      enabled: b.enabled === undefined ? undefined : !!b.enabled,
      storage: b.storage as never,
      download: b.download as never,
      takeRemote: b.takeRemote,
    });
    return json(res, syncStatus());
  }
  if (path === '/api/sync/download-all' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    return json(res, { queued: downloadAll(), ...syncStatus() });
  }
  if (path === '/api/sync/code') {
    // the iPad / iPhone app connects with this (Settings → Sync → Copy connection code); only from this Mac
    if (!isLocal(req)) return json(res, { error: 'only from this Mac' }, 403);
    const c = readSyncConf();
    if (!c?.url || !c.token) return json(res, { error: 'Set up sync first.' }, 400);
    return json(res, { code: 'mystudy1:' + Buffer.from(JSON.stringify({ url: c.url, token: c.token })).toString('base64') });
  }
  if (path === '/api/sync/now' && req.method === 'POST') {
    await kick();
    return json(res, syncStatus());
  }
  res.statusCode = 404;
  res.end();
}
