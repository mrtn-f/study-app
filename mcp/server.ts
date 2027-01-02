/**
 * MyStudy connector for Claude (MCP, stdio) — create flashcard sets and lecture notes straight in the app.
 *
 * Works on ~/Library/Application Support/MyStudy/data/study-data.json (server/paths.ts, same file the app uses).
 * Every write bumps `rev`; the open app notices within a few seconds and reloads.
 *
 * Build: npm run build:mcp → mcp/study-mcp.mjs. Register: see docs/CONNECTOR.md.
 */
import { ago, describeLeftOff } from '../src/lib/leftOff';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readData, update } from '../server/store';
import { listBackups } from '../server/backup';
import type { Dataset, Deck, Item, MadeKind, ProjectMake, ProjectNeed, ProjectType, ProjectWhole } from '../src/types';
import { cardFace, parseCardMarkdown, toCardMarkdown, type ParseResult } from '../src/lib/cardFormat';
import { askLine } from '../src/lib/asks';
import { importParsed, parseCardCsv } from '../src/lib/importers';
import { ankiSounds, ankiToParsed, layoutFor, readAnkiPackage, usedMedia, writeAnkiPackage } from '../src/lib/anki';
import { planSoundRestore, soundsIn, withSounds } from '../src/lib/sounds';
import { readDeps, writeDeps } from './anki';
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from '../src/lib/studyStyle';
import { CARD_FORMAT_GUIDE } from '../src/lib/formatGuide';
import { headingsOf, uid } from '../src/lib/ids';
import { backlinksOf } from '../src/lib/backlinks';
import { SOFT, softOn, settingsFrom, themeOf } from '../src/lib/themes';
import { HOMES, homeStyle } from '../src/lib/home';
import { activeProfile, profilesOf } from '../src/lib/homeGrid';
import { DECK_COLORS } from '../src/lib/palette';
import { queueFor } from '../src/lib/derived';
import { cardStats, focusText, statsText } from '../src/lib/cardStats';
import { focusStats } from '../src/lib/focus';
import { effectiveOptions, limitFor, optionsSummary, ownOptions, ownerTitle, dropDefaults, dropUsualToday, resetOptions, sanitizeOptions, setOptions, setTodayLimits, STUDY_DEFAULTS, todayLimits } from '../src/lib/studyOptions';
import { compareSchedules, testText } from '../src/lib/fsrs';
import { daysTo, resetCards, reviewIn, setCardsOff } from '../src/lib/cardActions';
import { bringBack, missed, setAside } from '../src/lib/reviewEnd';
import { searchInside } from '../src/lib/searchInside';
import { pickPassages, searchTerms } from '../src/lib/libraryAsk';
import { cardsPlaceOf } from '../src/lib/projectCards';
import { ensureGroupPath, moveDeck, pathLabel, setActive } from '../src/lib/supersets';
import { folderPath, lastAttempt, quizFromMarkdown } from '../src/lib/quizzes';
import { defaultPaper, paperLabel, parsePages } from '../src/lib/papers';
import { exportName, notebookPdf } from '../src/lib/nbExport';
import { pdfWithWorkspace } from '../src/lib/pdfExport';
import { itemsWith, packStudyFile, STUDY_EXT } from '../src/lib/studyFile';
import { importFolder, setFolder } from '../src/lib/explorer';
import { syncUniTasks } from '../server/calendar';
import { pullUni } from '../src/lib/uniLinks';
import { addStudyFile, connectedTo, extrasFor, readStudyFile } from '../src/lib/studyFile';
import { STUDY_IDS } from '../src/lib/studyIds';
import { storePicture, storePictures } from './images';
import { registerVersionTools } from './versions';
import { sidebarIds } from '../src/lib/sidebarNotes';
import { commentBody, onWhat } from '../src/lib/comments';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FILES_DIR } from '../server/paths';
import { examSet, examText, lectureText } from './study';
import { projectLecture, projectSet, projectText } from './projects';
import { TYPES, WHOLES } from '../src/lib/projectTypes';
import { projectBundle, type ProjectExportOptions } from '../src/lib/studyFile';
import { exportParts, packZip, ZIP_DEFAULTS, zipPlan } from '../src/lib/projectZip';
import { pdfWithComments } from '../src/lib/pdfComments';
import { MAKES } from '../src/lib/projects';
import { habitLinks, ruleText } from '../src/lib/habit';
import { sortPinned } from '../src/lib/notes';
import { fetchCloudFile, syncStatus } from '../server/sync';
import { binList, binMove, binRestore, commentsChange, libFolder, libraryOrganize, notesBulk, pageOrganize, pdfCounts, pdfRead, pdfWorkspace, placePictures, quizDelete, quizRead, quizUpdate, reviewNote, supersetManage, TEMP_LABELS, uniChange, type Out, type Picture } from './tools';

/** what Claude should know about MyStudy before using the tools — keep in step with the app (see CLAUDE.md) */
/** "· left off page 12 (middle), 2 h ago" (lib/leftOff.ts) */
const leftOffNote = (i: Item) => (i.leftOff ? ` · left off ${describeLeftOff(i.leftOff)}, ${ago(i.leftOff.at)}` : '');

