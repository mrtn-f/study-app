# MyStudy on the iPad and iPhone

The iPad / iPhone app is the same React app as the Mac version, wrapped with **Capacitor** (`capacitor.config.ts`,
`ios/` = the Xcode project). It is built from the same source, so every feature that lands in `main` is in the next
iPad / iPhone build — nothing has to be ported by hand.

```
iPad / iPhone app ──HTTPS + key──▶ Azure Function ◀──sync engine── Mac app (data folder, Claude connector, MyCalendar)
 (data + PDFs on the device,        (Blob Storage)
  works offline, catches up later)
```

## How it is put together

| Part | Where | What it does |
| --- | --- | --- |
| Native shell | `ios/`, `capacitor.config.ts` | Xcode project (Swift Package Manager, UIScene lifecycle for the iOS 27 SDK), icon, Info.plist |
| Native build | `npm run ios:build` → `dist-ios/` | `VITE_NATIVE=1` build of the normal app |
| On-device API | `src/native/api.ts` | answers the app's `/api/...` calls on the device (there is no local server), like `src/demo.ts` does for the browser preview — so the store and every page work unchanged |
| Storage | `src/native/storage.ts` | the dataset + PDFs / images in the app's Documents folder (Capacitor Filesystem). iOS never clears it like web storage, and it is in the device backup. Files are shown straight from disk |
| Sync | `src/native/sync.ts` | the same rules as the Mac's `server/sync.ts`: push / pull every few seconds, item-wise merge (`src/lib/merge.ts`) when both sides changed, files uploaded once and downloaded when needed |
| Start-up | `src/native/boot.ts` | device class on `<html data-native data-device>`, no page zoom, keyboard, long-press menus |
| iPad frame | `src/native/TabletShell.tsx`, `src/lib/menuBar.ts`, `src/styles/tablet.css` | the window fills the screen; one floating bar with the sections, Search, New (+) and More, dragged to any edge (`ui['tablet.dock']`); More → Show the sidebar turns it into a sidebar (`ui['tablet.sidebar']`) |
| iPhone frame | `src/native/PhoneShell.tsx`, `src/styles/mobile.css` | floating glass tab bar (Start + the first three sections + More) with a round Search button beside it; shrinks while scrolling down. Library one file at a time |
| Hold menus | `src/native/longPress.ts` | holding something opens its menu; the held thing lifts over a blurred page and the menu moves beside it |

Everything iOS-only lives in `src/native/` and `src/styles/mobile.css`; the shared code only checks `NATIVE` in a few
places (`src/lib/api.ts` file URLs, Settings → Sync, the navigator's hover mode, the Start page's calendar card).

### Why the data works this way

