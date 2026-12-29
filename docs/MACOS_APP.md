# MyStudy for macOS

The desktop app is the same React UI in an Electron window (`electron/main.ts`), built the same way as MyCalendar's.

## Build and install

On the Mac, in the repo:

```sh
npm install
npm run app:release
```

`app:release` = `app:build` (Vite build + `electron/dist/main.cjs` + electron-builder → `release/mac-arm64/MyStudy.app`)
and `app:install` (`scripts/install-app.sh`: quits a running copy, copies it to `/Applications`, signs it ad hoc so
Apple Silicon runs it without a developer account, removes the quarantine flag and opens it). Run it again after
pulling changes. Your data is not touched.

Other scripts:

- `npm run app:dev`: Electron window on the Vite dev server (`npm run dev` must be running, hot reload).
- `npm run app:serve`: build and run from the repo without installing (port 4328, own window state).

## How it works

- The main process starts a local server on `127.0.0.1:4327` (4328 when run from the repo). It serves `dist/` and the
  same `/api` routes as the dev server (`server/api.ts`: data file, files, Deck Tailor, backups, sync, MyCalendar link).
  The window loads that address, so the UI needs no changes.
- Data stays in `~/Library/Application Support/MyStudy/data`, the same folder as `npm run dev`, so both stay in step
  through the usual rev polling. Closing or quitting waits (at most 5 s) while something isn't saved yet
  (`electron/preload.ts` → `saveThenClose` in main.ts). Window size: `window-state.json` next to it. Electron's cache: `shell/`.
- The package holds only `dist/`, `electron/dist/` and `package.json`, **no `node_modules`**: Vite and esbuild bundle
  every library. A new dependency of the main process or the connector has to be bundled too (nothing but `electron` is
  `--external` in `build:electron`).
- The Claude connector bundle ships inside the app (`Contents/Resources/mcp/study-mcp.mjs`).
- File menu: Show Data Folder, Show Backups. Links to other sites open in the default browser.
- Icon: `build/icon.svg` → `build/icon.png` (1024 px; electron-builder makes the `.icns`) = the default logo, Calm μ.
  Settings → App logo switches the Dock and Finder icon at run time (`electron/appIcon.ts`, pictures in
  `build/app-icons/`). All icon pictures come from `node scripts/app-icons.mjs`.
