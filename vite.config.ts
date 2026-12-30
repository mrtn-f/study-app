import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { apiHandler } from './server/api';

/** the local API (server/api.ts) on the dev and preview server; data in ~/Library/Application Support/MyStudy */
function localApi(): Plugin {
  return {
    name: 'mystudy-api',
    configureServer: (server) => void server.middlewares.use(apiHandler),
    configurePreviewServer: (server) => void server.middlewares.use(apiHandler),
  };
}

/** KaTeX's CSS also lists .woff and .ttf files after each .woff2; every system the app runs on reads woff2, so they stay out */
function woff2Only(): Plugin {
  return {
    name: 'mystudy-woff2-only',
    enforce: 'pre',
    transform: (code, id) => (/katex(\.min)?\.css$/.test(id) ? { code: code.replace(/,url\([^)]*\) format\(["'](woff|truetype)["']\)/g, ''), map: null } : undefined),
  };
}

/** libraries in chunks of their own: smaller main bundle, and they stay cached when only the app code changes */
const VENDOR: [string, RegExp][] = [
  // the polyfills share React's chunk so they still run before any library code (src/polyfills.ts)
  ['vendor', /\/node_modules\/(react|react-dom|scheduler|core-js)\/|\/src\/polyfills\.ts$/],
  ['katex', /\/node_modules\/katex\//],
  ['highlight', /\/node_modules\/highlight\.js\//],
  ['markdown', /\/node_modules\/marked\//],
  ['capacitor', /\/node_modules\/@capacitor\//],
];
function manualChunks(id: string) {
  for (const [name, re] of VENDOR) if (re.test(id)) return name;
}

export default defineConfig({
  plugins: [react(), localApi(), woff2Only()],
  base: './',
  // loaded with the first diagram (lib/mermaid.ts); found up front so the dev server doesn't reload the page then
  optimizeDeps: { include: ['mermaid'] },
  server: { port: 5183, strictPort: true },
  preview: { port: 4183, strictPort: true },
  // pdf.js (~500 kB) is the largest chunk and loads only when a PDF is opened
  build: { chunkSizeWarningLimit: 600, rollupOptions: { output: { manualChunks } } },
});