const INSTRUCTIONS = `MyStudy is the user's study app: a Library (notes, PDFs, images in nested folders), the Notes section (quick notes in
collections (in the app the user points at a collection and its notes fan out on a half circle, or a row: Settings → Notes), a separate space; write them with notes_write_note; a note the user is still writing in the ⌘N side window
is a draft, saved only once it has text, and left out of study_overview until kept), flashcard sets with spaced repetition, grouped into nested supersets (e.g. "Uni / Semester 3 /
Algorithms", "Languages / Spanish"), and Quizzes that are made from documents and filed under the Library folder of
those documents.

Flashcards and quizzes are written in MyStudy Card Markdown. Call flashcards_format_guide once before writing cards or
quiz questions, and follow it exactly: "## Q:", "## MC:", "## GAP", "## TF:" headings, ==highlights== only in answers
and explanations, {{gaps}}, $math$, "@source [[Note#Section]]" links to note sections.
A "@quote" line under "@source" holds the words the user made the card from: keep it when you rewrite such a card.

How the user wants flashcards and quizzes, always, unless they ask for something else or a study project has its own
description (project_plan shows it). Flashcards:
"${DEFAULT_CARDS_PROMPT}"
Quizzes:
"${DEFAULT_QUIZ_PROMPT}"
Link both to the same lecture: pass the lecture's slides or its review as "source_note" of a set (with @source lines on the
cards) and as the documents of the quiz. That puts them together on the lecture's page and in its study project. Look at the lecture's existing cards
before writing its quiz.

Gap texts are typed in by the user, so accept every fair way to write the answer: list variations with a slash,
"{{20,000/twenty thousand}}", "{{billion/bn}}", "{{USA/United States}}" (the first one is shown as the solution; write
"\\/" for a slash that belongs to the answer, "{{km\\/h}}"). Do this whenever you write or improve gap cards: spelled-out
numbers, abbreviations, synonyms, singular / plural when both are right. You need not list what the checking modes cover
(option gapModes in flashcards_review_options, on by default: case = capital letters, accents, punct = punctuation, hyphens
and spaces, numbers = 20,000 / 20.000 / 20 000 / 20000; off by default: articles = a leading the / der / la, typos = one
wrong letter in longer words). Turn a mode off where that detail is the point (e.g. case for German nouns).

Audio: a card side can play sounds, written like Anki's "[sound:file:<id>.mp3]" (stored file) or "[sound:https://…]";
the app shows a play button there, plays a side's audio when it is revealed (or only on request: Settings → Flashcards →
Audio) and has a Replay button on the card. Keep such tags unchanged when rewriting cards. Anki imports keep their
sounds; cards imported before that can get them back with flashcards_import_set anki_file + restore_audio: true.

Picture cards: the app can cover the labels of a picture with boxes and make one card per box (Flashcards → a set → New →
Picture with hidden parts, or from a picture, a PDF cut-out or ⌘K). Card Markdown shows them as "@hide" / "@box" lines;
keep those lines unchanged when rewriting a set (you can't see or draw the picture; only the person makes these cards).

Anki: flashcards_import_set takes an Anki package on this Mac (anki_file, any Anki version, pictures and sounds included); look at
it first with anki_preview: true, which lists its note types and fields, and pass anki_layout to choose which fields go
on the front and back (the app's import offers the same "Card layout" editor). flashcards_export_set with format
"apkg" saves a set as an Anki package. In the app the Flashcards page has Import under New and Export under ⋯ (export: Anki .apkg,
Card Markdown or CSV, several sets at once) and right-click menus on sets, supersets and the empty space.

Language: write cards and quiz questions in the language of the source material (German lecture notes → German cards)
unless the user asks for another language; the Card Markdown keywords themselves always stay in English.

Organising: put new sets where they belong — pass "superset" (a path like "Uni / Winter term / Linear Algebra", created
if missing) to flashcards_import_set, or move sets later with flashcards_organize. Sets the user is not studying right
now can be made inactive (they stay out of "Review all"). The app's Flashcards page lists the sets that are due now on top,
then an Active section and below it an Inactive section of sets as piles (dragging between them switches a set), with a
wheel of the supersets beside them (inactive ones greyed out; supersets mixing active and inactive sets are skipped there
unless the page's Smart filter is off; pointing at one fans out what is inside), so keep superset names short; a click on a set lays out its cards for editing. Its Stats button shows how reviewing
goes; flashcards_stats gives you the same numbers (remembered, streak, stages, weakest sets, hardest cards, focus time): use it to
answer "how am I doing?" and to decide which cards to rewrite or quiz on. Quizzes are shown
by topic = the Library folder of their documents, so link quizzes to their documents. The Quizzes page has two views: Wheel
(recommended, due next and unfinished quizzes on top, below them the folders) and Lectures (every document in lecture order,
filled up to the last score; dragging across several mixes them). Its recommendation is the quiz of the next lecture, read from
names such as "Lecture 5", so keep the lecture number in quiz or document titles. quiz_read lists the questions that were
wrong last time.
Review options (new cards per day, reviews per day, order, which side of question cards is asked, card types, setting
aside cards forgotten too often, reading aloud and pinyin, timing, the schedule) live on the Flashcards page in the app, for all sets and for each superset and
set; flashcards_review_options reads and changes them. A set inherits what it does not set itself.
Daily limits: every set gets the general limit (All sets; new cards default 10, reviews default no limit) unless it sets its own, and changing the general limit changes every set without its own; -1 = no limit. A superset with a limit has the higher say over everything inside: below its sets' total it takes cards from random sets within their own limits (a set that runs out leaves the rest to the others), above it random sets give more than their own limit until the superset's limit is met; a superset without a limit doesn't cap. The sampling only applies when that superset is reviewed; Review all and a selection of sets take every set up to its own limit; a set studied on its own uses its own limit minus what it studied today. What was studied today counts. A flashcard day starts at 3 am: cards due in days and the
daily limits roll over then, not at midnight. flashcards_card takes single cards out of rotation, sets their next review or resets them. library_search finds words inside notes, comments
and cards. flashcards_set_aside lists the cards left out of reviews and brings them back. Questions and quizzes asked for on
the iPad or iPhone wait until MyStudy is open on the Mac; the app answers them by itself. In the app "Ask your library" (⌘K) answers a question from all documents with the places it came from; do the same
with library_passages (and notes_read for more of a document) and name your sources.
Summaries and exercises: in the app, a document's menu → "Summary or exercises…" (or ⌘K) has Claude write a one-page
summary or practice problems with worked solutions as a note beside the lecture ("Summary: …" / "Exercises: …"), each
point or problem linked to its section or PDF page. When you write one yourself, use notes_import_markdown with "made",
keep those titles, link sources as [[Title#Section]] or [[Title#p3]] and put each solution under "### Solution".
Use study_overview first to see the existing folders,
supersets, sets and quizzes, and reuse their exact names instead of creating near-duplicates.

Changing things: quiz_read / quiz_update read and edit a quiz (rename, refile, relink documents, add or replace
questions, duplicate, reset results: ask first). In the app the same is in a quiz's right-click menu, and several
quizzes can be selected (⌘-click, ⇧-click or Select) to mix, move, reset or delete them; supersets_manage creates, renames, moves or removes supersets and makes all their sets active / inactive
(removing a superset never deletes cards); notes_organize pins, renames, moves a Notes-section note between
collections, makes it temporary (it goes to the Bin when the time is up) or keeps it, and copies it into the Library;
notes_bulk does the same as selecting several notes in the app: move them to a collection, pin / unpin, move them to
the Bin, or export them as one Markdown / text document. The user can also import Markdown, text, HTML or .zip files as
notes in the app (Notes → Import, or drop files onto Notes) and export notes there as Markdown, PDF or text.
How wide the text of notes and pages is, is one view setting per device (the ↔ button in the app); it can't be set from here.

Storage and sync: with cloud sync on, the user picks per device whether files (PDFs, images, notebook pages) are all
kept on the Mac, only those used in the last 30 days, or all in the cloud; notes, cards and every list are always
local. Tools that need a file fetch it from the cloud when it is not on the Mac. Cross-device sync (other devices may
sync) is switched on the Mac in Settings → Sync; study_overview shows the current state. Never change sync settings
yourself.
In the app the user can also select text and move it to the end of another heading's section; to reorganise a note
from here, rewrite it with notes_write_note.
Sections can be folded under their heading in the app; a folded section can be locked (padlock), which keeps it folded
every time the note / page opens ("kept folded" in study_overview). Renaming a heading drops its lock, so keep the
headings of locked sections when rewriting a note unless the user asks otherwise.
The app remembers where the user stopped reading each note, page, PDF and notebook (a highlighted "You left off here"
line when it opens again, ↓ as the first key after opening or ⌘K "Jump to where you left off" goes there); study_overview shows it as "left off …" (a page number or the
first words of the paragraph). Use it to answer "where was I?" or to quiz on what was read so far; it can't be set here.
Notebooks are handwritten in the app (pens, highlighter, shapes, lasso, segment eraser, laser pointer, tidy handwriting that also beautifies each letter); notes_read shows a notebook's
typed text boxes and what is on each page (strokes, highlighter, shapes), not the handwriting itself.
library_organize creates Library folder paths and renames, moves or copies a Library file (note, PDF, image, notebook)
or folder with everything inside (copies get a free name like "Notes copy"), like the file explorer on the Library page.
star / unstar mark a file or folder as a favourite (listed in the explorer's Favourites section; study_overview lists them).
notebook_export_pdf saves a handwritten notebook as a PDF file on this Mac (vector handwriting and paper, imported PDF
pages embedded, typed text selectable); in the app the same export (also as PNG / JPEG page images in a zip, or through
the share sheet on the iPad) is in the notebook's menu (three lines, in its row of buttons) → Export…, the Library's right-click menu and ⌘K.
Pinned notes have their own order (dragged in the app's sidebar Pinned section or on the Notes screen; shared by both,
shown as "pinned #n" in study_overview); notes_organize pin_position sets it. It never moves a note between collections.
In the app a collection opens from the Notes sidebar (one click) or its stack on the Notes screen; its notes show as big
previews, a grid or a list, and a knob beside "Notes" turns them into a box two rows high that scrolls.

PDFs: beside the text the user can highlight words, draw, cut figures out, and fill a workspace (a canvas next to the PDF)
with cards: excerpts that lead back to their page, own notes, pictures, voice notes, web links, documents; cards can be
stuck together in named groups, and links run between cards, passages and other PDFs read on the same workspace. notes_read
shows all of it as Markdown (use it to make flashcards from what the user found important); pdf_workspace also lists the
card ids, adds a note card (optionally in a group or linked to a card / page) and links two things. Add to a workspace only
when the user asks. Highlights, excerpts, pictures and recordings are made in the app. A comment on a PDF can sit on
several passages ("also p. 3"). Handwriting can't be read here. Squeezing (folding parts of a PDF away) is only a way of
looking at it and isn't stored. Cards can be copied, cut and pasted (also onto another PDF's workspace), and pictures, text
and web addresses pasted or dropped onto it. pdf_export saves a PDF together with its workspace on this Mac: as a PDF with
the cards beside each page (twice the paper, A4 becomes A3), on pages in between or at the end, with working jumps between
cards and passages; or as a MyStudy file (.mystudy), which the app imports again exactly as it was. In the app the same
window (+ on the workspace, the document's menu (three lines) → Export…, ⌘K) also makes a web page, images and Markdown.

Library pages open ready to edit (there is no separate read view); the "View" switch in the top bar turns on
Split, the page's Markdown beside a preview, which its × closes so only the Markdown stays.

Comments: notes, pages and PDFs can carry comments, shown in the app as blocks in the margin beside the words they are
on (the speech bubble in the top bar shows or hides them, in a split view for that window only: hidden ones stay as small comment icons that open on hover, as numbers beside their line, or not at all, Settings → Comments; done ones are hidden beside the text but stay in each
document's comment history with their times; a checkbox on each block chooses whether its words are always underlined
or only while pointing at it; Settings → Comments can ask before a comment is marked done). The user adds them by selecting
words (⇧⌘C). Use the comments tool to list, add (only when the user asks, e.g. "comment on the parts I got wrong"),
answer by editing, resolve or delete them (deleted ones are kept: list shows them, restore brings one back; the
history can list them too, Settings → Comments); notes_read lists a note's open comments at the end, study_overview counts
them. Comments are never part of the note's Markdown, so rewriting a note keeps them as long as their words stay.
Handwritten notebooks and picture files take comments on a spot instead of words: numbered pins, the same list beside the
page (the user picks the comment tool, ⇧⌘C, and clicks a spot; pins can be dragged). The comments tool lists them as
"[pin on page 3, 20% across, 40% down]" and adds one with page plus x / y in percent (you can't see handwriting or
pictures here, so only the page matters unless the user names a spot). Comments of a deleted notebook page stay listed as
"deleted page". notes_read shows a notebook's comments under their page.

Ask Claude (in the app): a small square Claude button top right of every flashcard and quiz question, in the top bar of
notes, pages and PDFs, and in the menu over selected words (⌘K "Ask Claude about this"). The user asks a question with
the card / document / selected words as context (a checkbox adds the card's lecture or the selection's whole document);
the answer can be saved with the bookmark, as it is or shortened by Claude. Saved questions show as small boxes around
the card or below the document's top bar; one asked about selected words of a note, page or PDF is saved as a comment
on those words instead, marked "Asked Claude" (the comments tool lists it as "Asked Claude: question — answer"). After an
answer the user can ask follow-up questions in the same conversation (also later, from a saved comment's or box's "Follow
up"); they are saved under the first question and listed as "Follow-up: question — answer" lines below it (Card Markdown:
"@followup" lines with their own "@answer" lines). Pictures in
notes and pages can be asked about too (right-click a picture, or click it for its small icon bar: copy, cut, Ask Claude,
delete); the picture goes to Claude as an image and a saved answer becomes a comment beside the picture. Comments on pictures
(made in the app from a picture's menu) are listed as "on [picture “Name”]"; the comments tool can't add new ones. They are part of the data: notes_read lists a document's saved questions at
the end, quiz_read and flashcards_export_set (include_questions: true) show a card's as "@ask" / "@answer" lines, and
importing Card Markdown with such lines saves them on the cards again. Don't invent saved questions; add them only when
the user asks (write them as @ask / @answer lines in Card Markdown).

Deleting: bin_move puts a note, file, folder / collection or set into the Bin (restorable in the app or with
bin_restore for 14 days; bin_list shows it). Only delete what the user asked to delete. quiz_delete does the
same with a quiz and its results: ask the user first and pass confirm: true only after they said yes. Emptying
the Bin is only possible in the app.

While the user types in the app, signs are corrected after a space (!= → ≠, <= → ≤, >= → ≥, ~= → ≈, +- → ±, -> → →, => → ⇒,
<-> → ↔, <- → ←; Esc takes one back, Settings → Notes switches it off); text written with these tools is stored as given.
Tab makes a sub-point in a list, stored indented under its item ("- one\n  - two", "1. one\n   1. two"); with a to-do box
focused, Tab goes to the next box and Enter ticks it. Buttons at the top right of a document can be dragged into a tinted
box with an arrow that folds them away (locked, or opening on hover); if the user misses a button, it is probably in there.
Notes Markdown: the app's Text editor saves typed signs that Markdown would read as syntax escaped ("\\$5", "\\*",
"1\\. not a list"), so they stay plain signs; write them the same way (an unescaped $…$ is math). A note without a typed
title is named after its first line of text ("todo: …" when that line is a to-do).
Notes Markdown also has picture galleries (a grid of pictures with a header and caption each):
"::: gallery m" (s / m / l = preview size), then one "![Header](picture url) Caption" per line, then ":::". A picture
whose preview cutout the user chose carries it as a link title, e.g. ![Leaf](file:b_x "crop:30,60,1.5") (focus at 30 % /
60 % of the picture, zoom 1.5), or "crop:free,l,t,w,h" for a frame past the picture's edges: keep it. "::: gallery m
scroll" is a gallery two rows high that scrolls inside. Pictures already in a note use "file:<id>" sources: keep them exactly as they
are when rewriting a note.
Notes and Library pages can hold videos: a line with nothing but ![Title](https://www.youtube.com/watch?v=ID&t=90s) or
![Title](https://vimeo.com/ID#t=90s) is a player (t = where it starts; only the link is saved). A link to a moment of
that video, [1:30](https://youtu.be/ID?t=90), is a timestamp: clicking it jumps in the player on the page. Write notes on a
video this way. ![Title](file:<id> "video/mp4 poster=file:<id>") is a short clip the user added in the app (up to 25 MB; you can't
add one, suggest YouTube "unlisted" for longer videos) and [0:05](file:<id>#t=5) a timestamp in it: keep both exactly as they are.
Notes, Library pages and flashcards draw \`\`\`mermaid fences as diagrams (flowchart, mindmap, sequenceDiagram, timeline, stateDiagram-v2,
classDiagram, pie …). Use one when a process or structure is clearer drawn; keep it small, put labels with special characters in
"quotes", and leave colours out (the app's theme sets them).
Notes in the app: a \`\`\`linegen fence (\`\`\`linegen todo / ul / ol) is a "quick line" (formerly "line generator"), an input line in the app
that appends what the user types to the list or text above it (a line inside the fence is text typed there and not
sent yet). Keep these fences where they are when you rewrite a
note; add one only when the user asks (e.g. "put a quick line under my shopping list"). study_overview lists the
notes the user put on a ⌘1 … ⌘0 shortcut ("fixed notes"); those are set in Settings → Shortcuts, not from here. It also
lists the notes on the ⌘N sidebar (numbered notes kept beside the app, switched with a click; a quick note joins it as
soon as it has text and leaves it when the user ticks it done); notes_organize with sidebar true / false adds a
Notes-section note there or takes it off (taking a quick note off keeps it as an ordinary note); sidebar_position sets its
number (the user can also drag the numbers into a new order).
The app's look is three separate settings: the design (layout: A · Rail, B · Bold:
one sidebar edge to edge that can collapse by itself, fat headlines, options for colour accents and moving metal, or C · Ribbed Glass: one sidebar that holds the pages and, below them, the files, notes, card sets or quizzes of the open page), the Home
page (Panels, Big number or Day line; each design has its own, every design can use all three) and the colour theme (dark: Moon Garden and its Night version, Eclipse, Prism, Midnight, Pine, Bordeaux, Dusk, Amethyst, Ember, Ember Slate, Iris, Ribbed Glass, Espresso; light: Daylight, Sol Studio, Studio Grey, Lilac, Sage; Minimal follows the device; Moon Garden has a low contrast switch, Pine a light green one). study_overview shows both; the user
changes them in Settings → Design or with ⌘K "Theme: …", not from here. The look and all interface state (folded
sidebars and collections, panels, views) are per device: sync carries only content and progress.
In the app, ⌘F finds (and ⇧⌘H replaces) text in the open note, page or PDF; to change words across many notes from
here, read and write the notes instead.

Links in notes and pages have a text of their own: [text](https://…) for the web, [[Title#Section|text]] for a page, note or
file in MyStudy ([[Slides.pdf#p12|text]] = page 12 of a PDF). Links made in the app read [[id:<item id>#section|text]] and keep
working when either side is renamed: leave the part before | exactly as it is, the text may be changed. In the app: ⇧⌘K, or
rest the mouse on a link to see the linked part of the document, open, change or remove it. A click opens the document in a split
window (Settings → Notes → Links to other documents: or in the same window). Links inside PDFs can be clicked as well.

A document can also be shown inside a note or page: ![[id:<item id>#section|Title]] alone on its line (a window to scroll in; #p12 starts a
PDF at page 12, a heading shows only that part), with |card at the end as a small card, or |520 for its height in px. ![[Title]] works
too. Keep such lines as they are; add one only when the user asks for it.

Uni tasks and review status: a document can be "to review" (it then shows in Up next). It can also be linked to a uni task of
MyCalendar, the user's calendar app: it is to review while the task is active there; "Reviewed" in the app checks the task off (with
several files on one task, once all are reviewed), and checking the task off in MyCalendar clears the status. Use uni_tasks to list the
open tasks, link documents (e.g. the slides and the note of a lecture to "Rework lecture 5") and set the status. When you import lecture material and an
open uni task clearly belongs to it, offer to link it. Mark something reviewed only when the user says so.

Pictures: place them in notes, PDF workspaces and notebooks with images_place, or write ![Header](/full/path.png) in the Markdown of
a note, card or quiz question; pictures on this Mac are copied into the app and get a "file:<id>" source.

Folders are paths: "Uni / Masters / Algebra" names nested folders everywhere a tool takes a Library folder (made as needed for documents).
Flashcard sets need no folder: they live on the Cards page (sort them there with supersets) and are linked to their document (source_note /
source:). The sets of a study project are in a superset with its name on the same path as its Library folder; a set imported with a
source_note of a project goes there by itself when no superset is named, so leave superset out for those. The Library doesn't show sets, so never make a folder for them; deleting a folder leaves its sets alone.

Bundles: bundle_export saves documents with the flashcard sets and quizzes linked to them as one .mystudy file, bundle_import brings one
in with its links; in the app: the share button of a document, or several files selected in the file explorer → "Export as a bundle…".

Study projects (Projects in the sidebar, New project; Import project there takes a .mystudy file with a project): one per course, thesis, language, book or talk, on a Library folder. Its kind (type) decides
the words (lectures, papers, units, chapters, sources), the texts on offer, the dates and what counts as done; projects without one are
courses. Dates come from MyCalendar, a calendar file or are typed in. For each part with documents the open Mac app has Claude write
what the project asks for (make); each text follows the project's own prompt (project_plan shows them, by their id). A lecture review
has slides as pictures, diagrams and highlights (yellow = key statement, green = goal of a section, pink = typical trap; the first line
explains them). Don't write those yourself while project_plan says they are waiting. What a part needs to be done is set per project or
part (read, review, cards, quiz, exercise). Over the whole project there is a comparison table, a topic map, practice exams against the
clock (old exams are their models), a project overview (sheet: a tree of goals, the questions to check and the
formulas at their ends, as the headings of one note; the app draws the tree beside it), a glossary, open questions, an outline, speaker notes and likely questions:
project_plan shows what is there, project_set write_over_all has the Mac app write one. When you change or write a project overview yourself, keep its form:
"## " goals in the words of a task, below them questions ending with "?" in the order one checks them, below those their answers ("Yes: …"), at the ends steps + final formula + link
to the page; first a section on what the subject is about, last one on what each lecture is for. Exercise sheets can have points, with the percent
needed to be allowed into the exam. Project templates (Templates on the Projects page) keep a setup without documents and dates; project_set template makes a new project from one. When the user wants files named or sorted: read only the beginning of each and more only
where that doesn't say what it is (notes_read for notes; the text of a PDF isn't read here, the app does that), rename with library_organize ("Lecture 4 Eigenvalues.pdf"), then match names and appointments and move
them with project_lecture; what belongs to no appointment stays unsorted. A document that only lands in a project's folder is "Not sorted" and nothing is written about it until the user sorts it in the app or you move it with project_lecture (only when asked to). The app does the same under Manage project → Names → AI names and Sort by name → AI sort.
A document of a lecture can be used as its script, or as the user's own review, summary or exercises in place of Claude's (project_lecture, "as"; in
the app it is dragged onto that section). Set it only when the user says what a document is. In the app, Projects has two tabs: cards with what is next in each, and Plan, a picture of today, the next seven
days and everything until the last exam over all projects (together or one line each; projects can be taken out of it). A project is a list with the picked lecture open beside it or a path. The plan only has what a lecture needs to be done (needs; a review that isn't needed is not planned, needed cards, quizzes and texts are planned before they exist, and the lecture stays open until they are there and done), exercises and tasks, and the due list is the plans of all projects together plus files marked for review. It spreads everything open until a day; what a day left open is asked about in the app on the next one (on top of it, or spread over the plan; project_set unfinished answers it for the user); its order and own timeline are set in the app (Plan). Lectures and sheets still to come until that day are in it from their day on, those that are over count with or without a file, and reading a lecture and solving a sheet get a day each while there are enough days. Appointments are moved, cancelled, deleted or thinned out to every second week in the app (Manage dates when they are imported, or Manage project).
project_plan shows the projects, today, the week and what is due; project_set makes, changes or finishes one; project_lecture adds or
moves documents (their cards, quizzes and texts come along), adds parts and themes, names a lecture's topic (each lecture
has a number and a topic; project_set naming says how they are shown), cancels one or moves it to another day, enters points, sets tasks, ticks a part or asks for
one text again. bundle_export with a project saves all of it as one file, or
as a zip with normal files (format "zip"); leave_out and its switches choose what goes along.
Exam plan (Home, New → Exam plan): an exam has a day (taken from MyCalendar, or typed), the Library folders it covers and
days off; the app works out a portion for every day (due and new cards, the quiz of the weakest read lecture, the next
lecture to read) and spreads what was missed. exam_plan reads it, exam_set makes or changes one. Documents with the same
lecture number in a folder ("Lecture 4.pdf", "VL 4 notes") are one lecture with a page of its own (⌘K "Lecture page"):
the "lecture" tool shows its documents, cards, quizzes, summary and exercises, and marks it as read when the user says so.
Good titles keep this working: put the lecture number in the title of new notes, and give cards and quizzes their source.
Earlier versions: MyStudy keeps how a note read before (about every 10 minutes while it is edited, and before every change
made with these tools or arriving from another device). notes_versions lists them, notes_version_read shows one,
notes_version_restore puts it back (keeping the present text as a version). If a change of yours was wrong, or the user
wants an older text back, use these; restore only when the user asks. In the app: note or document menu → Earlier versions.

If a tool says the data file is damaged or gone, change nothing: tell the user to open MyStudy and restore a copy there.
Backups: backups_list shows the backups on this Mac and connected drives, and the automatic copies MyStudy makes before
the first change of a day (14 days). Restoring replaces all data, so it is never
done from here: point the user to Settings → Backups and Bin → Restore… (or ⌘K "Restore from a backup"), which saves
the current data as a backup first.`;

