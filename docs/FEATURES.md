# MyStudy — detailed feature notes

> Long-form behaviour notes, moved out of CLAUDE.md (Dec 2026). CLAUDE.md is the compact file map; grep this file
> for the details of one feature (`grep -n "Gallery" docs/FEATURES.md`). Keep both current.

React 18 + TypeScript + Vite, no UI libraries. `npm install`, then `npm run dev` → http://localhost:5183
(preview 4183, both fixed). Check with `npx tsc --noEmit -p .`, `npm test` (vitest, `tests/`) and `npm run build`.
Browser preview with sample data and no server: `npm run build:demo` → `dist-demo/` (`src/demo.ts` fakes the API).
**macOS app** (Electron, `electron/main.ts`): `npm run app:release` builds and installs it into /Applications; details in
`docs/MACOS_APP.md`.
**iPad / iPhone app** (Capacitor, `ios/`, `capacitor.config.ts`): `npm run ios:open` → Xcode → ▶ Run (free Apple ID:
reinstall every 7 days); `npm run ios:preview` runs the native build in a browser. iOS-only code is in `src/native/`
(on-device `/api`, storage, Azure sync with the Mac's connection code, iPad: full-screen window + floating menu bar at any edge ↔ sidebar `TabletShell.tsx`, `lib/menuBar.ts` (an overlay: pages keep no room for it), the Library's files as a button + floating menu `FilesFloat.tsx` (first in the top row, one + for new files, folders and import), iPhone floating tab bar `PhoneShell.tsx`, iPhone Notes screen `PhoneNotes.tsx`, lifted hold menus `longPress.ts`) + `src/styles/mobile.css`; the
shared code checks `NATIVE` (`src/native/platform.ts`) only where it must. Details: **`docs/IOS_APP.md`**.

## Data

- One JSON file: `~/Library/Application Support/MyStudy/data/study-data.json`, binaries (PDFs, images) in `files/`
  next to it (`server/paths.ts`, override `MYSTUDY_DATA_DIR`). Served by the API in `server/api.ts`, mounted as Vite
  middleware. `localStorage` is only an offline fallback.
- `rev` counter like MyCalendar: the app polls `/api/data/rev` every 2.5 s and reloads when the connector changed the
  file; a PUT with an old `baseRev` gets 409 + the server copy (`src/store.tsx`).
- **Only what changed is sent and written** (`tests/patch.test.ts`, `tests/cloudData.test.ts`): nothing in the app knows about
  it, every version still arrives exactly.
  - *Window ↔ server*: `diff` / `applyPatch` (`src/lib/patch.ts`). PUT `{baseRev, patch}`, GET `?since=<rev>`; 422 = send
    everything. Unchanged things stay the same objects, so comparing two versions costs next to nothing: **never change the
    dataset in place** (`peekData` in `server/store.ts` and `localDoc` on the iPad are shared; `readData` gives a copy).
  - *Rev check*: the server keeps the last version in memory and only looks at the file's date.
  - *Handwriting*: drawings of 600 points and more have files of their own, `data/parts/<name>.json`, named by their content;
    the data file holds `{"$part": name}` (`src/lib/parts.ts`; iPad `src/native/dataFiles.ts`). Parts are written before the
    file that names them and swept a minute after nobody does. A new kind of drawing in `Item` needs a line in `walk`.
    Pen points are rounded to what the screen can show (`src/lib/inkSize.ts`).
  - *Cloud*: changes since the last common version, compressed (`src/lib/cloudData.ts`, backend `azure/functions/src/data.ts`,
    which keeps the last 200 changes). An older backend or device still gets and sends everything. While no window is visible the
    Mac asks the cloud every 30 s instead of 5 s, and at once when one is again.
  - *Copies*: automatic daily and conflict copies are compressed (older ones too, once); backups you make are one plain file.
  - *Opening a note* saves nothing in it (`drawn` in `RichEditor.tsx`).
- **Nothing typed or saved gets lost** (`tests/saving.test.ts`, `tests/merge.test.ts`; `node scripts/check-saving.mjs
  [checkout] [--electron]` does every old way of losing data again in the running app):
  - *Two saves meet* (connector, sync round, second window): what isn't saved here and the newer copy are merged against
    the last version both know (`takeNewer` in store.tsx, `merge3` in `src/lib/merge.ts`: field by field, texts line by line
    in `mergeText.ts`, the later review of a card wins). Text that can't be combined is kept as a copy "… (other version)"
    (card: tag `other version`). The editor keeps its caret (`caretPlace` in editorHistory.ts).
  - *Closing right after typing*: editors hand over their last words (`COMMIT` event), then everything is saved. The Mac
    app waits for that before its window closes (`electron/preload.ts`, at most 5 s); a browser tab leaves its changes in
    `localStorage` (`mystudy/unsaved/…`) for the next start.
  - *Damaged or vanished data file*: never taken for an empty library. API and connector refuse to read and write
    (`DataTrouble` in `server/store.ts`, 503), the file is kept in `data/damaged/`, sync pauses, and the app shows
    `components/DataTrouble.tsx` with the copies to restore. A window that is still open writes its data back instead.
  - *App and connector write at once*: `study-data.json.lock` (`withLock`).
- **Only the app's own page may call the API** (`ownPage` in `server/api.ts`: Host, Origin, Sec-Fetch-Site), else 403: any
  website open in a browser on the Mac can reach 127.0.0.1.
- First start (no file) is an **empty** library: the file holds only your own data. Older installs got example pages
  + set on first start (`src/lib/seed.ts`); Settings → Demo mode → "Remove the examples" (`removeExamples`, untouched
  ones only, to the Bin) clears them.
- **Demo mode** (Settings → Demo mode, ⌘K "Start demo mode", or a URL ending in `#demo`; not the default): `setDemo` in
  `src/store.tsx` shows the sample library from `src/lib/demoData.ts` (built fresh each time) in memory in that window
  only: never saved, synced, backed up or seen by the connector; a reload goes back to your data. Your data keeps
  loading underneath; `settings` are shared (a setting changed in demo mode is saved for real). Uploads go to blob URLs
  (`demoState.on` in `lib/api.ts`), the tabs live in `mystudy/workspace-demo`, the habit tick and the backup line are off. A bar
  at the top says "Demo" with Reset / My data. The browser preview build (`npm run build:demo`) uses the same sample data.
- **Fonts** are part of the app (`styles/fonts.css`, npm `@fontsource…`): Outfit (A, B), Geist (C), Archivo Black, JetBrains Mono.
- **Page names** (Cards, Quizzes, Notes, Library, Bin, Settings) share one heading style: `.page-head h1, .lib-hero h1` in base.css.
- **A note that starts with a gallery** is called like its first picture's header, else "Gallery, 4 pictures" (`galleryName` in lib/gallery.ts).
- **Formulas in previews and titles** are plain text (`lib/texText.ts`: `\lambda` → λ, `x^2` → x²); `snippet` / `titleFrom` in lib/notes.ts.
- Types in `src/types.ts`. UI state (`settings.ui`, per device, never synced) via `useUi(key, default)`.
- **Settings page** (`src/pages/Settings.tsx`): a menu of categories (Appearance, Notes and documents, Flashcards, Shortcuts,
  Claude, Sync and calendar, Data and backups; `ui['settings.cat']`) with a search bar on top (⌘F or `/`), one category's
  sections on the right. The map is `src/lib/settingsIndex.ts` (categories → sections → one entry per setting, with
  keywords); every section / row carries `data-sid` = its id there (tested). Searching shows every matching section with
  the matched rows marked; ↵ / a result jumps to it and flashes it. Open a setting from elsewhere with `openSettings(c, id)`
  (commands.ts) or `nav.go('settings') + requestSettings(id)`. **A new setting gets an entry in settingsIndex.ts.**

## Designs and themes (Settings → Design)

