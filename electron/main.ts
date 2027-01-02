import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { startAppIcon } from './appIcon';
import { listPicked, readPicked } from './pick';

/*
 * MyStudy for macOS (Electron main process), built like MyCalendar's.
 *
 * The app is the same React UI as `npm run dev`. Instead of the Vite server it runs a small local server on
 * 127.0.0.1:PORT that serves the built UI (dist/) and the same /api routes (server/api.ts: data file, files, Claude,
 * backups, sync, the MyCalendar link). The window loads http://127.0.0.1:PORT, so fetch('/api/…') works unchanged.
 * Data: ~/Library/Application Support/MyStudy/data (server/paths.ts) — the same folder the dev server uses.
 *
 * Dev: MYSTUDY_DEV_URL=http://localhost:5183 → the window loads the Vite dev server instead (hot reload) and no local
 * server is started (Vite already serves /api).
 */

const PACKAGED = app.isPackaged;
// fixed, so the page origin (and its localStorage cache) stays the same between launches
const PORT = Number(process.env.MYSTUDY_PORT ?? (PACKAGED ? 4327 : 4328));
const DEV_URL = process.env.MYSTUDY_DEV_URL;
const DIST = join(app.getAppPath(), 'dist');

// GUI apps start with a minimal PATH; the Claude CLI (Deck Tailor) lives in the usual places
const home = app.getPath('home');
process.env.PATH = [`${home}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].filter(Boolean).join(':');

const APP_SUPPORT_DIR = join(home, 'Library', 'Application Support', 'MyStudy');
app.setName(PACKAGED ? 'MyStudy' : 'MyStudy Dev');
// Electron's own cache/state next to the data folder (data/ itself is only touched through server/api.ts)
app.setPath('userData', PACKAGED ? join(APP_SUPPORT_DIR, 'shell') : join(APP_SUPPORT_DIR, 'dev-shell'));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.bcmap': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

async function startServer(): Promise<Server> {
  // imported here so the API (and the sync it starts) only runs in the app's own server, not with MYSTUDY_DEV_URL
  const { apiHandler } = await import('../server/api');
  const server = createServer((req, res) => {
    apiHandler(req, res, () => {
      // static files from dist/, unknown paths → index.html (single-page app)
      const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
      let file = normalize(join(DIST, path));
      if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
      res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable');
      res.end(readFileSync(file));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

/* window size/position is remembered between launches */
const STATE_FILE = join(APP_SUPPORT_DIR, 'window-state.json');
type Bounds = { x?: number; y?: number; width: number; height: number; maximized?: boolean };
function loadBounds(): Bounds {
  try {
    return { width: 1440, height: 900, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
  } catch {
    return { width: 1440, height: 900 };
  }
}

let win: BrowserWindow | null = null;

/* closing or quitting waits until the page has saved its last words (window.mystudySave in src/store.tsx), but only
 * while it said that something isn't saved yet (electron/preload.ts), and never longer than 5 s */
let unsaved = false;
let quitting = false;
ipcMain.on('unsaved', (_e, on) => (unsaved = on === true));
app.on('before-quit', () => (quitting = true));

/* a page of the app as a PDF: written into a hidden window on the app's own address, so its styles, fonts and pictures load */
ipcMain.handle('pdf', async (e, html: unknown): Promise<Uint8Array> => {
  if (!win || e.sender !== win.webContents || typeof html !== 'string') throw new Error('not allowed');
  const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await w.loadURL(new URL('/api/info', win.webContents.getURL()).href);
    await w.webContents.executeJavaScript(`new Promise((done) => {
      setTimeout(done, 20000);
      document.open();
      document.write(${JSON.stringify(html).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')});
      document.close();
      const pictures = [...document.images].map((i) => i.decode().catch(() => undefined));
      const styles = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.sheet || new Promise((ok) => (l.onload = l.onerror = ok)));
      Promise.all([...pictures, ...styles]).then(() => document.fonts.ready).then(() => setTimeout(done, 50));
    })`);
    return await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
  } finally {
    w.destroy();
  }
});
/* files and folders for the import window */
ipcMain.handle('pick', async (e) => {
  if (!win || e.sender !== win.webContents) throw new Error('not allowed');
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'openDirectory', 'multiSelections'] });
  return r.canceled ? [] : listPicked(r.filePaths);
});
ipcMain.handle('pick-read', (e, full: unknown) => {
  if (!win || e.sender !== win.webContents) throw new Error('not allowed');
  return readPicked(full);
});
async function saveThenClose(w: BrowserWindow, saved: () => void) {
  const save = w.webContents.executeJavaScript('window.mystudySave?.()').catch(() => undefined);
  await Promise.race([save, new Promise((r) => setTimeout(r, 5000))]);
  saved();
  if (w.isDestroyed()) return;
  if (quitting) app.quit();
  else w.close();
}

function createWindow(url: string) {
  const b = loadBounds();
  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 960,
    minHeight: 640,
    title: 'MyStudy',
    backgroundColor: '#17141f',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, preload: join(__dirname, 'preload.cjs') },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win?.show());
  unsaved = false;
  let leaving: 'saving' | 'saved' | null = null; // waits once, whatever the page says afterwards
  win.on('close', (e) => {
    if (!win) return;
    if (leaving === 'saving' || (unsaved && !leaving)) {
      e.preventDefault();
      if (leaving) return;
      leaving = 'saving';
      void saveThenClose(win, () => (leaving = 'saved'));
      return;
    }
    try {
      mkdirSync(APP_SUPPORT_DIR, { recursive: true });
      writeFileSync(STATE_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      /* ignore */
    }
  });
  win.on('closed', () => (win = null));
  // links to other sites open in the default browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target) && !target.startsWith(url)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (!target.startsWith(url)) {
      e.preventDefault();
      if (/^https?:/.test(target)) void shell.openExternal(target);
    }
  });
  void win.loadURL(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(buildMenu());
    // the Dock / Finder icon follows Settings → App logo (electron/appIcon.ts)
    startAppIcon();
    let url = DEV_URL;
    if (!url) {
      try {
        await startServer();
      } catch (e) {
        dialog.showErrorBox('MyStudy', `Could not start the local server on port ${PORT}:\n${(e as Error).message}\n\nIs another copy (or \`npm run app:serve\`) running?`);
        app.quit();
        return;
      }
      url = `http://127.0.0.1:${PORT}/`;
    }
    createWindow(url);
    app.on('activate', () => {
      if (!win) createWindow(url!);
    });
  });

  app.on('window-all-closed', () => app.quit());
}

function buildMenu() {
  const dataDir = process.env.MYSTUDY_DATA_DIR ?? join(APP_SUPPORT_DIR, 'data');
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'Show Data Folder', click: () => void shell.openPath(dataDir) },
        { label: 'Show Backups', click: () => void shell.openPath(process.env.MYSTUDY_BACKUP_DIR ?? join(home, 'Documents', 'MyStudy Backups')) },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
  ]);
}