const server = new McpServer({ name: 'my-study', version: '0.3.0' }, { instructions: INSTRUCTIONS });
/** what went wrong beside the result */
const left = (p: string[]) => (p.length ? `\nNote: ${p.join('; ')}` : '');
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

/** create or replace a note by title; returns the item */
function upsertNote(d: Dataset, title: string, markdown: string, folderId: string | null, pages = false): { d: Dataset; item: Item } {
  const now = Date.now();
  // with a folder given, a note of the same name in another folder is a different one ("Lecture 1" of two courses)
  const existing = d.items.find(
    (i) => i.kind === 'note' && (i.space === 'pages') === pages && i.title.toLowerCase() === title.trim().toLowerCase() && (!folderId || !i.folderId || i.folderId === folderId),
  );
  if (existing) {
    const item = { ...existing, content: markdown, updatedAt: now, folderId: existing.folderId ?? folderId };
    return { d: { ...d, items: d.items.map((i) => (i.id === item.id ? item : i)) }, item };
  }
  const item: Item = { id: uid('n'), kind: 'note', title: title.trim(), folderId, content: markdown, createdAt: now, updatedAt: now };
  return { d: { ...d, items: [...d.items, item] }, item };
}

const findItem = (d: Dataset, ref: string) =>
  d.items.find((i) => i.id === ref) ?? d.items.find((i) => i.title.toLowerCase() === ref.trim().toLowerCase());
const findDeck = (d: Dataset, ref: string) =>
  d.decks.find((x) => x.id === ref) ?? d.decks.find((x) => x.title.toLowerCase() === ref.trim().toLowerCase());

