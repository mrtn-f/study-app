# MyStudy: what works, what is only partly there

State of `main` plus the "polish" branch, Dec 16 2026. Checked by reading the code, not by running every feature on
your Mac. Things other threads are building right now (supersets,
Claude quiz creation, iPhone / iPad apps) are listed so the gaps are in one place; their threads will change this.

## Shown or promised, but not (fully) working

| Feature | What is there | What is missing |
| --- | --- | --- |
| **Claude-generated quizzes** | The Quizzes page makes a quiz from a flashcard set on your device: up to 10 random cards, basic cards turned into multiple choice with other cards' answers as wrong options (`components/Quiz.tsx`). | Claude never writes a quiz. There is no "create a quiz from these documents" yet (being built in the flashcards / quizzes thread). |
| **Summaries and exercises** | Nothing. | No summary or exercise generation anywhere: no button, no connector tool. |
| **Claude inside the app (Deck Tailor)** | Works when the app's own server runs (Mac app or `npm run dev`) and either Claude Code is logged in on the Mac or an API key is saved in Settings. | Not in the browser preview, and not on iPhone / iPad (no local server, no `claude` CLI there). |
| **Claude connector** (`my-study`) | 17 tools: overview, format guide; flashcard sets (import, export, organise), supersets (create, rename, move, remove, activate); quizzes (create, read, update, delete); notes (import, read, write, organise Notes-section notes: pin, collection, temporary, copy to Library); Bin (list, move to, restore). | No tools for highlights or comments in notes, PDF excerpts / ink, or emptying the Bin (app only). It also has to be registered by hand (Settings → Claude connector) and rebuilt after app updates (`npm run build:mcp`). |
| **Azure sync** | Sync engine (`server/sync.ts`), item-wise merge and the Azure Function backend (`azure/functions`) are written and unit-tested. Off by default. | Never deployed from here: you need an Azure subscription and `npm run azure:deploy`, then the URL + token in Settings → Sync. Not tested end to end with two real devices. iPhone / iPad have no sync client yet. |
| **MyCalendar link** | On the same Mac: the start page shows today's appointments and habits from MyCalendar's data file, and the one habit picked in Settings → MyCalendar is ticked when **all** due flashcards are reviewed. | Only one trigger (all reviews done). "Finished a lecture" or "finished a quiz" don't tick anything. Only works where both data files are on the same disk, so not on iPhone / iPad, and not in the browser preview (faked there). |
| **iPhone / iPad apps** | The web app works in Safari over your home network while the Mac runs `npm run dev`. | No native app yet (being built in the iOS / iPadOS thread). |
| **Apple Pencil / LiquidText-style PDF work** | PDF pen, marker and eraser use pointer events with pressure, so a pencil should draw. | Never tried on an iPad. No excerpts pulled out of a PDF, no linked workspace like LiquidText, no notebook pages / templates like GoodNotes, no text highlights on the PDF text itself (only marker ink). |
| **Comments on notes** | The data type exists (`NoteComment` in `types.ts`). | No way to add, show or resolve a comment in the app. |
| **Images in notes** | Notes (the Notes section): paste, drop or insert pictures, resize them, set them free, draw on the page. | Library pages (NoteView) still only render `![alt](url)`; no picture tools there yet. Never tried with Apple Pencil on the note drawing. |
| **Monthly backup** | Copies everything to a folder or drive on the Mac. | Mac only. There is no restore button: to restore, copy a backup's `study-data.json` + `files/` back by hand. |
| **Mac app** | Builds and installs with `npm run app:release`. | Unsigned, so macOS warns on first open; no automatic updates (`git pull && npm run app:release`). |

## Fixed on this branch (were broken or half there)

- Highlighting in the Text editor (⌘E or the colour menu): Chrome / Electron dissolved the new `<mark>` into a styled
  span, so the highlight was not saved. It now sticks, is part of ⌘Z, clicking the same colour removes it and the
  colour in use is outlined.
- ⌘E in the Markdown editor is part of ⌘Z now, and toggles.

## What "Mark for review" does

The **Mark for review** button on a page stores today's date on that page (`reviewDue`). From then on the page shows
up in **Up next** on the start page as "Review “title”", tagged *Today* (and *Overdue* from tomorrow on) and sorted
by that date, next to the flashcard sets that have cards due. Clicking it there opens the page. Clicking the button
again (it then says **Marked for review**) removes the mark. Nothing else happens: no flashcards are made, nothing is
scheduled for later, the mark never clears itself, and it doesn't touch MyCalendar.
