# MyStudy — file map

React 18 + TS + Vite, no UI libraries. Find code with this map instead of exploring; behaviour details per feature
are in **`docs/FEATURES.md`** (grep it by feature name). **Update this map and FEATURES.md with every change**
(`tests/map.test.ts` fails when a source file is missing here or a file named here is gone).

## Commands

| What | Command |
|---|---|
| Dev / preview | `npm run dev` → :5183, `npm run preview` → :4183 (fixed ports) |
| Check | `npx tsc --noEmit -p .`, `npm test` (vitest, `tests/`), `npm run build` |
| Browser demo (no server) | `npm run build:demo` → `dist-demo/` (`src/demo.ts` fakes the API; previews start in Espresso) |
| Mac app (Electron) | `npm run app:release` (build + install to /Applications with `scripts/install-app.sh`; run on the Mac), `app:dev` = dev window. `docs/MACOS_APP.md` |
| iPad / iPhone (Capacitor) | `npm run ios:open` → Xcode ▶; `ios:preview` = native build in a browser (:5184). `docs/IOS_APP.md` |
| Connector bundle | `npm run build:mcp` → `mcp/study-mcp.mjs` (+ `sql-wasm.wasm`) |
| Azure backend | `npm run azure:deploy` (`azure/functions/src/index.ts`); Claude's API key on it: `npm run azure:claude-key` |
| Prove saving is safe | `node scripts/check-saving.mjs [checkout] [--electron]` (needs Playwright) after changes to store, merge, sync or API |
| Prove own start screens stay still | `npm run build:demo`, then `node scripts/check-home.mjs [folder for pictures]` (Playwright) after changes to Home, widgets or their styles |
| Prove the Library, tabs and typing stay fluent | `npx vite build`, then `node scripts/check-speed.mjs [folder for pictures]` (Playwright, a big made-up library) after changes to the Library, tabs, the editor, comments or broad style rules |
| App icons | `node scripts/app-icons.mjs` after adding / changing a logo |

## Rules (always)

- **Every deletion asks first** (`confirmDialog` / `confirmNote`): files, folders, flashcards, supersets and whatever else a new feature lets the user delete, even when it goes to the Bin or has Undo.
- **Every user-facing feature = an action** in `src/lib/commands.ts` (`ACTIONS`) so ⌘K can run it.
- **Every feature change updates the `my-study` connector** in the same change: `INSTRUCTIONS`, `study_overview`, tools in
  `mcp/server.ts` (pure changes in `mcp/tools.ts`), table in `docs/CONNECTOR.md`; format changes also
  `src/lib/formatGuide.ts` + `docs/CARD_FORMAT.md`.
- **Every new setting** gets an entry in `src/lib/settingsIndex.ts` (rows carry `data-sid`, tested).
- New file references in the dataset → `fileIdsOf` in `src/lib/files.ts` (file GC + both sync engines rely on it).
- Design = layout only (`designs.css`, `bold.css`, `ribbed.css`, no colours); switch it with `withDesign()` (`lib/themes.ts`), theme = colours only (`themes.css`); colour tweaks use `[data-dark]` /
  `[data-theme]`, never `[data-design]`.
- `settings.ui` (`useUi(key, default)`) is per device, never synced (sync a key via `SHARED_UI` in `lib/deviceState.ts`).
- Shared code checks `NATIVE` (`src/native/platform.ts`) only where it must; iOS-only code lives in `src/native/`.
- Keep `docs/FEATURE_STATUS.md` (shown-but-not-done list) current. Extend the Markdown round-trip test
  (`tests/features.test.ts`) when adding syntax.
- Never change the dataset in place (server and window share it: `docs/FEATURES.md` "Only what changed").
- Tabs in the back and the Library behind another page stay laid out: ask "on screen?" with `onScreen()` (`lib/onScreen.ts`), never with sizes alone. No `:has()` rule that ends in a bare `*` or `:not(…)` (`tests/styles.test.ts`).
- Popovers are portalled to `<body>` (backdrop-filter breaks `position: fixed`).