server.registerTool(
  'study_overview',
  { description: 'List what is in MyStudy: Library folders, notes and PDFs (with ids and section headings), Pages, flashcard supersets and sets (card counts, due today, active / inactive), quizzes (documents, last score) the notes on a ⌘1 … ⌘0 shortcut, the notes on the ⌘N sidebar and the minutes studied with the focus timer.', inputSchema: {} },
  async () => {
    const d = readData();
    const folder = (id: string | null) => d.folders.find((f) => f.id === id)?.name ?? '—';
    const lib = d.folders.filter((f) => f.space !== 'pages');
    const fpath = (id: string | null) =>
      folderPath(d, id)
        .map((f) => f.name)
        .join(' / ') || '—';
    const lines = ['# MyStudy', '', '## Library folders', ...lib.map((f) => `- ${fpath(f.id)} (${f.id})`), '', '## Library notes & files'];
    for (const i of d.items.filter((x) => x.space !== 'pages' && !x.draft)) {
      const hs = i.kind === 'note' && i.content ? headingsOf(i.content).map((h) => h.text) : [];
      const kept = (i.foldLocks ?? []).map((k) => k.replace(/^H\d:/, '').replace(/:\d+$/, ''));
      const cm = (i.comments ?? []).filter((c) => !c.resolved).length;
      lines.push(`- [${i.kind}] ${i.title} (${i.id})${i.kind === 'notebook' ? ` · ${i.sheets?.length ?? 0} pages` : ''} · folder ${fpath(i.folderId)}${i.kind === 'pdf' && pdfCounts(i) ? ` · ${pdfCounts(i)}` : ''}${i.darkPages ? ' · shown with dark pages' : ''}${cm ? ` · ${cm} open comment${cm > 1 ? 's' : ''}` : ''}${hs.length ? ` · sections: ${hs.slice(0, 30).join(' | ')}` : ''}${kept.length ? ` · kept folded: ${kept.join(' | ')}` : ''}${reviewNote(i)}${leftOffNote(i)}`);
    }
    const starred = [...lib.filter((f) => f.starred).map((f) => `${fpath(f.id)} (folder, ${f.id})`), ...d.items.filter((i) => i.space !== 'pages' && i.starred).map((i) => `${i.title} (${i.id})`)];
    if (starred.length) lines.push('', '## Library favourites (starred)', ...starred.map((x) => `- ${x}`));
    lines.push('', '## Notes collections (the Notes section)', ...d.folders.filter((f) => f.space === 'pages').map((f) => `- ${f.name} (${f.id})`));
    const pages = d.items.filter((x) => x.space === 'pages' && !x.draft);
    const pinRank = new Map(sortPinned(pages).map((x, k) => [x.id, k + 1]));
    if (pages.length) lines.push('', '## Notes section (quick notes; several at once: notes_bulk)', ...pages.map((i) => `- ${i.title} (${i.id}) · collection ${folder(i.folderId)}${i.pinned ? ` · pinned #${pinRank.get(i.id)}` : ''}${i.expiresAt ? ' · temporary' : ''}${leftOffNote(i)}${i.comments?.some((c) => !c.resolved) ? ` · ${i.comments.filter((c) => !c.resolved).length} open comment(s)` : ''}`));
    lines.push('', `Open uni tasks in MyCalendar: ${d.uniTasks?.length ?? 0} (uni_tasks lists them and links documents to them).`);
    const opts = (o: string) => {
      const t = optionsSummary(d, o);
      return t ? ` · own review options: ${t}` : '';
    };
    lines.push('', '## Flashcard supersets', ...(d.deckGroups.length ? d.deckGroups.map((g) => `- ${pathLabel(d, g.id).replace(/ › /g, ' / ')} (${g.id})${opts(`g:${g.id}`)}`) : ['(none)']));
    lines.push('', '## Flashcard sets');
    for (const k of d.decks) {
      const cs = d.cards.filter((c) => c.deckId === k.id);
      const withAudio = cs.filter((c) => soundsIn(c.front).length || soundsIn(c.back).length || soundsIn(c.explanation).length).length;
      const pictures = cs.filter((c) => c.hide).length;
      lines.push(
        `- ${k.title} (${k.id}) · ${cs.length} cards${withAudio ? ` (${withAudio} with audio)` : ''}${pictures ? ` (${pictures} picture cards)` : ''} · ${queueFor(d, k.id).length} due today${cs.some((c) => c.off) ? ` · ${cs.filter((c) => c.off).length} out of rotation (${cs.filter((c) => c.off).map((c) => c.id).join(', ')})` : ''}` +
          `${k.groupId ? ` · superset ${pathLabel(d, k.groupId).replace(/ › /g, ' / ')}` : ''}${k.inactive ? ' · inactive' : ''} · folder ${folder(k.folderId)}${opts(k.id)}`,
      );
    }
    const rootOpts = optionsSummary(d, 'root');
    lines.push(`Review options for all sets: general limit ${d.settings.newPerDay < 0 ? 'no limit on new cards' : `${d.settings.newPerDay} new cards per day`} for every set without its own${rootOpts ? ` · ${rootOpts}` : ''} (flashcards_review_options shows and changes them per set / superset). Card audio plays ${d.settings.ui['cards.audio'] === 'manual' ? 'only with the play button' : 'automatically when a side is shown'} (Settings → Flashcards → Audio, per device).`);
    if (d.projectTypes?.length) lines.push('', `Project templates: ${d.projectTypes.map((x) => `${x.name} (${x.setup.type ?? 'course'})`).join(', ')}`);
    if (d.projects?.length) lines.push('', '## Study projects (project_plan shows lectures and the plan)', ...d.projects.map((p) => `- ${p.title} (${p.id}) · ${TYPES.find((t) => t.id === p.type)?.name ?? 'Course'} · folder ${folder(p.folderId)} · ${p.sessions.length} parts${p.finished ? ' · finished' : ''}${p.catchUp ? ` · catching up until ${p.catchUp.until}` : ''}${p.paused ? ' · paused' : ''}`));
    if (d.exams?.length) lines.push('', '## Exams (exam_plan shows the plan)', ...d.exams.map((x) => `- ${x.title} (${x.id}) · ${x.date}`));
    if (d.wishes?.length) lines.push('', '## Waiting for Claude in the open Mac app (asked on the iPad / iPhone, or by a study project)', ...d.wishes.map((w) => `- ${w.quiz ? `quiz "${w.quiz.title}"` : w.write ? `"${w.write.title}"` : w.cards ? `cards "${w.cards.title}"` : w.library ? `question about the library "${w.library.question}"` : `question "${w.ask?.question ?? ''}"`}${w.error ? ` · failed: ${w.error}` : ''}`));
    const sy = syncStatus();
    lines.push(
      '',
      '## Cloud sync',
      sy.enabled
        ? `On (${sy.host}) · files on this Mac: ${{ local: 'all', recent: 'used in the last 30 days', cloud: 'only in the cloud' }[sy.storage]}${sy.storage === 'cloud' ? '' : ` (${sy.download} download)`} · ${sy.files.local} of ${sy.files.total} files here · other devices ${sy.crossDevice ? 'allowed' : 'not allowed'}${sy.lastError ? ` · problem: ${sy.lastError}` : ''}`
        : 'Off (everything only on this Mac)',
    );
    const habits = habitLinks(d.settings);
    if (habits.length) lines.push('', `MyCalendar habits ticked by MyStudy (Settings → MyCalendar): ${habits.map((h) => `${h.habitId} when ${ruleText(d, h)}`).join('; ')}.`);
    if (d.settings.calendarLink === false) lines.push('', 'The link to MyCalendar is turned off in Settings → MyCalendar.');
    if (d.focus?.length) lines.push('', '## Focus time (focus timer in the app; read-only)', focusText(focusStats(d)));
    lines.push('', '## Quizzes');
    if (!d.quizSets.length) lines.push('(none)');
    for (const z of d.quizSets) {
      const last = lastAttempt(d, z.id);
      const docs = z.sourceItemIds.map((id) => d.items.find((i) => i.id === id)?.title).filter(Boolean);
      lines.push(
        `- ${z.title} (${z.id}) · ${z.questions.length} questions · filed under ${fpath(z.folderId)}` +
          `${docs.length ? ` · from ${docs.join(', ')}` : ''}${last ? ` · last score ${last.correct}/${last.total}` : ' · not taken yet'}`,
      );
    }
    // ⌘1 … ⌘0 that open a fixed note (Settings → Shortcuts, "note:<id>" in ui['cmd.favorites'])
    let favs: string[] = [];
    try {
      favs = JSON.parse(d.settings.ui?.['cmd.favorites'] || '[]');
    } catch {
      /* none */
    }
    const fixed = (Array.isArray(favs) ? favs : []).flatMap((f, n) => {
      const it = typeof f === 'string' && f.startsWith('note:') ? d.items.find((i) => i.id === f.slice(5)) : undefined;
      return it ? [`- ⌘${(n + 1) % 10} opens “${it.title}” (${it.id})`] : [];
    });
    if (fixed.length) lines.push('', '## Notes on a shortcut', ...fixed);
    const side = sidebarIds(d).flatMap((id, n) => {
      const it = d.items.find((i) => i.id === id);
      return it ? [`- ${n + 1}. “${it.title}” (${it.id})${it.draft ? ' (quick note being written, not kept yet)' : ''}`] : [];
    });
    if (side.length) lines.push('', '## Notes on the ⌘N sidebar', ...side);
    const nb = d.settings.notebook;
    lines.push('', `Notebook paper for new pages: ${paperLabel(defaultPaper(d), nb?.papers)}${nb?.papers?.length ? ` · custom papers: ${nb.papers.map((p) => p.name).join(', ')}` : ''}`);
    // look: design (layout) and colour theme are separate settings (Settings → Design, src/lib/themes.ts)
    const look = settingsFrom(d.settings, d.settings);
    lines.push(`Look: design ${look.design === 'ribbed' ? 'C · Ribbed Glass' : look.design === 'bold' ? 'B · Bold' : 'A · Rail'} · Home ${activeProfile(look.ui)?.name ?? HOMES.find((h) => h.id === homeStyle(look, d.projects))!.name}${profilesOf(look.ui).length ? ` (own start screens made of widgets: ${profilesOf(look.ui).map((p) => `“${p.name}”`).join(', ')}; arranged on Home with Customize, not from here)` : ''} · colour theme ${themeOf(look).name}${softOn(themeOf(look).id, look.ui) ? ` (${SOFT[themeOf(look).id].label})` : ''} (the user changes these in Settings → Design)`);
    // Settings → App logo (src/lib/logos.ts ids; none = 'mu-calm', the default; 'classic' = the old book tile)
    lines.push(`App logo: ${d.settings.ui?.['app.logo'] || 'mu-calm'} (changed in Settings → App logo, not from here)`);
    lines.push('', 'Notes have earlier versions kept on this Mac (notes_versions, notes_version_read, notes_version_restore).');
    if (d.bin.length) lines.push('', `Bin: ${d.bin.length} deleted things (restorable for 14 days; bin_list shows them).`);
    return text(lines.join('\n'));
  },
);

server.registerTool(
  'flashcards_format_guide',
  { description: 'The MyStudy Card Markdown format (card types Q / MC / GAP / TF, ==highlights==, {{gaps}}, math, @source links to note sections, superset in the front matter), the language rule and the CSV alternative. Read this before writing flashcards or quiz questions.', inputSchema: {} },
  async () => text(`${CARD_FORMAT_GUIDE}\n## What the user wants (a study project can have its own description: project_plan)\nFlashcards:\n${DEFAULT_CARDS_PROMPT}\n\nQuizzes:\n${DEFAULT_QUIZ_PROMPT}\n`),
);

server.registerTool(
  'flashcards_import_set',
  {
    description:
      'Create a new flashcard set in MyStudy (or add cards to an existing one) from Card Markdown or CSV. Optionally import the lecture notes the cards belong to in the same call: the note is created first, so "@source [[#Section]]" links on the cards jump to that section in the app. Returns what was imported and any format problems.',
    inputSchema: {
      cards: z.string().optional().describe('The cards in MyStudy Card Markdown (see flashcards_format_guide) or CSV (not needed with anki_file)'),
      format: z.enum(['markdown', 'csv']).optional().describe('Default: markdown'),
      anki_file: z.string().optional().describe('Path of an Anki package (.apkg / .colpkg, any Anki version) on this Mac to import instead of "cards"; pictures and sounds come along'),
      anki_layout: z
        .record(z.string(), z.object({ front: z.array(z.string()), back: z.array(z.string()), type: z.enum(['auto', 'basic', 'gap']).optional() }))
        .optional()
        .describe('Per note type name: which fields go on the front and back (default: what the Anki card template shows). See them first with anki_preview: true'),
      anki_preview: z.boolean().optional().describe('With anki_file: only list the note types, their fields, the layout that would be used and a few sample cards; nothing is imported'),
      restore_audio: z
        .boolean()
        .optional()
        .describe('With anki_file: import nothing, but give the sounds in this package back to cards imported from it before MyStudy kept audio (matched by their text; only cards without any audio change)'),
      title: z.string().optional().describe('Set title (overrides "deck:" in the front matter)'),
      folder: z.string().optional().describe('Library folder for the lecture note imported with "lecture": a path like "Uni / Masters / Algebra" (created if missing). Leave it out for cards alone: a set is filed beside its source document and never needs a folder of its own; a folder that does not exist is not created for it'),
      lecture: z
        .object({ title: z.string(), markdown: z.string().describe('The lecture note in Markdown; use ## headings for the sections the cards link to') })
        .optional()
        .describe('Lecture notes to import together with the set; becomes the default source for [[#Section]] links'),
      source_note: z.string().optional().describe('Title or id of an existing note to use as default source instead'),
      into_set: z.string().optional().describe('Title or id of an existing set to add the cards to'),
      superset: z.string().optional().describe('Superset path for a new set, e.g. "Uni / Semester 3 / Algorithms" or "Languages / Spanish" (created if missing; overrides "superset:" in the front matter)'),
      inactive: z.boolean().optional().describe('Create the set as inactive (not part of "Review all")'),
    },
  },
  async (a) => {
    let parsed: ParseResult;
    const picProblems: string[] = [];
    if (a.anki_file) {
      const path = a.anki_file.trim().replace(/^~(?=$|\/)/, homedir());
      if (!existsSync(path)) return text(`No file at ${path}.`);
      const pkg = await readAnkiPackage(new Uint8Array(readFileSync(path)), await readDeps());
      if (!pkg.notes.length) return text(pkg.error ?? 'The package has no notes.');
      const layouts = Object.fromEntries(Object.entries(a.anki_layout ?? {}).map(([k, v]) => [k, { type: v.type ?? 'auto', front: v.front, back: v.back }]));
      if (a.restore_audio) {
        const plan = planSoundRestore(ankiSounds(pkg, layouts), readData().cards);
        if (!plan.length) return text('No card without audio matched a note with audio in this package.');
        mkdirSync(FILES_DIR, { recursive: true });
        const stored = new Map<string, string>();
        for (const name of new Set(plan.flatMap((p) => [...p.front, ...p.back]))) {
          const bytes = pkg.media.get(name);
          if (!bytes) continue;
          const id = uid('b');
          writeFileSync(join(FILES_DIR, id), bytes);
          const ext = name.split('.').pop()?.toLowerCase() ?? '';
          stored.set(name, /^[a-z0-9]{1,5}$/.test(ext) ? `file:${id}.${ext}` : `file:${id}`);
        }
        const byId = new Map(plan.map((p) => [p.cardId, p]));
        update((d) => ({ ...d, cards: d.cards.map((c) => (byId.has(c.id) ? withSounds(c, byId.get(c.id)!.front, byId.get(c.id)!.back, (n) => stored.get(n)) : c)) }));
        return text(`Audio added to ${plan.length} card${plan.length === 1 ? '' : 's'}.`);
      }
      if (a.anki_preview) {
        const lines = pkg.models
          .map((m) => ({ m, n: pkg.notes.filter((x) => x.modelId === m.id).length }))
          .filter((x) => x.n)
          .map(({ m, n }) => {
            const l = layoutFor(m, layouts);
            return `- note type "${m.name}"${m.cloze ? ' (cloze)' : ''}: ${n} notes; fields ${m.fields.map((f) => `"${f}"`).join(', ')}; layout front [${l.front.join(', ')}] back [${l.back.join(', ')}] as ${l.type}`;
          });
        const sample = ankiToParsed(pkg, layouts).cards.slice(0, 3);
        return text(
          `Anki package "${pkg.deck ?? path}": ${pkg.notes.length} notes, ${pkg.media.size} media files.\n${lines.join('\n')}\n\nSample cards:\n` +
            sample.map((c) => `## ${c.type === 'gap' ? 'GAP' : 'Q'}\n${c.front}\n---\n${c.back ?? c.explanation ?? ''}`).join('\n\n'),
        );
      }
      // store the pictures the cards use, like the app does
      const stored = new Map<string, string>();
      mkdirSync(FILES_DIR, { recursive: true });
      for (const name of usedMedia(pkg, layouts)) {
        const id = uid('b');
        writeFileSync(join(FILES_DIR, id), pkg.media.get(name)!);
        stored.set(name, `file:${id}`);
      }
      parsed = ankiToParsed(pkg, layouts, (n) => stored.get(n));
      if (!parsed.meta.deck) parsed.meta.deck = path.split('/').pop()!.replace(/\.(apkg|colpkg)$/i, '');
    } else if (a.cards) {
      const pics = await storePictures(a.cards);
      picProblems.push(...pics.problems);
      parsed = a.format === 'csv' ? parseCardCsv(pics.md) : parseCardMarkdown(pics.md);
    }
    else return text('Pass the cards (Card Markdown or CSV) or an anki_file.');
    if (!parsed.cards.length) return text(`Nothing imported. Problems:\n${parsed.errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}`);
    let summary = '';
    const lecture = a.lecture ? await storePictures(a.lecture.markdown) : undefined;
    if (lecture) picProblems.push(...lecture.problems);
    update((d0) => {
      // only a lecture note may need a new folder, a set never does
      const place = a.folder ?? parsed.meta.folder;
      let { d, id: folderId } = a.lecture ? importFolder(d0, place) : { d: d0, id: null as string | null };
      let groupId: string | null = null;
      if (a.superset?.trim()) {
        const g = ensureGroupPath(d, a.superset);
        d = g.d;
        groupId = g.id;
      }
      let sourceItemId: string | undefined;
      if (a.lecture) {
        const r = upsertNote(d, a.lecture.title, lecture!.md, folderId);
        d = r.d;
        sourceItemId = r.item.id;
      } else if (a.source_note) sourceItemId = findItem(d, a.source_note)?.id;
      folderId = setFolder(d, place, sourceItemId) ?? folderId;
      const into = a.into_set ? findDeck(d, a.into_set) : undefined;
      if (!into && !groupId && !parsed.meta.superset) {
        // about a document of a study project: with the project's other sets
        const g = cardsPlaceOf(d, sourceItemId ?? (parsed.meta.source ? findItem(d, parsed.meta.source)?.id : undefined));
        d = g.d;
        groupId = g.id;
      }
      const res = importParsed(d, parsed, { title: a.title, folderId, sourceItemId, intoDeckId: into?.id, origin: 'Claude connector', groupId });
      if (a.inactive && !into) res.deck.inactive = true;
      const linked = res.cards.filter((c) => c.source?.anchor || c.source?.page).length;
      const unresolved = res.cards.filter((c) => c.source?.anchor && c.source.itemId && !headingsOf(d.items.find((i) => i.id === c.source!.itemId)?.content ?? '').some((h) => h.slug === c.source!.anchor)).length;
      summary =
        `${into ? 'Added' : 'Created'} "${res.deck.title}" with ${res.cards.length} cards` +
        ` (${['basic', 'mc', 'gap', 'tf'].map((t) => `${res.cards.filter((c) => c.type === t).length} ${t}`).join(', ')}).` +
        (a.lecture ? ` Lecture note "${a.lecture.title}" imported.` : '') +
        (res.deck.groupId ? ` Superset: ${pathLabel({ ...d, deckGroups: res.deckGroups }, res.deck.groupId).replace(/ › /g, ' / ')}.` : '') +
        (linked ? ` ${linked} cards link to a note section${unresolved ? ` (${unresolved} section names did not match a heading)` : ''}.` : '');
      return {
        ...d,
        deckGroups: res.deckGroups,
        decks: into ? d.decks.map((x) => (x.id === res.deck.id ? res.deck : x)) : [...d.decks, res.deck],
        cards: [...d.cards, ...res.cards],
      };
    });
    const warn = parsed.errors.length ? `\nSkipped / problems:\n${parsed.errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}` : '';
    return text(summary + ' It shows up in the app within a few seconds.' + left(picProblems) + warn);
  },
);

server.registerTool(
  'notes_import_markdown',
  {
    description: 'Create (or replace, by title) a note in MyStudy from Markdown — e.g. lecture notes. Pictures on this Mac can be written as ![Header](/full/path.png); they are stored in the app. Use ## headings for sections; flashcards can link to them with @source [[Title#Heading]].',
    inputSchema: {
      title: z.string(),
      markdown: z.string(),
      folder: z.string().optional().describe('Library folder: a path like "Uni / Masters / Algebra" (created if missing) or the name of an existing folder; ignored for Pages'),
      space: z.enum(['library', 'pages']).optional().describe('library (default) = course material; pages = a quick note in the Pages section'),
      made: z
        .object({ kind: z.enum(['summary', 'exercises', 'review']), from: z.array(z.string()).min(1).describe('Titles or ids of the documents it was written from') })
        .optional()
        .describe('Set when the note is a summary or exercises you wrote from documents. For exercises put each solution under a "### Solution" heading: those start folded.'),
    },
  },
  async (a) => {
    let msg = '';
    const pics = await storePictures(a.markdown);
    update((d0) => {
      const pagesSpace = a.space === 'pages';
      const { d, id } = pagesSpace ? { d: d0, id: null } : importFolder(d0, a.folder);
      const r = upsertNote(d, a.title, pics.md, id, pagesSpace);
      if (pagesSpace) r.d.items = r.d.items.map((i) => (i.id === r.item.id ? { ...i, space: 'pages' as const } : i));
      if (a.made) r.d.items = r.d.items.map((i) => (i.id === r.item.id ? { ...i, ...madeFields(r.d, a.made!, pics.md) } : i));
      msg = `Note "${r.item.title}" saved (${r.item.id})${r.item.space === 'pages' ? '' : ` in ${folderPath(r.d, r.item.folderId).map((f) => f.name).join(' / ') || 'the Library top level'}`} with ${headingsOf(a.markdown).length} sections${pics.stored ? ` and ${pics.stored} stored pictures` : ''}.${left(pics.problems)}`;
      return r.d;
    });
    return text(msg);
  },
);

/** Item.made, and the solutions of exercises folded */
function madeFields(d: Dataset, m: { kind: MadeKind; from: string[] }, md: string): Partial<Item> {
  const from = m.from.map((s) => findItem(d, s)?.id).filter((x): x is string => !!x);
  const seen = new Map<string, number>();
  const locks = headingsOf(md)
    .filter((h) => h.level === 3)
    .map((h) => {
      const n = seen.get(h.text) ?? 0;
      seen.set(h.text, n + 1);
      return `H3:${h.text.trim()}:${n}`;
    });
  return { made: { kind: m.kind, from, at: Date.now() }, ...(m.kind === 'exercises' && locks.length ? { foldLocks: locks } : {}) };
}

/** which documents link to it (lib/backlinks.ts), listed last */
const linkedFrom = (d: Dataset, id: string) => {
  const list = backlinksOf(d, id);
  return list.length ? `\n\n---\nLinked from:\n${list.map((b) => `- ${b.title} (${b.itemId})`).join('\n')}` : '';
};

/** a document's saved "Ask Claude" questions, listed at the end of notes_read */
const savedAsks = (i: Item) => (i.asks?.length ? `\n\n---\nQuestions the user asked Claude about it and saved:\n${i.asks.map((n) => `- ${askLine(n)}`).join('\n')}` : '');

server.registerTool(
  'notes_read',
  { description: 'Read a note from MyStudy (Markdown) by title or id — to write flashcards about it. For a PDF it returns the highlights, comments and the workspace beside it (excerpts, notes, groups, links); for a handwritten notebook its typed text boxes and which PDF pages / images it holds. Ends with "Linked from": the documents that link to it (title and id).', inputSchema: { note: z.string() } },
  async (a) => {
    const d = readData();
    const i = findItem(d, a.note);
    if (!i) return text(`No note called "${a.note}". Use study_overview to see the titles.`);
    const linked = linkedFrom(d, i.id);
    if (i.kind === 'pdf') {
      const own = pdfRead(d, i);
      if (own) return text(`# ${i.title}: what the user marked and wrote\n\n${own}${savedAsks(i)}${linked}`);
    }
    if (i.kind === 'notebook') {
      const pages = (i.sheets ?? []).map((s, n) => {
        const shapes = s.ink.filter((k) => k.shape);
        const marks = s.ink.filter((k) => k.tool === 'marker').length;
        const written = s.ink.length - shapes.length - marks;
        const bits = [s.bg ? (s.bg.kind === 'pdf' ? `PDF page ${s.bg.page}` : 'an image as paper') : `${s.template} paper`, `${written} handwritten strokes`];
        if (marks) bits.push(`${marks} highlighter strokes`);
        if (shapes.length) {
          const kinds = new Map<string, number>();
          for (const k of shapes) kinds.set(k.shape!, (kinds.get(k.shape!) ?? 0) + 1);
          bits.push(`shapes: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ')}`);
        }
        if (s.images?.length) bits.push(`${s.images.length} image(s)`);
        const pinned = (i.comments ?? []).filter((c) => !c.resolved && c.sheet === s.id);
        const typed = (s.texts ?? []).map((t) => t.text.trim()).filter(Boolean);
        const notes = pinned.map((c) => `- comment (${c.id}) ${onWhat(c, i)}: ${commentBody(c)}`);
        return `## Page ${n + 1} (${bits.join(', ')})${typed.length ? `\n${typed.join('\n')}` : ''}${notes.length ? `\n${notes.join('\n')}` : ''}`;
      });
      const lost = (i.comments ?? []).filter((c) => !c.resolved && !i.sheets?.some((s) => s.id === c.sheet)).map((c) => `- comment (${c.id}) ${onWhat(c, i)}: ${commentBody(c)}`);
      return text(`# ${i.title} (notebook — handwriting can't be read here, only typed text)\n\n${[...pages, ...(lost.length ? [`## Comments on deleted pages\n${lost.join('\n')}`] : [])].join('\n\n')}${linked}`);
    }
    if (i.kind === 'image' && i.comments?.some((c) => !c.resolved))
      return text(`# ${i.title} (picture — it can't be seen here)\n\n## Comments on it\n${i.comments.filter((c) => !c.resolved).map((c) => `- (${c.id}) ${onWhat(c, i)}: ${commentBody(c)}`).join('\n')}${linked}`);
    if (i.kind === 'pdf' && i.asks?.length) return text(`# ${i.title} (PDF)${savedAsks(i)}${linked}`);
    if (i.kind !== 'note') return text(`"${i.title}" is a ${i.kind}; only notes can be read here.${linked}`);
    const open = (i.comments ?? []).filter((c) => !c.resolved);
    const cm = open.length ? `\n\n---\nComments beside the text (comments tool to change them):\n${open.map((c) => `- (${c.id}) on ${onWhat(c)}: ${c.text}`).join('\n')}` : '';
    return text(`# ${i.title}\n\n${i.content ?? ''}${cm}${savedAsks(i)}${linked}`);
  },
);

server.registerTool(
  'notes_write_note',
  {
    description:
      'Write a note into the Notes section of MyStudy (quick notes, separate from the Library), optionally into a collection (created with a colour if missing). Markdown: headings, lists, - [ ] to-dos, ==highlights==, $math$, code blocks, [[links]] to other notes; a literal dollar sign, asterisk or backslash is escaped (\\$5, \\*, \\\\), as the app saves typed text. Replaces a Notes note with the same title.',
    inputSchema: { title: z.string(), markdown: z.string(), collection: z.string().optional().describe('Collection name in Notes'), pinned: z.boolean().optional() },
  },
  async (a) => {
    let msg = '';
    const pics = await storePictures(a.markdown);
    update((d0) => {
      let d = d0;
      let cid: string | null = null;
      if (a.collection?.trim()) {
        const c = d.folders.find((f) => f.space === 'pages' && f.name.toLowerCase() === a.collection!.trim().toLowerCase());
        if (c) cid = c.id;
        else {
          const nc = { id: uid('f'), name: a.collection.trim(), parentId: null, color: DECK_COLORS[d.folders.length % DECK_COLORS.length], createdAt: Date.now(), space: 'pages' as const };
          d = { ...d, folders: [...d.folders, nc] };
          cid = nc.id;
        }
      }
      const now = Date.now();
      const old = d.items.find((i) => i.space === 'pages' && i.title.toLowerCase() === a.title.trim().toLowerCase());
      const item: Item = old
        ? { ...old, content: pics.md, folderId: cid ?? old.folderId, pinned: a.pinned ?? old.pinned, updatedAt: now }
        : { id: uid('n'), kind: 'note', space: 'pages', title: a.title.trim(), folderId: cid, content: pics.md, pinned: a.pinned || undefined, createdAt: now, updatedAt: now };
      msg = `Note "${item.title}" ${old ? 'updated' : 'added'} in Notes${a.collection ? ` (collection ${a.collection.trim()})` : ''}.${left(pics.problems)}`;
      return { ...d, items: old ? d.items.map((i) => (i.id === item.id ? item : i)) : [...d.items, item] };
    });
    return text(msg);
  },
);

server.registerTool(
  'backups_list',
  {
    description:
      'List the MyStudy backups on this Mac (default folder ~/Documents/MyStudy Backups, "MyStudy Backups" on connected drives, plus any folder you pass) and the automatic daily copies: date, place and what each holds. Read-only; the user restores one in the app (Settings → Backups and Bin → Restore…).',
    inputSchema: { folder: z.string().optional().describe('Another folder to look in') },
  },
  async (a) => {
    const list = listBackups(a.folder ? [a.folder] : []);
    if (!list.length) return text('No backups found. The user makes one with Settings → Backups and Bin → Back up… (or ⌘K "Back up now").');
    return text(
      list.map((b) => `- ${new Date(b.at).toISOString().slice(0, 16).replace('T', ' ')} · ${b.where} · ${b.pages} pages, ${b.sets} sets, ${b.cards} cards, ${b.files} files · ${b.path}`).join('\n'),
    );
  },
);

/** one set as an Anki package, with its pictures */
async function ankiPackage(d: Dataset, k: Deck): Promise<Uint8Array> {
  const name = [...(pathLabel(d, k.groupId) ? pathLabel(d, k.groupId).split(' › ') : []), k.title].map((x) => x.replace(/::/g, ':')).join('::');
  const read = async (id: string) => {
    if (!(await fetchCloudFile(id)) && !existsSync(join(FILES_DIR, id))) return null;
    const data = new Uint8Array(readFileSync(join(FILES_DIR, id)));
    const ext = data[0] === 0x89 ? 'png' : data[0] === 0xff ? 'jpg' : data[0] === 0x47 ? 'gif' : data[0] === 0x52 ? 'webp' : 'png';
    return { data, ext };
  };
  return writeAnkiPackage([{ name, cards: d.cards.filter((c) => c.deckId === k.id) }], await writeDeps(read));
}

server.registerTool(
  'flashcards_export_set',
  {
    description:
      'Get a flashcard set as Card Markdown (to review, improve or extend it, then re-import with flashcards_import_set), or save it as an Anki package (.apkg) on this Mac (format "apkg": supersets become Anki sub-decks, pictures and sounds go along, gap cards become cloze notes, multiple choice / true-false become question-answer notes).',
    inputSchema: {
      set: z.string().describe('Title or id'),
      include_questions: z.boolean().optional().describe('Also write the questions the user asked Claude about each card and saved (@ask / @answer lines)'),
      format: z.enum(['markdown', 'apkg']).optional().describe('Default: markdown (returned as text); apkg writes a file'),
      to: z.string().optional().describe('apkg: folder to write into (default ~/Downloads); "~" works'),
    },
  },
  async (a) => {
    const d = readData();
    const k = findDeck(d, a.set);
    if (!k) return text(`No set called "${a.set}".`);
    if (a.format === 'apkg') {
      const bytes = await ankiPackage(d, k);
      const dir = (a.to?.trim() || join(homedir(), 'Downloads')).replace(/^~(?=$|\/)/, homedir());
      mkdirSync(dir, { recursive: true });
      let file = join(dir, `${exportName(k.title)}.apkg`);
      for (let n = 2; existsSync(file); n++) file = join(dir, `${exportName(k.title)} ${n}.apkg`);
      writeFileSync(file, bytes);
      return text(`Saved "${k.title}" (${d.cards.filter((c) => c.deckId === k.id).length} cards) as an Anki package: ${file}`);
    }
    const src = d.items.find((i) => i.id === k.sourceItemId)?.title;
    const md = toCardMarkdown(
      { deck: k.title, description: k.description, superset: pathLabel(d, k.groupId).replace(/ › /g, ' / ') || undefined, source: src },
      d.cards.filter((c) => c.deckId === k.id),
      (id) => d.items.find((i) => i.id === id)?.title,
      { asks: !!a.include_questions },
    );
    return text(md);
  },
);

server.registerTool(
  'flashcards_stats',
  {
    description:
      'How reviewing goes, for all sets or one superset (the app\'s Flashcards → Stats): share of cards remembered (last 30 days and the 30 before), streak, answers today, how well the cards sit (new / learning / getting there / learned), reviews due in the next days, recall by time of day, every set with its recall (weakest first) and the cards forgotten most often with their ids. Read-only.',
    inputSchema: { superset: z.string().optional().describe('Superset path, title or id; left out = all sets') },
  },
  async ({ superset }) => {
    const d = readData();
    const t = superset?.trim() ?? '';
    const path = t.replace(/\s*[/›]\s*/g, ' › ').toLowerCase();
    const g = t ? (d.deckGroups.find((x) => x.id === t) ?? d.deckGroups.find((x) => pathLabel(d, x.id).toLowerCase() === path) ?? d.deckGroups.find((x) => x.title.toLowerCase() === t.toLowerCase())) : undefined;
    if (t && !g) return text(`No superset called "${superset}".`);
    return text(statsText(cardStats(d, g?.id ?? ''), g ? pathLabel(d, g.id) : 'all sets'));
  },
);

server.registerTool(
  'flashcards_review_options',
  {
    description:
      'Show or change the review options of all sets, one superset or one set (Flashcards → Review options in the app): new cards / reviews per day (Daily limits: every set gets the general limit (All sets; new cards default 10, reviews default no limit) unless it sets its own, and changing the general limit changes every set without its own; -1 = no limit. A superset with a limit has the higher say over everything inside: below its sets\' total it takes cards from random sets within their own limits (a set that runs out leaves the rest to the others), above it random sets give more than their own limit until the superset\'s limit is met; a superset without a limit doesn\'t cap. The sampling only applies when that superset is reviewed; Review all and a selection of sets take every set up to its own limit; a set studied on its own uses its own limit minus what it studied today. Cards already studied today count against a raised limit), order of new cards and reviews, where new cards go, which side of question cards is asked, card types studied, what still counts as right in gap texts (gapModes), setting aside cards forgotten too often (flashcards_set_aside lists them), reading cards aloud (speak, speakLang; a side with a recording keeps it) and pinyin over Chinese, and the timing of answers: spread moves due dates by a few days to avoid pile-ups on one day, method is the schedule (classic, or fsrs = the newer one that estimates how well each card is remembered; the reply says which of the two predicted their own past ratings better, so read that before recommending a switch, and only switch when the user wants it). The daily limits can also be changed for today only (today_only: true). A set or superset inherits every option it does not set itself. Pass only "target" to read; pass options to set them, null to make one inherit again (a value equal to the inherited one is not kept either), or reset: true to clear all of the level\'s own options.',
    inputSchema: {
      target: z.string().describe('"all" for all sets, a superset path / title / id, or a set title / id'),
      newPerDay: z.number().int().min(-1).nullable().optional().describe('New cards per day (-1 = no limit; on a set: its own instead of the general limit; null = back to the general limit)'),
      reviewsPerDay: z.number().int().min(-1).nullable().optional().describe('Reviews per day (-1 or 0 = no limit)'),
      newOrder: z.enum(['added', 'random']).nullable().optional(),
      reviewOrder: z.enum(['due', 'random', 'hardest', 'set']).nullable().optional().describe('due = oldest due first, hardest = lowest ease first, set = one set after another'),
      newMix: z.enum(['after', 'before', 'mixed']).nullable().optional().describe('Where new cards go in a session'),
      direction: z.enum(['front', 'back', 'both']).nullable().optional().describe('Question cards: ask the front, the back, or either side'),
      types: z.array(z.enum(['basic', 'mc', 'gap', 'tf'])).nullable().optional().describe('Card types that are studied'),
      leechLapses: z.number().int().min(0).nullable().optional().describe('Set a card aside after it was forgotten this many times (0 = never)'),
      againMinutes: z.number().int().min(1).nullable().optional(),
      hardMinutes: z.number().int().min(1).nullable().optional(),
      graduatingDays: z.number().int().min(1).nullable().optional(),
      easyDays: z.number().int().min(1).nullable().optional(),
      maxDays: z.number().int().min(1).nullable().optional(),
      intervalPercent: z.number().int().min(50).max(300).nullable().optional(),
      spread: z.boolean().nullable().optional().describe('Spread due dates over neighbouring days (on by default)'),
      method: z.enum(['classic', 'fsrs']).nullable().optional(),
      keepPercent: z.number().int().min(70).max(97).nullable().optional().describe('Only with method fsrs: how likely a card should still be known when it is due (default 90; higher = more reviews)'),
      gapModes: z
        .array(z.enum(['case', 'accents', 'punct', 'numbers', 'articles', 'typos']))
        .nullable()
        .optional()
        .describe('Gap texts: differences that still count as right (the whole list; [] = exactly as written). case = capital letters, accents, punct = punctuation / hyphens / spaces, numbers = thousands separators, articles = leading the / der / la, typos = one wrong letter in longer words'),
      speak: z.enum(['button', 'front', 'back', 'both', 'off']).nullable().optional().describe('Reading cards aloud with the device\'s voices: with the button (default), by itself when a side appears, or never'),
      speakLang: z.string().nullable().optional().describe('"auto" (default: from the writing; Latin writing only with clear signs) or a language code such as es-ES, fr-FR, zh-CN, ja-JP: set it for a set in Latin letters'),
      pinyin: z.enum(['off', 'answer', 'always']).nullable().optional().describe('Pinyin above Chinese characters'),
      reset: z.boolean().optional(),
      today_only: z
        .boolean()
        .optional()
        .describe('With newPerDay / reviewsPerDay: change them only for today (from tomorrow the usual limits hold again); null removes today\'s change'),
    },
  },
  async ({ target, reset, today_only, ...patch }) => {
    let msg = '';
    update((d0) => {
      let d = d0;
      const t = target.trim();
      let owner = '';
      if (/^(all|all sets|root)$/i.test(t)) owner = 'root';
      else {
        const k = findDeck(d, t);
        const g =
          d.deckGroups.find((x) => x.id === t) ??
          d.deckGroups.find((x) => pathLabel(d, x.id).toLowerCase() === t.replace(/\s*\/\s*/g, ' › ').toLowerCase()) ??
          d.deckGroups.find((x) => x.title.toLowerCase() === t.toLowerCase());
        owner = k ? k.id : g ? `g:${g.id}` : '';
      }
      if (!owner) {
        msg = `No set or superset called "${target}".`;
        return d;
      }
      const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === null ? undefined : v]));
      if (reset) d = resetOptions(d, owner);
      if (today_only) {
        const lim = Object.fromEntries(Object.entries(given).filter(([k]) => k === 'newPerDay' || k === 'reviewsPerDay')) as Record<'newPerDay' | 'reviewsPerDay', number | undefined>;
        for (const k of Object.keys(lim)) delete given[k];
        if (Object.keys(lim).length) d = setTodayLimits(d, owner, dropUsualToday(d, owner, lim));
      }
      if (Object.keys(given).length) d = setOptions(d, owner, dropDefaults(d, owner, sanitizeOptions(given)));
      const today = todayLimits(d, owner);
      const own = ownOptions(d, owner);
      const eff = effectiveOptions(d, owner);
      const changed = reset || today_only || Object.keys(given).length > 0;
      msg = [
        `${changed ? 'Updated' : 'Review options of'} ${ownerTitle(d, owner)}${owner === 'root' ? '' : owner.startsWith('g:') ? ' (superset)' : ' (set)'}.`,
        `Own options: ${Object.keys(own).length ? JSON.stringify(own) : 'none (inherits everything)'}`,
        ...(Object.keys(today).length ? [`Only today (replaces the usual limits until midnight): ${JSON.stringify(today)}`] : []),
        `In effect: ${JSON.stringify(eff)}`,
        `Daily limits in force today: ${(['newPerDay', 'reviewsPerDay'] as const).map((k) => { const v = limitFor(d, owner, k); return `${k} ${v === undefined ? 'no cap (superset: each set brings its own)' : Number.isFinite(v) ? v : 'no limit'}`; }).join(', ')}`,
        `Defaults: ${JSON.stringify(STUDY_DEFAULTS)}`,
        `Classic or newer schedule (fsrs), all sets: ${testText(compareSchedules(d, (id) => effectiveOptions(d, id)))}`,
        `Due today: ${queueFor(d, owner === 'root' ? '' : owner).length} cards.`,
      ].join('\n');
      return d;
    });
    return text(msg);
  },
);

