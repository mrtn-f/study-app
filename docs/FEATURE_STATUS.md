# MyStudy: what works, what is only partly there

State of `main` on Dec 17 2026 (after PRs 7–10). Checked by reading the code, not by running every
feature on your Mac or iPad.

## Landed since the last update

| Feature | What is there now | Notes |
| --- | --- | --- |
| **iPad / iPhone app** | Capacitor app built from the same source (`ios/`, `src/native/`, `docs/IOS_APP.md`): data and PDFs on the device, works offline, syncs through the Azure backend, iPhone tab bar. Apple Pencil drawing with palm rejection, LiquidText-style PDF excerpts on a canvas, GoodNotes-style notebooks with paper types and PDF pages. | Installed with a free Apple ID, so it has to be reinstalled from Xcode every 7 days. Claude features, MyCalendar and folder backups stay on the Mac (results arrive through sync). |
| **Quizzes made by Claude** | Quizzes → Create a quiz (also ⌘K "Create a quiz"): pick notes / PDFs from the library, Claude writes the quiz in the background (`src/lib/quizJobs.ts`, `POST /api/claude/quiz`). The connector has `quiz_create`. Topics, retake from the results. | Runs on the Mac only. A real quiz made by Claude hasn't been tried on the Mac yet. |
| **Flashcard supersets and active sets** | Nested supersets, Active / Inactive sections (inactive sets stay out of "Review all"), connector tool `flashcards_organize`. | |
| **Demo mode** | Sample data in memory only, switched on in Settings. Fresh installs start empty. | Never the default; the real app holds only your own data. |
| **Notes section** | Collections, shelves, note menu, folding headings, pictures and drawing on the page; lists, to-dos, empty lines and pasted lines are saved as they look (PR 6, PR 7). | |
| **Claude connector** (`my-study`) | 18 tools: overview, format guide; flashcard sets (import, export, organise), supersets (create, rename, move, remove, activate); quizzes (create, read, update, delete); notes (import, read, write, organise Notes-section notes); Bin (list, move to, restore); list backups. Cards and quizzes are written in the source's language. | |
| **Pictures in notes, Gallery block** | Pictures paste from the clipboard (screenshots, "Copy image", and text with pictures from web pages or other apps; web pictures are stored when they can be loaded). Copying a selection or a whole note (Share → Copy) carries the pictures as image data, the share sheet gets them as files. A clicked picture is selected as a whole: ⌘X / ⌘C / ⌫ work on it, and ⌘C / ⌘X put it on the clipboard as a real image too. Press on a picture and drag to move it in the text or into a gallery; gallery pictures drag to reorder or out into the text. Text and pictures pasted together (also from apps whose HTML doesn't hold the pictures) keep both. "In text" puts a free picture back where it lies. `/gallery` (also Insert → Gallery, ⌘K "Insert a gallery") makes an empty picture grid (Add pictures, or drop / drag pictures onto it) with uniform previews (small / medium / large) and a header and caption per picture; in Markdown `::: gallery m` … `:::` (`src/lib/gallery.ts`). Library pages paste and drop pictures and have galleries too. | Pictures from Apple Notes / Pages / TextEdit (RTFD on the clipboard) are read natively by the Mac's server (`GET /api/clipboard/rich`, osascript): only in the Mac app and `npm run dev`, not in the browser preview or on the iPad, and not yet tried on a real Mac. Free pictures can't be dragged into a gallery; typing in a header / caption and dragging a picture aren't part of ⌘Z. The demo data has a note with pictures ("Botanical garden trip"). |
| **Restore from a backup** (Mac) | Settings → Backups and Bin → Restore… (also ⌘K "Restore from a backup") lists the backups in the default folder, on connected drives and in any folder you type, and restores one after asking. The current data is saved as "MyStudy Before restore …" first. Connector tool `backups_list`; restoring itself stays in the app. | Not on the iPad / iPhone (see below). Not yet tried on your Mac. |

## Still missing

| Feature | What is there | What is missing |
| --- | --- | --- |
| **Restoring a backup on the iPad / iPhone** | The Mac restores (see above). | The device app has no restore (its backup is a shared data file). With sync on, restore on the Mac and the devices follow. |
| **Comments on notes** | The data type exists (`NoteComment` in `types.ts`, `Item.comments`). | No way to add, show or resolve a comment in the app, and nothing in the connector. |
| **Picture tools in library pages** | The Notes section can paste, drop, insert, resize and free-place pictures and draw on the page. Library pages paste / drop pictures and have galleries. | Library pages (`src/views/NoteView.tsx`) have no Insert menu, no resizing, no free pictures and no drawing. |
| **Summaries and exercises** | Nothing. | No summary or exercise generation anywhere: no button, no connector tool. |
| **Claude on iPad / iPhone and in the browser preview** | Deck Tailor and quiz creation work when the Mac's server runs (Mac app or `npm run dev`) with Claude Code logged in or an API key saved. | The device app answers "available on your Mac"; the browser preview fakes it. |
| **Claude connector** | 18 tools (see above). | No tools for highlights or comments in notes, PDF excerpts / ink, emptying the Bin or restoring a backup (both app only). Registered by hand (Settings → Claude connector) and rebuilt after app updates (`npm run build:mcp`). |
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
