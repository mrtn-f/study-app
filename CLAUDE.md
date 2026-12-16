# MyStudy — project notes

React 18 + TypeScript + Vite, no UI libraries. `npm install`, then `npm run dev` → http://localhost:5183
(preview 4183, both fixed). Check with `npx tsc --noEmit -p .`, `npm test` (vitest, `tests/`) and `npm run build`.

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

## Library + window manager

- `src/components/Navigator.tsx`: folder tree, search, new page / folder / import, drag to move, double-click renames.
  Collapses to a slim 17 px bar (`ui['nav.collapsed']`).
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
  `@source` links resolve to a note + heading anchor (`resolveSource`), "Show in notes" opens it beside the card.
- SRS: SM-2 variant in `src/lib/srs.ts`. Reviews (`Review.tsx`), quizzes (`Quiz.tsx`, basic cards become MC).
- **Flashcard Workshop** (`Workshop.tsx`): sets, deck editor, new set in Card Markdown, import, format guide and
  **Deck Tailor** (Claude upgrades a CSV / Anki / text file: highlights, MC / gap cards, links into a note; then import
  or download).

## Claude

- Deck Tailor (`server/claude.ts`, `POST /api/claude/tailor`): Claude Code CLI on this Mac first (`claude -p`, override
  `CLAUDE_BIN`), else the Claude API with a key saved in Settings — stored server-side in
  `~/Library/Application Support/MyStudy/secrets.json` (0600), never sent to the browser or put in git.
- Connector: `mcp/server.ts` → `mcp/study-mcp.mjs` (`npm run build:mcp`), registered as `my-study`. Setup and tools:
  `docs/CONNECTOR.md`.

## MyCalendar link

`server/calendar.ts` reads MyCalendar's data file (override `MYCALENDAR_DATA_FILE`) for today's appointments and habits
on the start page, and ticks the one habit picked in Settings when today's reviews are done. Nothing else is written.
