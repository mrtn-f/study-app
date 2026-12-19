/*
 * Makes the app icons from the logo SVGs (src/assets/logos/, src/lib/logos.ts):
 *   build/icon.svg + build/icon.png            Mac app icon (electron-builder) = the default logo, Calm μ
 *   build/icon-ios.svg                         iOS main icon source, ios/…/AppIcon.appiconset/AppIcon-512@2x.png
 *   build/app-icons/<id>.png                   Dock / Finder icon per logo (electron/appIcon.ts sets it)
 *   ios/…/Assets.xcassets/AppIcon-<id>.appiconset   iOS alternate icon per logo (src/native/appIcon.ts)
 * The classic logo uses build/icon-classic.svg (Mac) and build/icon-ios-classic.svg (iOS).
 * Run after adding or changing a logo:  node scripts/app-icons.mjs   (needs Playwright's Chromium; python3 with Pillow,
 * when present, removes the alpha channel from the iOS icons as Xcode prefers).
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// CommonJS require, so a global Playwright (NODE_PATH) works too
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const LOGO_DIR = join(ROOT, 'src/assets/logos');
const XC = join(ROOT, 'ios/App/App/Assets.xcassets');
const DEFAULT = 'mu-calm';

const ids = ['classic', ...readdirSync(LOGO_DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4))];
const read = (p) => readFileSync(p, 'utf8');
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const logoSvg = (id) => read(join(LOGO_DIR, `${id}.svg`));

/** a 100 × 100 logo as a macOS icon: rounded tile with the system's margin and a soft shadow */
const macSvg = (svg) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <clipPath id="t"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
    <filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-opacity=".28"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#fff" filter="url(#s)"/>
  <image x="100" y="100" width="824" height="824" clip-path="url(#t)" xlink:href="${uri(svg)}"/>
  <rect x="100.5" y="100.5" width="823" height="823" rx="184.5" fill="none" stroke="#000" stroke-opacity=".08" stroke-width="2"/>
</svg>`;
/** a 100 × 100 logo as a full-bleed iOS icon (iOS rounds the corners itself) */
const iosSvg = (svg) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="1024" viewBox="0 0 1024 1024"><image width="1024" height="1024" xlink:href="${uri(svg)}"/></svg>`;

const macOf = (id) => (id === 'classic' ? read(join(ROOT, 'build/icon-classic.svg')) : macSvg(logoSvg(id)));
const iosOf = (id) => (id === 'classic' ? read(join(ROOT, 'build/icon-ios-classic.svg')) : iosSvg(logoSvg(id)));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
async function png(svg, file, opaque) {
  await page.setContent(`<html><body style="margin:0;background:${opaque ? '#fff' : 'transparent'}"><img src="${uri(svg)}" width="1024" height="1024" style="display:block"></body></html>`);
  await page.waitForFunction(() => document.images[0].complete);
  await page.screenshot({ path: file, omitBackground: !opaque, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
  if (opaque) {
    try {
      execFileSync('python3', ['-c', 'import sys;from PIL import Image;i=Image.open(sys.argv[1]).convert("RGB");i.save(sys.argv[1])', file]);
    } catch {
      /* keep the alpha channel */
    }
  }
}
const iconSet = (file) => JSON.stringify({ images: [{ filename: file, idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'xcode', version: 1 } }, null, 2) + '\n';

// main icons = the default logo
writeFileSync(join(ROOT, 'build/icon.svg'), macOf(DEFAULT));
writeFileSync(join(ROOT, 'build/icon-ios.svg'), iosOf(DEFAULT));
await png(macOf(DEFAULT), join(ROOT, 'build/icon.png'), false);
await png(iosOf(DEFAULT), join(XC, 'AppIcon.appiconset/AppIcon-512@2x.png'), true);

mkdirSync(join(ROOT, 'build/app-icons'), { recursive: true });
for (const id of ids) {
  await png(macOf(id), join(ROOT, `build/app-icons/${id}.png`), false);
  if (id === DEFAULT) continue;
  const dir = join(XC, `AppIcon-${id}.appiconset`);
  mkdirSync(dir, { recursive: true });
  await png(iosOf(id), join(dir, 'icon.png'), true);
  writeFileSync(join(dir, 'Contents.json'), iconSet('icon.png'));
}
await browser.close();
console.log(`app icons: ${ids.length} logos`);