## Core / data

| Area | Files |
|---|---|
| Entry, shells per design, hosts | `src/main.tsx`, `src/polyfills.ts` (older iOS), `src/App.tsx`, `src/nav.tsx` (page nav, `lastOther`, view transitions) |
| Types | `src/types.ts` |
| Store (load / save / rev polling / 409 / normalise / demo) | `src/store.tsx` |
| Local API (Vite middleware + Mac app) | `server/api.ts` (`ownPage`: who may call it), `server/store.ts` (file I/O, lock, damaged file, daily copies, `gcFiles`), `server/paths.ts` (data dir, `MYSTUDY_DATA_DIR`) |
| Only changes are sent and stored (patches, handwriting in `data/parts/`, rounded pen points) | `src/lib/patch.ts`, `parts.ts`, `inkSize.ts` (all pure), `cloudData.ts` (both sync engines), `src/native/dataFiles.ts` (iPad disk), `azure/functions/src/data.ts` (backend logic) |
| Client API, uploads | `src/lib/api.ts`, `src/lib/files.ts`, `src/lib/pickFiles.ts` (the system's file window), `readFolder.ts` (whole folders, dropped or chosen; the Mac app's window for both: `electron/pick.ts`), `src/lib/ids.ts` |
| Shared dataset changes / derived numbers | `src/lib/actions.ts`, `src/lib/derived.ts` |
| Demo mode / sample data | `src/store.tsx` (`setDemo`), `src/lib/demoData.ts` (`SCALE_SETS` = 203 placeholder sets), `demoNotebook.ts`, `demoHistory.ts` (reviewed sets), `demoReading.ts` (annotated PDF), `seed.ts` (old examples), `src/demo.ts` |
| Sync (Azure) | `server/sync.ts` (Mac engine), `src/native/sync.ts` (device), `src/lib/syncClient.ts`, `merge.ts` (+ `mergeText.ts`, also used by the store on 409), `deviceState.ts`, `storageModes.ts`, `thumbs.ts`, `azure/functions` |
| Earlier versions of a note (per device, not synced; taken wherever the data file is written) | `lib/versions.ts` (pure: when kept, thinning, changes), `server/versions.ts`, `native/versions.ts`, `lib/versionsApi.ts` + `versionsClient.ts`, `demoVersions.ts`, `components/Versions.tsx`, `styles/versions.css`, `mcp/versions.ts` |
| Bin (documents, folders, sets, quizzes) | `src/lib/bin.ts`, `src/pages/Bin.tsx` |
| Backups + restore | `server/backup.ts`, `src/components/Backup.tsx`, `DataTrouble.tsx` (data file can't be read), `src/native/copies.ts` (iPad copies) |
| MyCalendar link (own Settings tab, slides to set it up; today, courses, exams, habits) | `components/CalendarSetup.tsx`, `server/calendar.ts` (`linkOn`), `src/lib/useCalendar.ts` |
| Slides, one question each (used by every setup) | `components/Slides.tsx`, `styles/slides.css` |
| Study tasks on MyCalendar's Today page (written, ticks carried out) | `lib/calendarTasks.ts` (pure), `syncStudy` in `server/calendar.ts`; MyCalendar: its `src/lib/study.ts` |
| Review status, files linked to uni tasks | `src/lib/uniLinks.ts` (rules, pure), `components/ReviewStatus.tsx` (chip, link window, `UniSync`), `server/calendar.ts` (`syncUniTasks`) |
| Electron | `electron/main.ts`, `electron/preload.ts` (unsaved → closing waits; a page as PDF), `electron/appIcon.ts` |
| Widget "Cards due" + daily reminder (iPhone, iPad) | `lib/widget.ts` (pure: cards per day), `src/native/widget.tsx`, `ios/App/App/WidgetBridge.swift`, `ios/App/Widget/CardsDueWidget.swift` (WidgetKit target `MyStudyWidget`), Settings → Flashcards → Daily reminder |
| iOS native | `src/native/` (`swipeBack.ts`, `boot.ts`, `keyboard.ts` (it lies over the app; `lib/viewport.ts`), `galleryHold.ts` (hold a picture to open it), `api.ts`, `storage.ts`, `sync.ts`, `share.ts`, `appIcon.ts`, `longPress.ts`, `FilesFloat.tsx` (the iPad's files: a button + floating menu instead of the Library's sidebar), `TabletShell.tsx` (iPad frame, its menu bar: `lib/menuBar.ts`, edges + flicks), `smooth.ts` (what a tap changes glides), `PhoneShell.tsx`, `PhoneNotes.tsx`), `src/styles/mobile.css`, `src/styles/tablet.css` (iPad: frame + menu bar, sizes for fingers, press feedback), `ios/App/App/SceneDelegate.swift` (Pencil + icon bridges, `StudyViewController`: 120 pictures per second), `AppDelegate.swift` |

## Pages and shell

| Feature | Files |
|---|---|
| Home (three layouts for every design + "Your term" for projects, previews in Settings) | `src/pages/Home.tsx`, `lib/home.ts` (pure), `styles/home.css`, `components/PagePreview.tsx` |
| Own start screens (23 widgets on a grid, up to 5 screens, Customize) | `lib/homeGrid.ts` (pure: widget kinds, packing, screens, layouts), `lib/homeBus.ts` (⌘K → Home), `components/HomeGrid.tsx` (grid, dragging, bar with the tabs), `HomeWidgets.tsx` (what is in each box), `ExamFigures.tsx` + `lib/examFigures.ts` (pure) + `styles/examFigures.css` (Exams as rings, glasses, road), `HomeParts.tsx` (rows + previews shared with the fixed Homes), `styles/homeGrid.css` |
| Design B · Bold (one bar that collapses, fat type, accents / metal) | `components/BoldShell.tsx`, `BarPreview.tsx` (live preview of the bar in Settings), `lib/bold.ts`, `lib/barMotion.ts` (names slide, come and go when a switch changes), `components/KindWord.tsx`, `Liquid.tsx`, `styles/bold.css` |
| Design C · Ribbed Glass (one sidebar, Home, moving light) | `components/SideShell.tsx`, `lib/oneSidebar.ts` (page ↔ sidebar, running session), `components/Liquid.tsx`, `styles/ribbed.css` |
| Study projects: rules | `lib/projectTypes.ts` (pure: the six kinds, their words, what Claude can write, every default prompt), `lib/projects.ts` (pure: lectures, dates, placing and arranging documents, asking Claude, `settle`), `lib/projectPlan.ts` (pure: orders and own timeline, today, week, due rules, due list, marked files, term line), `lib/projectLeft.ts` (pure: what a day left open, on top of the next one or spread; window + line: `components/LeftOver.tsx`), `lib/projectCards.ts` (pure: its superset on the Cards page, on the path of its folder), `lib/projectAcross.ts` (pure: comparison, topic map, glossary, which documents an overview is made from), `lib/overview.ts` (pure: project overview = headings as a tree, working a lecture into it), `lib/projectWeek.ts` (pure: look back, points, finishing), `lib/ics.ts` (calendar files), `lib/lectureNames.ts` (number + topic, out of file names or the first slide), `lib/fileNames.ts` (names for files), `lib/demoProjects.ts`, `mcp/projects.ts` |
| How flashcards and quizzes are made (default prompts for projects, Create quiz, Deck Tailor, connector) | `lib/studyStyle.ts` (pure) |
| All projects (section between Home and Library: two tabs: cards, and the plan of all of them as a picture; import, right-click menu) | `src/pages/Projects.tsx`, `lib/projectList.ts` (pure), tab Plan: `components/PlanBoard.tsx` + `lib/projectBoard.ts` (pure), `styles/planBoard.css` (also the cards; project colours `--pt-*` at the end of `themes.css`), `components/ProjectMenu.tsx` (finish, pause, delete, shared with the project page), `importProjects` in `lib/projectFiles.ts` |
| Study projects: screens | `components/ProjectHost.tsx` (keeps them in step, asks for files, plan window), `Term.tsx` (Home), `ProjectSteps.tsx` (plan card), `src/pages/Project.tsx`, `ProjectViews.tsx` (list with one part open beside it, path; shows the halves of `pages/Lecture.tsx`), `ProjectWhole.tsx` (comparison, topic map, asking for texts over everything), `ProjectOverview.tsx` + `styles/overview.css` (project overview: tree of goals beside its note), `DocPlace.tsx` (project + card sets below a document's title, show a folder), `PageTitle.tsx` (name with the round arrow back), `styles/projects.css`, `lib/projectBus.ts` (events), `lib/projectFiles.ts` (upload), `lib/projectJobs.ts` (cards, comparison, map written by Claude), `components/ProjectExport.tsx` (simple / advanced: whole project as one file, `lib/studyFile.ts` `projectBundle`, or a zip with files, `lib/projectZip.ts`) |
| Study projects: setup slides, arranging files (`openProjectWizard`, `openArrange`) | `components/ProjectWizard.tsx` (slides on a draft), `ProjectDates.tsx` (own, .ics, MyCalendar), `ArrangeFiles.tsx` ("Manage project"), `ManageTimeline.tsx` (its timeline of appointments), `SortByName.tsx` (preview of sorting by name or by Claude), `ClaudeFiles.tsx` (Claude names / sorts files; `lib/claudeFiles.ts` pure: prompts, reading on in steps, mapping; `lib/readPart.ts`), `NamesWindow.tsx` (how lectures and files are called, `openNames`), what a document is used as (script, own review, summary …: `ProjectSession.as`, `setRole` / `rolesOf` in `lib/projects.ts`, dragged in `ArrangeFiles.tsx` and `pages/Lecture.tsx`), `PromptList.tsx` (Default / Custom), `Templates.tsx` (project templates: list, edit, save; `openTemplates`), `DoneRules.tsx` (what counts as done, due rules), `PlanEditor.tsx` (simple / advanced), `SmallWindow.tsx` (a window above another one), `styles/projectSetup.css` |
| Exam plan (page, line on Home, window to plan one) | `src/pages/Exam.tsx`, `components/ExamDialog.tsx` (`openExamDialog`, `useCalendarExams`), `lib/examPlan.ts` (pure: portions, forecast, review scopes `x:` / `l:`), `styles/exam.css`, `lib/demoExam.ts`, `mcp/study.ts`, exams from MyCalendar: `server/calendar.ts` |
| Lecture page (documents, cards, quiz, summary, still open) | `src/pages/Lecture.tsx`, `lib/lectures.ts` (pure: which documents are one lecture, known cards, read), `lib/lectureSteps.ts` (pure: what it needs to be done), `styles/exam.css`; open with `nav.openStudy('lecture', itemId)` |
| Focus timer (pill in every frame's bar, stats, MyCalendar write) | `components/FocusTimer.tsx`, `lib/focus.ts` (pure), `styles/focus.css`, `syncFocus` in `server/calendar.ts` |
| MyCalendar habit (what earns it, the one place that ticks) | `lib/habit.ts` (pure), `components/HabitTick.tsx` |
| Library (navigator + windows; stays laid out behind other pages: `LibraryKept`, `lib/onScreen.ts`) | `src/pages/Library.tsx`, `components/LibraryRecent.tsx`, `lib/homePrefs.ts` (Recent + Notes page prefs), `components/Navigator.tsx`, `LiquidNav.tsx`, `FileExplorer.tsx` (+ `FileShapes.tsx`, `styles/shapes.css`: folders and pages in its icon / preview views) + `lib/explorer.ts`, `NewFileMenu.tsx`, `ImportDialog.tsx`, `FolderPicker.tsx`, `DocMenu.tsx`, `lib/spaces.ts` |
| Tabs / splits / floating windows (start page in a tab: home button, "+", split's file chooser) | `src/workspace.tsx`, `components/WindowManager.tsx`, `lib/tabOrder.ts`, `lib/windowUi.ts` (what each window keeps for itself) |
| Share button + document menu of Library documents, Export… (one window per kind) | `components/DocButtons.tsx`, `DocMenu.tsx`, `notes/ShareMenu.tsx`, `openExport.ts`, `lib/reveal.ts` (Show in navigator) |
| Button box top right of documents (fold, drag buttons), one row with the tabs on iPad / iPhone (`ViewBar`) | `components/ToolBox.tsx`, `lib/toolbox.ts` (every top-bar button id), `styles/toolbox.css` |
| Scroll bar of documents (iPad / iPhone) | `components/DocScroll.tsx`, `lib/docScroll.ts` (pure), `styles/docScroll.css` |
| Notes space | `src/pages/Pages.tsx`, `components/notes/*` (see below), `lib/notes.ts` (previews: formulas as text in `lib/texText.ts`), `styles/notes.css` |
| Cards page (due now, piles / list, active / inactive, search; look per design in `bold.css`, `ribbed.css`) | `src/pages/Flashcards.tsx`, `lib/supersets.ts` (`pileRuns`), `styles/piles.css` |
| Folder wheel on the Cards page (supersets fan out on hover, inactive ones greyed) | `components/CardWheel.tsx`, `folderTree` in `lib/supersets.ts`, `styles/wheel.css` |
| Flashcard stats | `components/CardStats.tsx`, `lib/cardStats.ts` (pure, also connector), `styles/stats.css` |
| Quizzes page (wheel with recommendations, lecture shelf, mixes) | `src/pages/Quizzes.tsx`, `components/QuizSelection.tsx` (multi-select, rename / move / reset / delete), `lib/quizPage.ts` (pure), `components/CardWheel.tsx`, `styles/quizzes.css`, `lib/demoQuizzes.ts` |
| Review / quiz sessions (column beside the card; quiz: still card with the explanation below, question strip, result) | `src/pages/Practise.tsx`, `components/Review.tsx`, `Quiz.tsx` (`Marks`), `CardView.tsx` (`useLargeWords`) |
| End of a review, cards set aside | `components/ReviewEnd.tsx`, `SetAside.tsx`, `lib/reviewEnd.ts` (pure), `styles/cards.css` |
| Settings | `src/pages/Settings.tsx`, `src/lib/settingsIndex.ts`; open with `openSettings(c, id)` (commands.ts) |
| ⌘K search + actions | `components/Search.tsx`, `lib/search.ts`, `lib/searchInside.ts` (inside documents + cards, pure, also connector), `lib/pdfText.ts` (text of PDFs, IndexedDB), `lib/commands.ts`, `lib/editorBus.ts` |
| Shortcuts, favourites ⌘1–⌘0 | `src/lib/shortcuts.ts` |
| Themes / designs | `lib/themes.ts` (`THEMES`, `applyTheme`, `settingsFrom`), `lib/palette.ts`, `styles/themes.css`, `styles/designs.css` |
| Logos / app icon | `lib/logos.ts`, `lib/tintedLogos.ts`, `components/AppLogo.tsx`, `src/assets/logos/`, `build/app-icons/` |
| Tooltips (one for the whole app, made from `title`) | `components/Tooltips.tsx`, `lib/tooltip.ts` (pure: place, keys) |
| Toasts, confirm, icons | `components/Toast.tsx`, `Confirm.tsx` (`confirmDialog`), `notes/Confirm.tsx` (`confirmNote`), `Icon.tsx` |
| Styles | `styles/fonts.css` (fonts from npm, no internet needed), `styles/base.css` (page headings), `features.css`, `cards.css`, `ask.css`, `comments.css`, `ink.css`, `pdf.css`, `notes.css`, `notes-batch.css`, `piles.css`, `wheel.css` |

## Documents

| Feature | Files |
|---|---|
| Markdown note view (Edit / Split with a preview that closes) | `views/NoteView.tsx`, `lib/markdown.ts` (render), `lib/htmlToMarkdown.ts` (save back) |
| Rich text editor | `components/RichEditor.tsx`, `lib/editorHistory.ts` (undo), `lib/editorLists.ts` (sub-points: Tab, Enter, joining and deleting lines; to-do boxes), `lib/markLines.ts` (highlighting several lines at once), `lib/autocorrect.ts` (!= → ≠), `lib/titleRow.ts`, `lib/clipboard.ts`, `lib/edgeScroll.ts`, `lib/highlight.ts` (code langs) |
| Links (web, pages, sections, files; own text) | `lib/links.ts` (pure, `resolveWiki`), `components/LinkPop.tsx` (window + card on a link), links inside PDFs: `lib/pdfLinks.ts` |
| Links between documents: where they open, preview on hover, document beside a note | `lib/docLinks.ts` (pure), `components/DocLinks.tsx`, `styles/docLinks.css` |
| "Linked from" (which documents link here) | `lib/backlinks.ts` (pure, also connector), `components/Backlinks.tsx`, `styles/backlinks.css` |
| Text width of all notes / pages (per device; menu on the ↔ button) | `components/TextWidth.tsx`, `lib/textWidth.ts` (pure), `styles/textWidth.css` |
| Gallery / pictures | `lib/gallery.ts`, `components/GalleryViewer.tsx`, `PictureMenu.tsx`, `lib/pictureData.ts` |
| Videos (YouTube / Vimeo links, short own clips, timestamps) | `lib/video.ts` (pure: links, Markdown, block HTML, `MAX_CLIP_MB`), `lib/videoPlayer.ts` (players, titles, clip pictures), `components/VideoLayer.tsx` (players over the text, add / edit window), `styles/video.css`, `azure/functions/src/player.ts` (page around YouTube's player for iOS) |
| Documents inside the text (`![[…]]`: window or card) | `lib/embed.ts` (pure: Markdown, block HTML, `sectionOf`), `components/EmbedLayer.tsx` (shows them over the text, `EmbedPop` picks one), `styles/embed.css` |
| Mermaid diagrams | `lib/mermaidMd.ts` (pure: element, fence, examples), `lib/mermaid.ts` (draws, exports), `DiagramPop` in `RichEditor.tsx`, `styles/mermaid.css` |
| Quick line (in the code: line generator) | `lib/lineGen.ts`, `components/LineGenDock.tsx` |
| Heading folds + locks | `components/HeadingFolds.tsx`, `lib/foldLocks.ts` |
| "On this page" minimap | `components/PageMinimap.tsx` |
| Cheatsheet (hold ⌘/) | `components/Cheatsheet.tsx` |
| Find / replace (⌘F) | `components/FindBar.tsx`, `lib/find.ts` |
| Where you left off | `components/LeftOff.tsx`, `lib/leftOff.ts` |
| Comments (notes, PDFs, pictures) | `components/Comments.tsx`, `lib/comments.ts`, `styles/comments.css`, `lib/pdfComments.ts` (annotated PDF export) |
| Comments on a spot (notebooks, picture files) | `components/Pins.tsx`, `lib/pins.ts`, `styles/pins.css`, `views/ImageView.tsx` (the picture view) |
| PDF reader (tools, gestures, undo, docs on one workspace) | `views/PdfView.tsx` (+ `PdfViewLazy.tsx`), `components/pdf/PdfPage.tsx` (page / slice), `components/pdf/Menus.tsx`, `Dock.tsx` (tool bubble), `Tour.tsx` (guided tour), `Help.tsx` (the "?" clips, `scripts/pdf-clips.mjs`), `lib/motion.ts` (animations), `lib/pdfDom.ts` (text picking, cut-outs), `lib/pdfBus.ts` (⌘K commands, setting keys), `lib/pdfjs.ts`, `src/pdf.worker.ts`, `styles/pdf.css` |
| Dark pages (inverted paper, pictures kept, ink on dark) | `lib/pdfDark.ts` (pure, tested), `components/pdf/PdfPage.tsx`, `styles/pdf.css` |
| PDF workspace (cards, groups, links, folds) | `components/pdf/Workspace.tsx`, `Card.tsx`, `LinkLayer.tsx`, `lib/linkRoute.ts` (pure: links run around the cards), `lib/pdfWorkspace.ts` (pure, tested), `lib/recorder.ts` (voice notes) |
| PDF export with workspace, `.mystudy` files | `components/PdfExport.tsx` (window), `lib/documentExport.ts` (all formats), `lib/pdfExport.ts` (PDF, also connector), `lib/pdfBoard.ts` (cards on paper, pure), `lib/pdfFrame.ts` (turned / wider pages), `lib/pdfHtml.ts` (web page), `lib/studyFile.ts` (own format, import in `lib/actions.ts`) |
| Bundles (documents + their sets and quizzes in one `.mystudy`) | `components/BundleExport.tsx`, `lib/studyFile.ts` (`connectedTo`, `extrasFor`, `addStudyFile`), `lib/studyIds.ts` |
| Notebooks (ink pages) | `views/NotebookView.tsx`, `lib/notebook.ts`, `lib/papers.ts`, `components/PaperPicker.tsx`, `components/notebook/*` (`InkToolbar.tsx`: one row, packs itself with `useFit`), `lib/notebookBus.ts` |
| Notebook export | `components/NotebookExport.tsx`, `lib/nbExport.ts` (PDF, also connector), `lib/notebookExport.ts` (images / zip) |
| Ink | `components/InkSurface.tsx`, `lib/inkRender.ts` (stroke look — change looks only here), `lib/inkTiles.ts` (finished strokes of notebook + PDF pages as bitmaps), `lib/laser.ts` (laser on canvases), `lib/liveInk.ts` (the stroke under the pen), `lib/inkGeom.ts`, `lib/pinch.ts`, `lib/penGuard.ts` (no scrolling under the Pencil, `writing()`: saving waits), `lib/pencil.ts` |

## Notes space (`src/components/notes/`)

`NoteEditor.tsx` (always-editing note, Insert menu), `QuickNote.tsx` (⌘N side window + sidebar notes, `lib/sidebarNotes.ts`),
`Collections.tsx` (fanned stacks, "All n" window), `CollectionFan.tsx` + `lib/collectionFan.ts` (pure; a stack's notes on a half circle when pointed at, its sliders in Settings), `Shelf.tsx` (section knob), `NoteMenu.tsx`, `Selection.tsx` (multi-select),
`ExportDialog.tsx` + `lib/noteBatch.ts`, `ImportNotes.tsx`, `ShareMenu.tsx` (also the share button of Library documents), `PinDrag.tsx` (pinned order), `NoteCanvas.tsx`
(free pictures + drawing), `NotesPrefs.tsx` (settings wheel), `PageDrop.tsx` (drop + paste anywhere), `FormatIsland.tsx`, `OverlayScroll.tsx`, `glyphs.tsx`.

## Flashcards, quizzes, Claude

| Feature | Files |
|---|---|
| Card format (Card Markdown, CSV) | `lib/cardFormat.ts`, `lib/importers.ts`, `lib/formatGuide.ts`, `lib/deckText.ts` (a whole set as text), `docs/CARD_FORMAT.md` |
| Anki import / export | `lib/anki.ts`, `lib/apkg.ts`, `mcp/anki.ts`, `components/AnkiLayout.tsx`, `CardExport.tsx`, `lib/ankiAudio.ts` |
| Picture cards (hidden parts of a picture) | `lib/hideParts.ts` (pure, also connector), `components/HideParts.tsx` (window, `openHideParts`), `HiddenPicture.tsx`, `styles/hide.css`, `lib/claudeLabels.ts` (read the labels) |
| Audio on cards | `lib/sounds.ts`, `lib/audio.ts` |
| Cards read aloud, pinyin | `lib/speech.ts` (words, language, voice; pure + playing), `lib/pinyin.ts`, `CardView.tsx`, `components/StudyOptions.tsx` |
| Gap answers (variations, checking modes) | `gapMatches`, `GAP_MODES`, `setGapAnswers` in `lib/cardFormat.ts`, `GapText` in `components/CardView.tsx`, `GapVariations` in `Workshop.tsx` |
| SRS + review options (queue of many sets at once: `tests/queueSpeed.test.ts`; flashcard day starts 3 am: `lib/ids.ts`; daily limits + superset sampling: `shareLimits`; choosing the default again clears a value: `dropDefaults`) | `lib/srs.ts`, `lib/fsrs.ts` (newer schedule + test on own ratings), `lib/studyOptions.ts`, `components/StudyOptions.tsx`, `components/LimitField.tsx` (the window's fields: `NumField`, `LimitField`, `MenuField`), `components/TypedHints.tsx` (hints typed out on hover: `data-hint`) |
| Supersets, active / inactive | `lib/supersets.ts`, `lib/transition.ts` (in `pages/Flashcards.tsx`) |
| Card options (☰ in a review, ⇧@ out of rotation, next review date) | `components/CardMenu.tsx`, `lib/cardActions.ts` (pure, also connector), `components/AutoArea.tsx` (growing text boxes) |
| Highlight sweep | `components/HighlightSweep.tsx` |
| Making sets, a set laid out (`DeckEditor`), import, Deck Tailor (inside Flashcards, nav page `workshop`) | `components/Workshop.tsx`, `lib/claudePrompts.ts` (`tailorPrompt`) |
| Quizzes | `lib/quizzes.ts`, `lib/quizJobs.ts`, `CreateQuizDialog` in `pages/Practise.tsx`, `lib/claudePrompts.ts` (`quizPrompt`) |
| Practice exam against the clock (`QuizSet.exam`) | `components/MockExam.tsx`, `lib/mockExam.ts` (pure: points, time), `styles/mockExam.css` |
| Summaries + exercises written from documents (`Item.made`) | `components/Writer.tsx` (`openWriter`, `WriterHost`), `lib/writer.ts` (pure: numbered places, links, note), `lib/writerJobs.ts`, `lib/pdfSheets.ts` (PDF pages as pictures for reviews), `lib/modelText.ts` (no links / HTML from the model), `lib/claudeWrite.ts`, `styles/writer.css` |
| Ask your library | `components/LibraryAsk.tsx` (`openLibraryAsk`), `lib/libraryAsk.ts` (pure: passages, citations, also connector), `lib/libraryJobs.ts`, `lib/claudeLibrary.ts`, `styles/libraryAsk.css` |
| Card from selected text (note / PDF menu, ⌘K); back to the quoted words | `components/CardFromText.tsx`, `lib/textCard.ts` (pure), `lib/textCardDom.ts` (selection, `aimQuote`), `styles/cardText.css` |
| Ask Claude | `components/AskClaude.tsx`, `lib/asks.ts`, `styles/ask.css`, `lib/claudePrompts.ts` (`askPrompt`) |
| How Claude is reached: what is asked (same everywhere), on the Mac, on the iPad / iPhone | `lib/claudeRoutes.ts` (every `/api/claude/…` request), `lib/claudePrompts.ts`, `lib/claudeApi.ts` (model, price, errors); Mac: `server/claude.ts` (CLI first, else API key in `secrets.json`); iPad / iPhone: `native/claude.ts` → `azure/functions/src/claude.ts` (key on the server, limit per day), `azure/claude-key.sh` (`npm run azure:claude-key`) |
| Claude for the iPad / iPhone without a key on the server (questions + quizzes wait for the Mac) | `lib/wishes.ts` (pure), `components/ClaudeWishes.tsx`, `lib/quizJobs.ts` |
| Connector (`my-study`) | `mcp/launcher.ts` (entry; switches to a new bundle while running), `mcp/server.ts`, `mcp/tools.ts`, `mcp/images.ts` (pictures from paths / web), `docs/CONNECTOR.md` |

## Tests

`tests/<feature>.test.ts` — pure libs are tested by name (find, leftOff, comments, ink, sync, storage, studyOptions,
supersets, anki, sounds, saving, merge, smallFixes, themes, settingsIndex, connector, …). Run only the failing file while fixing:
`npx vitest run tests/<file>`.
