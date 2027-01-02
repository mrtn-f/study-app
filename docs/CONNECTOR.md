# Claude connector (my-study MCP server)

`mcp/server.ts` (started by `mcp/launcher.ts`) is a local MCP server that lets Claude read your library and create flashcard sets in it. It is
bundled to `mcp/study-mcp.mjs` by `npm run build:mcp` (runs automatically on `npm install` and `npm run build`; the
bundle is git-ignored). It reads and writes the same data file as the app, and the open app picks up changes within a
few seconds.

**Settings → Claude connector** in the app shows both snippets below with the real paths filled in.

## Tools

The server also sends **instructions** (`INSTRUCTIONS` in `mcp/server.ts`) that every Claude chat gets when it
connects: what MyStudy is, that cards and quiz questions are written in Card Markdown (read the format guide first),
the language rule (write in the language of the source material, keywords stay English), how to file sets into
supersets, and how to change and delete things (only when asked; quizzes only after the user confirms). It also
describes the note-only Markdown for picture galleries (`::: gallery m` … `:::`, one `![Header](url) Caption` per
line; a chosen preview cutout is the link title `"crop:x,y,zoom"` or `"crop:free,l,t,w,h"` past the picture's edges; `::: gallery m
scroll` scrolls inside, two rows high) and asks Claude to keep existing `file:<id>` picture
sources and cutouts unchanged. Videos are described too (`![Title](YouTube / Vimeo link)` alone on a line, timestamps as links with a
time); own clips can only be added in the app. So are links with a text of their own (`[text](https://…)`, `[[Title#Section|text]]`); links made in the app read
`[[id:<id>#section|text]]` and are kept as they are.
They name the editor's automatic corrections, sub-points with Tab, to-do keys and the button box at the top right of
documents, so Claude can explain them. They also say how notes are written: signs the app's Text editor would otherwise read as Markdown are saved escaped
(`\$5`, `\*`, `\\`, `1\. not a list`), so Claude writes a literal dollar sign as `\$` (an unescaped `$…$` is math), and
a note without a typed title is named after its first line (`todo: …` when that is a to-do).
They say that Library pages open in Edit and have one "View" switch: off = Edit, on = Split (Markdown beside a preview that can be closed).
They mention locked folded sections (the padlock beside a folded heading keeps it folded whenever the note / page
opens, `Item.foldLocks`): `study_overview` lists them as "kept folded", and Claude keeps those headings when it
rewrites a note.
They mention where the user left off reading (the app's highlighted "You left off here" line, reached with ↓ right after opening, `Item.leftOff`):
`study_overview` shows it per note / page / PDF / notebook as "left off page 12 (middle), 2 h ago" or
"left off at “first words…”", read-only.

A ```` ```mermaid ```` fence in a note, page or card is drawn as a diagram; the instructions tell Claude to keep them small and without colours.
A ```` ```svg Header | Caption ```` fence in a note, lecture, card or quiz is kept as a picture (PNG, drawn by `mcp/draw.ts`; the bundle needs
`mcp/resvg.wasm` beside it). The instructions ask for such graphics when they fit, like a filled-in scoring matrix.

| Tool | What it does |
| --- | --- |
| `study_overview` | Library folders, notes, PDFs (with sections), Notes collections and quick notes, supersets, sets (due today, active / inactive), quizzes, notebooks with their page count, the notebook paper for new pages, the look (design A · Rail, B · Bold or C · Ribbed Glass + colour theme + Home and the names of the user's own start screens) and the app logo picked in Settings → App logo (both read-only) the notes on a ⌘1 … ⌘0 shortcut (Settings → Shortcuts → "Open a fixed note…") and the cloud sync state (on / off, where this Mac keeps its files, how many are here, whether other devices may sync; read-only), questions and quizzes from the iPad / iPhone that wait for Claude, and per note / page the sections locked folded ("kept folded"), where the user left off reading ("left off …"), the minutes studied with the focus timer (today, this week, per lecture), what ticks the MyCalendar habit, and the notes on the ⌘N sidebar (a quick note joins it as soon as it has text and is marked as not kept yet until the user ticks it done). Quick notes still being written are otherwise left out until kept. |
| `flashcards_format_guide` | The Card Markdown reference incl. the language rule and how the user wants flashcards and quizzes (`src/lib/studyStyle.ts`). Claude reads it before writing cards or quiz questions. |
| `flashcards_import_set` | Imports a set written in Card Markdown (or CSV). A set never makes a Library folder: it is filed beside its document (`folder` is for the lecture note, or names an existing folder). Optional `lecture`: a note imported too, with every `[[#Section]]` link pointing into it. `superset`: a path like `Uni / Semester 3 / Algorithms` (created if missing); `inactive`. `anki_file`: an Anki package (.apkg / .colpkg, any Anki version, pictures and sounds included) on the Mac instead of `cards`; `anki_preview: true` lists its note types, fields and sample cards without importing; `anki_layout` picks the fields for the front / back per note type; `restore_audio: true` imports nothing and gives the package's sounds back to cards imported from it before MyStudy kept audio (matched by text, only cards without audio change). |
| `flashcards_review_options` | Shows or changes the review options of all sets, a superset or a set (the app's Flashcards → Review options): new cards / reviews per day (every set gets the general limit, new cards default 10, unless it sets its own; -1 = no limit; a superset with a limit decides over everything inside: below its sets' total it samples random sets within their limits, above it random sets go past their limits; this only applies when that superset is reviewed, Review all and a selection take every set up to its own limit, a set on its own uses its own limit minus what it studied today), order of new cards and reviews, new cards before / after / mixed, which side of question cards is asked, card types, setting aside cards forgotten too often, reading aloud (`speak`, `speakLang`) and `pinyin`, timing (Again / Hard minutes, first intervals, interval strength, longest interval, `spread`, `method` classic / fsrs with `keepPercent`; the reply says which schedule fits the user's own ratings better). Unset options are inherited; `null` makes one inherit again, a value equal to the inherited one is not kept (same as in the app), `reset` clears a level. `study_overview` lists each set's and superset's own options. |
| `flashcards_stats` | How reviewing goes, for all sets or one `superset` (the app's Flashcards → Stats): remembered, streak, stages, reviews coming up, time of day, weakest sets, hardest cards, focus time (all sets only). Read-only. |
| `flashcards_card` | Single cards: take out of rotation / put back, set the next review (days or date), start over. |
| `flashcards_set_aside` | Cards left out of reviews because they were forgotten too often, worst first with ids; `bring_back` (`all` or ids) returns them. |
| `library_search` | Finds words inside notes, pages, comments, PDF highlights and cards (like ⌘K), with the words around them and ids. Not the text of the PDFs themselves. Read-only. |
| `library_passages` | The passages of the whole library that best match several words (the app's Ask your library ranking): notes, typed notebook text, comments and cards, with ids and pages; not PDF text. Read-only. |
| `flashcards_organize` | Moves a set into a superset (or to the top level), makes it active / inactive, renames it. (In the app, sets and whole supersets are dragged onto a superset; dragged between the Active and Inactive sections they switch.) |
| `quiz_create` | Creates a quiz from Card Markdown, linked to the notes / PDFs it covers and filed under their folder. |
| `notes_import_markdown` | Imports a Markdown note into a Library folder, or into the Notes section (`space: "pages"`). `made: {kind: summary / exercises, from: [documents]}` marks a summary or exercises written from documents (`Item.made`); the `### Solution` headings of exercises start folded. |
| `notes_write_note` | Writes a note into the Notes section (quick notes), optionally into a collection (made if missing), pinned. (The text width is a view setting of the app and not set from here.) A ` ```linegen ` fence (` ```linegen todo ` / `ul` / `ol`) is a line generator in the app (under a list or between its items); the instructions tell Claude to keep these and add one only when asked. The same goes for embedded documents (`![[id:…|Title]]` alone on a line). |
| `notes_read` | Reads a note with its headings, to link new cards to an existing note. For a notebook or picture it includes the comments pinned on it. For a PDF it returns its highlights, its comments and the workspace beside it (excerpts, notes, groups, links); for a notebook its typed text boxes and, per page, which PDF page / image it holds and how many handwritten, highlighter and shape strokes (by kind: line, arrow, rect, ellipse, …) it has (handwriting itself is not readable). Saved Ask Claude questions of a note, page or PDF are listed at the end (older ones asked about a picture carry the quote "Picture …"; new ones are comments beside the picture). Whatever the document, it ends with "Linked from": the notes, pages and PDF workspaces that link to it (title and id). |
| `flashcards_export_set` | Exports a set as Card Markdown (picture cards as `@hide` / `@box` lines, which Claude keeps as they are; `study_overview` counts them per set); `include_questions: true` adds the questions the user asked Claude about each card and saved (`@ask` / `@answer`). `format: "apkg"` saves it as an Anki package instead (`to` = folder, default ~/Downloads; supersets become sub-decks, pictures and sounds go along). |
| `supersets_manage` | Creates a superset path, renames one, moves it under another (`""` = top level; no loops), removes it (its sets and supersets move up one level, no cards deleted), or makes every set in it active / inactive. |
| `quiz_read` | A quiz as Card Markdown, with its documents, when it is due, past scores and the questions that were wrong last time. |
| `quiz_update` | Renames a quiz, sets its description, refiles it under another Library folder, relinks its documents, adds questions or replaces them all, duplicates it or resets its results (asks you first). Scores are kept otherwise. |
| `quiz_delete` | Moves a quiz and its results to the Bin, same as in the app (`bin_restore` brings them back). Needs `confirm: true`; the instructions tell Claude to ask you first. |
| `notes_organize` | For a note in the Notes section: rename, pin / unpin, add to / take off the ⌘N sidebar (`sidebar`) or set its number there (`sidebar_position`, 1 = first), set its place among the pinned notes (`pin_position`, 1 = first; the collection stays), move to a collection (made if missing) or out of one, make it temporary (`1 hour` … `1 week`, then it goes to the Bin) or `keep` it, copy it into a Library folder. |
| `notes_bulk` | Several Notes-section notes at once, like selecting them in the app: move to a collection (made if missing; `""` = none), pin / unpin, delete (to the Bin), or export them as one Markdown / plain-text document (pictures left out; nothing is written). |
| `library_organize` | Like the Library's file explorer: creates a folder path, renames, moves, copies, stars or unstars (favourites, listed in `study_overview`) a Library file (note, PDF, image, notebook) or folder with everything inside; destinations are paths like `Uni / Algebra` (made if missing), copies get a free name (`Slides copy.pdf`). |
| `notebook_export_pdf` | Saves a handwritten notebook as a PDF on this Mac (pages whose files live only in the cloud are fetched first) (`~/Downloads` unless `to` names a folder; `pages` like `1-3, 5`; `paper: false` leaves the paper out). Same renderer as Export → PDF in the app: vector handwriting and paper, imported PDF pages embedded, typed text selectable. Page images (PNG / JPEG) and the share sheet are only in the app. |
| `notes_versions` / `notes_version_read` / `notes_version_restore` | A note's earlier versions (kept by the app on this Mac, see docs/FEATURES.md): list with time, length and first words, read one, put it back (the present text is kept first). Every change made through the connector keeps the text as it was before. |
| `bin_list` | What is in the Bin and how many days each entry has left. |
| `bin_move` | Moves a note, file, folder / Notes collection (with the documents inside; flashcard sets filed there stay on the Cards page) or set (with its cards) to the Bin, like deleting in the app. |
| `bin_restore` | Puts a Bin entry back in its old place (top level if that is gone). |
| `pdf_workspace` | A PDF's annotations and the workspace beside it: `read` (with card ids), `add_note` (a note card, optionally in a named group or linked to a card / page), `link` (two cards or pages like `p3`, with a label). Highlights, excerpts, pictures and recordings are made in the app. |
| `pdf_export` | Saves a PDF with its workspace on this Mac (`~/Downloads` unless `to` names a folder). `format: pdf` (default) with `layout` `beside` (A4 becomes A3), `between`, `end` or `none`, `lines`, `annotations`, `other_pdfs`; excerpts, passages and tags are clickable. `format: mystudy` = the app's own file, imported again 1:1. Same code as the app's Export window; web page, images and Markdown are only in the app. Signs a standard PDF font lacks are left out here (the app draws them). |
| `comments` | Comments beside a note, page or PDF, and pins on a handwritten notebook page or a picture: `list`, `add` (on words of a note, quoted as they read; on a PDF page, placed at its top; a pin on a notebook page or picture: `page`, `x` / `y` in percent, both optional), `edit`, `resolve`, `reopen`, `delete` by id (deleted ones are kept: `list` shows them, `restore` brings one back). `notes_read` lists a note's open comments at the end, `study_overview` counts them. Answers from Ask Claude about selected words or a picture are comments too, listed as "Asked Claude: question — answer", with follow-up questions asked after it as "Follow-up: question — answer" lines. Comments on pictures (made in the app) are listed as "on [picture “Name”]"; `add` only puts comments on words. |
| `images_place` | Places pictures (full path on the Mac, https address or data: URL; PNG, JPEG, GIF, WebP, SVG kept as PNG) in a note (below a heading / paragraph or at the end, single or as a gallery), on a PDF's workspace as cards, or on a notebook page. |
| `uni_tasks` | MyCalendar's open uni tasks: `list`, `link` / `unlink` documents, `mark_for_review`, `mark_reviewed` (checks the linked tasks off; only when the user says so). |
| `project_plan` | Study projects: where each stands, today, the week and what is due; one project with its kind, parts, documents, what counts as done, prompts, exercise points, comparison, topic map and plan. |
| `project_set` | Make a project (also from a project template; course, research, language, book, talk, something else) or change its kind, texts, prompts, themes, goals, what counts as done, how its lectures are called (number, topic or both), points for the exam, words a day, catch-up day; pause or finish it; have a text over everything written (comparison, topic map, practice exam, look-up sheet …). Dates, the order of the plan and deleting are done in the app. |
| `library_organize` + `project_lecture` | Name and sort a project's files when asked: rename by what is in them, then move each to its appointment; the app does it under Manage project → Names → AI names and Sort by name → AI sort |
| `project_lecture` | Add documents to a part of a project or move them there, add parts and themes, say what a lecture is about, cancel one or move it to another day, say what a document is used as (`as`: script, or the user's own review, summary, exercises …), enter exercise points, tick it, set its tasks and what it needs, or have the app write a text for it. |
| `exam_plan` | The exam plan: days left, each lecture's state, today's portion, cards a day. |
| `exam_set` | Plan an exam (title, date, folders, lectures to leave out, days off) or change one. Deleting is done in the app. |
| `lecture` | One lecture: documents, cards, quizzes, summary, exercises; `read` marks it (only when the user says so). |
| `bundle_export` / `bundle_import` | Documents with their linked sets and quizzes, or a whole study project as one `.mystudy` file on this Mac, and back in with the links. A project can leave out single documents, sets or parts, comments, questions to Claude, markings, dates, prompts, cards and progress, and can be a zip with PDF, Markdown, Anki or CSV files instead (pages as PDF only in the app). |
| `backups_list` | Lists the backups on this Mac and connected drives and the automatic daily copies (date, place, pages / sets / cards / files). Read-only: restoring is done in the app (Settings → Backups and Bin → Restore…). |

Library folders are paths everywhere (`Uni / Masters / Algebra`, made if missing by the import tools; a single name finds that folder at any
level). Notes, cards and quiz questions may name pictures on this Mac as `![Header](/full/path.png)`: they are stored in the app.

Names are matched case-insensitively; when two things share a name the tool lists their ids and asks for one. Emptying
the Bin or deleting an entry for good is only possible in the app. The pure logic behind the newer tools lives in
`mcp/tools.ts` and is tested in `tests/connector.test.ts`.

**Keep the connector in step with the app:** whenever the app gets a feature, update `INSTRUCTIONS`, the overview and
the tools here (and this table) in the same change — not only for flashcard features.

Gap cards: Claude lists the fair ways to write an answer (`{{20,000/twenty thousand}}`) and knows which differences the
checking modes already allow (`gapModes` in `flashcards_review_options`).

Example prompts: *"Go through my gap cards and add other spellings that should count."* · *"Which cards do I keep
forgetting? Rewrite them."* · *"Move my Spanish sets into Languages / Spanish and make last semester's supersets inactive."* ·
*"Add five harder questions to my Cells quiz."* · *"Pin my shopping list and make the other quick notes temporary for a
week."* · *"Here are my lecture slides on photosynthesis. Write a lecture note and a flashcard set linked to it
and import both into MyStudy, folder Biology, superset Uni / Winter term / Biology."* · *"Make a 15-question quiz on
my Lecture 4 notes."*

## Claude desktop app

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` and add:

```json
{
  "mcpServers": {
    "my-study": {
      "command": "node",
      "args": ["/path/to/study-app/mcp/study-mcp.mjs"]
    }
  }
}
```

Use the full path to `node` (`which node`) if the desktop app can't find it. Restart the app.

## Claude Code

```sh
claude mcp add --scope user my-study -- node /path/to/study-app/mcp/study-mcp.mjs
```

## Data location

Default: `~/Library/Application Support/MyStudy/data/study-data.json`. Set `MYSTUDY_DATA_DIR` for both the app and the
connector to use another folder (in the desktop config: `"env": { "MYSTUDY_DATA_DIR": "…" }`).

After changing the tools, run `npm run build:mcp` (`app:release` does it too). Claude keeps the connector process running for days, so
the bundle's entry `mcp/launcher.ts` only passes messages on to a child running `mcp/server.ts`, and swaps that child within seconds
once the bundle on disk is newer (never while a tool is working; a bundle that doesn't start is ignored and the old one stays). Claude doesn't
have to be restarted. Changed `INSTRUCTIONS` still reach new chats only.

Cards made from selected text carry `@quote` under `@source` (docs/CARD_FORMAT.md); reading and writing sets keeps it.