server.registerTool(
  'flashcards_set_aside',
  {
    description:
      'The cards the app left out of reviews because they were forgotten too often (review option "Set aside hard cards"), worst first with ids; the app shows them under Flashcards → Stats and at the end of a review. Rewriting such a card (or splitting it into two) helps more than repeating it. bring_back: card ids, or "all", to put them into the reviews again.',
    inputSchema: {
      target: z.string().optional().describe('A superset path / title / id or a set title / id; left out = all sets'),
      bring_back: z.union([z.literal('all'), z.array(z.string())]).optional(),
    },
  },
  async ({ target, bring_back }) => {
    const scopeOf = (d: Dataset) => {
      const t = target?.trim() ?? '';
      if (!t || /^(all|all sets)$/i.test(t)) return '';
      const k = findDeck(d, t);
      const path = t.replace(/\s*\/\s*/g, ' › ').toLowerCase();
      const g = d.deckGroups.find((x) => x.id === t) ?? d.deckGroups.find((x) => pathLabel(d, x.id).toLowerCase() === path) ?? d.deckGroups.find((x) => x.title.toLowerCase() === t.toLowerCase());
      return k ? k.id : g ? `g:${g.id}` : null;
    };
    const d = readData();
    const scope = scopeOf(d);
    if (scope === null) return text(`No set or superset called "${target}".`);
    const list = setAside(d, scope);
    if (!bring_back) {
      if (!list.length) return text('No cards are set aside.');
      return text([`${list.length} ${list.length === 1 ? 'card is' : 'cards are'} set aside:`, ...list.map((c) => `- ${c.hide ? '[picture card] ' : ''}${cardFace(c).replace(/\s+/g, ' ').slice(0, 140)} (${c.id}) · ${missed(c)} · set ${d.decks.find((k) => k.id === c.deckId)?.title ?? '?'}`)].join('\n'));
    }
    const ids = list.filter((c) => bring_back === 'all' || bring_back.includes(c.id)).map((c) => c.id);
    if (ids.length) update((x) => bringBack(x, ids));
    const wrong = bring_back === 'all' ? [] : bring_back.filter((id) => !ids.includes(id));
    return text(`${ids.length} ${ids.length === 1 ? 'card is' : 'cards are'} back in the reviews.${wrong.length ? ` Not set aside: ${wrong.join(', ')}.` : ''}`);
  },
);

