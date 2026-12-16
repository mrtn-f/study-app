/**
 * MyStudy connector for Claude (MCP, stdio) — create flashcard sets and lecture notes straight in the app.
 *
 * Works on ~/Library/Application Support/MyStudy/data/study-data.json (server/paths.ts, same file the app uses).
 * Every write bumps `rev`; the open app notices within a few seconds and reloads.
 *
 * Build: npm run build:mcp → mcp/study-mcp.mjs. Register: see docs/CONNECTOR.md.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readData, update } from '../server/store';
import type { Dataset, Item } from '../src/types';
import { parseCardMarkdown, toCardMarkdown, type ParseResult } from '../src/lib/cardFormat';
import { importParsed, parseCardCsv } from '../src/lib/importers';
import { CARD_FORMAT_GUIDE } from '../src/lib/formatGuide';
import { headingsOf, uid } from '../src/lib/ids';
import { DECK_COLORS } from '../src/lib/palette';
import { dueCount } from '../src/lib/srs';

const server = new McpServer({ name: 'my-study', version: '0.1.0' });
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

function folderByName(d: Dataset, name: string | undefined): { d: Dataset; id: string | null } {
  if (!name?.trim()) return { d, id: null };
  const f = d.folders.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  if (f) return { d, id: f.id };
  const nf = { id: uid('f'), name: name.trim(), parentId: null, color: DECK_COLORS[d.folders.length % DECK_COLORS.length], createdAt: Date.now() };
  return { d: { ...d, folders: [...d.folders, nf] }, id: nf.id };
}

/** create or replace a note by title; returns the item */
function upsertNote(d: Dataset, title: string, markdown: string, folderId: string | null): { d: Dataset; item: Item } {
  const now = Date.now();
  const existing = d.items.find((i) => i.kind === 'note' && i.title.toLowerCase() === title.trim().toLowerCase());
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
  { description: 'List what is in MyStudy: folders, notes and PDFs (with ids and section headings), and flashcard sets with card counts and how many are due today.', inputSchema: {} },
  async () => {
    const d = readData();
    const folder = (id: string | null) => d.folders.find((f) => f.id === id)?.name ?? '—';
    const lines = ['# MyStudy', '', '## Library folders', ...d.folders.filter((f) => f.space !== 'pages').map((f) => `- ${f.name} (${f.id})`), '', '## Notes collections (the Notes section)', ...d.folders.filter((f) => f.space === 'pages').map((f) => `- ${f.name} (${f.id})`), '', '## Notes & files'];
    for (const i of d.items) {
      if (i.draft) continue;
      const hs = i.kind === 'note' && i.content ? headingsOf(i.content).map((h) => h.text) : [];
      lines.push(`- [${i.space === 'pages' ? 'Notes section' : i.kind}] ${i.title} (${i.id}) · ${i.space === 'pages' ? 'collection' : 'folder'} ${folder(i.folderId)}${i.pinned ? ' · pinned' : ''}${hs.length ? ` · sections: ${hs.slice(0, 30).join(' | ')}` : ''}`);
    }
    lines.push('', '## Flashcard sets');
    for (const k of d.decks) {
      const cs = d.cards.filter((c) => c.deckId === k.id);
      lines.push(`- ${k.title} (${k.id}) · ${cs.length} cards · ${dueCount(cs, d.settings.newPerDay)} due today · folder ${folder(k.folderId)}`);
    }
    return text(lines.join('\n'));
  },
);

server.registerTool(
  'flashcards_format_guide',
  { description: 'The MyStudy Card Markdown format (card types Q / MC / GAP / TF, ==highlights==, {{gaps}}, math, @source links to note sections) and the CSV alternative. Read this before writing cards.', inputSchema: {} },
  async () => text(CARD_FORMAT_GUIDE),
);

