# MyStudy — project notes

React 18 + TypeScript + Vite, no UI libraries. `npm install`, then `npm run dev` → http://localhost:5183
(preview 4183, both fixed). Check with `npx tsc --noEmit -p .`, `npm test` (vitest, `tests/`) and `npm run build`.
Browser preview with sample data and no server: `npm run build:demo` → `dist-demo/` (`src/demo.ts` fakes the API).
**macOS app** (Electron, `electron/main.ts`): `npm run app:release` builds and installs it into /Applications; details in
`docs/MACOS_APP.md`.

## Data

- One JSON file: `~/Library/Application Support/MyStudy/data/study-data.json`, binaries (PDFs, images) in `files/`
  next to it (`server/paths.ts`, override `MYSTUDY_DATA_DIR`). Served by the API in `server/api.ts`, mounted as Vite
  middleware. `localStorage` is only an offline fallback.
- `rev` counter like MyCalendar: the app polls `/api/data/rev` every 2.5 s and reloads when the connector changed the
  file; a PUT with an old `baseRev` gets 409 + the server copy (`src/store.tsx`).
- First start (no file) seeds a Welcome note, a sample lecture note and an example set (`src/lib/seed.ts`).
- Types in `src/types.ts`. UI state (`settings.ui`) via `useUi(key, default)`.

## Designs (Settings → Design)

`settings.design` = `dusk` (A, MyCalendar style: rail + cards), `glass` (B, slide-3 style: own sidebar on the start page,
rail + file navigator in the library) or `launcher` (C2: centred search, side tiles, Pick up / Up next, drifting colour
blob `.sc-blob`). Set as `html[data-design]`; variables and the three start pages in `src/styles/designs.css`,
`src/pages/Start.tsx`. Shell per design in `src/App.tsx`. ⌘1–6 switch pages.
C2 always opens on the search page; hovering the `mystudy` wordmark shows a live mini preview of the other page
(search page ↔ last other page, `lastOther` in nav.tsx) growing from the cursor, a click switches. B: moving between the
start page and the rest morphs the sidebar into the rail (View Transitions, `show()` in nav.tsx, names in features.css).

## Search + actions (⌘K)

- One search for every design: `src/components/Search.tsx` (`SearchBox`: the C2 start-page bar, and the ⌘K spotlight
  in A / B / other C2 pages; Search buttons at the bottom of the rail / B sidebar / C2 top bar). Ranking + filters in
  `src/lib/search.ts`: All / Pages / Files / Sets / Actions, Tab / ⇧Tab cycle, ⌘1–5 pick one, `>` prefix = actions.
- **Every user-facing feature must be an action in `src/lib/commands.ts` (`ACTIONS`)** so search can run it. Add one
  whenever a feature is built (label, keywords, optional `when`).

## Editing pages