**Design = layout only, theme = colours only**; every theme works in every design.
`settings.design` = `dusk` (A · Rail: rail + stage; the id stays `dusk` so older app versions still read it), `bold` (B, below) or `ribbed` (C, below). Shown to the user as **A / B / C**. Old values: `launcher` is read as `bold`, `glass` (the very first
design B) as A + theme `glass` (Amethyst), `startStyle` (the old start pages 1 / 2) is dropped (`settingsFrom` in `src/lib/themes.ts`, used by the store's normalise).
Set as `html[data-design]`; layout variables in `src/styles/designs.css` (no colours there: use theme variables or `color-mix()` on them, tested). Shell per design in `src/App.tsx`.
**Home** (`pages/Home.tsx`, `lib/home.ts` pure + tested, `styles/home.css`): three pages, each usable in every design: **Panels** (A: the last pages large, then cards due,
pinned notes or else the latest, up next), **Big number** (B: cards due printed large beside today's appointments, the last pages as cards) and **Day line** (C: today as a line, the
last pages, cards due + up next). `ui['home.style']` ('' = the design's own), picked in Settings → Design → Home with live previews (`HomePreview` = the real page scaled down) or ⌘K
"Home: …". Pages are `components/PagePreview.tsx` (the PDF page you stopped on, note text, notebook page with ink). Without MyCalendar B shows Up next instead of today and C leaves the line out.
**Own start screens** (Jan 2027; `lib/homeGrid.ts` pure + tested, `components/HomeGrid.tsx`, `HomeWidgets.tsx`, `styles/homeGrid.css`): **Customize** on Home makes an own screen out of the
page on show; up to 5 (`MAX_PROFILES`), kept in `ui['home.profiles']`, the one on show in `ui['home.profile']` ('' = the fixed page); per device like all `settings.ui`. They stand as tabs in the bar that Customize
opens (one click goes on with another screen and keeps what was changed; right-click / hold: Duplicate, Delete; + = new), in Settings → Design → Home and in ⌘K ("Customize the start screen", "New start screen", "Next start screen", "Start screen 1" … 5).
The four fixed Homes stay as they are: Customize shows the fixed page on the grid, and only a first change (or +) makes an own screen of it. With five screens the fixed page can be looked at there, not changed.
Home has no Import button (drop files anywhere, or the Library's Import).
- **Arranging:** a mouse drags at once, a finger after a short hold; the corner changes the size; ⋯ = size, look (Box / Open / Card), what it shows (a folder, a document, own words), take off; arrow keys move,
  ⇧ + arrows resize, Delete takes off. The bar at the bottom adds widgets (tap or drag in), each with a small picture of itself (the real widget scaled down, `Mini` in `HomeGrid.tsx`, drawn when it comes into view), starts from a layout (`PRESETS`), renames, undoes, cancels. Leaving the page keeps the changes; Cancel drops them. Taking a widget
  off deletes no data, so it has Undo instead of a question; deleting a screen asks.
- **Grid:** 12 columns on the Mac, 6 from 481 px, 2 below (`colsFor`), rows of 22 + 16 px, packed upwards without holes (`pack`). Each width keeps its own arrangement (`layouts`); a width without one gets it from the widest
  (`refit`), adding / taking off goes to all (`setLayout`).
- **Nothing moves between the modes** (Marten's rule): a widget is drawn the same while arranging (`inert`), the frame, ⋯ and the corner lie outside its box (`.hw-in`), never in its flow. `scripts/check-home.mjs` compares every
  element of every widget in both modes on three screen sizes. Nor does it from a fixed page to its widgets: full-width widgets take the page's own styles (`.hw.wide` is no container), `fitted` gives them the heights
  the parts have on the page (`data-part`), and the fixed pages' steps are multiples of a row (a course's line = 2 rows, previews = 38 n − 118 px). So don't restyle `.tm`, `.pj-card` or `.tm-due` for widgets; the same script checks it.
- **Smallest sizes:** most widgets go down to 2 of 12 columns (`min`); a drag at the corner stops there (and at the edge) instead of jumping back. Under 210 px lists show titles only.
- **Today's plan:** ⋯ → Columns (Auto / 1 / 2 / 3, kept in `opt`). At most that many: fewer where they would get under 150 px. The heading with its buttons stays, the steps or the week scroll below it (`.pj-body`).
- **Nothing cuts off a button's glow:** whatever scrolls in a box reaches over its padding to the edge (`--bx` / `--by`), and nothing else inside clips; the script checks every filled button.
- **New widget:** an entry in `WIDGETS` (homeGrid.ts) and its body in `DRAW` (HomeWidgets.tsx). Each box is a container `hw` / `hm`, so its content follows the box, not the window. Lists show only whole rows (`Fit`).
- iPad / iPhone: the menu bar / dock is hidden while arranging; with the iPad's bar at the top Customize stands in the free corner, because the bar lies over the header.
**Design B · Bold** (`settings.design = 'bold'`, Dec 2026, replaced B · Launcher; layout in `src/styles/bold.css`, comes with Espresso):
one bar on the left holds menu and tree (`components/BoldShell.tsx`; the trees are design C's), the page goes edge to edge. The bar collapses to 76 px
by itself (icons, due badges, the top folders as three letters, `shortName`, drawn on the tree's own rows so each stands at the height of its entry in the open bar) and opens over the page while pointed at or focused; the "Auto collapse" switch at its
bottom (in one row of icons with Settings and Bin, `.bs-foot`) keeps it open instead (`ui['bold.collapse']`). The tree reaches the bar's edge, so its scroll bar runs along it. No file icons or kinds in its tree, file names stand further in than their folder (`--d` = depth).
In the closed bar files, notes (pinned ones too) and folders further in show as well: files and notes in small grey letters (`softName`, `data-soft`), the open one brighter.
Four switches in Settings → Design and ⌘K, all on by default, per device (`barClasses` in `lib/bold.ts` puts them on `.bs` as classes, `bold.css` does the rest): `ui['bold.slimTree']` the tree in the closed bar at all,
`ui['bold.slimFiles']` files and notes there, `ui['bold.slimPlace']` names at the height of their row (off = one list from the top), `ui['bold.openTree']` the tree in the open bar ("Show in navigator" still brings it up until the bar is left).
They apply to the Cards and Quizzes trees too, where only supersets have short names. `components/BarPreview.tsx` shows both bars in Settings with sample names and the real styles, so it always follows the switches.
A changed switch is animated in the bar and the preview alike (`useBarMotion` in `lib/barMotion.ts`): names that stay slide to their new height, new ones grow in, others shrink away, the open tree fades; still with reduced motion.
Headlines, page names and a file's kind (`KindWord`: PDF, FILE, NOTEBOOK; on Home NOTE for one from the Notes space) are printed in Archivo Black; the explorer is titled "Explorer".
Options (Settings → Design, ⌘K, off by default): **Colour accents** (`ui['bold.accents']`, `html[data-accents]`: folder / collection dots and stacks, tinted kind words)
and **Moving metal** (`ui['bold.metal']`, `html[data-metal]`: the open page's ring and "+ New" are `Liquid`, main buttons, ticks, switches and selected rows a CSS shimmer;
silver, or the light's own colours with accents on; still with reduced motion).
**Design C · Ribbed Glass** (`settings.design = 'ribbed'`, Dec 2026, from the "Ribbed Glass" draft; layout in `src/styles/ribbed.css`):
one sidebar for everything (`components/SideShell.tsx`): Home, Library, Notes, Cards, Quizzes with due counts, below them a tree for the
open page: files (Library, Home, Settings, Bin) and notes = `Navigator` with `embedded` (same drag, rename, menus; its find field is ⌘K
here), card sets (click = study, right-click = edit, options, active / inactive; a superset opens on the Cards page; every superset stands there once, inactive ones greyed out), or the quizzes. The headings Sets and Ready / Later fold their section
(`ui['cnav.shut.*']`, `ui['qnav.shut.*']`). Clicking the open page's row leads back to its overview. `ui['side.hidden']` hides it (sidebar button, ⌘K "Hide or
show the sidebar"). Pages ask `useOneSidebar()` (`lib/oneSidebar.ts`) and then leave their own navigator out; the running session is
shared there too (`useRunning`, `askSession`). **Review**: one header line, card, ratings below, and a
column on the right (from 1180 px): next cards before the answer, the source passage after it. **Moving light**
(`components/Liquid.tsx`, WebGL, theme colours `--liq-1 … 4`) only in the ring of the main button (`MainButton`: Home, Cards) and the review's progress bar; still with
reduced motion, CSS gradient without WebGL. Picking C also puts its theme on (`withDesign`, the earlier theme comes back when you leave C with it still
on). iPad / iPhone keep their own frames and get Home, the review and the colours.
**Themes** (`settings.theme`, `THEMES` in `src/lib/themes.ts`, colours in `src/styles/themes.css`; unset = the design's own:
A → Dusk, B → Espresso, C → Ribbed Glass). Dark: Moon Garden Night, Eclipse, Prism, Midnight, Pine, Bordeaux, Dusk, Amethyst (id `glass`), Ember, Ember Slate, Iris,
Ribbed Glass, Espresso, Moon Garden; light: Daylight, Sol Studio, Studio Grey, Lilac, Sage; Minimal follows the device. Reworked Dec 2026 after Apple's rules (type 4.5 : 1, a higher
surface is lighter on dark, accent only on what can be pressed, document previews a little darker on dark pages). Moon Garden's switch **low contrast** (`ui['theme.moonSoft']`,
`data-soft`, shown under the picker while it is on, ⌘K) brings its first, lighter palette back; Pine's switch **light green** (`ui['theme.pineLight']`) gives it a pale accent (`SOFT` in themes.ts). Nebula, Halo and Original were taken out (`RETIRED`: what a device that still has them gets).
Themes marked `cal` are palettes from MyCalendar with its variable names prefixed `--c-…`; one "engine" block (`html[data-family='cal']`, `:where()` so a theme can override) maps
them onto our variables. New theme = a block in themes.css + a `THEMES` entry (`tests/themes.test.ts` checks both). Prism's rainbow icons use the gradient `#irid` in main.tsx.
`applyTheme` sets `data-theme`, `data-dark` (light type on the page), `data-cards` (dark flash cards), `data-family`,
`data-draft`. Use `[data-dark]` / `[data-theme]` for colour tweaks, never `[data-design]`. ⌘K: "Theme: …", "Next colour
theme", "Home: …", design switches. Demo build: the preview bar has A / B / C + a theme menu.
**App logo** (Settings → App logo, `ui['app.logo']`, `src/lib/logos.ts` + SVGs in `src/assets/logos/`, `components/AppLogo.tsx`):
the approved μ logos (myStudy / mewStudy; **Calm μ `mu-calm` is the default**) or `classic` (the old book tile, in the
theme's colours); shown in the A rail, as the tab icon **and as the app icon**:
Mac Dock + Finder (`electron/appIcon.ts` reads the logo from the data file at launch and on every change, PNGs in
`build/app-icons/` shipped as extraResources), iPad / iPhone home screen (alternate icons `AppIcon-<id>.appiconset`,
`ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS`, `src/native/appIcon.ts` → `AppIconBridge` in SceneDelegate.swift).
The main icons (`build/icon.*`, `AppIcon`) are the default logo; the old ones are `build/icon*-classic.svg`. **After
adding or changing a logo run `node scripts/app-icons.mjs`** (Playwright's Chromium) to make all icon pictures.
At the top left (`LogoMark`: A rail) every μ logo is redrawn in the theme's logo tile colours
`--logo-bg` / `--logo-ink` (`src/lib/tintedLogos.ts`: tile rect dropped, ink → `currentColor`, light colours →
see-through ink, Night μ / μ flashcards cut out with masks); the picker, tab icon and app icons keep the originals. A new
logo file needs an entry there too.
**Shortcuts** (`src/lib/shortcuts.ts`): pages by letter (⌥⌘S Start, ⌥⌘P Projects, ⌥⌘L Library, ⌥⌘N Notes, ⌥⌘C Flashcards, ⌥⌘Q Quizzes,
⌥⌘W a new card set, ⌥⌘B Bin, ⌘, Settings; ⌘H stays macOS's Hide). ⌘1 … ⌘0 run up to 10 favourite actions
(`ui['cmd.favorites']`, star in the ⌘K search or Settings → Shortcuts).
A favourite can also open a fixed note (`note:<id>` in the same list; Settings → Shortcuts → "Open a fixed note…" shows a
note picker on top of that row, `NotePick` in Settings.tsx; ⌘K "Put this note on a shortcut").


**Tooltips** (`components/Tooltips.tsx`, mounted once in App.tsx; `lib/tooltip.ts`): every `title` shows as the app's own
rounded box in the theme's colours after 0.5 s of mouse rest, below the element (above if there is no room), inside the
window, keys (⌘⌥M) set lighter. The title is put aside while the pointer is on the element, so the system's box never
comes. Gone on click, scroll, key press, leaving, or when the element goes; never for a finger. Write `title` as before.

## Search + actions (⌘K)

- One search for every design: `src/components/Search.tsx` (`SearchBox`: the field on design B's Home, and the ⌘K spotlight
  everywhere else; Search buttons in the rail and the bars of B and C). Ranking + filters in
  `src/lib/search.ts`: All / Pages / Files / Sets / Actions, Tab / ⇧Tab cycle, ⌥1–5 pick one, `>` prefix = actions. The star on an action row
  makes it a favourite. Actions that act on the editor in use (inline math, math block, highlight) go through
  `src/lib/editorBus.ts`.
- **Inside everything** (from two letters, below the titles: "Inside your documents", "Inside your cards"): the text of notes and pages, PDF pages,
  typed notebook text, comments (also the ones on a spot) and cards. `lib/searchInside.ts` (pure, also the connector's `library_search`): passages per item, kept until the
  item changes; the whole query or all its words close together, capitals and accents don't count. PDF text: `lib/pdfText.ts`, read
  once per file in the background, kept in IndexedDB of this device (not synced; a PDF that isn't on the device, or a scan, has none). A
  click opens the place: ⌘F marks the same match (`FindBar`), a comment opens beside its text, a card in its set. Enter never creates a note when
  something was found.
- **Every user-facing feature must be an action in `src/lib/commands.ts` (`ACTIONS`)** so search can run it. Add one
  whenever a feature is built (label, keywords, optional `when`).

## Editing pages

A Library page has one pill switch, **View** (`.note-view-switch`; off = Edit, on = Split, `note.mode.<id>`; there is no Read view, pages open in Edit). Split = its
Markdown beside a preview; the × in the preview's corner closes it (`source`: only the Markdown), the "Preview" button
brings it back (⌘K `note-split`, `note-preview` via `switchNoteView`). While just reading (no caret in the text) a plain
click on a link in Edit follows it (`followLinks`), when editing ⌘ click does. A card's source heading is found by its place
among the headings and flashed with a CSS highlight (`flashRange`). Edit = `RichEditor.tsx` (contentEditable on
the rendered page, saved back to Markdown by `src/lib/htmlToMarkdown.ts`; selection menu with block type, B I U S,
code, highlight colours, link, math; `/` menu; ⌘B / ⌘I / ⌘U / ⌘⇧X / ⌘E / ⌘⇧M; Markdown shortcuts `#`, `-`, `1.`, `>`,
`[]`, ``` ``` ```, `$$`, `---`). Math and wiki links are non-editable atoms (`renderMarkdown(…, {editable: true})`); typing `$x^2$` makes inline math. Inline math (⌘⇧M, `/inline`, the action) is a chip placed in the line by hand (`placeInline`; `insertHTML` of a
non-editable span at a line end breaks it out of the `<p>`) with a small Done popover that renders it live.
**Links** (`lib/links.ts` pure, `components/LinkPop.tsx`; ⇧⌘K, selection menu, `/link`, Insert → Link, ⌘K `link`): the window has the text and the target apart from
each other. Target = a web or mail address, or a page / note / section / file found by typing ("Slides 12" also offers page 12 of that PDF). Web = `[text](url)`,
inside the app = `[[id:ITEM#section|text]]`, which survives renaming on both sides (`resolveWiki`); `[[Title#Section|text]]` by hand still works and becomes an id
link once edited in the window. Resting the mouse on a link, or a click while editing, shows a card: open, change, copy, take away (the text stays). Pasting an address
over selected words links them; pasted or typed addresses become links. Exports as Markdown write titles instead of ids (`linksByTitle`), `.mystudy` files get new ids (`renamed`).
Typing or pasting `[text](address)` makes the link at once (`inlineLinkShortcut`).
**Links to other documents** (`components/DocLinks.tsx`, `lib/docLinks.ts` pure, `styles/docLinks.css`) are grey (`--muted`), web links keep the link colour. Resting the mouse on one shows
the linked section / page (`DocPreview`, drawn by `Inside` of EmbedLayer): in an editor inside the link's card, in text that isn't edited (Split's preview, cards, embedded notes) by `LinkHover` in App.
A click on the preview opens the document there. Opening: `useOpenDoc()` → `DocLinkCtx`, set by each Library window and the open note. Default = a split window (`ui['links.open']`, `here` = the same
window; Settings → Notes, ⌘K): in the Library the neighbouring window or a new one (`beside` in workspace.tsx: a tab already behind this one moves over), in Notes `SideDoc` beside the note
(width `notes.side`, gone when another note is opened). On a phone always the same window. A link to a section of the same document just scrolls.
**Linked from** (`lib/backlinks.ts` pure, `components/Backlinks.tsx`): which other documents link to this one: id links, hand-written `[[Title#Heading]]`
(as `resolveWiki` finds them) and link cards on a PDF's workspace; not links in code, not links to itself, nothing from the Bin. Notes and Library pages show a quiet
"Linked from 3 pages" after the last line (only when there are any; in Split at the end of the preview), open / closed kept in `backlinks.open`; each entry has the
sentence around the link and opens that section. PDFs, notebooks, pictures and files list it in their document menu. ⌘K "Show what links here". It is outside the
editable text, so never saved, copied, exported or counted. The connector's `notes_read` lists it too.
**Links inside PDFs** (`lib/pdfLinks.ts`, `.pdf-a` in PdfPage): the document's own web links and jumps (table of contents) are clickable while no drawing tool is on.
**Undo** (⌘Z / ⇧⌘Z / ⌘Y, Edit menu, ⌘K) is our own: `src/lib/editorHistory.ts` watches the editor with a MutationObserver,
so DOM-built lists, to-dos and math undo too (typing in a row is one step); a restore replaces only the blocks that differ
(`patchHtml`, pictures stay loaded) and scrolls only when the change is out of sight (`revealChange`). Editor code focuses with
`preventScroll`, else a click on a picture jumps to the old caret. Dragging a line generator or a picture near the pane's top / bottom edge
scrolls it (`src/lib/edgeScroll.ts`). Typed text is escaped where Markdown would
read it as syntax (`escapeText` / `escapeLineStart` in htmlToMarkdown: `\$`, `\\`, `\*`, `1\.` …); `titleFrom` / `snippet`
unescape. Settings → Notes → Line spacing (`ui['notes.lineSpacing']`, `html[data-line-spacing]`, default tight: Enter
lines as close as pasted `<br>` lines). Pasting several lines into a note title (`pasteIntoTitle`): first line = title,
the rest starts the text; undo takes both back (`RichApi.tagNext`). A typed title (`autoTitle: false`) stays even when
the first line repeats it. **Notes title row** (`RichEditor titleRow`, `src/lib/titleRow.ts`): in NoteEditor (page + ⌘N
window) the title is the first row of the same contentEditable (`.ne-title-row`, skipped by htmlToMarkdown), so one
selection / the selection menu / undo cover it; `ensureTitleRow` keeps it first, single and plain after every input
(deleting everything leaves the caret in it); without the caret in it, it shows two lines at most (`.caret-in`), and an empty one is as tall as its ghost
title (the first line, two lines at most: `fitTitlePlaceholder`, `--ph-lines`); Enter goes down (words after the caret along), Backspace at the start of
the text goes up without merging, block types and inserts never touch it, paste there = first line title, rest text (text with pictures: the rest and its pictures go below, `titleLine`; a picked gallery
still gets pasted pictures first).
The New note box keeps its own title input (`pasteIntoTitle`). `.rt-empty-body` / `.is-empty` (set by RichEditor) drive
the placeholders. **Code block language**: a button top right of every code block (`codeTags`, `LangMenu`) switches the
language and re-colours it; ⌘K "Code block language". `toggleList` first splits `<br>` lines into paragraphs (`splitBreaks`), one item per line.
Selection menu: the highlight button makes yellow at once and keeps the new highlight selected, so a second click
opens the colours; the arrow button lists the page's headings and moves the selection to the end of that section
(`moveToSection`, delete + insertHTML so ⌘Z undoes it; a list item it empties goes too, `dropEmptyItem`; ⌘K "Move selection to a section"); it lands above line
generators at the section end, and a section ending in a list gets the lines as items of that kind (`lineItems`). A click in the empty space
below a code block / math block / table / divider / quote / gallery / line generator adds a text line there (`clickBelow`,
`belowPage` for the pane under a short page).
**Lists**: Tab / ⇧Tab make and undo sub-points (`indentItems` / `outdentItems` in editorLists.ts, `listKeys` in RichEditor), Enter on an
empty sub-point goes up a level; saved indented by the marker's width. Lines that aren't edited keep their depth: Enter in an item with
sub-points starts the new line as the first of them (`splitItem`, a to-do when they are; at the item's start the new line goes above it), Tab
moves only the touched lines (select the sub-points too to move them along). Backspace at the start of an item / Delete at its end join two
lines and keep the sub-points (`joinBack`, `joinNext`; a sub-point with words, or the last empty one, goes up a level first, an empty line
with lines below it just goes, a to-do loses its box first). Deleting, cutting or typing over a selection of several lines leaves no empty
ones behind (`deleteLines`). Tests: `tests/lists.test.ts`. **To-do boxes** (`boxKeys`): with a box focused Tab / ⇧Tab / ↓ / ↑ go
to the next / previous box, Enter or Space ticks it, Esc / → goes back into its text; clicking a box focuses it.
**Automatic corrections** (`src/lib/autocorrect.ts`, `ui['notes.autocorrect']`, on by default, ⌘K, Settings → Notes): `!=` ≠, `<=` ≤,
`>=` ≥, `~=` ≈, `+-` ±, `->` →, `=>` ⇒, `<->` ↔, `<=>` ⇔, `<- ` ← after a space or at the start of a line, not in code; Esc right after
(or ⌘Z) brings back what was typed. **Enter at the end of a highlight**
starts a plain line, ⇧Enter too (`plainAfterMark` in editorLists.ts, one undo step with the Enter via `amend` in editorHistory); a highlight split in its middle stays on both halves.
**Text width** (`components/TextWidth.tsx` `useTextWidth`, `lib/textWidth.ts` pure): the ↔ button of a note or page opens a small menu: a slider
(360 px … the window; the mark is the default, all the way right is full width), "Full width" and "Default". One view setting for all notes and pages on this device, never synced and not per window:
`ui['text.width']` = `full` (class `tw-wide`) or px of text (`--text-w` / `--page-w`), stored once when the slider is let go. The `wide` / `width` of older documents are no longer read. The default
comes from the design (`--page-d` on `.ne`, 760 px in the Library). ⌘K "Text width…" and "Full width page" (`toggleNoteWide` in editorBus). Not in Split.
Highlights: every change goes through `execCommand('insertHTML')` with a trailing zero-width space,
because Chrome dissolves a lone inserted `<mark>` into a styled span; the same colour again removes it.
Pictures: pasted image files, or HTML with `<img>` (`pastedHtmlToMarkdown` in `src/lib/clipboard.ts`: own `file:` sources
kept, data / web pictures stored); copying a selection or Share → Copy turns pictures into data: URLs. A clicked picture
is selected as a whole (⌘X / ⌘C / ⌫ act on it; ⌘C / ⌘X also write it as `image/png`); pressing on a picture and moving drags it
(`onPointerDown` in RichEditor: ghost + drop caret; text ↔ gallery, reorder inside a gallery). **Picture menus** (`components/PictureMenu.tsx`, `PictureMenuHost` in App): right-click any `img.note-img` / `img.g-pic`
(iPad: hold) → context menu (Open large / Edit cutout, Copy, Cut, Ask Claude, editor extras such as Notes' Set free, Delete;
Split's preview: only Open large / Copy / Ask Claude); a click on a text picture in an editor → icon bar above it (`showPictureBar`;
NoteEditor passes `picBar={false}` and puts `PicButtons` into its own frame). Editors register `remove` / `open` /
`extra` with `registerPicEditor`. Ask Claude about a picture: `AskOpen.image` → `pictureData` (lib/pictureData.ts) →
`image` in `/api/claude/ask` (`askImages` in lib/claudePrompts.ts). The document is `[data-ask-item]` or `[data-pic-item]`. Pictures from Mac apps
that keep them in RTFD (Apple Notes, Pages): `GET /api/clipboard/rich` (`server/clipboard.ts`, osascript JXA), Mac only. **Gallery** (`/gallery`, `src/lib/gallery.ts`): `::: gallery m` … `:::`
with one `![Header](src) Caption` per line, a non-editable block whose fields write data attributes that htmlToMarkdown reads.
A click on a gallery picture opens it large (`GalleryViewer.tsx`, ← / →); a double click (editor) opens the cutout editor:
a dashed frame of the tile's shape to drag / zoom (wheel, slider; a corner resizes from that corner, the opposite one fixed), saved as `![H](src "crop:x,y,z")` and drawn
with `cropStyle` (object-position + scale around the same point). "Past the edges" / "Whole picture" there:
`"crop:free,l,t,w,h"` (% of the picture, a soft theme colour around it, `.g-free`; the toolbar moves to the window bottom). `::: gallery m scroll` (Scroll switch in the bar):
two rows high, measured by `fitScroll` in GalleryViewer.tsx. Backspace / Delete beside a gallery never deletes it (`galleryGuard` +
a `beforeinput` guard): a list right below loses its first bullet, an empty line beside it goes, otherwise the caret jumps past; `linesIn` / `unnest` (editorLists.ts) keep galleries out of lists. ⌘V after clicking a gallery adds
the pasted pictures to it (`pickedGallery`). Copying a selection with a gallery (`onCopy`) swaps it for the read-only grid (no
buttons in the text); `galleryOfElement` reads such a grid back (class size, `.g-head` / `.g-cap`, the img's `data-src`).
Popovers are portalled to `<body>` (panes with backdrop-filter break `position: fixed`).
While editing (Text, Markdown or Split) holding ⌘/ (Ctrl+/) shows `Cheatsheet.tsx` (also the ? button; preview left,
syntax right); hides on release (macOS sends no keyup
for `/` while ⌘ is down, so it listens for the modifier). Split view: drag the divider (`ui['note.split']`, double-click
resets). **Quick line** (until Jan 2027 "line generator", still called that in the code: `src/lib/lineGen.ts`, dock `components/LineGenDock.tsx`): `/line` puts an
outlined input below the caret's block (saved as ```` ```linegen ```` / ```` ```linegen todo|ul|ol ````, rendered only in the editor);
↵ appends the line to the block above (list item / to-do / paragraph); inside a list it splits the list (`splitListAfter`); its grip ⠿ drags it elsewhere (`genSpots` / `detachGen` / `placeGen`, drop line `.lg-drop`); ⌘↵ adds the line too (it doesn't close the ⌘N window); a triple click selects only its own line, in a list entry over several rows only the row clicked (`tri` in RichEditor, Chrome runs past non-editable blocks). Shortcuts / dock scroll the generator to ¾ of the pane (`jumpToGen(g, 0.75)`). Unsent text in it is saved as the fence's one line. Backspace / Delete never delete it (`galleryGuard` + the `beforeinput` guard cover `.linegen` too); several pasted lines become one line each (`pasteIntoGen`, markers off via `genLine`). While there is text its × (`.lg-x`) clears it; the bin right of it on hover (`.lg-del`) removes the quick line, ⌘Z brings it back. The dock beside the editor lists the page's
generators with ⌃⌥1 … ⌃⌥9 (Alt+Shift elsewhere). Code blocks: highlight.js core with common languages (`src/lib/highlight.ts`; add one there). The round trip
Markdown → editor → Markdown is tested in `tests/features.test.ts`; extend it when adding syntax.

**Diagrams** (`lib/mermaidMd.ts` pure, `lib/mermaid.ts`, `styles/mermaid.css`): a ```` ```mermaid ```` fence is drawn wherever Markdown is
shown (notes, pages, cards, PDF cards). `<mermaid-diagram data-mmd>` draws into its shadow root, so undo, saving and comments only see its
source; the library loads with the first diagram, one chunk per kind. Colours = `--mermaid-*` variables per theme, `PASTELS` for branches,
slices and sections, white paper (`PAPER`) outside the app. Add: `/diagram`, Insert → Diagram, ⌘K, typing or pasting the fence, or Mermaid as a
code block's language; a click opens `DiagramPop` (RichEditor) with the source and a live drawing that keeps the last good state. A source
with a mistake shows the message and the source. Backspace beside a diagram never deletes it (`galleryGuard`); emptying its text does.
`inlineDiagrams` / `htmlWithDiagrams` turn them into SVG (print, web page) or PNG (Share → Copy); Markdown exports keep the fence. PDFs with
workspace cards print the source of a diagram on a card.

**Videos** (`lib/video.ts`, `lib/videoPlayer.ts`, `components/VideoLayer.tsx`): a video is one line written like a picture,
`![Title](YouTube / Vimeo link)`; only the link is saved, the video streams from there. Add: paste the link on an empty line (also in
Split's Markdown), `/video`, Insert → Video in Notes, ⌘K. The block shows the preview picture; a click opens the player. **Players float
in a layer** beside the text (`.vid-layer`), never in the editor's DOM (= the saved text) or the preview (redrawn while typing), so typing
and undo don't stop them; they are matched to their block by video + order and pause when folded away or in a back tab. Outside documents
(flashcards) `videoClick` plays in place. Titles come from YouTube's / Vimeo's oEmbed; Vimeo's picture is kept as `"poster=…"`.
**Timestamps** are plain links with a time (`[1:30](https://youtu.be/ID?t=90)`, clips `file:ID#t=90`): "+ Timestamp" below the video,
⌥⌘T or ⌘K, at the caret; a click jumps in the page's player (⌘ click, or no such video on the page: opens YouTube). **Own clips:** pick,
drop or paste, at most `MAX_CLIP_MB` (25; also on the PDF workspace), stored like pictures with a frame as their picture. Removing asks;
Backspace beside a video never deletes it. Exports show picture + link; Markdown / text exports write clips as their name.
**YouTube's error 153:** the page around the player must send a Referer. The Mac app (http://127.0.0.1) does; capacitor:// can't, so
in the iOS app the frame loads `/api/player` of the sync backend, which passes the player's messages on (needs `npm run azure:deploy` once and
a connected device; otherwise the block says so and offers "Open in YouTube"). No overlay on the player and ≥ 200 px high: YouTube's rules.

**Embedded documents** (`lib/embed.ts` pure, `components/EmbedLayer.tsx`): a PDF, note, page, notebook or picture shown inside the text of a note or
page: `![[id:ITEM#section|Title|size]]` alone on its line. `section` = a heading (only that part shows) or `p12` (the PDF starts there);
`size` = height in px or `card` (small card, a click opens it); without one it is 420 px, a short note as low as its text; PDFs, notebooks and pictures as high as their first page (at most `EMBED_PAGE`). `![[Title#Heading]]` by hand works too. Add: Insert → Document, `/document`, ⌘K;
`EmbedPop` has a search bar on top (suggestions while typing), below it the app's own files folder by folder (`Browse`: Notes or Library, starting where the document lies), and imports a file from the device into the Library. Like video players they stand in a
layer over the blocks (`.emb-layer`), never in the editor's DOM; `data-emb-on` on the text gives the blocks their height. PDFs draw only the
pages near the visible part (with marks and handwriting), notes are live. PDFs, notebooks and pictures lie in the text like a picture (`.emb.bare`): no frame or title bar, the name and page as caption, one whole page at a time, scrolling turns it. Buttons on hover (notes: in the header): Card, Open (a PDF opens on the page in view), × (asks;
the document stays); the grip at the bottom changes the height. What an embedded note embeds itself shows as title cards, so nothing recurses. Without the
layer (flashcards, previews, print, web page export) the block is its title as a link. It counts for "Linked from". Markdown exports write the
title instead of the id (`linksByTitle`), text exports the title.

## PDF annotation (LiquidText-style)

`views/PdfView.tsx` + `components/pdf/*`, pure logic `lib/pdfWorkspace.ts`, all styles in `styles/pdf.css` (theme variables only).
- **Tool bubble** (`components/pdf/Dock.tsx`): floats over the page, dragged by its grip or any button to an edge (flat at the bottom / top,
  upright at the sides; `ui['pdf.dock']` = "edge:0..1"). Pointing at it (touch: ···) unfolds eraser, scissors, squeeze, undo, redo at its free
  end; the buttons already there never move. Colours and the scissors' modes sit in a second bubble. Settings → PDFs → Tools or ⌘K: in the top bar instead (`ui['pdf.dockOff']`).
- **Motion** (`lib/motion.ts`, off with reduced motion): pressed buttons cave in (`implode`), excerpts fly from the passage to their card (`fly`),
  new cards grow (`appear`), removed ones shrink (`vanish`), highlights run over the words (`sweep`), folds close and open visibly.
- **Guided tour** (`components/pdf/Tour.tsx`): starts the first time a PDF is open (`ui['pdf.tour']` = 'done' afterwards), small bubbles with one thing
  to try each; doing it ticks the step and moves on, each step or all of it can be skipped, "Undo what I tried" at the end takes everything back.
  **"?"** in the top bar (`components/pdf/Help.tsx`): slideshow of clips (`src/assets/pdf-clips/*.webp`, recorded from the demo with
  `node scripts/pdf-clips.mjs`; run it again after visible changes). Both also in ⌘K. New feature = a slide, maybe a tour step.
- **Tools** (keys V M P E X L, ⌘K "PDF: …" via `lib/pdfBus.ts`; only the front PDF view reacts): select; highlighter
  (over text it marks the words = `item.marks`, beside text it draws marker ink); pen; eraser; scissors (area → picture with
  its ink, `cutOut`; clicking them again switches between dragging a box and drawing a line around it, `ui['pdf.cut']`: `cutShape` turns the line
  into the rectangle around its outermost points; `Excerpt.round` only marks older round cut-outs); link; squeeze. The Pencil draws in select mode; Pencil double-tap = eraser and back. The gestures live
  in one capture listener on `.pdf-body` (`gesture`), a second finger always means pinch.
- **Selection bar** (`.excerpt-pop`): highlight colours, Excerpt (tap, or drag it onto the workspace), Comment, "Same comment"
  (puts the comment last opened on this passage too, `NoteComment.spots`), Link, Ask Claude. Tapping a highlight: colour, excerpt,
  comment, link, remove.
- **Workspace** (`item.excerpts` cards, `wsGroups`, `wsLinks`, `wsInk`; canvas 4000 × 6000, zoom 25–300 %): cards are excerpts
  (words or cut-out), notes (Markdown, $math$), pictures, audio / video, voice notes (`lib/recorder.ts`), web links (YouTube plays on
  the card), Library documents. Added with +, paste, drop (files, text, a file from the navigator), double-click (double tap) on empty canvas = note (left empty it goes away again), right-click or a held finger = the + menu there. ⌘↵ while writing on a card saves and
  unselects it (Esc only stops writing). Dropping a card at
  another's edge sticks them together as a group (title, fold, take apart); lasso, ⇧-click or a mouse frame pick several.
  Ink on a card moves with it. "Turn the workspace into a note" = `workspaceMarkdown`.
- **Dark pages** (`Item.darkPages`, `lib/pdfDark.ts`; ⋯ menu → "Dark pages" or ⌘K "Dark PDF pages"): per document, synced, off by
  default, in any theme. The rendered canvas is inverted by CSS (white → #1c1c1c, black → #e3e3e3, hues kept); pictures keep their
  real colours: `imageBoxes` finds them in pdf.js's operator list (only when on, cached per page) and `PdfPage` lays a copy of those
  places over the inverted page. An image over more than 85 % of a page is a scan and darkens with it; under 1 % it is ignored.
  Vector drawings are not pictures and are inverted. Highlights and comment marks switch to `screen`, ink too dark to see is shown
  lighter (saved as drawn). Cut-outs and exports stay in normal colours. Switching it touches no `updatedAt` / `lastOpenedAt`.
- **Copy and paste** (`copyCards` / `pasteCards` / `clipText` in `lib/pdfWorkspace.ts`, clipboard access in `lib/clipboard.ts`): ⌘C / ⌘X / ⌘V / ⌘D
  or the copy button on the picked cards; groups, links inside the selection and lassoed ink come along, also onto another PDF's workspace. Cards are kept in
  `copied` (PdfView) as long as the system clipboard holds the same words; other apps get the words, or the picture of a single card. Pasting goes to the
  mouse pointer (several pastes step down 26 px), else beside what is on screen. From outside: pictures, text (a web address = link card), HTML with
  pictures (`partsOfHtml`), dropped the same way. Words copied from the PDF paste as an excerpt with their passage; a cut-out can be copied before it is a card.
- **Export with the workspace** (`components/PdfExport.tsx` = `openPdfExport`, from the + menu, ⋯ / right-click menus, ⌘K; choices in `ui['pdf.export']`;
  `lib/documentExport.ts` picks the maker, tests in `tests/pdfExport.test.ts`, `tests/studyFile.test.ts`):
  - **PDF** (`lib/pdfExport.ts` with pdf-lib, layout in `lib/pdfBoard.ts`, turned / cropped pages in `lib/pdfFrame.ts`): `beside` widens each page to twice
    its width (A4 → A3), `between` adds a page after the one the cards belong to, `end` puts the whole workspace last. A card belongs to its passage's page, else
    to a linked passage's, else to the nearest card's (`pagesOfBlocks`). Original text and links stay; marks, ink and comments via `annotate`
    (`lib/pdfComments.ts`). Excerpts, passages, notes with one link and the small tags are link annotations; tags sit in the page's left margin. Lines only
    join things on the same sheet and can be off. Recordings are attached. Other PDFs of the workspace can follow in the file.
  - **Web page** (`lib/pdfHtml.ts`): one HTML file, pages left, workspace right, both scroll, a click jumps. **Images** = the PDF as PNGs. **Markdown** = the
    workspace as text (zip when it has files).
  - **MyStudy file** (`.mystudy`, `lib/studyFile.ts`: zip of `mystudy.json` + `files/`): the PDF with everything on it, the other PDFs and the documents cards
    link to. Import (Library → Import, drop, ⌘K) gives every document and file a new id and rewrites all references (`readStudyFile`), so it is a 1:1 copy.
- **Links run around the cards** (`lib/linkRoute.ts`, tested): a link whose direct line would cross a card, a folded group or an open group that holds neither
  end leaves its card on the best side and takes the shortest way past them in the calmest curve that touches nothing (`route`, then `flow`: one single curve when there is room, else one bend, else past all corners; `unrest` weighs turns, sharp bends and changes of side); straight as before when there is no way.
  Worked out in the canvas's own measure and kept (`ways`) until a card moves, so scrolling and zooming cost nothing; it keeps its way until another is clearly
  shorter and then glides over (`shapes`, `GLIDE`). Lines between two cards stay inside the workspace (clip path).
- **Links** (`LinkLayer.tsx`): drag from anything to anything with the link tool or a card's knob, or tap one end then the other; a double click on a card or a
  highlight starts a link from it; the string hangs on the cursor until the next click (Esc lets it spring back, ⇧ keeps the tool in hand); let go on
  empty canvas = a new linked note; a pen line from the PDF to a card (or card to card) becomes a link. Tap a line: go to either end,
  name, colour, remove. An end out of sight sits at the edge as an arrow (tap = go there).
  While a card is dragged its links are drawn twice: faded to its old place (`.lnk.ghost`) and to the card in the hand (`[data-solo]`).
- **Squeeze** (view only, never saved): two fingers above each other pinched together, ⌥-drag, or the squeeze menu: only my
  annotations, only where a word stands, fold what I drag over. A place is one number g = (page − 1) + y; `rowsOf` cuts pages into slices.
  Tapping a crease opens it; jumping into a fold opens it; ⌘F opens all; "where you left off" pauses while folded.
- **Several PDFs on one workspace**: `item.wsDocs` (tabs above the page, `data-doctab`). `home` owns the workspace, `cur` is on screen and
  owns its marks / ink / comments; excerpts and link ends of other PDFs carry `doc`.
- Undo / redo (⌘Z / ⇧⌘Z) covers all of it. In a narrow pane comments beside the PDF are icons that open on tap. Settings → PDFs: highlights
  also become cards, lines to passages, pinch to squeeze. `--total-scale-factor` on `.pdf-page` sizes pdf.js' text layer (needed for
  selection to match the page).

## Button box (top right of notes, pages, PDFs, notebooks)

`components/ToolBox.tsx` (`ToolBar`) renders a document's buttons and a tinted box with an arrow; `src/lib/toolbox.ts` (pure) knows every
button per kind (`BAR_DEFAULTS`; a new top-bar button needs its id there), the saved order (`ui['toolbox.<kind>']`), the mode
(`ui['toolbox.mode']`: lock = the arrow opens / closes it, `hover` = opens under the pointer, floating over its neighbours) and open
(`ui['toolbox.open']`, per window). Dragging a button (touch: hold 0.28 s) opens the box with a dashed outline; the others slide
aside (`tbi-gap` + FLIP) and it lands at any spot in or beside the box; Esc cancels. Tint: `--tbox-bg` / `--tbox-line` in themes.css.
⌘K: open / close, hover / lock, put the buttons back. **Notebooks** have one row for tools and buttons: outside the box are only picture, paper, + Page,
share and the three lines; the box opens over them (`floats`) and closes on a press elsewhere. Order key `toolbox.notebook.row` (`toolboxKey`).
When the row gets too narrow `useFit` in `InkToolbar.tsx` packs it step by step (`data-fit` 0 to 5 on the toolbar, rules in ink.css): fewer colours, widths move
into the colour window, "Page" loses its word, then hand, shapes, laser, text (last the lasso) go into a "More tools" ⋯ menu. Phones wrap as before.

## Comments (notes, pages, PDFs, notebooks, pictures)

`Item.comments` (`NoteComment`), pure helpers in `src/lib/comments.ts` (anchors, layout, add / patch / remove; shared
with the connector's `comments` tool), UI in `src/components/Comments.tsx` + `src/styles/comments.css`. A note comment is
anchored to its words (`quote` + `prefix`, matched ignoring whitespace, so the Text editor and the Notes editor agree);
nothing is written into the Markdown. The words get a band and a line drawn behind the text (`.cm-bands`).
Beside the "On this page" bars (`bars` prop) the column keeps clear of them: it sits 28 px beside a centred text (the text stays at its usual spot while the column fits before the bars), else the text moves left, then narrows to 480 px, then the column narrows (`fitBesideBars`, `--cm-shift`). Switching comments off leaves the text's left edge where it was with them on (pages, notes, PDFs); only a text that had become narrower than 640 px for them grows again, to the right. The commented words get one even band per row with an unbroken line below it, drawn behind the text (`Bands`, `bandRows`), so highlights keep their colour and formulas don't make it jump. A comment being edited keeps its place while it grows. The toolbar's "On this page" button glides text, comments and list to their places (`glideOutline`). Only the bars themselves open the heading list on hover (`.note-outline.mini` ignores the pointer, `.pm-bars` is as tall as its bars).
PDF comments keep `page` + `rects` like excerpts (`.cmark` in PdfPage). Blocks sit in a column on the right of the scroller,
which gets `--cm-room` as extra right padding (PdfView fits pages to the width without it); `layoutBlocks` keeps them level
with their words without overlapping (the active one exactly). Blocks that would overlap spread evenly around their words, so a crowd doesn't push
the last ones far down; opening the column keeps the reading spot of a PDF. **Switch**: `ui['comments.show']` ('0' = hidden; per window, `lib/windowUi.ts`),
the speech bubble (`CommentsToggle`) in NoteView's, PdfView's and the Notes page's top bar; resolved ones via
`ui['comments.resolved']`. New: selection menu button (`RichEditor onComment`), floating `SelectionMenu` (Comment, Copy), Comment button (PDF), ⇧⌘C (`isCommentKey`; ⌥⌘M also in a browser, the Mac app's Window menu takes it), ⌘K.
The checkbox top right of a block = always underline (default); off (`NoteComment.hoverOnly`) underlines only while the
block is hovered / active (the checkbox itself only shows on hover). Marking done keeps the comment (`resolveComment`:
`resolvedAt` / `reopenedAt`); the clock beside the speech bubble opens the **comment history sidebar** (`CommentSidebar`,
`ui['comments.side']`, beside the outline in NoteView, the Notes page and PdfView; `historyOf`: done ones too, with times):
a click scrolls to the comment (`jumpToComment` → `useJump` in TextComments / PageComments; done or hidden ones flash
their words, `::highlight(mystudy-comment-flash)` / `.cmark.flash`), the white round button restores a done one.
**Pointing, not clicking**: pointing at a block shows it active at once (outlined, slid out, words lit) where it is,
with a thin curve to its words (`pointed` + `.cm-link` in CommentColumn); it is not moved, so it never slides away from
under the pointer. The caret in commented words activates **every** comment on
them (`act` list in TextComments; PDFs: `together`, overlapping rects): the first level with the words, the rest right
below (`layoutBlocks` takes a list). Long comments show 5 lines, the last cut a little early (whole word, measured in Block) with "… more" right after.
Hidden comments (switch off) leave what Settings → Comments → Hidden comments says (`HIDDEN_KEY`, `hiddenLook`; notes, pages and PDFs): 30 px comment-icon boxes (`mini`, `MINI_ROOM`, default; clear of the chapter bars) that open on hover, **numbers** beside the line (`CommentMarks`, `markGroups`: comments on one line share a number; a click opens them, one line at a time, Esc closes), or **nothing**. The line
generator dock folds to its narrow form while the history is open or a comment column takes room (LineGenDock).
**Deleted comments** are kept in `Item.deletedComments` (`removeComment` with text; `deletedAt`, `restoreComment` →
`restoredAt`); the history lists them with a restore button unless Settings → Comments → "Deleted comments in the
history" is Hide (`ui['comments.showDeleted']` = '0'; still kept). Connector: `comments` list shows them, `restore`.
**Export**: the notes export window has a "Comments" switch (`ExportOptions.comments`: `commentsMarkdown` / `commentsText`
at the end; PDF: words marked + numbered, list at the end, `printComments`); Library pages with comments get "Markdown or
PDF… (with comments)" in the export window; PDFs get "Annotated PDF" (`src/lib/pdfComments.ts`, pdf-lib: ink drawn
in, highlights and comments, on every passage, as real annotations).
**Comments on pictures** (`NoteComment.pic` = the picture's own source via `picKey` in lib/comments.ts, 'h:<hash>' for long
data: URLs; `picN` = which of the pictures with that source; `quote` = its header / alt or "Picture"): picture menus →
Comment (`commentOnPicture` → `pictureCommenter`, registered by each TextComments root), placed level with the picture
(`findPic` / `picTop`), never underlined (`findQuote` skips them), a click on the picture activates them. A saved Ask
Claude answer about a picture is such a comment (`picAnchor` → `AskOpen.cm`). Lists / exports / the connector name them
with `onWhat` ([picture “Name”]). Read-only gallery pictures carry `data-src` too, so read and edit views agree.
Older picture answers saved as `Item.asks` (quote "Picture “Name”" / "A picture") are turned into such comments by
`migratePictureAsks` in the store's normalise (matched by the picture's alt / header; unclear ones stay).
Settings → Comments → "Ask before marking a comment done" (`ui['comments.confirmResolve']`): off for a new library, on
for libraries that existed before the setting (`confirmDefault` in the store's normalise).
**Comments on a spot** (handwritten notebooks and picture files; `components/Pins.tsx`, pure `lib/pins.ts`, `styles/pins.css`):
`NoteComment.pin` = {x, y} 0..1 of the page / picture, `sheet` = the notebook page's `Sheet.id` (never the number, so
reorder / insert keep them; labels "Page 3" / "Deleted page" / "Picture" are worked out when shown: `pinLabel`). The pin
button in the top bar (⇧⌘C, ⌘K "Add a comment on a spot"; Esc cancels) → the next click / tap on a page places a numbered
pin (order made) and opens its block with the cursor; a sheet over the page takes that click, so no ink is drawn. The pin
is only saved once its comment has text (Esc, empty, or leaving it empty drops it; closing the document with text in it
keeps it). Drag a pin to move it (also to another page). The Pencil writes across pins; mouse and finger operate them.
Click pin ↔ block; clicking a block or a history row scrolls to the spot and pulses it. Done comments hide their pin;
comments hidden = no pins, no column. Comments of a deleted page stay at the end of the list as "Deleted page" (undo of
the page deletion brings the pins back). Deleting a pin comment asks first. Column: as beside PDFs (small icons in a
slim window, or zoomed in so far that the page reaches under it); under 420 px only the comment in hand lies over the page's
edge, below its pin. Exports of notebooks don't contain them.

**Find (⌘F)** (`components/FindBar.tsx`, pure search in `src/lib/find.ts`, tested in `tests/find.test.ts`): a bar top right
of the open view (the `.wm-content` pane, a `[data-find-root]` like NoteEditor, the ⌘N window; else the page on screen):
count, ↵ / ⇧↵ / ⌘G / ⇧⌘G, match case ⌥⌘C, whole word ⌥⌘W, regex ⌥⌘R, in selection ⌥⌘L (a multi-line selection turns it
on), ↑ / ↓ history, Esc leaves the match selected. Highlights use the CSS Custom Highlight API (`::highlight(find-all |
find-current | find-scope)` in features.css), so the DOM and undo are untouched. Replace (chevron, ⌥⌘F in the bar,
⇧⌘H): `execCommand('insertText')` on editable text only (Replace all = one undo step; $1 / $<name> for regex); the
Markdown textarea is searched / replaced on its value. PDFs register a `FindProvider` (all pages' text from pdf.js; the
n-th match on a page = the n-th in its text layer once rendered). Buttons, toolbars, `.g-bar`, `[data-find-skip]` are
never searched. ⌘K: Find in this file, Find and replace, Find next / previous.

**Where you left off** (`components/LeftOff.tsx`, pure `src/lib/leftOff.ts`, tested in `tests/leftOff.test.ts`):
`Item.leftOff` = the spot under the reading line (⅓ down the pane) when a document was closed, its tab left (`active`
prop from WindowManager) or the app hidden; notes / pages keep the text block (index + first words, `findBlock`, so
Split's preview / Text editor / Notes editor agree), PDFs / notebooks the page, both + how far down it. Saved only after the reader
moved (wheel, touch, keys, click), cleared when left within the first screen, never touches `updatedAt`. Drawn as a
thin yellow line that never crosses words or pictures: `locate` marks the rows taken near the spot (text lines + `WHOLE`
elements in notes, the drawn canvas via `busyRows` on PDFs, pen strokes and objects in notebooks) and `freeSpot` (pure) picks the nearest
free strip, so it sits between lines and before / after tables, pictures, formulas (opaque `--hl-yellow`, one `.lo-shine` glimmer) + bubble portalled into the scroll pane (`.lo-mark`; `.side` = bubble in the left margin when it fits, `.cut` = in a gap masked out of the line; by the strip's height `.slim` = flatter, `.dot` = a round clock at the edge that opens on hover / tap), a pill at the pane's edge (`.lo-pill`, portalled
to `<body>`) jumps there until the line has been in sight; ⌘K "Jump to where you left off" (`jumpToLeftOff`: the
visible view holding the focus or used last), and so does a plain ↓ as the first thing after opening (`arrowJumps`, pure; only while
the line is further down, not in text fields / menus / windows or when opened at a passage (`landed`); the pane then takes the focus so ↓ scrolls on). Settings → Notes → Where you left off (`ui['leftoff.show']`). Used in
NoteView, the Notes page's NoteEditor, PdfView, NotebookView; connector `study_overview` shows "left off …".

## Bin, backups, sync

- **Bin** (`src/lib/bin.ts`, `pages/Bin.tsx`): tabs Library / Notes / Flashcard decks / Quizzes (`ui['bin.tab']`), list / grid /
  large grid with previews (`ui['bin.view']`); Restore all, Empty and Delete now ask first (`components/Confirm.tsx`,
  `confirmDialog`). Deleting from the navigator asks too. Deleting a page / folder / set / quiz (with its results) moves it to `data.bin` with an Undo toast;
  a flashcard set never goes with a folder (the Library doesn't show sets): it stays on the Cards page, the question before deleting says so
  (`setsStay` in explorer.ts) and restoring files it there again (`setLinks`). Importing a set never makes a folder: it is filed beside its
  document, else in an existing folder it names, else nowhere (`setFolder`).
  Entries are purged after 14 days (`purgeBin` in the store's normalise) or by Empty the Bin. Unreferenced files in
  `files/` are removed a day later (`gcFiles` in server/store.ts).
- **Monthly backup** (`components/Backup.tsx`, `server/backup.ts`): every 30 days one line on Home (`BackupLine`: Back up now /
  In a week / Skip this month; off in Settings → Backups), never a window over a page. Copies the data file + `files/` into a dated folder in
  `~/Documents/MyStudy Backups` (override `MYSTUDY_BACKUP_DIR`), on a drive under `/Volumes`, or a typed path.
  `POST /api/backup` is local-only. **Restore** (Settings → Backups and Bin → Restore…, ⌘K "Restore from a backup",
  `RestoreDialog` in Backup.tsx): `GET /api/backup/list?dir=…` (`listBackups`: default folder, `/Volumes/*/MyStudy
  Backups`, the last place used, a typed folder), `POST /api/backup/restore {path}` (`restoreBackup`: current data →
  "MyStudy Before restore …" in the default folder, then the backup's `files/` copied in and its data written with a
  new `rev`). Local-only, refused while demo mode is on. Connector: `backups_list`.
- **Automatic daily copy**: the first save of a day first keeps the data file as it was (`keepDaily` in `server/store.ts`):
  `data/daily/<date>/`, the 14 newest days, listed in Restore… as "Automatic copy". Files they use aren't cleaned up. On the
  iPad / iPhone 7 days (`src/native/copies.ts`), restored the same way in Settings; what a restore replaced is kept too.
- **Azure sync** (`server/sync.ts`, backend `azure/functions`, `npm run azure:deploy`): off by default. Config + token in
  `~/Library/Application Support/MyStudy/sync.json` (0600, never in git or the browser). Pushes local changes every 2 s,
  polls the cloud every 5 s, ETag-conditional writes, three-way merge (`src/lib/merge.ts`) on conflict,
  uploaded right away. A library that is suddenly empty takes the cloud copy instead of emptying it (`emptied`).
  Other devices get changes through the normal rev polling. Settings → Sync. **Only content syncs**: design, theme,
  `startStyle`, `reviewHabitId` and all of `settings.ui` stay on each device (`src/lib/deviceState.ts`: `cloudCopy` up,
  `withDevice` down, ui-only changes upload nothing; a `ui` key that should sync goes in `SHARED_UI`). **Storage modes** per device
  (`src/lib/storageModes.ts`, pure, `tests/storage.test.ts`; `storage` / `download` in sync.json or the device's conf):
  files all local (default) / last 30 days (`lastOpenedAt` / `updatedAt` + local use) / all in the cloud (a day after
  opening); local modes download Complete or Dynamic (`GET /api/files/<id>` fetches a missing one, `ensureLocal`;
  `?preview=1` doesn't count as use). A file leaves a device only once uploaded. Pictures in notes and custom papers
  always stay. **Previews** (`src/lib/thumbs.ts`, `/api/thumbs`, Mac `data/thumbs/`, cloud `files/th_<fileId>`) are made
  by the first device that draws a PDF / picture and synced to all. **Cross-device sync**: `data.syncShared.crossDevice`,
  switched on the Mac (every Mac owns the cloud unless sync.json says `primary: false`); other devices pause while off.
  Joining: `takeRemote` takes the cloud copy (own copy kept), else merged. Engine tested against a fake backend in
  `tests/sync.test.ts`.

## Fluent with many documents open

- **Only the tab in front is built.** A tab is built when it is shown for the first time (`TabStill` in `WindowManager.tsx`), not when the Library opens.
  Behind another one it keeps the data it had (`StoreStill`, `WorkspaceStill`) and isn't drawn again with every change; coming forward it is up to date at once.
- **What is in the back stays laid out** (`content-visibility: hidden`, `base.css`): hidden tabs, and the Library behind another page (`LibraryKept` in `pages/Library.tsx`; only its
  documents: start page, reviews and quizzes are built anew, so none of their keys work from another page). Nothing inherited may be set there: it would restyle every element on each switch.
  The iPhone / iPad app hides with `display: none` and leaves the Library as before (memory).
- Such an element still has a size, so "is it on screen?" is `onScreen()` (`lib/onScreen.ts`). Events: `TAB_SHOWN` (videos pause, the editor saves and closes its menus), `LIBRARY_LEFT` (menus close).
- **Styles:** a `:has()` rule ending in a bare `:not(…)` or `*` made every change on any page restyle the whole app (the Library froze on Jan 2 2027); `.rt ::selection` alone was a third of the
  style work; `--cm-room` / `--cm-shift` are registered as not inherited; pdf.js's stylesheet loads at the start (a late one restyles everything). `tests/styles.test.ts` guards the first ones.
- Long comments are measured again only when their words, width or type change. `scripts/check-speed.mjs` checks all of this in a big made-up library.

## Library + Notes (two spaces)

- **Library** = files and notes for courses; **Notes** (was "Pages"; ids, nav page and data keep `'pages'`) = quick notes
  (`Item.space` / `Folder.space = 'pages'`). They never mix (`inLibrary` / `inPages` in `src/lib/spaces.ts`).
  Temporary notes (`expiresAt`, `TEMP_CHOICES`) go to the Bin when due (`expirePages`). `nav.openPage(id)`; `openTab`
  sends notes-space items there. Helpers in **`src/lib/notes.ts`**.

- `src/components/Navigator.tsx` (`space` prop, ui prefix `nav` / `pnav`): nested folder tree (drag folders into folders),
  search, New page (`NewPagePop` in `FolderPicker.tsx`: title + where it goes), right-click menus (`ContextMenu`),
  ⌫ deletes (after asking), F2 renames. Collapses to a slim 17 px bar (`ui['nav.collapsed']`). "Auto minimize" (`ui['nav.mode'] =
  'hover'`): `LiquidNav.tsx`, the slim bar stretches open as liquid (well-damped spring width, clip-path) and pushes the content beside it aside (PdfView re-renders once it settles); the cursor
  crossing the edge breaks the surface only there (a dent + a short ripple, computed from time); a quick pass reverses
  before it finishes. No Bin button in the navigator (the Bin is in the rail / sidebar); the Library says "+ File".
  Deleting asks first (`confirmDialog`).
- **Library start page** (`pages/Library.tsx`): title, "+ New" (page, notebook, folder, import; `NewFileMenu`) and Import; **Recent** (`LibraryRecent.tsx`,
  prefs in `lib/homePrefs.ts`) as cards, list or first pages (`ui['lib.recentView']`), in one row sideways or two rows down (`ui['lib.recentRows']`);
  the explorer fills the rest of the page and scrolls inside its dashed outline.
- **File explorer** (`FileExplorer.tsx`, below Recent on the Library start page; the list has Name, Type (with the number of pages or files) and Changed (a folder: the last change inside it); pure changes in `src/lib/explorer.ts`,
  shared with the connector's `library_organize`): one bar: breadcrumb (drop target; in a narrow row the upper folders go behind a "…" menu, `foldCrumbs` in lib/explorer.ts), search in the middle, sort, view
  and one + (page, notebook, folder, import) at the right; list / icons / previews (`ui['fx.view']`, `fx.sort`; `FileShapes.tsx`, `styles/shapes.css`: folders in
  their colour, sheets with the file's kind; in the previews first pages in their own shape and folders with up to three pages sticking out). One click
  opens a folder (⌘-click / right-click selects it), a double-click a file. The last folder is kept
  (`ui['fx.folder']`, per device): coming back to the Library or opening a new tab starts there; a folder that is gone
  means the top. Two explorers open side by side still move on their own. The file window has a faint dashed outline (accent while dragging onto it).
  Search over the whole Library, ⌘/⇧ multi-select, rename (F2), ⌘C / ⌘X / ⌘V, ⌘D duplicate ("… copy" names), drag
  onto folders / crumbs / the navigator (`PICK_MIME`; ⌥ copies), ⌫ deletes after asking. Files from the computer dropped
  on it are imported into that folder. A drag (own files or from the computer) resting on a folder (in the breadcrumb, or a
  folder row / tile; not one being dragged itself) blinks it and after 0.6 s opens it (`spring` in lib/explorer.ts), so the drop can go anywhere in there. A folder row or tile rests 0.6 s before it
  starts blinking, so passing over the list stays calm; the breadcrumb blinks at once. The picture under the pointer is only the icon
  and name (`.fx-ghost`, "+n" for more selected things).
- **Favourites**: the star top right of a file or folder (`starred` on `Item` / `Folder`, `setStar`; synced; copies are
  not starred) lists it in the collapsible Favourites section above the files (`ui['fx.favs']`), from any folder. It also
  stays where it is. Connector: `library_organize` star / unstar.
- **Start page in tabs**: the back arrow at the far left of a window's tab bar closes what the front tab shows and puts
  the start page in its place (`back` in workspace.tsx; greyed on the start page; ⌘K "Back to the Library start page").
  Beside it the home button shows the Library start page over them
  (`Group.active === HOME`), "+" after them opens it as a new tab (kind `home`), and Split right / down opens a new half
  with just the file explorer (kind `files`). What is opened while a `home` / `files` tab is in front takes its place.
  ⌘K: "Library start page", "New tab in the Library".
- **"+ File"** (`NewFileMenu.tsx`): Page / Notebook / Import a PDF / other files; opens at once, a page with its title
  selected (`focusPageTitle` in NoteView). Closing the tab of an untouched new file removes it (`isUntouchedNew`, in
  `close` of workspace.tsx). Clicking a tab reveals its file in the navigator (`revealInNavigator`); the share
  button (`notes/ShareMenu.tsx`) and the document menu (three lines, `DocMenu.tsx`: show in the navigator, rename, duplicate, move, Export…, review, uni task,
  close, delete) sit in the document's own row of buttons (`DocButtons.tsx`, toolbox ids `share` / `more`; pictures and files get a row just for them, `DocBar`).
  "Show in navigator" opens a collapsed or hidden sidebar; one that opens on hover opens and stays until the pointer was in it or a press elsewhere (`lib/reveal.ts`).
  **Export… is one entry** everywhere (`openExport.ts`): the window of the document's kind holds every format and its settings. Page = `notes/ExportDialog.tsx` (Markdown
  with pictures in the file / in a folder / none, PDF with paper, direction and text size, plain text, comments, "Copy as Markdown"), PDF = `PdfExport.tsx` (also Annotated PDF and Original),
  notebook = `NotebookExport.tsx` (also Print…), picture / file = `BundleExport.tsx` (Original file); all have MyStudy = the bundle with cards and quizzes (`useBundle`).
- **Import** (`ImportDialog.tsx`, `openImport({folderId, dropped})`): drop zone (click = file picker; in the Mac app one window for files and folders, `pickBoth` → `electron/pick.ts`; elsewhere ⌘K "Import a folder" chooses a folder), "Sort into" with a searchable folder list above the boxed documents (each can be left out), folders with all
  subfolders (kept as folders) or only their direct files; card files go to Flashcards → New cards → Import.
- `src/workspace.tsx`: split tree of tab groups + floating windows (persisted in localStorage `mystudy/workspace`). Tabs
  are notes, PDFs, review / quiz sessions or decks. Drag a tab within a tab bar (its own or
  another window's) to reorder it (`lib/tabOrder.ts`; ⌘K "Move tab left / right"). Drag a tab (or a library item) below
  the bar, onto a group's edges to split, onto
  its centre to join; window buttons split right / down, float / dock. `src/components/WindowManager.tsx` renders it.
- **Windows are independent** (`src/lib/windowUi.ts`): the `ui` keys listed there (comments shown, history, Text / Markdown, PDF tools' place, button
  box open …) are kept per window (`Group.ui`). `useUi()` inside a window reads and writes them by itself; a change also becomes the device
  default while the other open windows are pinned to what they showed. ⌘K actions, folding and notebook keys act on the window used last (`inFocusedWindow`).
- Views: `NoteView.tsx` (Edit / Split, ⌘E highlight; "On this page" = `PageMinimap.tsx` (Edit and Split's preview; headings read from the page on screen): bars on the right, one per
  heading, shorter for smaller levels, the section in view lit, opening into the heading list on hover; the toolbar
  button / ⌘K pins the list open, `ui['note.outlinePin']`), `PdfView.tsx` (pdf.js, text layer, anchors `p12`,
  pinch zoom, LiquidText-style annotation: see "PDF annotation" below), `NotebookView.tsx` (kind `notebook`, `item.sheets`: paper templates, PDF
  pages / images as pages, placed images, text boxes; `src/lib/notebook.ts`). Paper ids (`src/lib/papers.ts`, pure):
  `lined`, `dark:lined` (`Sheet.dark`), `custom:<id>` (`settings.notebook.papers`, an image / PDF page as `Sheet.bg`
  with `bg.paper`); `settings.notebook.paper` is the default for new notebooks and "+ Page" (which no longer asks).
  Paper menu in the notebook toolbar, each page's ⋯, Settings → Notebooks (`PaperPicker.tsx`).
  **Export** (`NotebookExport.tsx`, `openNotebookExport(id)`; document menu → Export…, explorer right-click, ⌘K): PDF built from the data
  with pdf-lib (`src/lib/nbExport.ts`, pure, also the connector's `notebook_export_pdf`: vector ink via `inkPaths` +
  paper via `paperMarks` (keep in step with ink.css), embedded PDF pages, Helvetica text), page images rendered from that
  PDF with pdf.js (`src/lib/notebookExport.ts`, zip with jszip), saved or shared (`src/native/share.ts` on the device).
  Anything new drawn on a page must be added there too. The demo has a sample notebook (`src/lib/demoNotebook.ts`).
- **iPad / iPhone, an open document:** one row at the top: the window's tabs and the document's own buttons together (`ViewBar`, `BarSlot` in `components/ToolBox.tsx`; the slot is in `WindowManager.tsx`). What doesn't fit is
  folded into the box (`foldAway`, `ROW_DEFAULTS`, `FOLD_ORDER` in `lib/toolbox.ts`), a menu below the arrow that also holds "To review" (a dot on the arrow while a document is to be reviewed) and split / float. Arrangement: `toolbox.<kind>.row`. A notebook keeps one more row for its
  pens; on the iPad that row also has its buttons. On the iPhone the open tab is a button with the number of tabs; a tap lists them all, to open or close one (`TabPicker` in `WindowManager.tsx`; ⌘K "Show open tabs").
  **The keyboard lies over the app** (`resize: 'none'`, `native/keyboard.ts`): the pane that is typed in gets room at its end and scrolls until the caret is in sight, windows rise, small boxes are lifted. Menus ask `viewH()` (`lib/viewport.ts`) instead of `innerHeight`.
  **The iPhone's tab bar lies over the page** (`--dock-room` in mobile.css): only the end of what scrolls has room for it; reviews and quizzes keep their answers above it.
  **iPhone: pages of text never move sideways** (`.note-read`, `.ne-scroll` in mobile.css); a wide table, formula or code block scrolls in itself, the bar above a gallery wraps.
  **Scroll bar** (`components/DocScroll.tsx`, `lib/docScroll.ts`): slim, fades a second after scrolling, thicker and draggable when held, clear of bars and keyboard.
  **Gallery pictures** open only when held still for 0.38 s (`native/galleryHold.ts`); a tap or a scrolling finger never opens one. The mouse keeps its click. Tested in `tests/iosReading.test.ts`, `tests/toolbox.test.ts`.
- Ink everywhere goes through `components/InkSurface.tsx` (Apple Pencil always draws, palm rejection, the page held still during any Pencil stroke incl. the eraser: `lib/penGuard.ts`, coalesced
  points, eraser, lasso loop, shapes, laser, tidy timer). **The look of a stroke is `inkPaths` in `src/lib/inkRender.ts`**
  (pure; every pen is one line along the middle with a width at each point, filled as one outline: `evenLine` for ballpoint and fineliner, `sweptLine` with `NIBS` for fountain pen, brush and pencil. The input is calmed by `steadyPts` (keeps the tips of letters, smooths without shrinking) after `forward` took out small steps back in the line, which make the brush pinch off into beads (that a fast Apple Pencil causes them is inferred from a recording); taps as a round `dotOutline`, only once the pen is lifted; shapes / highlighter as lines) — screen and notebook export both
  use it, so change looks only there. The stroke under the pen is drawn once per frame on one shared canvas (`src/lib/liveInk.ts`, `paintLive`:
  the same shape as the finished stroke, so nothing changes when the pen lifts), never through React. It runs up to 12 ms ahead of the pen (`getPredictedEvents`, only shown, never stored), but not where the pen slows down or turns (`aheadOf`: the line would shoot past the tip of a letter and shrink back). Smoothing up to 50 % averages each point with the ones around it, so the line doesn't trail behind the pen (`Stabilizer`, `calm`); above that it trails on purpose.
  **Finished strokes of notebook and PDF pages are bitmaps** (`src/lib/inkTiles.ts`, `InkSurface tiles`), not SVG: tiles around the part in view, painted by one shared painter (what is in view
  first, never while the pen writes). `show(strokes)` compares with the list before: a new stroke is painted on top, an erased one repaints only its own box. The eraser, its ring and the tidying go
  straight to the tiles, past React. A zoom only stretches the bitmaps (`zooming` in pinch.ts); when it rests, sharp tiles take over together; where there is none a small picture of the whole page shows. What the
  lasso holds and a page being printed (`NB_RENDER_ALL`) are SVG. Things scaled by CSS (cards of the PDF workspace) stay SVG, there new strokes wait on a canvas (`keep`, `land`).
  **Even lines are never `ctx.stroke`d**: canvases fill their outline (`fillLine`, `InkPath.line`), because the iPad lays a round joint the wrong way now and then, which left half discs missing. SVG and exports still stroke `d`.
  Strokes are painted straight onto their tile (going through a canvas of the processor first cost a copy per eraser step and made the pen stall after erasing). A stroke in work keeps its samples with their times: ones that arrive late are put in order (`inOrder` in InkSurface.tsx), and a pen that comes down although its last stroke never ended begins a new one, so a stall draws no extra line. The painter waits while someone writes, but a new stroke never does: with no tile there yet (an empty page, just zoomed or scrolled) `cover` paints that spot in the same frame. A pen that comes down while the pages still glide ends the glide (`endGlide`).
  The laser (`src/lib/laser.ts`) has canvases of its own: "stay" only paints the new piece. SVG strokes come with `pointer-events: none`
  (hit-testing them cost more than drawing). `NotebookView` keeps new strokes to itself (`fresh`) and hands them to the store after 1.5 s without
  writing, on COMMIT and when it closes; saving and sync wait while the pen is busy (`writing()` in penGuard.ts, at most 8 s / 30 s). Tested in `tests/smooth.test.ts`, `tests/inkTiles.test.ts`. Geometry (lasso hits, segment eraser, `PenPressure` = samples without a reading keep the last pressure, `trimLift` = no hook where the pen lifts, transforms, shape recognition, stabiliser,
  `tidyWords` + per-letter `beautifyLetters`) is pure in `src/lib/inkGeom.ts`, tested in `tests/ink.test.ts`. Notebook tools: `components/notebook/`
  (`InkToolbar.tsx` tools + colour window + width slider + tool menus, `Selection.tsx` lasso frame, `inkPrefs.ts`:
  `ui['nb.ink']` JSON (per device like all of `ui`), per-device tool + finger drawing in localStorage `mystudy/ink-device`). Touch zoom: pinch +
  pan, anchored to `[data-zoom-anchor]` pages, `flushSync` on release (`src/lib/pinch.ts`: exact under the fingers, gives way softly past the limits, glides back, the page runs on after a flick, the zoom doesn't; buttons and ⌘-wheel use the same). No zoom display on the iPad / iPhone; the Mac keeps its − 100 % + buttons.
  Tidying after writing is off on the iPad / iPhone until switched on in the pen's options (`tidySet`), on the Mac on. Pencil double-tap:
  `src/lib/pencil.ts` ← `PencilBridge` in `ios/App/App/SceneDelegate.swift`. ⌘K notebook actions go through
  `src/lib/notebookBus.ts`. Every file a dataset uses (incl. notebook pages) = `fileIdsOf` in `src/lib/files.ts` — the
  file clean-up and both sync engines rely on it, so add new file references there.

## Notes (src/pages/Pages.tsx, src/components/notes/, src/styles/notes.css)

- Notes screen: a "New note" box that flows open (liquid, `.fn`) on click; typing creates the note (title = first line
  unless typed), deleting everything **uncreates** it (`uncreate`, no Bin), clicking away while empty folds it back.
  Then Pinned, Temporary, Latest, and **collections** (= the Notes section's folders, with a colour) as fanned stacks
  (`Collections.tsx`): the cover's headline is the collection's name (then the newest note's title, lighter, its text and the
  number of notes), two notes fanned behind; pointing at it fans the notes out on a half circle + an "All n" card that
  opens a list window (`CollectionFan.tsx`, placed by `lib/collectionFan.ts`: it turns, and in a corner narrows, to where there is room; drawn in the top layer, so no box cuts it off; one at a time; Esc, scrolling or moving away closes it; a finger's tap opens the collection at once). Settings → Notes "Collections when you point at them" (also ⌘K, and the wheel): half circle (default) or the older row (`notes.collOpen`), with sliders for spread, note size and notes shown (`notes.fanSpread` / `fanSize` / `fanCount`) and a live preview; click = collection view (`sessionStorage mystudy/collection`). Drag note cards onto a stack.
- A note is always editing (`NoteEditor.tsx`, no Split): format bar (H1–H3, B I U S, lists, to-do,
  highlight) + **Insert** top right (menu: picture, video and document as large buttons (`INS_TOP`), then rows from most to least used: link, to-do, table, gallery, drawing,
  divider, quote, free picture, code, math, inline math, diagram, quick line). It drives `RichEditor` through `apiRef` (`RichApi`). Pictures: pasted / dropped / inserted
  as `![alt|width](file:<id>)` (`storeImage`, `setImageResolver` in markdown.ts), click one for a resize corner and
  "Set free"; free pictures (`Item.floats`) and the drawing (`Item.sketch`, pen / marker / eraser, pressure) live in
  `NoteCanvas.tsx`, px of the note page. `gcFiles` keeps `file:` ids that notes use.
- **Notes start page** (`pages/Pages.tsx`): only the title, a Select icon and a settings wheel (`notes/NotesPrefs.tsx`, also Settings → Notes): headlines only
  (big; a collection's cover then carries only its name and number of notes) or with text, keep the quick note open, show temporary notes, one or two rows for Pinned and Latest (one row scrolls sideways) (`lib/homePrefs.ts`).
  Dropping files or text anywhere on the page and ⌘V outside a field add notes (`notes/PageDrop.tsx`; files go through the import window).
- Share button (`ShareMenu.tsx`): Move to Library (`moveToLibrary`), Copy (text + HTML), Export Markdown / PDF (print
  window), system share sheet (where `navigator.share` exists), WhatsApp, Mail, Message.
- **Several notes** (`notes/Selection.tsx`, one shared selection): ⌘-click / ⇧-click or the Select button on the Notes
  screen, a collection view, the "All n" window and the Notes sidebar; a bar at the bottom (`NoteSelectionHost`) moves,
  pins, exports or deletes them. **Export…** (`notes/ExportDialog.tsx`, `openNoteExport(ids, page?)`): Markdown / PDF /
  text, title, pictures, several notes as a .zip (collections = folders) or one file; pure parts in `lib/noteBatch.ts`.
  PDFs of notes with a gallery have **Gallery pictures** (`galleries`): Previews (the grid) or Whole (`wholeGalleryHtml`, `wholeHeight`
  in gallery.ts): every picture uncut, one below the other, header and caption below it, never split over two pages.
  **Import** (`notes/ImportNotes.tsx`, `openNoteImport`): .md / .txt / .html / .zip or pasted text, from the sidebar,
  the Notes screen, a file drop on either or ⌘K. Making a note temporary asks first (not in the New note box).
- **Pinned order** (`Item.pinOrder`, `sortPinned` / `placePinned` in notes.ts, drag hook `notes/PinDrag.tsx`): drag pinned
  notes in the sidebar's Pinned section (`.nav-pins`, catches the drop before the collection tree) or the Notes screen's
  Pinned shelf; one shared order, a note's collection never changes there; a note dropped in from elsewhere is pinned at
  that spot. Connector: `notes_organize pin_position`, "pinned #n" in the overview.
- **⌘N** anywhere (`QuickNote.tsx`, mounted in App): on the Start page it goes to Notes and opens the New note box, on
  the Notes screen it opens that box (always: an empty side note is dropped, one with text tucked away), elsewhere a
  side window on the right with a `draft` note (stored only once something is written, removed again when emptied:
  `NoteEditor onlyWithText`, the window keeps an unstored `ghost`; saves live and is listed in Notes from then on; ⌘N again tucks the window away with its text, the next ⌘N brings the same note back; ✕ deletes
  it after a confirmation, ✓ keeps it and closes, so the next ⌘N starts empty; "Open" continues in Notes; clicking
  outside only dims it). A draft with text left when the app closed comes back on the next ⌘N; empty ones are dropped
  on start (`dropEmptyDrafts`). Leaving an empty note also uncreates it. **Sidebar notes**: a quick note joins the sidebar
  as the next number as soon as it has text (stays a `draft` there; emptied it leaves again, same id, so ⌘Z brings it
  back: `emptied` in QuickNote.tsx), ✓ takes it off and keeps it as an ordinary note, ✕ discards it. Any other note is
  added with the header's search bar ("Add a note…", `SidebarSearch`, suggestions float over the note), the note menu or
  ⌘K "Add a note to the sidebar" (`pickSidebarNote`, focuses that search) / "Pin this note to the sidebar"
  (`pinToSidebar`); `ui['qn.pinned']`, pure helpers `src/lib/sidebarNotes.ts`, also used by the connector's
  `notes_organize sidebar` / `sidebar_position`. With pinned notes it is a sidebar with a numbered switcher (`.qn-tabs`: dashed + = a new
  quick note, 1 … n). Pointing at the list widens it (names, ×) only after 1 s (`WIDEN_MS`) while a small circle top right of
  the pointer fills (`.qn-hold`, portalled, follows the pointer), so a number can be clicked without widening; drag a number up / down to reorder
  (`moveSidebar`, the rows make room while dragging; the click ending a drag doesn't switch). × takes that note off and
  shows an "Attach again" pill (theme colours) at the bottom centre of the window for 4 s (`.qn-undo-pill`, `UNDO_MS`, ring runs out) that puts it back at the same number
  (`setSidebar(…, at)`, a quick note stays a quick note). ⌘N toggles it everywhere and shows `ui['qn.last']`;
  tucked away the numbers sit at the screen edge and pointing at them for 1 s opens it as a "peek" that tucks itself away when
  the pointer moves off. In the side window the format bar's Insert is a round + with Open left of it. `confirmNote` (`Confirm.tsx`) is the small
  confirmation dialog.
- New note box: shows its ghost second line while closed, flows down a little on hover, all the way on click. ⌘N
  starts in its title. Top right while open: temporary (can be changed after writing), collection, Open (also when
  empty), Done (keeps the note, empties and folds the box); "Saved" bottom right; a slim pill at the bottom centre
  (`FormatIsland.tsx`) stretches into the format bar on hover.
- No visible scrollbars on the Notes screen, in notes or in the "All n" window (`OverlayScroll.tsx` with `bar={false}`
  only hides the native one; `bar` brings back a slim white overlay thumb). Only an opened shelf has a small one.
- Section knob (`Shelf.tsx`) beside Pinned / Latest / Collections: a lying pill slider like MyCalendar's Today page. Any
  pull towards the other side sends the knob there (accelerating, clamped inside the track, a small squash on arrival);
  window-level pointerup / blur end a drag even outside the slider. Off: Pinned and Collections show one row, Latest two
  (`ShelfBox rows`, counted from the grid's measured columns; the New collection tile keeps the last slot). On: every
  entry, scrolling **vertically** (mouse wheel) in a box two rows high (`ui['notes.shelf.<name>']`). A collection view has
  the same knob beside its NOTES heading (`notes.shelf.collection`, list view: six rows). Switching on drops the cards
  in without clipping the box. Collection stacks:
  hover lines the notes up in a row above the stack — the second and third note plus "All n" for 3+, the top note and
  the second for 2, the note itself for 1.
- Note menu (`NoteMenu.tsx`, `useNoteMenu`): right-click a note card or temporary row on the Notes screen, or a note in
  a collection view / "All n" window: open, rename, pin, copy, Export…, share, Move to / Change collection (incl. "No collection"), select, delete.
  In collection views and the window, hovering a note blends in ⋯ (the same menu) and a bin button (asks first).
  Collection view (`cv`) has the same views as the window: big previews | grid | list (`ui['notes.cvView']`).
- Enter on the Notes screen or in a collection view (nothing focused, no popover) opens the New note box, cursor in its
  title. Backspace / ↑ at the start of the text jumps into the title there too (`jumpToTitle` in NoteEditor.tsx). The
  format pill (`FormatIsland.tsx`) opens from the pointer's position against the open bar's rectangle (not :hover, with
  hysteresis, so no flicker). Narrow editors (New note box, ⌘N window) put the fold arrow right after a heading once the
  caret leaves it (`HeadingFolds place="after"`).
- ⌘↵ (Ctrl+Enter) = Done in the New note box and ✓ in the ⌘N side window (RichEditor lets ⌘↵ through).
- Title: a note whose title was never typed has `autoTitle: true` (title = first line). Then a "# Heading" first line
  stays in the text (`splitTitleLine(…, auto)` only hides a first heading that repeats a typed title). Backspace or ↑ at
  the very start of the text jumps into the title row (an empty first line goes with Backspace; a list item on the
  first line loses its bullet first).
- Folding headings (`HeadingFolds.tsx`, in RichEditor and NoteView's preview): an arrow left of the page beside every
  h1–h4 (also shown while the pointer is between the arrow and the heading) folds its section (`hf-hidden` / `hf-folded` classes, re-applied on every change, never saved); the caret moving
  into a folded section opens it. Fold state per note while it is open (kept across Edit ↔ Split); a reopened note starts
  unfolded except **locked** sections: a padlock beside a folded heading (`.hf-lock`, shackle closes on hover / opens on
  hover when locked; right after a click only the next time the pointer comes) saves it to `Item.foldLocks` (`src/lib/foldLocks.ts`, heading keys `H2:Text:0`), folded every time
  the note or Library page opens until unlocked. Actions "Fold / Unfold all sections", "Lock folded sections",
  "Unlock all sections".
- "All n" window (`CollectionList`, also `openCollectionList(id)` from anywhere via `CollectionListHost`): fixed size, big
  page previews (default) | grid | list (`ui['notes.collView']`); right-click / ⋯ opens the note menu. In the Notes
  sidebar a click on a collection opens its view directly (`showCollection`, no window), only the arrow folds it open; "‹ All notes" sits above Pinned (not on the
  Notes start page itself). "+ Note" there opens a new note at once with the cursor in its title (`focusTitle`). Moving
  a note that is already in a collection to another one (or out) asks first.
- The Dusk theme draws light check boxes in notes and pages (end of notes.css).
- To-dos have no bullet in front of the box (notes.css); Enter in a to-do makes the next to-do (split by hand,
  synchronously), Enter on an empty one leaves the list (RichEditor).
- Lists are built by hand (`src/lib/editorLists.ts`, not execCommand, which nests the list in the <p>): `toggleList`
  makes every selected line a bulleted / numbered / to-do item keeping its text (or text again), `unnest` repairs a list
  left inside a <p> on every input. htmlToMarkdown reads a <p> holding blocks as blocks, keeps empty lines as `&nbsp;`
  and joins two lists of the same kind into one tight list. Pasted plain text keeps its lines (`keepLines`). Pasted lists (`isListHtml`) go through `pastedHtmlToMarkdown`; several lines pasted
into a list item become one item each (`pasteLinesIntoItem`). Enter at the very start of a heading / paragraph puts a plain
empty line above (`enterAtStart`), not one with the heading or highlight.
## Flashcards

- Format: **MyStudy Card Markdown** (`.cards.md`) + CSV, parser/serialiser in `src/lib/cardFormat.ts` and
  `src/lib/importers.ts`.
- **Anki** both ways, pure in `src/lib/anki.ts` (jszip / sql.js / fzstd handed in: `src/lib/apkg.ts` in the app,
  `mcp/anki.ts` in the connector; tested in `tests/anki.test.ts`): reads old (`collection.anki2/21`, JSON models) and
  new packages (`collection.anki21b` zstd, notetypes / fields / templates tables with protobuf configs, protobuf media
  list), Anki text exports as a one-type package (`ankiTextToPackage`). **Card layout** (`components/AnkiLayout.tsx`,
  import + Deck Tailor): per note type which fields go on the front / back (drag chips, + / ×), Q & A or gap,
  live preview; default from the first card template; remembered by note type name in `ui['anki.layouts']`. Pictures
  the cards use are stored on Import (`storeImage`) as `file:` sources in the card text (`fileIdsOf` counts cards; they
  always stay on the device). Export (`components/CardExport.tsx`, `openCardExport(ids)`): Anki .apkg (legacy
  collection.anki2, Basic + Cloze note types, supersets → sub-decks, pictures as media, stable guids), Card Markdown or
  CSV (several sets → .zip in superset folders). The connector bundle needs `mcp/sql-wasm.wasm` beside it (build:mcp
  copies it, extraResources ships it).
- Flashcards page header: Review, **New** (write a set, import a file, make cards with Claude, superset) and **⋯** (select sets,
  review options, export, card format). Card files can be dropped on the page; right-click the sets area, a set or a superset
  for a context menu.
- Short format reference `src/lib/formatGuide.ts`, long guide `docs/CARD_FORMAT.md` — keep both in step with the parser.
- **Audio** (`src/lib/sounds.ts` pure, player `src/lib/audio.ts`, tested in `tests/sounds.test.ts`): a sound is Anki's
  `[sound:SRC]` in a card's text (`file:<id>.<ext>` = stored file, the extension only names the format; or a URL). The
  Markdown renderer makes it a play button (`.snd`); CardView plays the side just shown (front on show, back +
  explanation on reveal) unless Settings → Flashcards → Audio is Manually (`ui['cards.audio']`, default automatic), and
  has a Replay pill in the kicker (also `R`). Files are fetched into typed blob URLs (no Content-Type / range needs).
  Anki imports keep sounds (`sideMarkdown`), exports write them as media. Cards imported before that get their sounds
  back from the same package (`ankiSounds` + `planSoundRestore`, `lib/ankiAudio.ts`: import hint "Add audio",
  Settings → Flashcards, ⌘K, connector `restore_audio`); matched by plain text, only cards without audio change.
- Card types: basic, mc, gap, tf; highlights `==…==` sweep in with a shimmer only while `card.seenAt` is unset.
  Flashcards → Review options → Card look → Highlights (`HighlightSweep.tsx`): `cards.hlStyle` marker (default) | reveal (an
  invisible cursor reads the card and lights highlighted letters as it passes), `cards.hlStretch` (letters stretch
  as it passes), `cards.hlSpeed` (chars/s); a made-up card below previews either style ("Play again" starts it over). Rating buttons are milky glass (`.grade` in features.css).
  `@source` links resolve to a note + heading anchor (`resolveSource`), "Show in notes" opens it beside the card.
  A review keeps its place, the turned card and filled gaps when a link splits the window or "Open in Library" leads away
  (`kept` in Review.tsx, by tab or session; not across a reload).
- SRS: SM-2 variant in `src/lib/srs.ts` (`schedule(…, options)`). Reviews (`Review.tsx`), quizzes (`Quiz.tsx`, basic cards become MC).
  A flashcard day starts at **3 am** (`studyDay` in `lib/ids.ts`): cards counted in days are due from 3 am, daily limits and
  "today only" reset then. Rating buttons show only once the card is turned. Pencil and ☰ sit at the card's bottom right; the pencil edits the
  current card (`CardForm` from Workshop.tsx; the text boxes grow with their text, the preview shows both sides). ☰
  (`CardMenu.tsx`): out of rotation (also ⇧@: `card.off`, kept in its set, never queued; back via the set's card menu or
  ⌘K "Cards set aside and out of rotation"), next review (quick days or a date), skip, start over, move, duplicate,
  delete. iPhone / iPad: a tap below a basic card turns it.
- **Take back a rating** (`undo` in `components/Review.tsx`): “Undo “Again”” in the review's top line and at the end, ⌘Z, ⌘K. Goes back
  rating by rating through the session; the card gets its old schedule, the log entry goes, its answer is shown again. A rating given
  on another device since then stays. A habit already ticked in MyCalendar stays ticked.
- **Larger words**: a short question card (≤ 110 characters a side, no list, table, picture) in a review shows its words as large as each half of the
  card allows (`useLargeWords` in CardView.tsx, 62 to 22 px, `.card-view.large`); question and answer have their own half, so turning the card moves nothing.
  "Show answer" is a wide bar (68 px high) at the lower edge of every card in a review. In Espresso and Dusk the main buttons on a card take the card's ink, because cream on cream can't be seen.
- **The end of a review** (`components/ReviewEnd.tsx`, `lib/reviewEnd.ts`, tested): cards by their first answer, minutes (pauses over 2 min left
  out), what is due tomorrow, up to three cards that keep slipping (missed 4 times or more) with Edit on the spot, "Repeat the n hard ones" (practice, changes
  no schedule), and a quiz when the review was one set.
- **Cards set aside** (`components/SetAside.tsx`, `openSetAside(scope)`; from Stats, Review options and ⌘K): the ones the option "Set aside
  hard cards" left out, with Edit and Bring back (`Card.keptAt` = misses at that moment; the limit counts from there).
- **Spread due dates** (option `spread`, on): `spreadDays` in lib/srs.ts moves intervals from 3 days up by a few percent, the same way for the same card and
  day, so the button shows the day the card really gets.
- **Newer schedule (FSRS-6)** (option `method`: 'classic' by default | 'fsrs', `keepPercent`): `lib/fsrs.ts`. Its memory of a card is worked out from the
  review log each time, nothing extra is stored, so switching back loses nothing. Review options → Timing shows a test first: `compareSchedules` replays the
  user's own ratings with both schedules and says whose expectation was closer (needs 100 answers on cards seen on an earlier day). ⌘K "Compare the review schedules".
- **Review options** (no longer in Settings; Settings → Flashcards only points there): Flashcards → "Review options"
  (All sets = `settings.newPerDay` + `settings.study`) and the sliders button on every set / superset (`Deck.study`,
  `DeckGroup.study`), dialog `components/StudyOptions.tsx` (`openStudyOptions(owner)`, owner `'root'` / `'g:<id>'` / set
  id; also holds the highlight style under "Card look"). Pure logic in `src/lib/studyOptions.ts`: options are inherited
  set → supersets → All sets → `STUDY_DEFAULTS`, except the daily limits `newPerDay` / `reviewsPerDay`: every set has the
  general limit (All sets: new 10, reviews none) unless it sets its own (changing the general one changes every set without
  its own); `-1` (`NO_LIMIT`, "–") = no limit, reviews 0 = no limit too (older data). A superset with a limit has the higher
  say over everything inside (`shareLimits`): below its sets' total it takes the next card (each set's own order: new as
  added / random, reviews oldest due first) from a random set that still has room under its own limit, sets that run out
  leave the rest to the others; above the total it takes every set's share and then random sets give more than their
  limit. A superset without a limit doesn't cap. Nested supersets work the same, the outer one decides. What was studied
  today counts on every level; the sample is seeded per day. The sampling only applies when that superset (or a superset
  around it) is reviewed; Review all (the Cards page's Review button, whatever folder is open, the same number as the side bar) and a selection take every active set up to its own limit, no superset caps them; one superset with its limit is reviewed from its menu: a set opened alone, and its count on the Cards page, use its own limit minus what it
  studied today (also inside a superset review), and supersets above the one opened don't cap it. The Cards page ⋯ → Review options always opens All sets (the default every set starts with). The window is one look:
  sections as soft cards, one row each (hint + where an inherited value comes from as a tooltip), segmented choices,
  `NumField` / `MenuField` for numbers and lists, ↺ beside an own value (choosing the value the level would have anyway clears it, so the ↺ goes: `dropDefaults`, today only: `dropUsualToday`; a superset's limit is always kept), Reset to default at the bottom. Each row explains itself only on hover: its `data-hint` types itself out on a line under the setting's name inside the row, which grows with it (the row wraps and its first line keeps its height, so nothing above or beside the hint moves; `pinRow` also moves the scroll box back if the browser shifts the list while the line grows, types or folds (and the window has no scroll anchoring); `TypedHints.tsx`, ~140 letters a second after 0.28 s; nothing on touch, all at once with reduced motion). The limit fields (`LimitField.tsx`) show the fallback as a ghost number (a superset: what its sets add up to), open a drop-down of typical values on
  click ("–" = no limit), take typed values and have no spin arrows; "Only today" uses the same field. `studyQueue` (behind `queueFor`) applies types, leeches, budgets, orders and `newMix`;
  `scheduleCard` / `askedSide` in Review. Session order comes from what was opened ('' / 'sel' → All sets). Tested in
  `tests/studyOptions.test.ts`. Connector: `flashcards_review_options`.
- **Speed:** sets and supersets asked about at the same moment (`aboutNow`) share one look at the library (`lastShare` in studyOptions.ts, kept per dataset and time; `tests/queueSpeed.test.ts`).
- **Making and editing sets** (`Workshop.tsx`, part of Flashcards since Dec 2026: nav page `workshop`, `sectionOf()` marks Cards,
  breadcrumb back to the page): New cards = Write (card by card, the first card makes the set; or as Card Markdown) | Import |
  With Claude; the set editor (below); the format guide. Rarely needed fields fold behind `More`. The third way is the
  **Deck Tailor** (Claude upgrades a CSV / Anki / text file: highlights, MC / gap cards, links into a note; then import
  or download).

## Picture cards (hide parts of a picture)

A window over the page (`components/HideParts.tsx`): draw a box over each label (mouse, finger, Pencil), move it, resize it
by its corners, delete it (key or button, asks first). Each box is one card; the answers stand in the list beside the
picture. "Hide all labels, ask one" (default) or "Hide only the one asked". Opened from the picture menu in notes, a
Library picture, a PDF cut-out ("Hide parts"; answers are read from the page's text), a set's New menu (choose or paste a
picture) and ⌘K. Where Claude is available, other pictures get "Read the labels" (Claude, `lib/claudeLabels.ts`). "Edit the boxes" on such a
card opens all cards of the picture: kept boxes keep their schedule, new boxes add cards, deleted boxes delete theirs.
Deleting one card takes its box off the others. Card Markdown, CSV, `.mystudy` and Anki keep them (Anki: the picture with
the covers laid over it in the card's HTML).

## Earlier versions of a note

Note menu, a Library page's document menu or ⌘K "Earlier versions of this note": the list on the left ("Today 14:05",
"Yesterday 18:30", "Mon 21 Dec", first words, length), the note as it was on the right. **Show changes** marks the lines and
words added and removed since. **Restore this version** keeps the present text as a version first (toast with Undo);
**Open as a new note** makes a copy. ↑ ↓ walk the list, Esc closes.

- A version = title, text, free pictures and drawing, as they were **before** a change. Kept when the last one is more than
  10 minutes old, when much text goes at once, before every change by the connector or a restore, and before changes
  arriving by sync (one per 10 minutes while another device keeps typing). Identical and empty texts are skipped.
- Thinned to: all of the last 24 hours, one a day for 30 days, one a week for a year; at most 4 MB per note and 150 MB
  in all (40 MB on the iPad / iPhone).
- Not part of the dataset and not synced: `<data dir>/versions/<itemId>.json` on the Mac, `MyStudy/versions/` on the device.
  Not in backups. A note in the Bin keeps them; deleting it for good removes them. Pictures they show are not cleaned up.
- A version that can't be written (full disk) is skipped; saving the notes never depends on it.

## Feature status

`docs/FEATURE_STATUS.md`: what the app shows but doesn't (fully) do yet. Keep it current.
## Card from selected text

- Select words in a note (Notes and Library) or a PDF → **Card** in the selection menu, or ⌘K "Card from the selected text".
  A "New card" window opens by the words (a sheet on the iPhone), coloured like a flashcard.
- **Question:** Back = the selected words (formulas stay `$…$`), Front empty. **Gap:** the sentence with the words as
  `{{gap}}`; when a whole sentence was selected, pick words in the field and press Make gap (⌘G, again = gap off).
  PDF words lose their line-break hyphens.
- Set: the one used last for this document, else the set made from it, else the one holding its cards, else a new one
  named after it (Library folder, `sourceItemId`). The name opens a searchable chooser.
- ⌘↵ adds (toast with Undo), Esc closes and asks only when something was written. The selection stays.
- The card's source keeps heading or page plus `quote`; opening it scrolls to the words and marks them for a moment
  (`aimQuote`), else the section / page as before.
- Code: `lib/textCard.ts` (pure), `lib/textCardDom.ts`, `components/CardFromText.tsx`, `styles/cardText.css`.

## Flashcard supersets + active sets

- `Deck.groupId` → `DeckGroup` (`data.deckGroups`, nested via `parentId`), helpers in `src/lib/supersets.ts`. Every level
  can be studied: review **scopes** are `''` (all active sets), `'sel'` (the quick selection, `ui['cards.pick']`),
  `'g:<id>'` (a superset and everything below it) or a set id — `queueFor(d, scope)`. `Deck.inactive` sets are left out of
  `''`, supersets and Up next; a superset is inactive when all its sets are (`groupAllInactive`).
- **Cards page** (`pages/Flashcards.tsx`, `styles/piles.css`): one markup, a look per design. **Due now** on top: the active sets with cards due,
  three in a row, most first, a click reviews one (A paper cards: name on top, next question below; B the number printed large with only the name beside it (`bold.css`); C dark cards with the question, the first with the ring of light
  (`ribbed.css`)); more than three: the knob (`useShelf('cards.due')`). Below one bar, then every active set in one grid, folder after folder (`pileRuns`, `tests/piles.test.ts`), as
  piles or a list (`ui['cards.view']`, `cardsView` in lib/homePrefs.ts; B starts with the list; ⌘K "Cards: piles or list"). Two sections: **Active** and below it **Inactive** (folds,
  `ui['cards.inactiveFolded']`, ⌘K). A line divides them: a set or superset dropped anywhere below it (the whole page, no target box) becomes inactive, one dragged above it active; either way it stays in its superset. Due now always holds every due set, so nothing moves when a superset is opened.
  Click = the set's cards laid out; play on a pile / "n due" in a row = review. A set dropped on another of the same section joins its folder.
- **Folder wheel** (`components/CardWheel.tsx`, `styles/wheel.css`): the supersets on a ring at the page's left edge, sticky beside the sets. Pointing at one fans out what is inside
  on the next ring, over the sets, down to the sets themselves; a click shows a superset's sets beside the wheel, a click on a set opens its superset, scrolls to the set and lights it up (`find` in Flashcards.tsx; the next click opens it), the hub is all sets. The rest of the page darkens meanwhile. Rings are wider than names; deep ones slide the wheel left, and it is never taller than what is left of the window. Moving outwards
  doesn't catch neighbours (`aim`: slower switch while the pointer goes right), a full ring turns with the scroll wheel, arrows / ↵ / Esc work, fingers tap once to fan and again to
  show. Dragged sets and supersets open the rings and drop on any folder. Right-click = the usual menus; in Select a click picks. The button beside the name hides it (`ui['cards.wheel']`,
  ⌘K); in a narrow window, on Stats and on phones the button opens it above. While searching it steps aside.
- The wheel shows supersets and sets (`folderTree` in lib/supersets.ts, tested); inactive ones are greyed out (a superset
  when all its sets are). Design C's sidebar tree does the same and always holds every superset.
- In the **Inactive** section the Smart filter also groups whole folders (`foldRuns`, tested): a superset whose sets are all
  inactive is one folder tile, the deepest one holding all of them; a click opens it (its subfolders are tiles again), dragging
  it above the line activates all of it. A folder with one set, a mixed superset's own sets and search results stay piles.
- **Smart filter** (`ui['cards.autoFolders']`, on; pill beside the wheel's button while the wheel is there, or ⌘K). Off: every
  superset from the top level down. On: a superset that mixes active and inactive sets and has supersets inside is skipped and
  what is in it moves up, so the wheel starts at the highest superset that is wholly one or the other.
- **Getting around:** the bar names the open superset (full path in its tooltip), the arrow before it goes one up. `ui['cards.group']` narrows page, Review and Stats. "Find a set or a card" (`/`)
  matches set and superset names and, from two letters on, the text of the cards (`cardHits`; the pile then shows the card found), in both sections; ↵ opens the first. ⋯ beside the open
  superset: name and colour, options, remove. White + = a set or a superset; "+ New" also imports and asks Claude.
- Select (icon): a click picks sets, or folders on the wheel; Review then studies the selection. The wheel holds review options, export, card format.
- **Stats** (button, ⌘K "Flashcard stats"; `CardStats.tsx`, `lib/cardStats.ts`, tested): for all sets or the open superset;
  remembered (first answer of a day to a card seen before, last 30 days against the 30 before), streak, learned (interval of
  3 weeks or more), stages, 26-week activity, recall per week and by time of day (needs 5 answers), reviews due in 14
  days, hardest cards, sets with the shakiest first. One hue (`--accent`), nothing stored. Connector: `flashcards_stats`.
- **Gap answers** (`gapMatches` in lib/cardFormat.ts): `{{a/b}}` lists accepted answers (`\/` = a real slash), edited in the
  card's form ("Also accept") or added after a wrong answer with "Accept … too" (plain text, centred in the card's bottom row beside ✎ and ☰: `.gap-accepts`). Modes (review options → "Gap texts accept",
  `StudyOptions.gapModes`): case, accents, punct, numbers on by default; articles, typos off.
- Motion: state changes run through `transition()` (`src/lib/transition.ts`, View Transitions + `flushSync`); piles carry
  `view-transition-name` `fcd-<deck>` so moved ones glide; hovering lifts the top card.
- **A set laid out** (`DeckEditor` in `components/Workshop.tsx`): cards as tiles, click turns one over (`cardFace` /
  `cardAnswer` in lib/cardFormat.ts), double-click / pencil edits it in place, right-click for more. Dragging a tile onto a
  set in the strip at the bottom moves the card (undo in the toast). ⋯ holds details, edit as text, options, export, delete.
- **Beside a review** (`SessionView` in pages/Practise.tsx): the lecture ("Show in notes"; design C also the next cards) folds to
  a slim button (`ui['review.side']` = '0', ⌘K "Hide or show the column beside the card") and stays folded until it is opened or
  a source is asked for. A lecture with comments has the comment switch in its head (`ui['comments.show']`);
  off hides them completely here (elsewhere small boxes stay), on in a slim column shows them as small boxes.
- Card Markdown front matter `superset: Uni / Semester 3 / Algorithms` files an imported set (created if missing).

## Quizzes

- `QuizSet` (`data.quizSets`): questions in Card Markdown (parsed by `quizFromMarkdown` in `src/lib/quizzes.ts`,
  pure), `sourceItemIds`, `folderId` (common Library folder of its documents → section on the Quizzes page).
  Attempts are `QuizResult`s with `quizId`; the `Quiz` component runs a QuizSet when given `'qz:<id>'`.
- Quizzes page (`pages/Quizzes.tsx`, what it shows is worked out in `lib/quizPage.ts`), two views switched in the page head
  (ui `quiz.view`, ⌘K "Quizzes: wheel or lectures"):
  - **Wheel** (default). Top row `quizRow`: two recommendations (the first quiz not taken yet after the one finished last, in
    lecture order within its folder; the weakest score under 80 %; the same for other folders; new ones), **Due next** (taken
    before, `quizDue` order) and **Unfinished** (last opened first); both are stacks that roll out over the page when pointed at (touch, keyboard: the number in their heading). No quiz is in front twice.
    Below: `CardWheel` with the Library folders that hold quizzes (`quizTree`, a folder that only holds one other folder is skipped)
    and the open folder (ui `quiz.folder`): folders, then quizzes as sheets with one line per question. A click on a quiz, also on
    the wheel, starts it; a folder's menu mixes its quizzes. The wheel's button hides it (ui `quiz.wheel`).
  - **Lectures** (`shelfRows`): a row per folder in lecture order (`lectureNo` reads "Lecture 5", "VL 3", "02 …"). A tile is filled
    up to the last score; a document without its own quiz is outlined and a click lets Claude write one. Dragging across quizzes
    selects them (to mix, move, reset or delete).
- Mix (`'mix:<id>,<id>'`, `mixQuestions`): 10–20 questions in turns, wrong ones first. A mix and "Repeat the wrong ones" are
  practice: no result is saved.
- Taking a quiz: right / wrong is kept per question (`QuizResult.marks`; older attempts don't have it, their boxes stay faint). The
  strip at the bottom leads back to answered questions, answering never moves or resizes the card: the result and explanation slide out below it, centred (`CardView aside`; only when a small window has no room there, the stage scrolls just far enough).
- Right-click on a quiz (also on the wheel): rename, move to a Library folder, duplicate (without results), select, beside notes,
  its documents, reset results, delete (reset and delete ask first; both have Undo).
- Several at once (`components/QuizSelection.tsx`, like notes): ⌘-click, ⇧-click for a range in page order, **Select** in the
  page head (also ⌘K "Select quizzes"), or dragging across the Lectures view. A bar at the bottom mixes, moves, resets or
  deletes them; right-clicking one of several selected does the same. Esc or ✕ ends it. **Create quiz** (`CreateQuizDialog` in `pages/Practise.tsx`) → `createQuiz` in
  `src/lib/quizJobs.ts` (reads notes + PDF text with pdf.js) → `POST /api/claude/quiz` (`quizPrompt` in lib/claudePrompts.ts)
  in the background; running / failed jobs show in the grid and on the shelf. The demo build answers with a sample quiz.
- Create quiz: a search over Library folders + documents (an arrow on a result opens `LibraryPicker`, a small file
  explorer, at that folder / the file's folder; Browse… opens it at the root) and a **context** drop zone (images → sent
  as images: API image blocks, or temp files the CLI may `Read`; PDFs / text → text; pasted text) used as example
  questions or as the quiz material (a quiz can be made from context alone). Language, title, wishes and this drop zone fold
  behind one line; dropping something opens it. Past results fold out at the end: click → retake.
- **Quiz marks** (`QuizMark` in Quizzes.tsx; tiles, sheets, top row cards and stacks): while an attempt is open a ring that fills with the
  answered questions (never a tick inside), otherwise a tick once the quiz was finished at least once. The tick is neutral (the theme's
  white or blackish ink, on paper the paper's ink); the ring takes `--accent` (Moon Garden overrides it in themes.css).

## Claude

- **Connector rule:** whenever a feature is added or changed (any feature, not only flashcards), update the my-study
  connector in the same change: `INSTRUCTIONS`, `study_overview` and the tools in `mcp/server.ts`, the table in
  `docs/CONNECTOR.md`, and `src/lib/formatGuide.ts` + `docs/CARD_FORMAT.md` for format changes.
- Deck Tailor (`server/claude.ts`, `POST /api/claude/tailor`): Claude Code CLI on this Mac first (`claude -p`, override
  `CLAUDE_BIN`), else the Claude API with a key saved in Settings — stored server-side in
  `~/Library/Application Support/MyStudy/secrets.json` (0600), never sent to the browser or put in git.
- Connector: `mcp/launcher.ts` (picks up a new bundle without restarting Claude) + `mcp/server.ts` → `mcp/study-mcp.mjs` (`npm run build:mcp`), registered as `my-study`. Setup and tools:
  `docs/CONNECTOR.md`.

## Ask Claude (cards, quizzes, documents, selections)

`src/components/AskClaude.tsx` (+ `src/styles/ask.css`), pure helpers `src/lib/asks.ts` (tested in `tests/asks.test.ts`).
`AskButton` = the small square button with the Ask Claude icon (`ClaudeMark`: rounded square open at the top right + two sparkles, currentColor, terracotta on hover): top right of a card (`CardView corner`, Review + Quiz), in the top bar of
NoteView / PdfView / NoteEditor (Notes page only). The selection menus (RichEditor bubble `onAsk`,
`SelectionMenu onAsk`, the PDF's selection pop) call `askAboutSelection()`, which finds the document by the
`[data-ask-item]` root around the selection. `AskHost` (in App) is the prompt: question + checkbox (default off) that adds
the card's lecture (`source.itemId` / the set's `sourceItemId`; a quiz's documents) or the selection's whole document;
a document ask always sends the document (`readDocs` from quizJobs: note Markdown / PDF text). Then the answer bubble:
changing words + bouncing dots (`Waiting`; the question stays in the field, read-only; a failure says why in plain words, `reachTrouble`, with "Try again"), the answer typed in (`Typed`, half-open Markdown closed by `partial`) while
the bubble's height follows (`Bubble`). The bookmark top right saves (`saveAsk`) as is or as Claude's shorter version
(`POST /api/claude/ask/summary` → JSON, `parseSummary`). Saved: `Card.asks`, `QuizQuestion.asks`, `Item.asks`
(`AskNote`: q, a, at, quote?, page?, short?). Shown by `AskAround` (boxes left / right of the card, below it when the stage
is under 1140 px; a box opens into the free space beside the card, `.beside`, and over the card only where there is less than its own width) and `AskRow` (below a document's top bar, for questions about the whole
document). **A question about selected words is saved as a comment** on them instead: `AskOpen.cm` (notes: quote + prefix
from `CommentHandle.anchor()` / `anchorOf` in TextComments; PDFs: page + rects), `NoteComment.ai = { q, short? }` with the
answer as `text` (Markdown, rendered in the block under an "Asked Claude" tag, terracotta bar; `commentBody` for
lists / exports / the connector). **Follow-ups**: after an answer the field moves below the bubble and asks a follow-up
(`history` = earlier turns, `historyFor` in lib/asks.ts → `<earlier_conversation>` in `askPrompt`); the conversation is
saved as one thing: first Q / A as before, the rest in `AskNote.more` / `NoteComment.ai.more` (`AskTurn`, `moreOf`); once
saved, each new follow-up is stored at once. "Follow up" on an AI comment's foot (`askFollowUpOnComment`) or a saved box
reopens it (`AskOpen.thread`); an AI comment lists its follow-ups under the first answer when opened (click the answer or
"n follow-ups"). Card Markdown: `@followup` lines with their own `@answer` lines. Server: `askPrompt` /
`askSummaryPrompt` in lib/claudePrompts.ts; the demo answers with `sampleAnswer`.
Card Markdown: `@ask` / `@answer` lines (`toCardMarkdown(…, {asks})`; set download asks first via `chooseDialog`; the
deck's Markdown editor shows them). ⌘K "Ask Claude about this" (`askFromContext`) / "… the selection".

**On the iPad / iPhone with an API key on the server** (`native/claude.ts`, `azure/functions/src/claude.ts`): everything Claude does works there
without the Mac. The device sends what to ask to the sync backend (same connection code), the backend adds the key and asks Claude. The key is
an app setting there (`npm run azure:claude-key`, also `-- --limit 5` and `-- --remove`) and never reaches a device, the repo or the synced
data. The model is fixed on the server; it only takes text and pictures. Limit per day: $3 unless set (UTC days, estimated from
the tokens, what a request may cost is set aside first). An answer is kept under `claude/<id>` for a day or two, so a cut connection or leaving the
app only means fetching it again, and one id is asked once. Settings → Claude shows what was used today. The Mac keeps using Claude
Code. Texts of study projects are still written by the Mac (`ClaudeWish.project`).

**Without a key there, offline, or at the limit** (`lib/wishes.ts`, `components/ClaudeWishes.tsx`): with sync on a question, a follow-up or a quiz
waits as a `ClaudeWish` in `Dataset.wishes` (synced, merged by id). The card shows it in a dashed box "Waits for your Mac", the Quizzes page as a tile, both with
"Take back". MyStudy on the Mac (open, Claude available) answers them one after the other and stores the answer where it was asked; the device says so when it
arrives. A failed one keeps its reason and "Try again". Without sync the device says that sync is needed. Not without a key: Deck Tailor, "Save a shorter version", reading labels.

## Review status and uni tasks

- A document is **to review** (`toReview` in `lib/uniLinks.ts`) when it is marked by hand (`reviewDue`) or linked to a uni task that is on
  MyCalendar's active list (`Item.uniTasks`; passive, finished and deleted tasks don't count). It then shows in Up next. The chip in a
  page's toolbar, or in the tab bar for other files, marks it reviewed; the toast has Undo.
- Linking: `openUniLink(ids)` from the document menu, the explorer's right-click menu (several files too) and ⌘K.
- Reviewing sets `done` + `pending: 'done'` on the links. `GET /api/calendar/uni` (`syncUniTasks`) writes pending changes into MyCalendar's
  file (`pushUni`) and returns its tasks; the app takes them in with `pullUni` (`UniSync`: start, every minute, window focus, after a review). A task with
  several files is ticked once all are reviewed. Ticking / reopening it in MyCalendar does the same to its files.
- `Dataset.uniTasks` = the open tasks as the Mac last saw them, so the iPad / iPhone can link too; reviews made there reach
  MyCalendar when they sync to the Mac (the server also pushes every minute while no window is open).

## Bundles

- `BundleExport.tsx`: documents (and whole folders) with the sets and quizzes that lead to them as one `.mystudy` file. From the share and
  document menus, the explorer (right-click, or Export… in the selection bar) and ⌘K. Sets keep their superset path and start without
  review dates; results, review marks and uni links stay out. Importing (`addStudyFile`) gives everything new ids and keeps the links.
- A file with only documents stays format version 1, a bundle is version 2 (older app versions say so instead of dropping the cards).

## MyCalendar link

Settings → **MyCalendar** (its own tab, `components/CalendarSetup.tsx`): what is linked now, one row per part with
"Change", and **Set up step by step** (also ⌘K "Set up MyCalendar"): slides (`components/Slides.tsx`), one part each: link
on / off → uni tasks → study tasks → habits → lectures and appointments → exams → focus time → what is linked. Every answer is saved at once.
`server/calendar.ts` reads MyCalendar's data file (override `MYCALENDAR_DATA_FILE`); written are only the linked habits,
linked uni tasks, focus rounds and the study tasks. What is off is neither read nor written (`linkOn`). All settings live in `Settings`
(`calendarLink`, `calendarUni`, `calendarUniTick`, `habitLinks`, `calendarCourses`, `calendarToday`, `calendarExams`, `calendarStudy`, `focusToCalendar`).
- **Habits** (`lib/habit.ts` decides, `components/HabitTick.tsx` is the only place that ticks): several, each with its own
  rule: every due card is done, one card set is done, anything was studied, everything planned for today in all projects, or
  in one project. An older single habit is taken over. Only on the Mac, also for studying that synced from the iPad / iPhone,
  today only, never in demo mode, once a day (unticked in MyCalendar, it stays open).
- **Study tasks** (`lib/calendarTasks.ts`, `syncStudy`, every 5 s while the app runs, only when one of the two files or the hour changed): the plans
  of all projects for two weeks, files marked for review and "Review your due cards" stand in MyCalendar's `user.study` and on its Today page on their
  day. This app writes the whole list; MyCalendar only ticks (`done`, `asked`), which is carried out here like a tick on Home and then confirmed by the
  next list. Ticks from MyCalendar's iPhone app arrive through its own sync. Cards and quizzes can't be ticked there. Turned off, the list is taken away
  once. On MyCalendar's side: `src/lib/study.ts`, `components/StudyTasks.tsx`.
- **Uni tasks**: ticked when a document is marked reviewed and when a project's lecture is worked through (or only the first).

## Study projects

A course, a thesis, a language, a book or a talk (`Dataset.projects`; pure rules in `lib/projects.ts`, tested in `tests/projects.test.ts`). It
sits on a Library folder and has **sessions** with a day, documents and tasks: `lecture` = one part to learn, `exercise` = something to
make, `event` = an appointment.
- **Kinds** (`Project.type`, `TYPES` in `lib/projectTypes.ts`, `tests/projectTypes.test.ts`): course (also at school), research, language, book, talk,
  something else. The kind decides the words, the texts on offer and which are on, the kinds of dates, what counts as done, the goal, the
  plan's words and the example text. It changes no data, so it can be changed at any time; a project without one is a course. In **research**
  and **talk** every PDF is a part of its own under a theme (`group`), a note is the user's own chapter. **Templates** (`Dataset.projectTypes`,
  `Templates.tsx`; More → "Save project template", ⌘K): the setup without documents, dates and progress. **Templates** on the Projects page lists them: edit (name, kind, texts and prompts, what counts as done), new, delete, start a project from one. The name and the files suggest a kind (`guessType`).
- **New project / edit** (`components/ProjectWizard.tsx`): slides on a draft; nothing is stored before the end. Name, kind, folder (new, or any
  from a tree, with all folders inside), dates, files, what Claude writes, when something is done, goal, plan, overview.
- **Dates** in one place (`ProjectDates.tsx`): own ones (once or weekly, with tasks), entries of a calendar file (`lib/ics.ts`, read once, a part of
  them can be picked) or MyCalendar (uni courses, other appointments). What a project does with a date is written below it. **Manage dates** beside what was imported or linked opens its appointments in a window, and the next slide lists all of them (`ManageTimeline datesOnly`, `only`): move, cancel, delete or thin out. Both also for a project that exists (More → Dates, ⌘K); there it is a draft until Save (`carrySessions`).
- **Dates** follow MyCalendar (`followDates`, on start, focus and every 10 minutes, this term only): a moved lecture keeps its
  things, a cancelled empty one goes, one with documents stays, nothing is thrown away when a course is gone there.
- **Files** are never sorted by themselves: imported ones, and those put into the project's folder in the Library, wait in "Not sorted" (number on the Manage project button) until
  Sort by name, AI sort or a drag. Only files added to one lecture go straight there. Sort by name uses the number in the name, else the next empty part that was held (`placeDocs`).
  **Whole folders** (`DropZone`, `lib/readFolder.ts`): dropped or with "Choose a folder", with all subfolders, which are kept in the project's folder (`subfolder`); hidden files and other kinds than PDF, Markdown, text stay out. **Manage project** (`ArrangeFiles.tsx`, project page, ⌘K; list): drag or click a file to another part, add,
  rename or remove sections and themes, put old exams apart. **Import** there (button or drop) puts them into "Not sorted", the first row; **Sort by name**
  (`SortByName.tsx`, `sortByName`, ⌘K) shows where each one would go (number, topic, old exam; the rest stays), to change, with names like their lecture on request, before anything moves. `moveDocs` takes cards, quizzes and texts along and writes nothing again; the
  Library stays as it is. **AI names** (in the Names window) / **AI sort** (in the Sort by name window, also when nothing is unsorted) (`ClaudeFiles.tsx`, `lib/claudeFiles.ts`, ⌘K, also in the setup; for the files in "Not sorted" or all):
  naming sends the first page of each PDF or the first 1500 characters of a note, and the next part (`STEPS`: pages 2 to 4, 5 to 12, 13 to 30) only for files where Claude asks for more, with
  its note of what it knew; scans go as pictures, up to 3 pages; handwritten notebooks are left out. Sorting is a request of its own with only the list of appointments (not the cancelled ones) and the
  file names; the answer is a mapping, shown in the same preview as Sort by name and applied by the app. What fits nowhere stays in "Not sorted", a file that has a place keeps it.
  Cancelled parts stay listed, so their files can be moved.
  **What a document is used as** (`ProjectSession.as`, `setRole` / `placeAs` / `rolesOf` / `sourcesOf` in `lib/projects.ts`; lectures only): script, or one of the texts of this kind of
  project (lecture review, exercises, summary …), else nothing special. It stays a file of its lecture. A script comes first and is the only thing Claude writes from; an own review,
  summary … is shown in that row in place of "+ Add …" (`Lecture.own` / `made`), counts for "review read", is no source for Claude, and Claude doesn't write that kind (a waiting one is called off).
  Set by dragging: in Manage project onto the categories that appear over a row (list) or stand below the files (timeline), on the lecture page from the documents onto a row, and back onto
  the documents or with the row's ✕. Without dragging: a click on the file in Manage project, a right click (long press) on the lecture page, ⌘K "Use this document as …", connector `as`.
  Another lecture = no category any more.
  **Timeline** there (`ManageTimeline.tsx`, `ui['project.manage']`): all appointments by day, the picked one beside them with its files: move it to another
  day (`onDay`; `moved` keeps MyCalendar's day, which is followed again once it changes there), cancel, delete (`removeSession`: a date of MyCalendar is kept as `gone`,
  "Bring back" below the list), keep only every second week of a series (`everySecondWeek`, numbered sheets follow), drag or click files to another one, add from "Not sorted" or the computer. A right click on a part (list, path, timeline) opens its ⋯ menu.
  **Old exams** are in `Project.skip` too (`asOldExams`): app versions before the kinds of projects (an iPad not updated yet) know no old exams and would put them into
  lectures again and ask for their texts; `settle` takes out what one did. **Claude writes by itself** off on the last setup slide = `auto` off. **Names** (`NamesWindow.tsx`, also in ⋯ More and ⌘K): see
  "Names of lectures" below.
- **Written by itself**: lecture review, cards, quiz, exercises, summary, as chosen. They wait in `Dataset.wishes` with fixed
  ids (`pj_<session>_<make>`), so each is written once, on the Mac, one after the other, also after a restart or when the
  slides were added on the iPad. `ProjectSession.asked` keeps them from being written again. Failed ones show on the project
  page with "Try again"; a single text is written again from the lecture page. Cards link to the slide's page.
- **Prompts** (`PromptList.tsx`, `promptOf` / `withPrompt`): every text has a default (`PROMPTS`); a switch Default / Custom per text, Custom opens it in a window.
- **Flashcard and quiz prompts** (`cardsPrompt`, `quizPrompt`; defaults in `src/lib/studyStyle.ts`): one slide each, when that text is chosen.
  They travel in the wish as `style` and replace the general rules about card types in `tailorPrompt` / `quizPrompt`. The same defaults are used
  by Create quiz, the Deck Tailor when it writes cards from notes, and the connector. A quiz is also told what the flashcards on its
  documents ask (`cardsAbout`), so it adds to them. Cards and quizzes made from a lecture's review count for the lecture too (`idsOf` in `lib/lectures.ts`).
- **Pictures in reviews**: Claude sees the pages of the PDFs (up to 90, six small ones on a sheet, `lib/pdfSheets.ts`) beside their text and names
  the ones worth showing on a line `[picture 12 | Header | Caption]`; the app draws those pages sharp, stores them and puts them in whole, one
  alone with its caption below, several as a gallery (`buildReview` in writer.ts), so nothing but real pages gets in. Mermaid diagrams are kept without links, clicks and colours, one with
  a mistake is dropped (`workingDiagrams`). Highlights: yellow = key statement, green = goal of a section, pink = typical trap.
- **Done** (`Project.needs`, `ProjectSession.needs`, `DoneRules.tsx`): read, text read, cards seen, quiz done, exercise done, as chosen per project or for a
  single part. What isn't made yet is still needed, so the lecture stays open until it is there and done (only an exercise of its number that doesn't exist is left out). A tick by hand always counts. **Behind**: courses = held and not done; with a pace = its day has passed.
- **Due rules** (`Project.rules`, `ruleDay`): a day for what is ticked under Done, or a task of your own, for every lecture or exercise, so many days before or after it.
- **Where the cards are** (`lib/projectCards.ts`, `placeCards`, `tests/projectCards.test.ts`): in a superset with the project's name on the path of its Library folder (Uni / Master / 3. Semester / Algorithms);
  a folder that holds other courses too is a level of its own. `Project.cardsAt` remembers it: it moves along when the folder moves, and stays where the user puts it on the Cards page. One on the first
  level from before moves there by itself (`settle`). The connector files a set about a project's document there when no superset is named.
- **Plan** (`lib/projectPlan.ts`, `PlanEditor.tsx`, `tests/projectPlan.test.ts`): nothing is stored, a missed day spreads over the rest. Until a chosen day,
  an exercise waits for reading the lectures before it (`waitsFor`; with a day to hand it in, or "Keep up first", only for its own ones; "The other way round" doesn't wait), and
  lectures held until the last day are in it from their day on, with the cards and quiz they will get (also after the end of an own timeline's bar).
  **Only what a lecture needs to be done is planned** (`needs`): a summary, review or quiz that isn't ticked under Done has no step. Exercises and tasks always have one.
  **The plan is the same from the first day to the last file**: every needed card set, quiz or text has its step before it exists (`Step.missing`, "not made yet"; a click opens the lecture, or asks for its
  files), and days are filled by a fixed size per kind of step (`LOAD`), not by how long a file turns out to be; the minutes shown are the real ones. What is missing doesn't keep a day from being finished (`todayFinished`).
  The **appointment counts, not its files**: a lecture or sheet that is over and has no file yet is planned like the others (only its day decides), next to the line that asks for the slides.
  Reading a lecture and solving a sheet are **big steps** (`isBig`, `bigShare`): one a day while there are enough days, cards and quizzes fill the rest; with more of them than days no day stays without one.
  A sheet to hand in may need more on the days before it. The same on an own timeline inside the bars; with minutes a day set, those count first. A click on a day of the strip lists its tasks (over 42 days: its week).
  **simple** = an order (one after the other in any order, or together), **advanced** = a timeline with a bar per kind of work, overlaps and the share of
  each on a day. Without a day about 45 minutes a day per project. What is due soon comes first.
- **Over everything** (`lib/projectAcross.ts`, `ProjectWhole.tsx`, `tests/projectAcross.test.ts`): **comparison** (own columns, cells can be changed, page links, where papers
  agree and contradict, copy as a table) and **topic map** (sizes by documents, dashed = in none) are kept in the project and have a page
  (`<id>#compare`, `#map`); a document added later is read alone and added. Also practice exam, open questions, outline, speaker notes, likely questions;
  **project overview** and **glossary** grow with every part when they are on (`Project.keep`). The window asks which documents first.
- **Project overview** (id `sheet`, was the look-up sheet; `lib/overview.ts` pure, `components/ProjectOverview.tsx`, `styles/overview.css`, `tests/overview.test.ts`; page `<id>#sheet`, every kind
  of project): Marten's rule: built from goals, not lectures. Somebody new understands what the course is about and what each thing was for; with a task one goes down a checklist of
  properties until the final formula with its lecture link. It is **one note whose headings are the tree**: `##` goal, a heading ending in "?" = something to check, the headings below it
  its answers ("Yes: …"), a heading with nothing below = what comes out. Left the tree (a click jumps, scrolling moves the mark, arrows work), right the note, which can be edited there.
  The form is fixed in `TEXTS.sheet` (claudeWrite.ts), what is wanted in `PROMPTS.sheet` (a project can have its own). Written from lectures, exercise sheets and old exams (`overviewDocs`).
  **Growing:** the overview goes to Claude with its links as `[src 5001]` … (`numbered`), only new or changed sections come back and are put in by their headings (`growOverview`), nothing is taken out.
  "Write again" and the first time write all of it (`write.anew`), a look-up sheet from before (`oldSheet`: parts named like lectures) is written anew with the next lecture.
- **Practice exam** (`QuizSet.exam`, `lib/mockExam.ts`, `MockExam.tsx`): against the clock; old exams can be imported in its window and go to "Old exams"; points from "(6 points)" in a question, else by its type; a running one is
  kept in `mystudy:exam:<quizId>` on the device and the clock goes on when it is closed; open questions are marked by yourself at the end; the result
  is a normal `QuizResult` with `points`. It belongs to no single lecture.
- **Exercise points** (`ProjectSession.points`, `Project.admission`, `lib/projectWeek.ts`): added up, with what the sheets left have to bring.
- **Unfinished tasks** (`lib/projectLeft.ts`, pure; `components/LeftOver.tsx`): `ProjectHost` writes down which steps today has (`Project.dayPlan`).
  On the next study day (3 am), what is still open of them, and of the days the app wasn't opened, becomes `leftOver`, and a window on Home or a
  project page asks once a day: **on top of today** (`onTop`: the steps stand first on that day, or the next one that isn't a day off, and the rest is
  planned without them, so the days after stay as they were) or **spread over the plan** (everything moves along in its order, the oldest first).
  Without an answer the plan is spread, and the plan card keeps a line "Decide what happens". Done late, a task is no longer asked about. Also ⌘K
  "Unfinished tasks", and `project_set` `unfinished` in the connector. Both answers can be undone.
- **Look back**: once a week on the project page: done, slipped, and a changed plan to accept (`lookBack`, `Project.lookedBack` = its Monday).
- **Finish** (asks): no plan, nothing is written any more, five of its cards a day still come up (a limit on its superset); "Open it again" undoes it.
- **Home "Your term"** (`components/Term.tsx`, the default once there is a project; Settings → Design → Home brings the
  others back): one line per project, **Time** (by day, with today) or **Sessions** (lined up by number, without appointments); exercises get a second line
  only when some are shown (`termMarks`); below it today's plan or the week, and **Due** with a round Finished button: the plans of all projects together (`dueList`, three weeks), each step on its day there (and the day it has to be finished, when that is later), files marked for review, and MyCalendar's uni tasks, exams and deadlines. "Cards to review" there leaves out new cards of projects.
- **Exams and goals in "Your term"** (`EndPill` in `Term.tsx`): the next exam or goal of each project in one column at the right (on a phone beside the course's name). Shows the days left, a click flips it to the date. Each exam remembers its side per device
  (`home.term.dates`, `flipDate` in `lib/home.ts`); ⌘K "Your term: exams as days left / dates" turns all.
- **Exams widget** (`ExamFigures.tsx`, measures in `lib/examFigures.ts`): three designs of one widget (`DESIGNS` in `lib/homeGrid.ts`, kept in `opt`): **Rings**
  (days left in a ring of what you know), **Glasses** (fill with what you know), **Road** (one line from a month before the first exam, or 4 days before today when that is earlier, to the last one; with several exams at most half of the line lies behind today, a quarter in a phase of two weeks or more; white up to today: `roadStart`). A click on Exams in the bar lists
  them, one is chosen; ⋯ → Design changes it. Without `opt` it is the lines of the fixed pages, so customizing those changes nothing. An exam opens its plan.
- **Back** on the pages of a project (project, lecture, comparison, topic map, its exam plan) is one round arrow left of the name (`PageTitle.tsx`).
- **Marked for review** and due files are one thing (`fileDue`, `finishFile`): a marked file and a project file that is due have a **Finish** button in
  their bar (an unmarked document has none, `useReviewShown`: "Mark for review" is in its menu, in the right-click menu and in ⌘K); a click says "Finished", ticks the task (also in MyCalendar) and takes it off Due.
- **Names of lectures** (`lib/lectureNames.ts`, `sessionNames` in `lib/projects.ts`): each lecture and exercise has a number and a topic. The topic is
  what was typed (`ProjectSession.topic`, '' = none), else what a file name says ("LA_VL04_Eigenvalues_final.pdf"; slides before notes, handwritten last), else
  the top of a note or the title on the first slide (`Item.heading`, read by `ProjectHost` on the Mac, one PDF after the other). `Project.naming` says how
  they are shown everywhere: "Lecture 4: Trees" (default), the topic below, the number below, or only the number; two equal topics keep their numbers. File
  names are not in the list any more. **Names** window: the four ways, every topic, and on request the same names for the files with a preview (`lib/fileNames.ts`; the
  number always stays in a file name; a topic only the old name had is kept in `topic`). Papers and sources keep their titles; there it only tidies up file names.
- **Show its folder**: the Library's start page with the explorer in that folder (`showFolder`, `OPEN_FOLDER` in `lib/explorer.ts`); open tabs stay.
- **Projects section** (`pages/Projects.tsx`, nav page `projects` between Home and the Library, ⌥⌘P, ⌘K "Go to Projects"; on the iPhone under More), two tabs that are its title, kept per device (`ui['projects.tab']`, keys in `lib/projectBoard.ts`).
  **Projects:** a card for each active one: days until its next goal, the minutes of its next four weeks as small bars, and a button that starts what is next today; the last tile sets up a new one.
  **Plan** (`components/PlanBoard.tsx`, `planBoard` in `lib/projectBoard.ts`; ⌘K "Plan of all projects"): all active projects together, a dot takes one out and in again (`ui['projects.off']`), its name opens it. Two looks (`ui['projects.plan']`):
  *All together:* the chosen day as blocks as high as they take long, the next seven days as columns, and the whole plan as a skyline with a line for every exam and goal. *Each project:* the day as a strip and a line per project, for the week or the whole plan
  (`ui['projects.span']`). A day is chosen with a click (or ← →), a step opens a bar at the bottom with Open project, Mark as done and Start. Days that have passed aren't in it: the plan is worked out from today on.
  A project without a catch-up day is drawn beyond its two weeks as far as its lectures have dates (`far` in `projectPlan`); the first two weeks are the same as everywhere else.
  Colours: each project has one of five per theme (`--pt-c0` … in `themes.css`), shown only in icons, dots and a thin line on top of the small bars; pointing at a project (its name, card or any block) shows all its blocks in the full colour. In Minimal and in design B without colour accents everything is grey and today is lit, or the project pointed at.
  Paused and finished ones are rows below the cards. A click opens the project, a right click (in the rows also ⋯) its menu (`ProjectMenu.tsx`, the same actions as on its page). **Import project** takes `.mystudy` files (also dropped on
  the page, ⌘K "Import a project"): one is opened, several stay in the list, a file without a project goes to the Library with a note about it. The project page belongs to this section.
- **Project page** (`pages/Project.tsx`, `components/ProjectViews.tsx`), two looks with a switch in its header (`ui['project.view']`, ⌘K "Project: list / path"). **List:** its parts on the left, the picked one open beside them with
  the two halves of the lecture page (`LectureParts`, `LectureSteps` in `pages/Lecture.tsx`); one without documents takes dropped files. It starts at the lecture one is at (`currentSession`) and keeps what was picked while the app is open.
  **Overview** at the top of the list: plan, goals, points, texts over everything. Below 820 px of width there is only the list with the plan above it, and a part opens its own page. **Path:** the lectures as a path that turns at the edge
  (`snake`), white as far as everything is done; the picked one's steps, the plan, goals, points, the next exercises and the texts over everything below. Buttons for its folder, files and plan, and **More** for everything else.
  The button at the top of a lecture's own page goes up to the project (`nav.upTo`, so Back there doesn't return). Documents show their project and card sets below the title (`DocPlace.tsx`).
- **Export** (`ProjectExport.tsx`, choices kept per device in `ui['project.export']`). **Simple:** one `.mystudy` file (`projectBundle` in `lib/studyFile.ts`), with or without comments, cards
  and quizzes, progress. MyCalendar links, waiting texts and the exam's event never travel. Imported again it is called "Title (2)"; an older MyStudy says that the file is newer.
  **Advanced:** every document, text, set and quiz to tick, by lecture (`exportParts`), and switches for comments, questions to Claude, markings + workspace of PDFs, cards, dates + plan,
  progress, own prompts. As a MyStudy file again, or as a **zip with files** (`lib/projectZip.ts`: `zipPlan` = which files, `packZip` makes them): pages as Markdown, PDF or text; PDFs as imported, with
  markings or with the workspace; notebooks as PDF or pictures; cards as Markdown, Anki or CSV; folders by lecture, kind or as in the Library; an overview page. Markdown links lead to the files in the
  zip, pictures are in `Pictures/`. Comments a file can't hold (pins, PDFs as imported) lie beside it as "… (comments).md". Pages as PDF only work in the Mac app (`pdf` in `electron/main.ts`:
  a hidden window prints them).
- **PDF of a note in the Mac app:** `printNote` (`notes/ShareMenu.tsx`) saves it through the same way; the app allows no second window, so the print window never opened there.
- Demo mode has five projects (`lib/demoProjects.ts`) and stand-in texts instead of Claude.

## Small fixes (pictures, line generator, backups, deletions, iOS)

- **Double-click a picture** (text picture in a note or page, Split's preview, an opened image file, a free picture, a workspace card, a notebook picture) shows it large (`openPictureViewer` in GalleryViewer.tsx).
- **Quick line undo / redo:** ⌘Z / ⇧⌘Z in an empty quick line undoes / redoes the lines it added; with unsent text in it, the text's own undo.
- **Backups → Another folder** opens the Mac's folder window (`POST /api/backup/pick`); the path can still be typed.
- **Edit** has no cheat sheet button (holding ⌘/ still shows it).
- **Deletions always ask first** (standing rule, CLAUDE.md).
- **iPhone / iPad: swipe from the left edge** goes back: closes a dialog, then an open file → file list (iPhone), else the previous page (`native/swipeBack.ts`, `nav.back`).
- **Gallery tiles:** the filler beside a picture ("Past the edges") takes the same click, double click and right click as the picture (`galleryPicAt`).

## Exam plan

`src/pages/Exam.tsx`, pure logic in `src/lib/examPlan.ts` (`tests/lectures.test.ts`). An `Exam` stores its day, folders, left
out documents (`skip`) and days off (`restDays`); the plan is worked out fresh every time, so a missed day is spread by itself.

- **Made** with New → Exam plan on Home or ⌘K "Plan an exam". Exams in MyCalendar (`/api/calendar/exams`: single appointments
  whose title names an exam / Klausur / Prüfung) are offered; the folder whose name is in the title is ticked. Moving the
  appointment moves the exam (`followCalendar`), with a toast.
- **Chosen for a study project:** the exam slide offers every exam in MyCalendar that no other project has (`examIsFree`). After a project is
  deleted its exam plan stays without a project, the exam can be chosen again, and that plan is taken over instead of a second one being made (`withExams`).
- **Lectures**: documents of a folder with the same lecture number are one (`lib/lectures.ts`). A card is *known* with an
  interval of 7 days or more that isn't overdue. Read = the tick (`Item.readAt`) or a done uni task.
- **Today**: due cards of the exam, new cards (all are introduced before the last fifth of the days, at most 10 days), one
  quiz (unfinished, else the due one of the weakest read lecture) and the next lecture to read (all read within 60 % of the
  days). Start opens the first open part; closing a review or quiz leads back here (`Session.back`). Finished parts are ticked
  and the portion doesn't grow back the same day. A flashcard day starts at 3 am, like reviews.
- **Cards a day** simulates two weeks as if every card were rated Good.
- Home shows a line for each of the next two exams. ⋯ has Edit, the other exams and Delete (asks, with Undo).

## Lecture page

`src/pages/Lecture.tsx`: the documents of one lecture as previews, its cards (Review = scope `l:<document id>`), quizzes, summary
and exercises, "Linked from", and **Still open** (not read, cards to review, quiz not taken / unfinished / due, open comments,
marked for review). Opened from the exam plan, the ⋯ menu of a document and ⌘K "Lecture page of this document".
The lecture itself is the first row (Mark as read there). The card beside it lists what the lecture needs to be done (`lib/lectureSteps.ts`): in a project its
needs, its tasks and the project's task rules, otherwise reading, cards, quizzes and a review; open steps first, finished ones crossed off below, a tick can be
taken back. Cards and quizzes follow by themselves. What comes up again (cards, quizzes, comments, marked for review) is below as "To come back to".

## Summaries and exercises

A document's menu → "Summary or exercises…" (⌘K: "Write a summary / exercises with Claude") has Claude write a one-page
summary or practice problems with worked solutions from notes and PDFs. The note lands beside the lecture as
"Summary: …" / "Exercises: …" (`Item.made`). Every point and problem links to its section or PDF page: Claude only names
numbered places, the app makes the links, and no link, picture or HTML written by the model is kept. Solutions are folded
and locked (the arrow beside "Solution" opens one). Writing the same again asks: replace (old text to the Bin) or keep
both. On iPad / iPhone it waits for the Mac unless the server has an API key.

## Ask your library

⌘K (the last row for a longer input, or "Ask your library"): a question across all documents and cards. Claude first
turns it into search words (German and English), the app searches and picks the best 24 passages (`pickPassages`, at
most 8 per document, 30 000 signs), and Claude answers from those only. [1], [2] … and the source list open the page,
section or card. Citations of passages that don't exist are dropped, and no link or HTML of the model is kept. Asking
again in the same window is a follow-up. Earlier questions are listed and can be deleted. Summaries and exercises are
not searched (they repeat the documents). On iPad / iPhone the question waits for the Mac unless the server has an API key.

## Focus timer

- ⌘K "Start focus timer" (or `startFocus({ itemId?, title? })`, `components/FocusTimer.tsx`): 15 / 25 / 45 / own minutes and
  the lecture (the open document). The pill (time left + title) sits in each frame's own bar (rail, Bold bar, Ribbed
  sidebar, iPad bar, above the iPhone tab bar), only while there is something to show. A click: pause, +5 min, stop.
- Wall-clock time (`lib/focus.ts`), the running timer in localStorage: one per device, apart in demo mode. At the end a
  soft Web Audio sound (switch in the start window and in Settings → Focus timer), a notice with "5 min break" / "Another
  round"; the pill says Done until closed. A break is never logged. Stopped early: logged from 5 minutes. A round that
  ended while the app was closed is logged with its planned length.
- Logged in `Dataset.focus`; Flashcards → Stats (all sets) has "Focus time": this week per day, minutes per lecture.
- **MyCalendar** (Mac, `syncFocus` in `server/calendar.ts`): each round of the last 14 days, also synced ones, becomes an
  appointment (`study-focus-<id>`, category uni) once; `FocusLog.eventId` and `focus-written.json` in the data folder keep
  a deleted one from coming back. Settings → MyCalendar → "Write focus time to MyCalendar" (`focusToCalendar`, on).

## Spoken cards and pinyin

- The device's own voices (Web Speech API), no recordings. Review and quiz cards get a Read pill (like Replay; S, ⌘K "Read
  the card aloud") on a side with a recognised language and a voice for it. A side with a recording keeps the recording.
- **Words** (`lib/speech.ts`): no Markdown marks, formulas, code, pictures, or text in brackets (hints, pinyin); a gap is
  said only after turning; multiple choice says the right options. A mixed side reads only the card language's part.
- **Language:** by the writing (Chinese, traditional = zh-TW; Japanese, Korean, Cyrillic = Russian, Greek, Arabic). Latin
  letters only with a chosen language or strong signs of Spanish (¿ ¡ ñ or words), never a clearly German / English side.
- **Voice:** the right region first (zh-CN unless traditional), then Premium / Enhanced, then local. Long texts go in
  pieces. Turning, the next card, leaving or starting a recording stops it.
- **Review options → Read aloud** (inherited like the rest): when (`speak`: button, front, back, both, off), `speakLang`,
  `pinyin` (never, with the answer, always; `lib/pinyin.ts`, pinyin-pro loaded when needed, `<ruby>` that stays out of a
  selection). The window names a missing voice and where to get one.

- **Menus stay on screen:** a popover that would pass the bottom edge moves up (right-click menus never flip above the pointer); one taller than the window scrolls, 8 px from the edges (`Popover` in FolderPicker.tsx).

- **Ask Claude window**: the window itself never scrolls; a long answer / conversation scrolls inside the answer bubble (`.ask-bubble`, its bar inside its rounded box) and new follow-ups scroll it to the end. Scroll bars everywhere are only the slim thumb (`base.css`): don't set `scrollbar-width` / `scrollbar-color` without a transparent track, as Chromium then draws its own bar with a track.
- **Backup progress:** the backup window shows a bar (bytes copied, `GET /api/backup/progress`, `backupSteps` in server/backup.ts); on iPad / iPhone it just moves until the share sheet opens.
