# Claude connector (my-study MCP server)

`mcp/server.ts` is a local MCP server that lets Claude read your library and create flashcard sets in it. It is
bundled to `mcp/study-mcp.mjs` by `npm run build:mcp` (runs automatically on `npm install` and `npm run build`; the
bundle is git-ignored). It reads and writes the same data file as the app, and the open app picks up changes within a
few seconds.

**Settings → Claude connector** in the app shows both snippets below with the real paths filled in.

## Tools

| Tool | What it does |
| --- | --- |
| `study_overview` | Folders, notes, PDFs and sets with card counts. |
| `flashcards_format_guide` | The Card Markdown reference. Claude reads it before writing a set. |
| `flashcards_import_set` | Imports a set written in Card Markdown (or CSV). Optional `note`: a lecture note in Markdown that is imported too, with every `[[#Section]]` link pointing into it. |
| `notes_import_markdown` | Imports a Markdown note into a folder. |
| `notes_write_note` | Writes a note into the Notes section (quick notes), optionally into a collection (made if missing) and pinned. |
| `notes_read` | Reads a note with its headings, to link new cards to an existing note. For a PDF it returns the excerpts and notes from its workspace; for a notebook its typed text boxes and which PDF pages / images it holds (handwriting itself is not readable). |
| `flashcards_export_set` | Exports a set as Card Markdown. |

Example prompt: *"Here are my lecture slides on photosynthesis. Write a lecture note and a flashcard set linked to it
and import both into MyStudy, folder Biology."*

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
