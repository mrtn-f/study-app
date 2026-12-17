# MyStudy: what works, what is only partly there

State of `main` on Dec 17 2026 (after PRs 7–10). Checked by reading the code, not by running every
feature on your Mac or iPad.

## Landed since the last update

| Feature | What is there now | Notes |
| --- | --- | --- |
| **iPad / iPhone app** | Capacitor app built from the same source (`ios/`, `src/native/`, `docs/IOS_APP.md`): data and PDFs on the device, works offline, syncs through the Azure backend. Native-style frame: iPad floating tab bar ↔ sidebar, iPhone floating glass tab bar + Search, lifted hold menus, bottom sheets, swipe to grade cards. Apple Pencil drawing with palm rejection, LiquidText-style PDF excerpts on a canvas, GoodNotes-style notebooks with paper types and PDF pages. | Installed with a free Apple ID, so it has to be reinstalled from Xcode every 7 days. Claude features, MyCalendar and folder backups stay on the Mac (results arrive through sync). The new iPad / iPhone frame was checked in the browser preview of the native build, not yet on a real iPad or iPhone. |
| **Quizzes made by Claude** | Quizzes → Create a quiz (also ⌘K "Create a quiz"): pick notes / PDFs from the library, Claude writes the quiz in the background (`src/lib/quizJobs.ts`, `POST /api/claude/quiz`). The connector has `quiz_create`. Topics, retake from the results. | Runs on the Mac only. A real quiz made by Claude hasn't been tried on the Mac yet. |
| **Flashcard supersets and active sets** | Nested supersets, Active / Inactive sections (inactive sets stay out of "Review all"), connector tool `flashcards_organize`. | |
| **Demo mode** | Sample data in memory only, switched on in Settings. Fresh installs start empty. | Never the default; the real app holds only your own data. |
| **Notes section** | Collections, shelves, note menu, folding headings, pictures and drawing on the page; lists, to-dos, empty lines and pasted lines are saved as they look (PR 6, PR 7). | |
| **Claude connector** (`my-study`) | 19 tools: overview, format guide; flashcard sets (import, export, organise), supersets (create, rename, move, remove, activate); quizzes (create, read, update, delete); notes (import, read, write, organise Notes-section notes); Library files and folders (create, rename, move, copy); Bin (list, move to, restore); list backups. Cards and quizzes are written in the source's language. | |
| **Line generator** | A block for notes and library pages ("/line generator", Insert → Line generator in Notes, ⌘K "Insert a line generator"): a big outlined line, ↵ appends what you typed to the block above (a new bullet / numbered item / to-do when that is a list, otherwise a paragraph) and empties for the next line. Put inside a list, it splits the list there (numbered lists keep counting). Drag its grip (⠿, left of it) to move it between blocks or list items; lists join up and split again, the dock renumbers. A dock beside the editor lists every generator of the page with its own shortcut (⌃⌥1 … ⌃⌥9; Alt+Shift+1 … on Windows). Saved as a ```` ```linegen ```` fence; read mode, previews and titles leave it out. | Lines added from it aren't on the ⌘Z undo stack (remove a line by hand). |
| **Fixed-note shortcut** | Settings → Shortcuts → "Open a fixed note…" puts a note on the next free ⌘1 … ⌘0; a note search appears at the top of that row to pick (and later change) the note. ⌘K "Put this note on a shortcut" does it for the note you have open. The connector's overview lists them. | |
| **Library file explorer** | Below Recent on the Library page (`FileExplorer.tsx`): breadcrumb, list / grid / large previews, sort, search; rename, duplicate, copy / cut / paste, move (drag or Move to…, ⌥ copies), delete (asks, Bin + Undo), new folder / page / notebook, import; files dropped from the computer land in that folder. Clicking a tab shows its file in the navigator; a ⋯ menu on every open document (rename, duplicate, move, export, mark for review, delete). "+ File" asks page / notebook / PDF and opens it at once; an untouched new file is removed when its tab closes. Connector tool `library_organize`. | Drag and drop of several files out of the explorer works onto the navigator; onto a window only one file opens. Not yet tried on the iPad (tap opens, no right-click: long-press menus are missing). |
| **Notebook export** | A notebook as a **PDF** or as **page images** (PNG / JPEG at 144 / 216 / 288 dpi; several pages come in a zip, one page as the picture itself): all pages or a range, with or without the paper (PNG without paper is transparent), with a live preview of the first page. Built from the data, not the screen (`src/lib/nbExport.ts` + `notebookExport.ts`, sheet `NotebookExport.tsx`): handwriting and paper stay vector, imported PDF pages are embedded with their text, pictures at full resolution, text boxes are selectable text. From the ⋯ document menu (PDF… / Images… / Share… / Print…), the Library explorer's right-click menu and ⌘K (Export notebook as PDF / as images, Share notebook). On the iPad / iPhone the button is Share… (system sheet: Files, AirDrop, Mail …). Connector: `notebook_export_pdf`. | Not tried on a real iPad yet (the share sheet is the Capacitor Share plugin, as for backups). Text boxes use Helvetica in the PDF; one with characters Helvetica lacks (emoji, Greek, arrows) becomes a sharp picture instead (the connector leaves it out and says so). Pen types / shapes from the ink rewrite need `inkPaths` switched to the shared ink renderer when that lands. |
| **Notebook paper** | Light and dark papers (blank, lined, squared, dotted, Cornell), your own papers (an image or the first page of a PDF), a default for new notebooks and "+ Page" (Paper menu in the notebook, Settings → Notebooks, ⌘K). Each page's ⋯ menu changes its paper. | Custom papers from a PDF use its first page only. The dark paper doesn't recolour ink drawn before (a white pen is offered). |
| **Notebook ink (GoodNotes-style)** | Pens: fountain, ballpoint, fineliner, brush, pencil — pressure-shaped, smooth outlines (`lib/inkRender.ts`); live smoothing slider; **tidy handwriting** (words are levelled, smoothed and set on the line a moment after writing, animated, one ⌘Z); quick colours per tool + colour window (your own colours, add / remove, standard palette); three widths per tool, tap the picked one again for a slider. Highlighter. **Shapes** (auto-recognised or dragged: line, arrow, rectangle, ellipse, triangle, polygon; fill) and "hold the pen still" to snap a shape (then only oval / circle, rectangle — also turned — or triangle; two fingers held on the page, or Space on the Mac, make it a circle / square / equilateral). **Lasso**: element-wise (half-circled strokes / images / text boxes are picked whole): move, resize, rotate (ink), recolour, tidy, duplicate, copy / cut / paste across pages and notebooks, delete. **Eraser**: segments (default; the pieces keep their points, smoothing and tapered ends) or whole strokes, size, highlighter only, back to the last tool. **Laser pointer**: dot, trail, or lines that stay and fade 1 s after the pen lifts (gone after 2 s, touching down again brings them back). iPad: fingers don't draw, Pencil double-tap / squeeze, pinch + pan zoom, two- / three-finger double tap = undo / redo. Tools by letter (P M E S L K H T) and ⌘K. | Pencil double-tap needs the iPad app rebuilt in Xcode (new Swift in SceneDelegate.swift, not tried on a device yet). Tidying straightens and aligns words; it doesn't reshape letters like Apple's Smart Script. The lasso can't drag a selection onto another page (copy / paste can). Images can't be rotated. PDF pages keep the old pen / highlighter / eraser toolbar (their strokes do get the new smooth look). |
| **Restore from a backup** (Mac) | Settings → Backups and Bin → Restore… (also ⌘K "Restore from a backup") lists the backups in the default folder, on connected drives and in any folder you type, and restores one after asking. The current data is saved as "MyStudy Before restore …" first. Connector tool `backups_list`; restoring itself stays in the app. | Not on the iPad / iPhone (see below). Not yet tried on your Mac. |

## Still missing

| Feature | What is there | What is missing |
| --- | --- | --- |
| **Restoring a backup on the iPad / iPhone** | The Mac restores (see above). | The device app has no restore (its backup is a shared data file). With sync on, restore on the Mac and the devices follow. |
| **Comments on notes** | The data type exists (`NoteComment` in `types.ts`, `Item.comments`). | No way to add, show or resolve a comment in the app, and nothing in the connector. |
| **Picture tools in library pages** | The Notes section can paste, drop, insert, resize and free-place pictures and draw on the page. | Library pages (`src/views/NoteView.tsx`) only render `![alt](url)`: no paste / drop / insert, no resizing, no drawing. |
| **Summaries and exercises** | Nothing. | No summary or exercise generation anywhere: no button, no connector tool. |
| **Claude on iPad / iPhone and in the browser preview** | Deck Tailor and quiz creation work when the Mac's server runs (Mac app or `npm run dev`) with Claude Code logged in or an API key saved. | The device app answers "available on your Mac"; the browser preview fakes it. |
| **Claude connector** | 19 tools (see above). | No tools for highlights or comments in notes, PDF excerpts / ink, emptying the Bin or restoring a backup (both app only). Registered by hand (Settings → Claude connector) and rebuilt after app updates (`npm run build:mcp`). |
| **Azure sync** | Sync engine on the Mac (`server/sync.ts`) and the device (`src/native/sync.ts`), item-wise merge, Azure Function backend. Off by default. | Needs `npm run azure:deploy` and the URL + token in Settings → Sync. Not yet tested end to end with two real devices. |
| **MyCalendar link** | On the Mac: today's appointments and habits on the start page; the habit picked in Settings → MyCalendar is ticked when **all** due flashcards are reviewed. | Only one trigger (all reviews done). "Finished a lecture" or "finished a quiz" don't tick anything. Mac only. |
| **PDF text highlights** | Pen, marker and eraser ink; excerpts mark their passage. | No highlight on the PDF's text itself apart from excerpts. |
| **Mac app** | Builds and installs with `npm run app:release`. | Unsigned, so macOS warns on first open; no automatic updates (`git pull && npm run app:release`). |

## Open on your side

- **Try a real quiz made by Claude on the Mac** (Quizzes → Create a quiz with a few lecture notes or PDFs).
- **Notes fixes from PR 7 aren't on the iPad yet**: on the Mac `git pull && npm run ios:sync`, then Run in Xcode.
- The uncommitted Xcode signing team in `ios/App/App.xcodeproj` and `Package.resolved` on the Mac stays local; leave it
  out of commits.

## Standing rules for new work

- Every new feature gets a ⌘K action in `src/lib/commands.ts`.
- Every feature (not only flashcard ones) updates the `my-study` connector: instructions, tools and `docs/CONNECTOR.md`.
- Keep this file current.
- ⌘H stays macOS Hide.
- The real version holds only your own data; demo mode is never the default (Settings, ⌘K "Start demo mode" or a `#demo` URL switch it on).
- "Release" means: merge to `main`, run `npm run app:release` on the Mac, then `npm run ios:sync`.

## What "Mark for review" does

The **Mark for review** button on a page stores today's date on that page (`reviewDue`). From then on the page shows
up in **Up next** on the start page as "Review “title”", tagged *Today* (and *Overdue* from tomorrow on) and sorted
by that date, next to the flashcard sets that have cards due. Clicking it there opens the page. Clicking the button
again (it then says **Marked for review**) removes the mark. Nothing else happens: no flashcards are made, nothing is
scheduled for later, the mark never clears itself, and it doesn't touch MyCalendar.
