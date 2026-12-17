# Claude connector (my-study MCP server)

`mcp/server.ts` is a local MCP server that lets Claude read your library and create flashcard sets in it. It is
bundled to `mcp/study-mcp.mjs` by `npm run build:mcp` (runs automatically on `npm install` and `npm run build`; the
bundle is git-ignored). It reads and writes the same data file as the app, and the open app picks up changes within a
few seconds.

**Settings → Claude connector** in the app shows both snippets below with the real paths filled in.

## Tools

The server also sends **instructions** (`INSTRUCTIONS` in `mcp/server.ts`) that every Claude chat gets when it
connects: what MyStudy is, that cards and quiz questions are written in Card Markdown (read the format guide first),
the language rule (write in the language of the source material, keywords stay English) and how to file sets into
supersets.

| Tool | What it does |
| --- | --- |
| `study_overview` | Library folders, notes, PDFs (with sections), Notes collections and quick notes, supersets, sets (due today, active / inactive) and quizzes. |
| `flashcards_format_guide` | The Card Markdown reference incl. the language rule. Claude reads it before writing cards or quiz questions. |
| `flashcards_import_set` | Imports a set written in Card Markdown (or CSV). Optional `lecture`: a note imported too, with every `[[#Section]]` link pointing into it. `superset`: a path like `Uni / Semester 3 / Algorithms` (created if missing); `inactive`. |
| `flashcards_organize` | Moves a set into a superset (or to the top level), makes it active / inactive, renames it. (In the app, sets and whole supersets are dragged between the Active and Inactive sections.) |
| `quiz_create` | Creates a quiz from Card Markdown, linked to the notes / PDFs it covers and filed under their folder. |
| `notes_import_markdown` | Imports a Markdown note into a Library folder, or into the Notes section (`space: "pages"`). |
| `notes_write_note` | Writes a note into the Notes section (quick notes), optionally into a collection (made if missing) and pinned. |
| `notes_read` | Reads a note with its headings, to link new cards to an existing note. For a PDF it returns the excerpts and notes from its workspace; for a notebook its typed text boxes and which PDF pages / images it holds (handwriting itself is not readable). |
| `flashcards_export_set` | Exports a set as Card Markdown. |
| `backups_list` | Lists the backups on this Mac and connected drives (date, place, pages / sets / cards / files). Read-only: restoring is done in the app (Settings → Backups and Bin → Restore…). |

**Keep the connector in step with the app:** whenever the app gets a feature, update `INSTRUCTIONS`, the overview and
the tools here (and this table) in the same change — not only for flashcard features.

Example prompts: *"Here are my lecture slides on photosynthesis. Write a lecture note and a flashcard set linked to it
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

After changing the tools, run `npm run build:mcp` and start a new chat.