NoteView Edit has **Text | Markdown** (`ui['note.editor']`, default Text). Text = `RichEditor.tsx` (contentEditable on
the rendered page, saved back to Markdown by `src/lib/htmlToMarkdown.ts`; selection menu with block type, B I U S,
code, highlight colours, link, math; `/` menu; ⌘B / ⌘I / ⌘U / ⌘⇧X / ⌘E / ⌘⇧M; Markdown shortcuts `#`, `-`, `1.`, `>`,
`[]`, ``` ``` ```, `$$`, `---`). Math and wiki links are non-editable atoms (`renderMarkdown(…, {editable: true})`).
Popovers are portalled to `<body>` (panes with backdrop-filter break `position: fixed`).
Markdown mode: holding ⌘/ (Ctrl+/) shows `Cheatsheet.tsx` (also the ? button); hides on release (macOS sends no keyup
for `/` while ⌘ is down, so it listens for the modifier). Split view: drag the divider (`ui['note.split']`, double-click
resets). Code blocks: highlight.js core with common languages (`src/lib/highlight.ts`; add one there). The round trip
Markdown → editor → Markdown is tested in `tests/features.test.ts`; extend it when adding syntax.

## Bin, backups, sync

- **Bin** (`src/lib/bin.ts`, `pages/Bin.tsx`): deleting a page / folder / set moves it to `data.bin` with an Undo toast;
  entries are purged after 14 days (`purgeBin` in the store's normalise) or by Empty the Bin. Unreferenced files in
  `files/` are removed a day later (`gcFiles` in server/store.ts).
- **Monthly backup** (`components/Backup.tsx`, `server/backup.ts`): a nudge every 30 days (Back up now / Remind me
  later / Skip this month; off in Settings → Backups). Copies the data file + `files/` into a dated folder in
  `~/Documents/MyStudy Backups` (override `MYSTUDY_BACKUP_DIR`), on a drive under `/Volumes`, or a typed path.
  `POST /api/backup` is local-only.
- **Azure sync** (`server/sync.ts`, backend `azure/functions`, `npm run azure:deploy`): off by default. Config + token in
  `~/Library/Application Support/MyStudy/sync.json` (0600, never in git or the browser). Pushes local changes every 2 s,
  polls the cloud every 5 s, ETag-conditional writes, item-wise three-way merge (`src/lib/merge.ts`) on conflict.
  Other devices get changes through the normal rev polling. Settings → Sync.

## Library + Pages (two spaces)

- **Library** = files and notes for courses; **Pages** = quick notes (`Item.space` / `Folder.space = 'pages'`). They never
  mix (`inLibrary` / `inPages` in `src/lib/spaces.ts`); "Copy to Library" makes an independent copy (`copyToLibrary`).
  Pages page (`src/pages/Pages.tsx`): a fresh-page box (typing creates the page, title = first line unless typed),
  folders, Pinned, Temporary, Latest; an open page is always in edit mode and saves as you type. Temporary pages
  (`expiresAt`, `TEMP_CHOICES`) go to the Bin when due (`expirePages`, store: on load + every 30 s); +time / Keep.
  `nav.openPage(id)`; `openTab` sends pages-space items there.
- `src/components/Navigator.tsx` (`space` prop, ui prefix `nav` / `pnav`): nested folder tree (drag folders into folders),
  search, New page (`NewPagePop` in `FolderPicker.tsx`: title + where it goes), right-click menus (`ContextMenu`),
  ⌫ deletes, F2 renames. Collapses to a slim 17 px bar (`ui['nav.collapsed']`). "Open on hover" (`ui['nav.mode'] =
  'hover'`): `LiquidNav.tsx`, the slim bar stretches open as liquid (spring width + a damped string for the edge,
  clip-path), the cursor crossing the edge makes a wave, a quick pass reverses before it finishes.
- **Import** (`ImportDialog.tsx`, `openImport({folderId, dropped})`): drop zone (click = file picker), folders with all
  subfolders (kept as folders) or only their direct files, destination picker; card files go to the Workshop.
- `src/workspace.tsx`: split tree of tab groups + floating windows (persisted in localStorage `mystudy/workspace`). Tabs
  are notes, PDFs, review / quiz sessions or decks. Drag a tab (or a library item) onto a group's edges to split, onto
  its centre to join; window buttons split right / down, float / dock. `src/components/WindowManager.tsx` renders it.
- Views: `NoteView.tsx` (Read / Edit / Split, outline, ⌘E highlight), `PdfView.tsx` (pdf.js, text layer, ink pen /
  marker / eraser, anchors `p12`).

## Flashcards

- Format: **MyStudy Card Markdown** (`.cards.md`) + CSV, parser/serialiser in `src/lib/cardFormat.ts` and
  `src/lib/importers.ts` (also Anki text + `.apkg` via `src/lib/apkg.ts`). Short reference `src/lib/formatGuide.ts`,
  long guide `docs/CARD_FORMAT.md` — keep both in step with the parser.
- Card types: basic, mc, gap, tf; highlights `==…==` sweep in with a shimmer only while `card.seenAt` is unset.
  Settings → Flashcards → Highlight style (`HighlightSweep.tsx`): `cards.hlStyle` marker (default) | reveal (an
  invisible cursor reads the card and lights highlighted letters as it passes), `cards.hlStretch` (letters stretch
  as it passes), `cards.hlSpeed` (chars/s). Rating buttons are milky glass (`.grade` in features.css).
  `@source` links resolve to a note + heading anchor (`resolveSource`), "Show in notes" opens it beside the card.
- SRS: SM-2 variant in `src/lib/srs.ts`. Reviews (`Review.tsx`), quizzes (`Quiz.tsx`, basic cards become MC).
- **Flashcard Workshop** (`Workshop.tsx`): sets, deck editor, new set in Card Markdown, import, format guide and
  **Deck Tailor** (Claude upgrades a CSV / Anki / text file: highlights, MC / gap cards, links into a note; then import
  or download).

## Flashcard supersets + active sets

- `Deck.groupId` → `DeckGroup` (`data.deckGroups`, nested via `parentId`), helpers in `src/lib/supersets.ts`. The
  Flashcards page browses them like folders (`ui['cards.group']`, breadcrumb = drop target; drag sets / supersets onto
  a superset to move them). Every level can be studied: review **scopes** are `''` (all active sets), `'sel'` (the
  quick selection, `ui['cards.pick']`), `'g:<id>'` (a superset and everything below it) or a set id — `queueFor(d, scope)`.
- The page has two sections, **Active** and **Inactive** (supersets and sets in each; a superset is inactive when all its
  sets are). Drag a set / superset onto a section to switch it, onto a superset to move it. `Deck.inactive` sets are left
  out of `''` (Review all), supersets and Up next. The toggle is a crossed-out eye (`ActiveToggle`: the slash is drawn /
  wiped on hover, `pathLength` 1 + dash offset).
- Motion: state changes run through `transition()` (`src/lib/transition.ts`, View Transitions + `flushSync`); cards
  carry `view-transition-name` `fcd-<deck>` / `fcg-<superset>` so moved cards glide. Opening a superset is a plain
  change (no View Transition): cards fade in with a 4 px rise, lightly staggered (`.entering .fc-in`, `--i`). Select sets
  expands every active superset into a tree down to its last level (`GroupTree`) and shows a search (`PickSearch`) to
  pick any set / superset by name.
- Card Markdown front matter `superset: Uni / Semester 3 / Algorithms` files an imported set (created if missing).

## Quizzes

- `QuizSet` (`data.quizSets`): questions in Card Markdown (parsed by `quizFromMarkdown` in `src/lib/quizzes.ts`,
  pure), `sourceItemIds`, `folderId` (common Library folder of its documents → section on the Quizzes page).
  Attempts are `QuizResult`s with `quizId`; the `Quiz` component runs a QuizSet when given `'qz:<id>'`.
- Quizzes page: Continue / latest row, Due next (`quizDue`: never taken → now, then 1 / 3 / 7 / 14 days by score),
  sections by folder. **Create quiz** (`CreateQuizDialog` in `pages/Practise.tsx`) → `createQuiz` in
  `src/lib/quizJobs.ts` (reads notes + PDF text with pdf.js) → `POST /api/claude/quiz` (`quizPrompt` in server/claude.ts)
  in the background; running / failed jobs show as cards. The demo build answers with a sample quiz.
- Create quiz: a search over Library folders + documents (an arrow on a result opens `LibraryPicker`, a small file
  explorer, at that folder / the file's folder; Browse… opens it at the root) and a **context** drop zone (images → sent
  as images: API image blocks, or temp files the CLI may `Read`; PDFs / text → text; pasted text) used as example
  questions or as the quiz material (a quiz can be made from context alone). Below Latest / Due next, quizzes are
  browsed by **topic** (Library folders, `ui['quiz.folder']`) like supersets. Recent results: click → retake.

## Claude

- **Connector rule:** whenever a feature is added or changed (any feature, not only flashcards), update the my-study
  connector in the same change: `INSTRUCTIONS`, `study_overview` and the tools in `mcp/server.ts`, the table in
  `docs/CONNECTOR.md`, and `src/lib/formatGuide.ts` + `docs/CARD_FORMAT.md` for format changes.
- Deck Tailor (`server/claude.ts`, `POST /api/claude/tailor`): Claude Code CLI on this Mac first (`claude -p`, override
  `CLAUDE_BIN`), else the Claude API with a key saved in Settings — stored server-side in
  `~/Library/Application Support/MyStudy/secrets.json` (0600), never sent to the browser or put in git.
- Connector: `mcp/server.ts` → `mcp/study-mcp.mjs` (`npm run build:mcp`), registered as `my-study`. Setup and tools:
  `docs/CONNECTOR.md`.

## MyCalendar link

`server/calendar.ts` reads MyCalendar's data file (override `MYCALENDAR_DATA_FILE`) for today's appointments and habits
on the start page, and ticks the one habit picked in Settings when today's reviews are done. Nothing else is written.
