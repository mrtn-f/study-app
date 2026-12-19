import { app, nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, watchFile } from 'node:fs';
import { join, resolve } from 'node:path';
import { DATA_FILE } from '../server/paths';

/*
 * The Mac app's icon follows Settings → App logo (ui['app.logo'], src/lib/logos.ts). The main process reads the logo
 * from the data file at launch and whenever the file changes (so a logo picked on the iPad arrives through sync too):
 *   - the Dock icon while the app runs (app.dock.setIcon)
 *   - the icon of MyStudy.app itself, for Finder, Launchpad and the Dock while closed (NSWorkspace setIcon via
 *     osascript; only in the installed app — a reinstall resets it, the next launch sets it again)
 * Pictures: build/app-icons/<id>.png (scripts/app-icons.mjs), shipped as extraResources "app-icons".
 */

const KEY = 'app.logo';
const DEFAULT = 'mu-calm';

const ICON_DIR = app.isPackaged ? join(process.resourcesPath, 'app-icons') : join(app.getAppPath(), 'build', 'app-icons');

function pickedLogo(): string {
  try {
    const d = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
    const id = d?.settings?.ui?.[KEY];
    return typeof id === 'string' && id ? id : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** the picture for a logo id (unknown / removed ones → the default, like logoById in the app) */
function iconFile(id: string): string | undefined {
  const safe = /^[a-z0-9-]+$/.test(id) ? id : DEFAULT;
  for (const name of [safe, DEFAULT]) {
    const f = join(ICON_DIR, `${name}.png`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

function setBundleIcon(png: string) {
  if (!app.isPackaged) return;
  const bundle = resolve(app.getPath('exe'), '..', '..', '..');
  if (!bundle.endsWith('.app')) return;
  const js =
    "ObjC.import('AppKit');" +
    `var img = $.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(png)});` +
    `$.NSWorkspace.sharedWorkspace.setIconForFileOptions(img, ${JSON.stringify(bundle)}, 0);`;
  execFile('osascript', ['-l', 'JavaScript', '-e', js], () => {
    /* best effort: a read-only /Applications just keeps the built-in icon */
  });
}

let applied = '';

function apply() {
  const file = iconFile(pickedLogo());
  if (!file || file === applied) return;
  applied = file;
  const img = nativeImage.createFromPath(file);
  if (!img.isEmpty()) app.dock?.setIcon(img);
  setBundleIcon(file);
}

/** call once the app is ready */
export function startAppIcon() {
  if (process.platform !== 'darwin') return;
  apply();
  watchFile(DATA_FILE, { interval: 2000 }, () => apply());
}