The Mac keeps the main copy in `~/Library/Application Support/MyStudy`, and the Claude connector and MyCalendar link
read it there. An iPad can't reach that folder, and the Mac isn't always on, so each device keeps **its own full copy**
and they meet in the **Azure backend you already have** (`azure/functions`, the same one the Mac's sync uses):

- **Works offline:** everything is on the device. Changes made offline are uploaded when the connection is back.
- **Both changed:** merged down to single fields and lines: a card edited on the Mac and reviewed on the iPad keeps both,
  so does a note edited in two places. The same line changed on both sides → the newer one, the other version is kept as a copy.
- **PDFs and images** are uploaded once. Settings → Sync → **Storage on this device** decides what each device keeps
  (`src/lib/storageModes.ts`): all files (default), those used in the last 30 days, or all in the cloud (opened ones
  stay a day). With the two local modes, **Download** = Complete (all in the background) or Dynamic (the first time one
  is opened); "Download everything now" fetches them at once. Lists, notes, cards and the previews (`th_<fileId>`) are
  always on every device.
- **Cross-device sync** is switched on the Mac (Settings → Sync → Other devices, `syncShared` in the dataset). While it
  is off a device pauses (nothing is sent or taken) and the Mac hides the connection code. Connecting a device that
  already has notes asks: use the Mac's data (its own copy is kept as `study-data.before-sync.json`, not synced) or
  combine both.
- **Offline**: changes stay on the device and are sent the moment iOS reports the connection back (`online`) or the
  app comes to the front.
- **Without sync** the iPad / iPhone app works on its own (data only on that device). Settings → Backups → "Back up now"
  opens the share sheet with the data file; Restore… goes back to an automatic copy (7 days, `src/native/copies.ts`).
- **Exporting notebooks** (document menu → Export…, ⌘K) ends in the share sheet too (`src/native/share.ts`: written to the
  app's cache, handed to Share, removed two minutes later).

## Features on the iPad / iPhone

- **Apple Pencil** (`src/components/InkSurface.tsx`, used by PDFs and notebooks): the Pencil always draws — even in
  select mode — and never scrolls. In notebooks fingers never draw on the iPad ("Draw with a finger" in the pen menu /
  Settings → Notebooks turns it on); in PDFs fingers stop drawing once a Pencil was used. Pressure and every Pencil
  sample (240 / s) are used. **Double-tap** on the Pencil (2nd gen / Pro) does what iPad Settings → Apple Pencil says:
  switch to the eraser and back (default), previous tool, or the colour window; a **squeeze** (Pencil Pro) the same
  for its setting. The shell sends it from `UIPencilInteraction` in `ios/App/App/SceneDelegate.swift` (`PencilBridge`)
  as a `mystudy:pencil` event (`src/lib/pencil.ts`).
- **Touch in notebooks** (`src/lib/pinch.ts`): one finger scrolls with momentum, two fingers pinch and pan at once
  (the spot under the fingers stays exactly there, no jump on release, soft limits, the page runs on after a flick), two-finger double tap = undo, three-finger double tap = redo. Fingers resting on the page while the Pencil
  draws neither scroll, zoom nor tap (`inkBusy` in pinch.ts); two of them on a held shape make it even (circle, square). No zoom number is shown; ⌘K "Notebook: actual size" goes back to 100 %.
- **Made for fingers** (`src/styles/tablet.css`, iPad only): buttons, tabs, rows and tools are at least 40 px, mostly 44 px; what can't grow has a larger
  area that takes the touch; everything answers a press at once.
- **What a tap changes glides** (`src/native/smooth.ts`): folders, sidebars, view switches, pages, things that come or go. One place for all
  of it: positions before the tap are compared with those after, only transform / opacity are animated. Off with Reduce Motion;
  `data-own-motion` on an element leaves its inside alone.
- **PDF annotation (LiquidText-style)**: the highlighter marks the words a finger or the Pencil drags over; select text →
  drag **Excerpt** onto the workspace; the scissors cut out figures (box or drawn line). Tap the empty workspace twice = note, a card or
  highlight twice = link from it, hold a finger = the + menu. ··· in the tool bubble shows the other tools. Tap a card → its passage, tap the tab beside a
  passage → its card. A Pencil line from the page to a card links them. **Squeeze:** two fingers above each other, pinched
  together, fold away what is between them (tap the crease to open it); sideways or zoomed in, pinching zooms. Cards
  dropped on each other's edge become a group. Voice notes ask for the microphone the first time (`Info.plist`).
- **Notebooks (GoodNotes-style)**: Library → **New notebook** (or ⌘K → "New notebook"). Paper: blank, lined,
  squared, dotted, Cornell. **+ Page** adds a page; each page's ☰ menu changes its paper, duplicates, moves or deletes
  it. **Insert**: an image or photo onto the page (move with the hand tool, resize with the round handle), an image as a
  new page, **PDF pages** from the device or from a PDF in the Library (all, or a range like `1-3, 5`) as pages you
  write on. Text boxes with the T tool. Undo / redo.
- **Touch**: hold a row in the file navigator (or anything with a right-click menu) for its menu; the navigator's
  "open on hover" mode is off on touch screens.
- **Looks like an iPad / iPhone app**: on the iPad the window reaches every edge of the screen and one menu bar floats over it (sections,
  Search, New (+), More with Bin and Settings). **Drag the bar to the top, bottom, left or right** (a quick flick sends it on in that direction, `flickDock` / `dropDock` in menuBar.ts, else it settles at the nearest edge;
  also Settings → Appearance → Menu bar, or ⌘K "iPad: menu bar at the …"); at the sides it stands upright. The bar lies on top of the page: nothing keeps room for it, so it can cover something at its edge until it is moved.
  **Files**: the first button in the Library's top row opens the navigator as a floating menu over the left side (`src/native/FilesFloat.tsx`); its + makes files and folders and imports. A tap beside it or on a file closes it.
  **120 pictures per second**: WebKit draws a web view at most 60 times per second, also on a 120 Hz iPad Pro. `StudyViewController` in SceneDelegate.swift switches that off with a private WebKit setting
  (`PreferPageRenderingUpdatesNear60FPSEnabled`; not for the App Store; if an iOS no longer has it the app stays at 60). SceneDelegate makes that controller in code; named in Main.storyboard it isn't found and the screen stays black. ⌘K "iPad: how often the screen is drawn" shows what is reached.
  **In an open document it is one button** in the navigator's column (right: at the middle of the edge): a tap opens the bar, a tap
  beside it closes it, and it can be dragged too. More → "Show the sidebar" (or ⌘K) shows the sections as a sidebar with labels. Holding a note, file or folder lifts it over a blurred page with a bigger
  iOS-style menu beside it. Dialogs have bigger buttons with Cancel on the left; on the iPhone they slide up as sheets
  from the bottom, and a note's **Insert** is a bottom sheet (drag the grabber down to close it). In a card review, swipe
  an answered card left for Again or right for Good; on the iPhone the grade buttons are big and in thumb reach.
- **iPhone**: a floating glass tab bar at the bottom with a round Search button (it shrinks to icons while you scroll down); Library shows the files until you open one, then the file fills the screen — tap
  Library again for the files. Splits stack.
- **iPhone Notes** (`src/native/PhoneNotes.tsx`): its own Notes screen instead of the sidebar: a large "Notes" title,
  search, ⋯ (import, select, new collection) and New note (compose), collections as coloured chips, Pinned as cards,
  Temporary, then every note in a list grouped Today / Yesterday / Previous 7 days … One tap opens a note, holding one
  opens its menu; "‹ All notes" in the note goes back. The format bar scrolls sideways, the note's buttons wrap below.
- **Touch, not hover**: everything that only appears on hover on the Mac (collection stacks lifting, ⋯ on note cards,
  the New note box peeking, comment tools, heading fold arrows) is either always shown or skipped, so the first tap
  always acts (`@media (hover: hover)` in notes.css, the end of mobile.css). A folded navigator on the iPad is a 48 px
  bar with the sidebar icon; the iPhone never folds it. In portrait (up to 900 px) only the open section has its name in a
  horizontal bar.
- **Nothing is cut off**: the keyboard and the iPhone's tab bar lie over the page. An open document has one row at the top (what doesn't fit is in the menu under the arrow; on the iPhone the file's name opens the list of tabs) and a scroll bar that shows while it scrolls; hold it to drag. Gallery pictures open when they are held.
- **Per device**: the theme, design, folded sidebars and collections, open panels, views, the place of the iPad's menu bar and its
  sidebar form stay on each device; sync carries only content and progress (`src/lib/deviceState.ts`).

- **Widget and reminder** (iOS 17+ for the widget): "Cards due" for the home screen (small) and the lock screen (circle, two
  lines, one line): cards to review today and the days until the next exam; tapping it starts the review. Settings →
  Flashcards → **Daily reminder** sends one notification a day at the chosen time, none on days without due cards. The app
  hands iOS the numbers of the next 14 days whenever they change (`src/lib/widget.ts`, `src/native/widget.tsx`,
  `ios/App/App/WidgetBridge.swift`), so both go on while the app is closed, but they don't know what was reviewed on the
  Mac until MyStudy was open on the phone; after 14 days they ask to open it. The widget is a target of its own
  (`MyStudyWidget`, `ios/App/Widget/`) and shares data through the App Group `group.app.mystudy.personal186389`. When the
  bundle identifier changes (step 4 below), change it for both targets and the group in both `.entitlements` files,
  `WidgetBridge.swift` and `CardsDueWidget.swift`.

### Not on the iPad / iPhone (they run on the Mac)

- **Claude** needs your API key on the sync backend to answer without the Mac: on the Mac run `npm run azure:deploy`, then
  `npm run azure:claude-key` and paste the key (it is not shown). It stays on the server; no device gets it. Limit per day:
  `npm run azure:claude-key -- --limit 5` ($3 when never set). Without a key a question or a quiz waits in the sync until MyStudy is
  open on the Mac, and the answer syncs back. What study projects write is always written by the Mac.
- **Today in MyCalendar** and ticking the review habit read MyCalendar's file on the Mac.
- **The Claude connector** (`my-study`) writes the Mac's data; it reaches the iPad through sync.
- **Backups** to folders / drives: the iPad shares the data file instead.

## Install with a free Apple ID (re-install every 7 days)

One-time setup on the Mac (Xcode is already installed for MyCalendar):

1. Get the code: `cd ~/Documents/Coding/MyStudy/study-app && git pull && npm install`
2. `npm run ios:open` — builds the app for iOS, copies it into `ios/` and opens Xcode. The first time Xcode fetches the
   Capacitor packages (a minute; see the progress at the top).
3. Xcode → **Settings → Accounts**: your Apple ID should already be there from MyCalendar (else **+** → Apple ID).
4. In the left sidebar click **App** (blue icon) → target **App** → **Signing & Capabilities** → Team:
   *your name (Personal Team)*, "Automatically manage signing" on. Bundle identifier `app.mystudy.personal186389` — if
   Xcode says it is taken, change the ending (e.g. `…personal186389b`) and also in `capacitor.config.ts`.
5. Connect the iPad with a cable and unlock it, tap **Trust**. If it's the first app you install on this iPad:
   **Settings → Privacy & Security → Developer Mode → On** (it restarts).
6. At the top of Xcode pick the iPad (next to ▶), press **▶ Run** (⌘R).
7. The first time the iPad says "Untrusted Developer": **Settings → General → VPN & Device Management → your Apple ID →
   Trust**, then open MyStudy again.
8. Same for the iPhone: connect it, pick it at the top, ▶ Run (steps 5 + 7 on the iPhone).

Connect it to your Mac's data (once per device):

1. On the Mac (once): set up sync if you haven't — `npm run azure:deploy`, then MyStudy → Settings → Sync → switch it on,
   and switch on **Other devices** (cross-device sync).
   The deploy also allows the iPad app to call the backend (CORS for `capacitor://localhost`) — run it again once if
   your backend was deployed before this version. Since Dec 29 2026 the backend can also exchange only the changes: without
   running it again sync works as before, but sends the whole library each time.
2. Mac: Settings → Sync → **Copy connection code** (it lands on the iPad's clipboard via Universal Clipboard, or AirDrop
   it to yourself).
3. iPad / iPhone: More → Settings → Sync → paste into **Connection code** → **Connect**. Your library appears within a
   few seconds; PDFs follow as they download. If the device already has notes of its own it asks first: **Use the
   Mac's data** (recommended for a fresh install) or combine both.

**Every 7 days** a free-account app stops opening. Connect the device (or use Wi-Fi: Xcode → Window → Devices and
Simulators → your iPad → "Connect via network"), `npm run ios:open`, ▶ Run. Your data stays — re-installing over the
app keeps its storage.

Free-account limits: up to 3 self-signed apps per device (MyCalendar + MyStudy = 2), 10 app IDs per week. The paid Apple
Developer Program ($99 / year) removes the 7-day limit and allows TestFlight.

## Updating

Pull, then `npm run ios:open` → ▶ Run. The iOS build always uses the current code, so features merged into `main`
(by any change) are included. Changes to your **data** never need a re-install.

Test without Xcode: `npm run ios:preview` → http://localhost:5184 runs the native build in a desktop browser (data in
the browser's IndexedDB, no sync to the real Mac data unless you connect it). In Chrome's device toolbar pick an iPad or
iPhone to see the touch layouts.

If `ios/` is ever regenerated (`npx cap add ios`), re-add `App/SceneDelegate.swift`, the scene manifest + usage
strings in `App/Info.plist`, the iOS 15 deployment target, the icons (`build/icon-ios.svg`; the `AppIcon-<id>` alternate icon sets and
`ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS = YES`, so Settings → App logo can switch the home screen icon:
`node scripts/app-icons.mjs`) and the `mystudyAppIcon` message handler in SceneDelegate.swift.

## YouTube videos in documents

YouTube only plays inside pages that say who they are, which the app's own pages can't. The player therefore loads a small page from the
sync backend (`/api/player`, `azure/functions/src/player.ts`; no video data passes through it). Run `npm run azure:deploy` once on the Mac
after updating, and connect the device in Settings → Sync. Without it a video offers "Open in YouTube". Vimeo and own clips don't need it.