server.registerTool(
  'flashcards_import_set',
  {
    description:
      'Create a new flashcard set in MyStudy (or add cards to an existing one) from Card Markdown or CSV. Optionally import the lecture notes the cards belong to in the same call: the note is created first, so "@source [[#Section]]" links on the cards jump to that section in the app. Returns what was imported and any format problems.',
    inputSchema: {
      cards: z.string().describe('The cards in MyStudy Card Markdown (see flashcards_format_guide) or CSV'),
      format: z.enum(['markdown', 'csv']).optional().describe('Default: markdown'),
      title: z.string().optional().describe('Set title (overrides "deck:" in the front matter)'),
      folder: z.string().optional().describe('Library folder name (created if missing)'),
      lecture: z
        .object({ title: z.string(), markdown: z.string().describe('The lecture note in Markdown; use ## headings for the sections the cards link to') })
        .optional()
        .describe('Lecture notes to import together with the set; becomes the default source for [[#Section]] links'),
      source_note: z.string().optional().describe('Title or id of an existing note to use as default source instead'),
      into_set: z.string().optional().describe('Title or id of an existing set to add the cards to'),
    },
  },
  async (a) => {
    const parsed: ParseResult = a.format === 'csv' ? parseCardCsv(a.cards) : parseCardMarkdown(a.cards);
    if (!parsed.cards.length) return text(`Nothing imported. Problems:\n${parsed.errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}`);
    let summary = '';
    update((d0) => {
      let { d, id: folderId } = folderByName(d0, a.folder ?? parsed.meta.folder);
      let sourceItemId: string | undefined;
      if (a.lecture) {
        const r = upsertNote(d, a.lecture.title, a.lecture.markdown, folderId);
        d = r.d;
        sourceItemId = r.item.id;
      } else if (a.source_note) sourceItemId = findItem(d, a.source_note)?.id;
      const into = a.into_set ? findDeck(d, a.into_set) : undefined;
      const res = importParsed(d, parsed, { title: a.title, folderId, sourceItemId, intoDeckId: into?.id, origin: 'Claude connector' });
      const linked = res.cards.filter((c) => c.source?.anchor || c.source?.page).length;
      const unresolved = res.cards.filter((c) => c.source?.anchor && c.source.itemId && !headingsOf(d.items.find((i) => i.id === c.source!.itemId)?.content ?? '').some((h) => h.slug === c.source!.anchor)).length;
      summary =
        `${into ? 'Added' : 'Created'} "${res.deck.title}" with ${res.cards.length} cards` +
        ` (${['basic', 'mc', 'gap', 'tf'].map((t) => `${res.cards.filter((c) => c.type === t).length} ${t}`).join(', ')}).` +
        (a.lecture ? ` Lecture note "${a.lecture.title}" imported.` : '') +
        (linked ? ` ${linked} cards link to a note section${unresolved ? ` (${unresolved} section names did not match a heading)` : ''}.` : '');
      return {
        ...d,
        folders: res.folders,
        decks: into ? d.decks.map((x) => (x.id === res.deck.id ? res.deck : x)) : [...d.decks, res.deck],
        cards: [...d.cards, ...res.cards],
      };
    });
    const warn = parsed.errors.length ? `\nSkipped / problems:\n${parsed.errors.map((e) => `- line ${e.line}: ${e.message}`).join('\n')}` : '';
    return text(summary + ' It shows up in the app within a few seconds.' + warn);
  },
);

server.registerTool(
  'notes_import_markdown',
  {
    description: 'Create (or replace, by title) a note in MyStudy from Markdown — e.g. lecture notes. Use ## headings for sections; flashcards can link to them with @source [[Title#Heading]].',
    inputSchema: { title: z.string(), markdown: z.string(), folder: z.string().optional() },
  },
  async (a) => {
    let msg = '';
    update((d0) => {
      const { d, id } = folderByName(d0, a.folder);
      const r = upsertNote(d, a.title, a.markdown, id);
      msg = `Note "${r.item.title}" saved (${r.item.id}) with ${headingsOf(a.markdown).length} sections.`;
      return r.d;
    });
    return text(msg);
  },
);