server.registerTool(
  'flashcards_card',
  {
    description:
      'Single cards, as in the ☰ menu of a review: "deactivate" takes them out of rotation (kept in the set, never asked), "activate" puts them back, "review" sets the next review (days from today, or a date), "reset" makes them new again. Card ids come from library_search, flashcards_stats or flashcards_set_aside.',
    inputSchema: {
      cards: z.array(z.string()).min(1),
      action: z.enum(['deactivate', 'activate', 'review', 'reset']),
      days: z.number().int().min(0).optional().describe('review: due in this many days (0 = today)'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('review: due on this day, instead of days'),
    },
  },
  async ({ cards, action, days, date }) => {
    const d = readData();
    const ids = cards.filter((id) => d.cards.some((c) => c.id === id));
    if (!ids.length) return text('No card with these ids.');
    const n = date ? daysTo(date) : days;
    if (action === 'review' && n === undefined) return text('Say when: days or date.');
    update((x) => (action === 'review' ? reviewIn(x, ids, n!) : action === 'reset' ? resetCards(x, ids) : setCardsOff(x, ids, action === 'deactivate')));
    const what = action === 'review' ? `due ${n ? `in ${n} days` : 'today'}` : action === 'reset' ? 'new again' : action === 'deactivate' ? 'out of rotation' : 'back in rotation';
    const missing = cards.length - ids.length;
    return text(`${ids.length} ${ids.length === 1 ? 'card is' : 'cards are'} ${what}.${missing ? ` ${missing} not found.` : ''}`);
  },
);

server.registerTool(
  'library_search',
  {
    description:
      'Find words inside everything, like ⌘K in the app: the text of notes and Library documents, their comments, PDF highlights and cards on PDFs, and all flashcards. Best matches first, each with the words around it, page or section, and ids for the other tools. The text of the PDFs themselves is only searched in the app (use notes_read / pdf_read for one PDF). Read-only.',
    inputSchema: { query: z.string().min(2), limit: z.number().int().min(1).max(100).optional().describe('At most this many places in documents and this many cards (default 25)') },
  },
  async ({ query, limit = 25 }) => {
    const d = readData();
    const r = searchInside(d, query, { perItem: 3 });
    if (!r.places && !r.cardPlaces) return text(`Nothing contains "${query}".`);
    const place = (h: (typeof r.docs)[number]) => [h.page ? `page ${h.page}` : '', h.head ? `section “${h.head}”` : '', h.comment ? 'in a comment' : ''].filter(Boolean).join(', ');
    const words = (h: (typeof r.docs)[number]) => `${h.before}**${h.match}**${h.after}`.replace(/\s+/g, ' ').trim();
    return text(
      [
        `"${query}": ${r.places} ${r.places === 1 ? 'place' : 'places'} in documents, ${r.cardPlaces} in flashcards.`,
        ...(r.docs.length ? ['', '## Documents', ...r.docs.slice(0, limit).map((h) => `- ${h.title} (${h.itemId})${place(h) ? ` · ${place(h)}` : ''}: ${words(h)}${h.more ? ` (+${h.more} more here)` : ''}`)] : []),
        ...(r.cards.length ? ['', '## Flashcards', ...r.cards.slice(0, limit).map((h) => `- ${d.decks.find((k) => k.id === h.deckId)?.title ?? ''} (card ${h.cardId}): ${words(h)}`)] : []),
      ].join('\n'),
    );
  },
);

server.registerTool(
  'library_passages',
  {
    description:
      'The passages of the whole library (notes, typed notebook text, comments, flashcards) that best match several search words, ranked like the app\'s "Ask your library": rare words count more, spread over documents. Give key terms and synonyms, in German and English. Use it to answer a question from the user\'s own material and name the sources. The text of PDFs is only searched in the app. Read-only.',
    inputSchema: { words: z.array(z.string().min(2)).min(1).max(30), limit: z.number().int().min(1).max(40).optional().describe('At most this many passages (default 20)') },
  },
  async ({ words, limit = 20 }) => {
    const d = readData();
    const found = pickPassages(d, searchTerms('', words), { limit });
    if (!found.length) return text(`Nothing mentions ${words.map((w) => `"${w}"`).join(', ')}.`);
    return text(found.map((p) => `## ${p.n}. ${p.title} (${p.itemId ?? `card ${p.cardId}`})${p.page ? ` · page ${p.page}` : ''}${p.head ? ` · ${p.head}` : ''}\n${p.text}`).join('\n\n'));
  },
);

server.registerTool(
  'flashcards_organize',
  {
    description:
      'Organise flashcard sets: move a set into a superset (nested groups like "Uni / Semester 3 / Algorithms", created if missing; "" = top level), make it active or inactive (inactive sets stay out of "Review all"), or rename it.',
    inputSchema: {
      set: z.string().describe('Title or id of the set'),
      superset: z.string().optional().describe('Superset path to move it to; "" moves it to the top level'),
      active: z.boolean().optional(),
      rename: z.string().optional(),
    },
  },
  async (a) => {
    let msg = '';
    update((d0) => {
      let d = d0;
      const k = findDeck(d, a.set);
      if (!k) {
        msg = `No set called "${a.set}".`;
        return d;
      }
      const done: string[] = [];
      if (a.superset !== undefined) {
        if (a.superset.trim()) {
          const g = ensureGroupPath(d, a.superset);
          d = moveDeck(g.d, k.id, g.id);
          done.push(`moved to ${pathLabel(d, g.id).replace(/ › /g, ' / ')}`);
        } else {
          d = moveDeck(d, k.id, null);
          done.push('moved to the top level');
        }
      }
      if (a.active !== undefined) {
        d = setActive(d, [k.id], a.active);
        done.push(a.active ? 'made active' : 'made inactive');
      }
      if (a.rename?.trim()) {
        d = { ...d, decks: d.decks.map((x) => (x.id === k.id ? { ...x, title: a.rename!.trim(), updatedAt: Date.now() } : x)) };
        done.push(`renamed to "${a.rename.trim()}"`);
      }
      msg = done.length ? `"${k.title}": ${done.join(', ')}.` : 'Nothing to change.';
      return d;
    });
    return text(msg);
  },
);

server.registerTool(
  'quiz_create',
  {
    description:
      'Create a quiz in MyStudy\'s Quizzes section, written in Card Markdown (each question with a "? explanation"). It applies what the flashcards teach: examples, practice, calculations (see "How the user wants flashcards and quizzes" and the project\'s own description). Link it to the documents it covers (notes / PDFs by title or id): it is filed under their Library folder and its questions can jump to the source with @source [[Note#Section]] or [[Script.pdf#p12]]. Read the documents first (notes_read) and write the questions in their language.',
    inputSchema: {
      quiz: z.string().describe('The questions in MyStudy Card Markdown (see flashcards_format_guide); "deck:" in the front matter = quiz title'),
      title: z.string().optional(),
      documents: z.array(z.string()).optional().describe('Titles or ids of the notes / PDFs the quiz is about'),
      folder: z.string().optional().describe('Library folder (path or name) to file it under (default: the common folder of the documents)'),
    },
  },
  async (a) => {
    let msg = '';
    const pics = await storePictures(a.quiz);
    update((d) => {
      const sources = (a.documents ?? []).map((r) => findItem(d, r)).filter((i): i is Item => !!i);
      const missing = (a.documents ?? []).filter((r) => !findItem(d, r));
      const folderId = a.folder ? libFolder(d, a.folder).hit?.id : undefined;
      const { quiz, errors } = quizFromMarkdown(d, pics.md, { sources, title: a.title, folderId, origin: 'Claude connector' });
      if (!quiz.questions.length) {
        msg = `Nothing created — no questions found. Problems:\n${errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}`;
        return d;
      }
      msg =
        `Quiz "${quiz.title}" created with ${quiz.questions.length} questions, filed under ${folderPath(d, quiz.folderId).map((f) => f.name).join(' / ') || 'no folder'}.` +
        (missing.length ? ` Not found (not linked): ${missing.join(', ')}.` : '') +
        (errors.length ? `\nSkipped:\n${errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}` : '') +
        left(pics.problems);
      return { ...d, quizSets: [...d.quizSets, quiz] };
    });
    return text(msg);
  },
);

/** read → change → write, returning the tool's message */
function change(fn: (d: Dataset) => Out) {
  let msg = '';
  update((d0) => {
    const r = fn(d0);
    msg = r.msg;
    return r.d;
  });
  return text(msg);
}

server.registerTool(
  'quiz_read',
  { description: 'Read a quiz: its questions as Card Markdown, the documents it is linked to, when it is due and the past scores. Use it before quiz_update.', inputSchema: { quiz: z.string().describe('Title or id') } },
  async (a) => text(quizRead(readData(), a.quiz)),
);

server.registerTool(
  'quiz_update',
  {
    description: 'Change a quiz: rename it, set its description, file it under another Library folder, relink its documents, add questions or replace all questions (Card Markdown, see flashcards_format_guide), duplicate it, or reset its results. Its past scores are kept unless reset_results.',
    inputSchema: {
      quiz: z.string().describe('Title or id'),
      rename: z.string().optional(),
      description: z.string().optional(),
      folder: z.string().optional().describe('Library folder path, name or id; "" = no folder'),
      documents: z.array(z.string()).optional().describe('Titles or ids of the notes / PDFs it covers (replaces the list)'),
      add_questions: z.string().optional().describe('Card Markdown questions to append'),
      replace_questions: z.string().optional().describe('Card Markdown that replaces every question'),
      duplicate: z.boolean().optional().describe('true = also make a copy of the quiz without its results'),
      reset_results: z.boolean().optional().describe('true = delete every past attempt, so it counts as not taken yet. Ask the user first'),
    },
  },
  async (a) => {
    const add = a.add_questions && (await storePictures(a.add_questions));
    const all = a.replace_questions && (await storePictures(a.replace_questions));
    const problems = [...(add ? add.problems : []), ...(all ? all.problems : [])];
    return change((d) => {
      const r = quizUpdate(d, { ...a, ...(add ? { add_questions: add.md } : {}), ...(all ? { replace_questions: all.md } : {}) });
      return { ...r, msg: r.msg + left(problems) };
    });
  },
);

server.registerTool(
  'quiz_delete',
  {
    description: 'Move a quiz and all its results to the Bin (restorable for 14 days, bin_restore). Ask the user first; pass confirm: true only after they agreed.',
    inputSchema: { quiz: z.string().describe('Title or id'), confirm: z.boolean().describe('true = the user agreed to delete it') },
  },
  async (a) => (a.confirm ? change((d) => quizDelete(d, a.quiz)) : text('Not deleted: ask the user first, then call again with confirm: true.')),
);

server.registerTool(
  'notes_organize',
  {
    description: `Organise a note in the Notes section (quick notes): rename, pin / unpin, add to / take off the ⌘N sidebar or set its number there, set its place among the pinned notes, move to a collection (created if missing; "" takes it out), make it temporary (${TEMP_LABELS.join(', ')}: it goes to the Bin when the time is up) or "keep" it, or copy it into a Library folder.`,
    inputSchema: {
      note: z.string().describe('Title or id of the note in the Notes section'),
      rename: z.string().optional(),
      pinned: z.boolean().optional(),
      pin_position: z.number().int().min(1).optional().describe('Place among the pinned notes, 1 = first (pins it if needed); only the order changes, not the collection'),
      sidebar: z.boolean().optional().describe('true = add it to the ⌘N sidebar (numbered notes beside the app), false = take it off'),
      sidebar_position: z.number().int().min(1).optional().describe('Its number on the ⌘N sidebar, 1 = first (adds it if needed); the others move along, like dragging it in the app'),
      collection: z.string().optional().describe('Collection name; "" = no collection'),
      temporary: z.string().optional().describe(`One of ${TEMP_LABELS.map((l) => `"${l}"`).join(', ')}, or "keep"`),
      copy_to_library: z.string().optional().describe('Library folder path, name or id to copy it into ("" = Library top level); the copy is independent'),
    },
  },
  async (a) => change((d) => pageOrganize(d, a)),
);

server.registerTool(
  'notes_bulk',
  {
    description:
      'Act on several notes of the Notes section at once (like selecting them in the app): "move" to a collection (created if missing; "" = no collection), "pin" / "unpin", "delete" (to the Bin, restorable for 14 days; only when the user asked), or "export" (returns all of them as one Markdown or plain-text document, pictures left out).',
    inputSchema: {
      notes: z.array(z.string()).min(1).describe('Titles or ids of notes in the Notes section'),
      action: z.enum(['move', 'pin', 'unpin', 'delete', 'export']),
      collection: z.string().optional().describe('move: collection name; "" = no collection'),
      format: z.enum(['md', 'txt']).optional().describe('export: md (default) or txt'),
    },
  },
  async (a) => {
    if (a.action !== 'export') return change((d) => notesBulk(d, a));
    // reading only: nothing is written
    const r = notesBulk(readData(), a);
    return text(r.text ? `${r.msg}\n\n${r.text}` : r.msg);
  },
);

server.registerTool(
  'library_organize',
  {
    description:
      'Organise the Library like its file explorer: create a folder path, or rename / move / copy / star / unstar (favourite) a Library file (note, PDF, image, notebook) or a folder with everything inside. Destination folders are paths like "Uni / Algebra" ("" = top level), created if missing. Copies get a free name ("Slides copy.pdf"). Deleting is bin_move.',
    inputSchema: {
      action: z.enum(['create_folder', 'rename', 'move', 'copy', 'star', 'unstar']),
      kind: z.enum(['file', 'folder']).describe('What target is (ignored for create_folder)'),
      target: z.string().optional().describe('The file title / id, or the folder path / name / id (not for create_folder)'),
      to: z.string().optional().describe('rename: the new name; move / copy: destination folder path ("" = top level); create_folder: the path; not for star / unstar'),
    },
  },
  async (a) => change((d) => libraryOrganize(d, a)),
);

/** a stored file; one that lives only in the cloud is fetched */
const storedFile = async (id: string) => ((await fetchCloudFile(id)) || existsSync(join(FILES_DIR, id)) ? new Uint8Array(readFileSync(join(FILES_DIR, id))) : null);
/** into a folder of the user's (default ~/Downloads), never over a file that is there */
const saveExport = (to: string | undefined, name: string, ext: string, bytes: Uint8Array) => {
  const dir = (to?.trim() || join(homedir(), 'Downloads')).replace(/^~(?=$|\/)/, homedir());
  mkdirSync(dir, { recursive: true });
  let file = join(dir, `${name}${ext}`);
  for (let n = 2; existsSync(file); n++) file = join(dir, `${name} ${n}${ext}`);
  writeFileSync(file, bytes);
  return file;
};

server.registerTool(
  'notebook_export_pdf',
  {
    description:
      'Save a handwritten notebook as a PDF file on this Mac, like Export → PDF in the app: handwriting and paper as vector graphics, imported PDF pages embedded with their text, pictures at full resolution, typed text boxes as selectable text. Writes to ~/Downloads unless "to" names a folder. Page images (PNG / JPEG) are only made in the app.',
    inputSchema: {
      notebook: z.string().describe('Notebook title or id'),
      pages: z.string().optional().describe('A range like "1-3, 5" (default: all pages)'),
      paper: z.boolean().optional().describe('Include the paper (colour, lines, dots); default true'),
      to: z.string().optional().describe('Folder to write into (default ~/Downloads); "~" works'),
    },
  },
  async (a) => {
    const d = readData();
    const i = findItem(d, a.notebook);
    if (!i || i.kind !== 'notebook') return text(`No notebook called "${a.notebook}". Use study_overview to see the [notebook] entries.`);
    const all = i.sheets ?? [];
    const want = a.pages?.trim() ? parsePages(a.pages, all.length) : all.map((_, n) => n + 1);
    if (!want.length) return text(`"${a.pages}" names no pages; the notebook has ${all.length}.`);
    const { bytes, problems } = await notebookPdf(
      want.map((n) => all[n - 1]),
      { file: storedFile },
      { title: i.title, noPaper: a.paper === false },
    );
    const file = saveExport(a.to, exportName(i.title), '.pdf', bytes);
    return text(`Saved ${want.length} page${want.length === 1 ? '' : 's'} of "${i.title}" to ${file}${problems.length ? `\nLeft out: ${problems.join('; ')}` : ''}`);
  },
);

server.registerTool(
  'pdf_export',
  {
    description:
      'Save a PDF of the Library together with its workspace on this Mac, like Export in the app. As "pdf": the cards beside each page on wider paper (A4 becomes A3), on pages in between, or all at the end; excerpts, linked passages and tags are clickable and jump. As "mystudy": MyStudy\'s own file with everything (PDFs, cards, pictures, recordings, links), which the app imports again exactly as it was. Writes to ~/Downloads unless "to" names a folder. Web page, images and Markdown are only made in the app.',
    inputSchema: {
      pdf: z.string().describe('PDF title or id'),
      format: z.enum(['pdf', 'mystudy']).optional().describe('Default pdf'),
      layout: z.enum(['beside', 'between', 'end', 'none']).optional().describe('pdf: where the workspace goes; default beside. none = only the PDF with its annotations'),
      lines: z.boolean().optional().describe('pdf: draw the link lines; default true (links stay clickable without them)'),
      annotations: z.boolean().optional().describe('pdf: highlights, ink and comments on the pages; default true'),
      other_pdfs: z.boolean().optional().describe('pdf: also the other PDFs on the same workspace; default true'),
      to: z.string().optional().describe('Folder to write into (default ~/Downloads); "~" works'),
    },
  },
  async (a) => {
    const d = readData();
    const i = findItem(d, a.pdf);
    if (!i || i.kind !== 'pdf') return text(`No PDF called "${a.pdf}". Use study_overview to see the PDFs.`);
    const title = exportName(i.title.replace(/\.pdf$/i, ''));
    try {
      if (a.format === 'mystudy') {
        const { bytes, problems } = await packStudyFile(itemsWith(i, d.items), storedFile);
        return text(`Saved "${i.title}" with its workspace to ${saveExport(a.to, title, STUDY_EXT, bytes)}. Import it in MyStudy with Library → Import.${left(problems)}`);
      }
      const others = a.other_pdfs === false || a.layout === 'none' ? [] : itemsWith(i, d.items, false).filter((x) => x.id !== i.id && x.kind === 'pdf' && x.fileId);
      const { bytes, problems, pages } = await pdfWithWorkspace(
        { home: i, others, title: (id) => d.items.find((x) => x.id === id)?.title },
        { file: storedFile },
        { layout: a.layout ?? 'beside', lines: a.lines !== false, annotations: a.annotations !== false },
      );
      return text(`Saved "${i.title}" (${pages} pages) to ${saveExport(a.to, `${title}${a.layout === 'none' ? '' : ' (with workspace)'}`, '.pdf', bytes)}${left(problems)}`);
    } catch (e) {
      return text(`Couldn't export "${i.title}": ${(e as Error).message}`);
    }
  },
);

server.registerTool('bin_list', { description: 'List what is in the Bin (deleted notes, files, folders, collections, sets and quizzes) and how many days each has left before it is gone for good.', inputSchema: {} }, async () => text(binList(readData())));

server.registerTool(
  'bin_move',
  {
    description: 'Move something to the Bin, like deleting it in the app: a note (Library or Notes section), a file (PDF, image, notebook), a folder or Notes collection with the documents inside it (flashcard sets filed there stay), or a flashcard set with its cards. Restorable for 14 days. Only do this when the user asked for it.',
    inputSchema: { kind: z.enum(['note', 'file', 'folder', 'set']), name: z.string().describe('Title / name or id') },
  },
  async (a) => change((d) => binMove(d, a.kind, a.name)),
);

server.registerTool(
  'bin_restore',
  { description: 'Restore an entry from the Bin into its old place (or the top level if that is gone).', inputSchema: { entry: z.string().describe('Title or Bin entry id (see bin_list)') } },
  async (a) => change((d) => binRestore(d, a.entry)),
);

server.registerTool(
  'supersets_manage',
  {
    description:
      'Manage flashcard supersets (nested groups of sets): create a path, rename one, move it under another superset ("" = top level), remove it (its sets and supersets move up one level, no cards are deleted), or make every set inside it active / inactive.',
    inputSchema: {
      superset: z.string().describe('Path like "Uni / Semester 3", a unique title or an id'),
      action: z.enum(['create', 'rename', 'move', 'remove', 'activate', 'deactivate']),
      to: z.string().optional().describe('rename: the new title; move: the new parent path ("" = top level, created if missing)'),
    },
  },
  async (a) => change((d) => supersetManage(d, a)),
);

server.registerTool(
  'comments',
  {
    description:
      'Comments beside a note, page or PDF (in the app they show as blocks next to the words they are on) and on spots of a handwritten notebook page or a picture file (numbered pins); one switch in the top bar shows or hides all of them. list them, add one on words of a note (quote them exactly as they read), on a PDF page, or as a pin on a notebook page / picture (page, and x / y in percent if the spot matters), edit, resolve, reopen or delete one by id, or restore a deleted one (list shows deleted ones too).',
    inputSchema: {
      document: z.string().describe('Title or id of the note, page, PDF, notebook or picture'),
      action: z.enum(['list', 'add', 'edit', 'resolve', 'reopen', 'delete', 'restore']),
      quote: z.string().optional().describe('add on a note: the words the comment is on, as they read in the note (a few words that appear in it)'),
      text: z.string().optional().describe('add / edit: the comment'),
      page: z.number().optional().describe('add on a PDF: the page (the comment sits at the top of that page); on a notebook: the page the pin goes on (default 1)'),
      x: z.number().optional().describe('add on a notebook or picture: the pin, percent from the left (default: the page’s top right corner, the middle of a picture)'),
      y: z.number().optional().describe('add on a notebook or picture: percent from the top'),
      id: z.string().optional().describe('edit / resolve / reopen / delete / restore: the comment id from "list"'),
    },
  },
  async (a) => {
    if (a.action === 'list') return text(commentsChange(readData(), a).msg);
    return change((d) => commentsChange(d, a));
  },
);

server.registerTool(
  'pdf_workspace',
  {
    description:
      'The annotations of a PDF and the workspace beside it (cards with excerpts, notes, media, groups, links): read them with card ids, add a note card, or link two cards / pages. Change it only when the user asks.',
    inputSchema: {
      pdf: z.string().describe('Title or id of the PDF'),
      action: z.enum(['read', 'add_note', 'link']),
      text: z.string().optional().describe('add_note: the text of the card (Markdown, $math$)'),
      group: z.string().optional().describe('add_note: name or id of the group it joins (made when there is none)'),
      from: z.string().optional().describe('link: a card id or a page like "p3"'),
      to: z.string().optional().describe('link: the other end; add_note: link the new card to this card id or page'),
      label: z.string().optional().describe('A few words on the link'),
    },
  },
  async (a) => (a.action === 'read' ? text(pdfWorkspace(readData(), a).msg) : change((d) => pdfWorkspace(d, a))),
);

server.registerTool(
  'images_place',
  {
    description:
      'Place pictures in a document of MyStudy: in a note (below a heading or paragraph, or at the end; single or as a gallery), as picture cards on a PDF\'s workspace, or on a page of a notebook. Each picture is a full path on this Mac ("~" works), an https address or a data: URL (PNG, JPEG, GIF, WebP) and is copied into the app. When writing a whole note, ![Header](/full/path.png) in its Markdown does the same.',
    inputSchema: {
      document: z.string().describe('Title or id of the note, PDF or notebook'),
      images: z
        .array(z.object({ source: z.string().describe('Full path, https address or data: URL'), header: z.string().optional(), caption: z.string().optional() }))
        .min(1)
        .max(50),
      after: z.string().optional().describe('Notes: the heading to put them below, or words of the paragraph to put them after (default: at the end)'),
      gallery: z.enum(['s', 'm', 'l']).optional().describe('Notes: as a gallery with small / medium / large previews'),
      width: z.number().min(40).max(2000).optional().describe('Notes: shown this many px wide (not in a gallery)'),
      group: z.string().optional().describe('PDFs: name or id of the workspace group they join (made if missing)'),
      page: z.number().int().min(1).optional().describe('Notebooks: the page (default 1)'),
      x: z.number().min(0).max(1).optional().describe('Notebooks: left edge, 0–1 of the page width (default 0.1)'),
      y: z.number().min(0).max(1).optional().describe('Notebooks: top edge, 0–1 of the page height (default 0.08)'),
      w: z.number().min(0.05).max(1).optional().describe('Notebooks: width, 0–1 of the page width (default 0.5)'),
    },
  },
  async ({ images, ...a }) => {
    // look for the place first, so nothing is stored for a document that isn't there
    const probe = placePictures(readData(), a, []);
    if (!/^0 pictures/.test(probe.msg)) return text(probe.msg);
    const pics: Picture[] = [];
    const problems: string[] = [];
    for (const i of images) {
      try {
        pics.push({ ...(await storePicture(i.source)), header: i.header, caption: i.caption });
      } catch (e) {
        problems.push(`${i.source.slice(0, 80)}: ${(e as Error).message}`);
      }
    }
    if (!pics.length) return text(`No picture placed.${left(problems)}`);
    return change((d) => {
      const r = placePictures(d, a, pics);
      return { ...r, msg: r.msg + left(problems) };
    });
  },
);

/** MyCalendar's uni tasks as they are now; what was reviewed here is checked off there */
const withUni = (d: Dataset) => {
  const r = syncUniTasks(d);
  return { d: r ? pullUni(d, r.tasks) : d, ticked: r?.ticked ?? [], connected: !!r };
};

server.registerTool(
  'uni_tasks',
  {
    description:
      'Link documents to the uni tasks of MyCalendar and set their review status. "list" shows the open uni tasks and the documents to review; "link" / "unlink" connects documents with a task: they are "to review" while the task is active, and once all files of a task are reviewed it is checked off in MyCalendar; "mark_for_review" sets the status without a task; "mark_reviewed" clears it and checks the linked tasks off (only when the user says they reviewed it).',
    inputSchema: {
      action: z.enum(['list', 'link', 'unlink', 'mark_for_review', 'mark_reviewed']),
      documents: z.array(z.string()).optional().describe('Titles or ids of notes, PDFs, notebooks or files'),
      task: z.string().optional().describe('link / unlink: title or id of the uni task (see "list")'),
      course: z.string().optional().describe('The course, when several tasks have the same title'),
    },
  },
  async (a) => {
    const now = withUni(readData());
    if (a.action === 'list') return text(`${uniChange(now.d, a).msg}${now.connected ? '' : left(['MyCalendar was not found on this Mac, the list may be old'])}`);
    return change((d) => {
      const r = uniChange(withUni(d).d, a);
      const after = withUni(r.d);
      return { d: after.d, msg: `${r.msg}${after.ticked.length ? ` Checked off in MyCalendar: ${after.ticked.join(', ')}.` : ''}` };
    });
  },
);

const needKinds = z.enum(['read', 'review', 'cards', 'quiz', 'exercise'] as [ProjectNeed, ...ProjectNeed[]]);
const makeKinds = z.array(z.enum(MAKES.map((m) => m.id) as [ProjectMake, ...ProjectMake[]]));
server.registerTool(
  'project_plan',
  { description: 'Read the study projects (a course, research, a language, a book, a talk): how far each is, the plan for today and the week, and what is due. With "project": its parts with documents and state, what counts as done, its prompts, exercise points, comparison, topic map and plan.', inputSchema: { project: z.string().optional().describe('Title or id') } },
  async (a) => text(projectText(readData(), a.project)),
);
server.registerTool(
  'project_set',
  {
    description: 'Make a study project, or change one (pass "project"). Dates, the exam and the order of the plan are set in the app. Deleting is done by the user in the app.',
    inputSchema: {
      project: z.string().optional().describe('Title or id of the project to change; leave out for a new one'),
      template: z.string().optional().describe('New project: set it up like this project template of the user (study_overview lists them)'),
      title: z.string().optional(),
      folder: z.string().optional().describe('New project: the Library folder its documents are in; left out = a new one'),
      type: z.enum(TYPES.map((t) => t.id) as [ProjectType, ...ProjectType[]]).optional().describe(`What kind it is: ${TYPES.map((t) => `${t.id} (${t.desc})`).join('; ')}. Can be changed without losing anything`),
      school: z.boolean().optional().describe('A course at school: lessons, homework, tests'),
      naming: z.enum(['both', 'number', 'topic', 'plain']).optional().describe('How its lectures are called: both = "Lecture 4: Trees" (default), number = "Lecture 4" with the topic below, topic = "Trees" with the number below, plain = only the number'),
      needs: z.array(needKinds).optional().describe('What a part needs to be done'),
      keep: z.array(z.enum(['sheet', 'glossary'])).optional().describe('Project overview (sheet) / glossary that grow with every part; [] = none'),
      themes: z.array(z.string()).optional().describe('Research, talk: the themes papers are listed under, in order'),
      goals: z.array(z.object({ title: z.string(), date: z.string().describe('YYYY-MM-DD') })).optional().describe('Deadlines that are no exams; the whole list'),
      admission: z.number().optional().describe('Percent of the exercise points needed to be allowed into the exam; 0 = none'),
      level: z.string().optional().describe('Language: where it should lead, such as "B1"'),
      words_a_day: z.number().optional().describe('Language: new words a day; 0 = no limit'),
      finished: z.boolean().optional().describe('true = put away (no plan, a few cards still come up), only when the user says so; false = open it again'),
      prompts: z.record(z.string(), z.string()).optional().describe('How its texts are written, by id from project_plan, such as {"paper": "…"}; "" = the default'),
      write_over_all: z.enum(WHOLES.map((m) => m.id) as [ProjectWhole, ...ProjectWhole[]]).optional().describe(`Have the open Mac app write one text over the whole project: ${WHOLES.map((m) => `${m.id} (${m.name})`).join(', ')}. New documents are added to a comparison, map, sheet or glossary that is there`),
      minutes: z.number().optional().describe('With write_over_all "mock": how long the practice exam takes'),
      columns: z.array(z.string()).optional().describe('With write_over_all "compare": the columns of the table'),
      make: makeKinds.optional().describe('What is written for every part (the kind of project has a choice of its own); replaces the present one'),
      auto: z.boolean().optional().describe('Written by itself when a lecture gets its documents (default true)'),
      review_prompt: z.string().optional().describe('How lecture reviews are written; "" = the default'),
      cards_prompt: z.string().optional().describe('How its flashcard sets are made; "" = the default'),
      quiz_prompt: z.string().optional().describe('How its quizzes are made; "" = the default'),
      about: z.string().optional().describe('What Claude should know about it'),
      catch_up_until: z.string().optional().describe('YYYY-MM-DD: spread everything open until this day; "" turns it off'),
      unfinished: z.enum(['top', 'spread']).optional().describe('What happens with the tasks a day left open (project_plan names them): top = on top of the next day, spread = the whole plan moves along in its order. Only as the user says'),
      paused: z.boolean().optional(),
    },
  },
  async (a) => change((d) => projectSet(d, a)),
);
server.registerTool(
  'project_lecture',
  {
    description: 'Change one part (lecture, paper, unit, exercise …) of a study project: add Library documents to it or move them there (without "lecture" their names decide), add a new part or theme, name it, enter exercise points, set its tasks and what it needs, mark it as done (only when the user says so), or have the open Mac app write a text for it again.',
    inputSchema: {
      project: z.string(),
      lecture: z.string().optional().describe('"Lecture 5", its topic, its own name, or an id from project_plan'),
      documents: z.array(z.string()).optional().describe('Titles or ids'),
      add: z.enum(['lecture', 'exercise']).optional().describe('Add a new part (for papers and sources: a theme) called what "lecture" says'),
      to: z.enum(['old exams', 'nowhere']).optional().describe('Put the documents to the old exams (models for practice exams), or take them out of the project'),
      title: z.string().optional().describe('Its own name; "" = called by its number'),
      topic: z.string().optional().describe('What it is about, such as "Eigenvalues" (found in its file names or on its first slide by itself); "" = none'),
      theme: z.string().optional().describe('The theme it is listed under; "" = none'),
      points: z.object({ got: z.number(), of: z.number() }).optional().describe('Exercise: points reached; of 0 removes them'),
      needs: z.array(needKinds).optional().describe('What this one needs to be done; [] = like the others'),
      done: z.boolean().optional(),
      cancelled: z.boolean().optional().describe('true = it does not take place (its documents stay in it), false = it does'),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Move it to this day, only in MyStudy: MyCalendar keeps its own'),
      time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      tasks: z.array(z.string()).optional().describe('The whole list of its tasks'),
      as: z.enum(['document', 'script', 'review', 'summary', 'exercises', 'paper', 'critique', 'facts', 'chapter', 'grammar', 'reading']).optional().describe('What "documents" are used as in this lecture: the script (the app then writes only from it), or the user\'s own review, summary, exercises … (the app then doesn\'t write that one); "document" = nothing special'),
      write: makeKinds.optional(),
    },
  },
  async (a) => change((d) => projectLecture(d, a)),
);

server.registerTool(
  'exam_plan',
  { description: "Read the exam plan: days left, every lecture with read / cards known / last quiz, and today's portion (cards, quiz, reading). Without \"exam\" and with several exams it lists them.", inputSchema: { exam: z.string().optional().describe('Title or id of the exam') } },
  async (a) => text(examText(readData(), a.exam)),
);

server.registerTool(
  'exam_set',
  {
    description: 'Plan an exam, or change one (pass "exam"). The plan itself is worked out by the app every day: what was missed is spread over the days left. Deleting a plan is done by the user in the app.',
    inputSchema: {
      exam: z.string().optional().describe('Title or id of the exam to change; leave out for a new one'),
      title: z.string().optional(),
      date: z.string().optional().describe('YYYY-MM-DD'),
      folders: z.array(z.string()).optional().describe('Library folders it covers (names, paths or ids); sub-folders are included'),
      leave_out: z.array(z.string()).optional().describe('Documents whose lecture is not part of the exam (titles or ids); replaces the present list'),
      days_off: z.array(z.number().int().min(0).max(6)).optional().describe('Weekdays without studying, 0 = Sunday'),
    },
  },
  async (a) => change((d) => examSet(d, a)),
);

server.registerTool(
  'lecture',
  {
    description: 'Everything that belongs to one lecture (slides and notes with the same number in a folder): documents, cards, quizzes, summary and exercises, and what it still needs to be done. "read" marks it as read (true) or takes that back (false); only when the user says so.',
    inputSchema: { document: z.string().describe('Title or id of any document of the lecture'), read: z.boolean().optional() },
  },
  async (a) => (a.read === undefined ? text(lectureText(readData(), a.document).msg) : change((d) => lectureText(d, a.document, a.read))),
);

server.registerTool(
  'bundle_export',
  {
    description:
      'Save documents together with the flashcard sets and quizzes made from them as one MyStudy file (.mystudy) on this Mac, like "Export as a bundle" in the app. Importing it (Library → Import, or bundle_import) restores everything with the links between them; review dates and results are left out. Writes to ~/Downloads unless "to" names a folder.',
    inputSchema: {
      documents: z.array(z.string()).optional().describe('Titles or ids of Library documents'),
      project: z.string().optional().describe('Instead of documents: a whole study project with its dates, files and texts'),
      format: z.enum(['mystudy', 'zip']).optional().describe('With project: "mystudy" (default) can be imported again; "zip" holds normal files (PDF, Markdown, Anki …) that open anywhere'),
      leave_out: z.array(z.string()).optional().describe('With project: titles or ids of documents, sets and quizzes that stay out; also "Comparison" and "Topic map", or a whole part like "Lecture 3"'),
      comments: z.boolean().optional().describe('With project: comments too; default true'),
      questions: z.boolean().optional().describe('With project: questions to Claude and their answers; default like comments'),
      markings: z.boolean().optional().describe('With project: highlights, handwriting and the workspace of PDFs; default true'),
      dates: z.boolean().optional().describe('With project: days, exams, goals and the plan; default true'),
      prompts: z.boolean().optional().describe('With project, format mystudy: the user\'s own prompts and what they told Claude about it; default true'),
      notes_as: z.enum(['md', 'txt']).optional().describe('zip: pages and texts as Markdown (default) or plain text; as PDF only in the app'),
      pdfs_as: z.enum(['original', 'notes', 'workspace']).optional().describe('zip: as imported, with highlights, handwriting and comments (default), or with the workspace beside the pages'),
      cards_as: z.enum(['md', 'apkg', 'csv']).optional().describe('zip: flashcards as Markdown (default), Anki packages or CSV'),
      folders_by: z.enum(['parts', 'kinds', 'library']).optional().describe('zip: a folder for each lecture (default), for each kind of file, or as in the Library'),
      progress: z.boolean().optional().describe('With project: what is done and how well the cards are known; default false'),
      flashcards: z.boolean().optional().describe('Include the linked flashcard sets; default true (with project: sets and quizzes)'),
      quizzes: z.boolean().optional().describe('Include the linked quizzes; default true'),
      to: z.string().optional().describe('Folder to write into (default ~/Downloads); "~" works'),
    },
  },
  async (a) => {
    const d = readData();
    if (a.project?.trim()) {
      const ref = a.project.trim().toLowerCase();
      const hits = (d.projects ?? []).filter((p) => p.id === a.project || p.title.toLowerCase() === ref);
      if (hits.length !== 1) return text(`Nothing exported. ${hits.length ? 'Several projects have this name, pass the id' : 'No such project'}: ${(hits.length ? hits : d.projects ?? []).map((p) => `${p.title} (${p.id})`).join(', ') || 'there are none'}.`);
      const parts = exportParts(d, hits[0].id);
      const without: string[] = [];
      const unknown: string[] = [];
      for (const r of a.leave_out ?? []) {
        const t = r.trim().toLowerCase();
        const ids = [...parts.filter((g) => g.title.toLowerCase() === t).flatMap((g) => g.rows), ...parts.flatMap((g) => g.rows).filter((x) => x.id === r.trim() || x.title.toLowerCase() === t || x.title.toLowerCase().replace(/\.pdf$/, '') === t)].map((x) => x.id);
        if (ids.length) without.push(...ids);
        else unknown.push(r);
      }
      if (unknown.length) return text(`Nothing exported. Not in this project: ${unknown.join(', ')}. It has: ${parts.map((g) => `${g.title} (${g.rows.map((x) => x.title).join(', ')})`).join('; ')}.`);
      const o: ProjectExportOptions = { comments: a.comments ?? true, asks: a.questions, marks: a.markings, dates: a.dates, prompts: a.prompts, cards: a.flashcards ?? true, progress: a.progress ?? false, without };
      if (a.format === 'zip') {
        const sources = { file: storedFile };
        const files = zipPlan(d, hits[0].id, o, { ...ZIP_DEFAULTS, notes: a.notes_as ?? 'md', pdfs: a.pdfs_as ?? 'notes', cards: a.cards_as ?? 'md', folders: a.folders_by ?? 'parts' });
        const { bytes, problems } = await packZip(files, {
          file: storedFile,
          notes: async (i) => pdfWithComments((await storedFile(i.fileId!))!, i.comments ?? [], { marks: i.marks, ink: i.ink }),
          workspace: async (i) => (await pdfWithWorkspace({ home: i, others: [], title: (id) => d.items.find((x) => x.id === id)?.title }, sources, { layout: 'beside', lines: true, annotations: true })).bytes,
          notebook: async (i) => (await notebookPdf(i.sheets ?? [], sources, { title: i.title })).bytes,
          apkg: async (id) => ankiPackage(d, d.decks.find((k) => k.id === id)!),
        });
        return text(`Saved ${saveExport(a.to, exportName(hits[0].title), '.zip', bytes)}: the project “${hits[0].title}” as ${files.length} files.${left([...new Set(problems)])}`);
      }
      const b = projectBundle(d, hits[0].id, o);
      const { bytes, problems } = await packStudyFile(b.items, storedFile, b.extras);
      return text(`Saved ${saveExport(a.to, exportName(hits[0].title), STUDY_EXT, bytes)}: the project “${hits[0].title}” with ${b.items.length} documents, ${b.extras.decks?.length ?? 0} sets and ${b.extras.quizSets?.length ?? 0} quizzes.${left([...new Set(problems)])}`);
    }
    if (!a.documents?.length) return text('Pass documents, or a project.');
    const missing = a.documents.filter((r) => !findItem(d, r));
    if (missing.length) return text(`Nothing exported. Not found: ${missing.join(', ')}.`);
    const main = [...new Set(a.documents.map((r) => findItem(d, r)!))];
    const items = [...new Set([...main, ...main.flatMap((i) => itemsWith(i, d.items))])];
    const c = connectedTo(d, main.map((i) => i.id));
    const decks = a.flashcards === false ? [] : c.decks;
    const quizzes = a.quizzes === false ? [] : c.quizzes;
    const { bytes, problems } = await packStudyFile(items, storedFile, extrasFor(d, items, { deckIds: decks.map((k) => k.id), quizIds: quizzes.map((z) => z.id) }));
    const name = exportName(main[0].title.replace(/\.pdf$/i, '')) + (main.length > 1 ? ` and ${main.length - 1} more` : '');
    return text(`Saved ${saveExport(a.to, name, STUDY_EXT, bytes)}: ${items.map((i) => i.title).join(', ')}${decks.length ? ` · sets: ${decks.map((k) => k.title).join(', ')}` : ''}${quizzes.length ? ` · quizzes: ${quizzes.map((z) => z.title).join(', ')}` : ''}.${left([...new Set(problems)])}`);
  },
);

server.registerTool(
  'bundle_import',
  {
    description: 'Import a MyStudy file (.mystudy) from this Mac: its documents, and for a bundle its folders, flashcard sets and quizzes, linked as they were. Everything is added as new, nothing is replaced.',
    inputSchema: {
      file: z.string().describe('Path of the .mystudy file; "~" works'),
      folder: z.string().optional().describe('Library folder path to put it in (created if missing; default: top level)'),
    },
  },
  async (a) => {
    const path = a.file.trim().replace(/^~(?=$|\/)/, homedir());
    if (!existsSync(path)) return text(`No file at ${path}.`);
    try {
      const bytes = new Uint8Array(readFileSync(path));
      // checks it before a folder is made or anything is stored
      await readStudyFile(bytes, (k) => uid(STUDY_IDS[k]), null);
      const target = importFolder(readData(), a.folder);
      const s = await readStudyFile(bytes, (k) => uid(STUDY_IDS[k]), target.id);
      mkdirSync(FILES_DIR, { recursive: true });
      for (const f of s.files) writeFileSync(join(FILES_DIR, f.id), await f.bytes());
      const made = target.d.folders;
      return change((d) => ({
        d: addStudyFile({ ...d, folders: [...d.folders, ...made.filter((f) => !d.folders.some((x) => x.id === f.id))] }, s),
        msg: `Imported ${s.extras.project ? `the project “${s.extras.project.title}”: ` : ''}${s.items.map((i) => i.title).join(', ')}${s.extras.decks.length ? ` · sets: ${s.extras.decks.map((k) => k.title).join(', ')}` : ''}${s.extras.quizSets.length ? ` · quizzes: ${s.extras.quizSets.map((z) => z.title).join(', ')}` : ''}.`,
      }));
    } catch (e) {
      return text(`Couldn't import it: ${(e as Error).message}`);
    }
  },
);

registerVersionTools(server, findItem, text);

await server.connect(new StdioServerTransport());