server.registerTool(
  'notes_read',
  { description: 'Read a note from MyStudy (Markdown) by title or id — to write flashcards about it. For a PDF it returns the excerpts and notes from its workspace; for a handwritten notebook its typed text boxes and which PDF pages / images it holds.', inputSchema: { note: z.string() } },
  async (a) => {
    const d = readData();
    const i = findItem(d, a.note);
    if (!i) return text(`No note called "${a.note}". Use study_overview to see the titles.`);
    if (i.kind === 'pdf' && i.excerpts?.length)
      return text(
        `# ${i.title} — workspace\n\n` +
          i.excerpts.map((e) => (e.kind === 'excerpt' ? `> ${e.text}${e.page ? ` (p. ${e.page})` : ''}${e.note ? `\n\n${e.note}` : ''}` : `Note: ${e.text}`)).join('\n\n'),
      );
    if (i.kind === 'notebook') {
      const pages = (i.sheets ?? []).map((s, n) => {
        const bits = [s.bg ? (s.bg.kind === 'pdf' ? `PDF page ${s.bg.page}` : 'an image as paper') : `${s.template} paper`, `${s.ink.length} handwritten strokes`];
        if (s.images?.length) bits.push(`${s.images.length} image(s)`);
        const typed = (s.texts ?? []).map((t) => t.text.trim()).filter(Boolean);
        return `## Page ${n + 1} (${bits.join(', ')})${typed.length ? `\n${typed.join('\n')}` : ''}`;
      });
      return text(`# ${i.title} (notebook — handwriting can't be read here, only typed text)\n\n${pages.join('\n\n')}`);
    }
    if (i.kind !== 'note') return text(`"${i.title}" is a ${i.kind}; only notes can be read here.`);
    return text(`# ${i.title}\n\n${i.content ?? ''}`);
  },
);

server.registerTool(
  'notes_write_note',
  {
    description:
      'Write a note into the Notes section of MyStudy (quick notes, separate from the Library), optionally into a collection (created with a colour if missing). Markdown: headings, lists, - [ ] to-dos, ==highlights==, $math$, code blocks, [[links]] to other notes. Replaces a Notes note with the same title.',
    inputSchema: { title: z.string(), markdown: z.string(), collection: z.string().optional().describe('Collection name in Notes'), pinned: z.boolean().optional() },
  },
  async (a) => {
    let msg = '';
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
        ? { ...old, content: a.markdown, folderId: cid ?? old.folderId, pinned: a.pinned ?? old.pinned, updatedAt: now }
        : { id: uid('n'), kind: 'note', space: 'pages', title: a.title.trim(), folderId: cid, content: a.markdown, pinned: a.pinned || undefined, createdAt: now, updatedAt: now };
      msg = `Note "${item.title}" ${old ? 'updated' : 'added'} in Notes${a.collection ? ` (collection ${a.collection.trim()})` : ''}.`;
      return { ...d, items: old ? d.items.map((i) => (i.id === item.id ? item : i)) : [...d.items, item] };
    });
    return text(msg);
  },
);

server.registerTool(
  'flashcards_export_set',
  { description: 'Get a flashcard set as Card Markdown (to review, improve or extend it, then re-import with flashcards_import_set).', inputSchema: { set: z.string().describe('Title or id') } },
  async (a) => {
    const d = readData();
    const k = findDeck(d, a.set);
    if (!k) return text(`No set called "${a.set}".`);
    const src = d.items.find((i) => i.id === k.sourceItemId)?.title;
    const md = toCardMarkdown(
      { deck: k.title, description: k.description, source: src },
      d.cards.filter((c) => c.deckId === k.id),
      (id) => d.items.find((i) => i.id === id)?.title,
    );
    return text(md);
  },
);

await server.connect(new StdioServerTransport());
