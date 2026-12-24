/*
 * Pure dataset changes behind the connector's tools for quizzes, the Notes section (Pages), the Bin, supersets and
 * Library files and folders (library_organize), comments beside notes and PDFs (comments) and the workspace of a PDF
 * (pdf_workspace).
 * mcp/server.ts wires them to MCP tools; tests/connector.test.ts covers them. Each returns the new dataset (unchanged
 * when nothing could be done) and the message Claude gets back.
 */
import type { BinEntry, Dataset, DeckGroup, Excerpt, Folder, Item, LinkEnd, NoteComment, QuizSet } from '../src/types';
import { addComment, commentBody, patchComment, removeComment, resolveComment, restoreComment, strip, tidyQuote, onWhat } from '../src/lib/comments';
import { binOf, daysLeft, restoreOf } from '../src/lib/bin';
import { toCardMarkdown } from '../src/lib/cardFormat';
import { copyToLibrary, leftLabel, TEMP_CHOICES } from '../src/lib/spaces';
import { decksInGroup, ensureGroupPath, groupPath, moveGroup, pathLabel, removeGroup, setActive } from '../src/lib/supersets';
import { folderPath, openAttempt, quizDue, dueLabel, quizFromMarkdown } from '../src/lib/quizzes';
import { uid } from '../src/lib/ids';
import { binNotes, exportFiles, moveNotes, pinNotes } from '../src/lib/noteBatch';
import { setSidebar, sidebarIds } from '../src/lib/sidebarNotes';
import { addLink, boardOf, boardPatch, CARD_COLORS, endLabel, LINK_COLORS, marksInOrder, membersOf, workspaceMarkdown } from '../src/lib/pdfWorkspace';
import { DECK_COLORS } from '../src/lib/palette';
import { placePinned, sortPinned } from '../src/lib/notes';
import { copyEntries, moveEntries, renameEntry, setStar, type Picked } from '../src/lib/explorer';

export interface Out {
  d: Dataset;
  msg: string;
}

const lc = (s: string) => s.trim().toLowerCase();
const slash = (d: Dataset, groupId: string | null | undefined) => pathLabel(d, groupId).replace(/ › /g, ' / ');
const fpath = (d: Dataset, id: string | null) =>
  folderPath(d, id)
    .map((f) => f.name)
    .join(' / ');

/** by id, else by (case-insensitive) title; an ambiguous title is an error that lists the ids */
function pick<T extends { id: string }>(list: T[], ref: string, name: (x: T) => string, what: string): { hit?: T; err?: string } {
  const byId = list.find((x) => x.id === ref.trim());
  if (byId) return { hit: byId };
  const hits = list.filter((x) => lc(name(x)) === lc(ref));
  if (hits.length === 1) return { hit: hits[0] };
  if (hits.length > 1) return { err: `Several ${what}s are called "${ref.trim()}": ${hits.map((x) => x.id).join(', ')}. Pass the id.` };
  return { err: `No ${what} called "${ref.trim()}". Use study_overview to see the names.` };
}

/* ------------------------------------------------------------------------------------------------ quizzes */

export function quizRead(d: Dataset, ref: string, now = Date.now()): string {
  const { hit: z, err } = pick(d.quizSets, ref, (x) => x.title, 'quiz');
  if (!z) return err!;
  const docs = z.sourceItemIds.map((id) => d.items.find((i) => i.id === id)?.title).filter(Boolean) as string[];
  const md = toCardMarkdown({ deck: z.title, description: z.description, folder: fpath(d, z.folderId) || undefined }, z.questions, (id) => d.items.find((i) => i.id === id)?.title, { asks: true });
  const attempts = d.quizzes.filter((q) => q.quizId === z.id && q.total > 0).sort((a, b) => b.at - a.at);
  const info = [
    `Quiz "${z.title}" (${z.id}) · ${z.questions.length} questions · filed under ${fpath(d, z.folderId) || 'no folder'}`,
    docs.length ? `Documents: ${docs.join(', ')}` : 'Documents: none linked',
    `Next due: ${dueLabel(quizDue(d, z), now)}${openAttempt(d, z.id) ? ' · an attempt is unfinished' : ''}`,
    attempts.length
      ? `Attempts (newest first): ${attempts
          .slice(0, 10)
          .map((q) => `${new Date(q.at).toISOString().slice(0, 10)} ${q.answered >= q.total ? `${q.correct}/${q.total}` : `unfinished ${q.answered}/${q.total}`}`)
          .join(' · ')}`
      : 'Not taken yet.',
  ];
  return `${info.join('\n')}\n\n${md}`;
}

export interface QuizChange {
  quiz: string;
  rename?: string;
  description?: string;
  folder?: string;
  documents?: string[];
  add_questions?: string;
  replace_questions?: string;
}

export function quizUpdate(d: Dataset, a: QuizChange): Out {
  const { hit: z, err } = pick(d.quizSets, a.quiz, (x) => x.title, 'quiz');
  if (!z) return { d, msg: err! };
  let next: QuizSet = { ...z };
  const done: string[] = [];
  const problems: string[] = [];
  if (a.documents) {
    const found = a.documents.map((r) => pick(d.items, r, (i) => i.title, 'document'));
    for (const f of found) if (f.err) problems.push(f.err);
    next.sourceItemIds = found.flatMap((f) => (f.hit ? [f.hit.id] : []));
    done.push(`linked to ${next.sourceItemIds.length} document(s)`);
  }
  const sources = next.sourceItemIds.map((id) => d.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const md = a.replace_questions ?? a.add_questions;
  if (md !== undefined) {
    const { quiz: parsed, errors } = quizFromMarkdown(d, md, { sources, folderId: next.folderId });
    for (const e of errors) problems.push(`line ${e.line}: ${e.message}`);
    if (!parsed.questions.length) return { d, msg: `Nothing changed — no questions found.${problems.length ? `\n${problems.map((p) => `- ${p}`).join('\n')}` : ''}` };
    next.questions = a.replace_questions !== undefined ? parsed.questions : [...next.questions, ...parsed.questions];
    done.push(a.replace_questions !== undefined ? `questions replaced (${parsed.questions.length})` : `${parsed.questions.length} questions added`);
  }
  if (a.folder !== undefined) {
    if (!a.folder.trim()) {
      next.folderId = null;
      done.push('filed under no folder');
    } else {
      const f = pick(
        d.folders.filter((x) => x.space !== 'pages'),
        a.folder,
        (x) => x.name,
        'Library folder',
      );
      if (f.hit) {
        next.folderId = f.hit.id;
        done.push(`filed under ${fpath(d, f.hit.id)}`);
      } else problems.push(f.err!);
    }
  }
  if (a.rename?.trim()) {
    next.title = a.rename.trim();
    done.push(`renamed to "${next.title}"`);
  }
  if (a.description !== undefined) {
    next.description = a.description.trim() || undefined;
    done.push('description set');
  }
  if (!done.length) return { d, msg: `Nothing changed.${problems.length ? ` ${problems.join(' ')}` : ''}` };
  next = { ...next, updatedAt: Date.now() };
  return {
    d: { ...d, quizSets: d.quizSets.map((x) => (x.id === z.id ? next : x)) },
    msg: `Quiz "${z.title}": ${done.join(', ')}.${problems.length ? `\nProblems:\n${problems.map((p) => `- ${p}`).join('\n')}` : ''}`,
  };
}

/** like the app's Delete: the quiz and its results go for good (quizzes have no Bin) */
export function quizDelete(d: Dataset, ref: string): Out {
  const { hit: z, err } = pick(d.quizSets, ref, (x) => x.title, 'quiz');
  if (!z) return { d, msg: err! };
  const n = d.quizzes.filter((q) => q.quizId === z.id).length;
  return {
    d: { ...d, quizSets: d.quizSets.filter((x) => x.id !== z.id), quizzes: d.quizzes.filter((q) => q.quizId !== z.id) },
    msg: `Quiz "${z.title}" deleted with ${n} result(s).`,
  };
}

/* ------------------------------------------------------------------------------------------------ Notes section */

export const TEMP_LABELS = TEMP_CHOICES.map((c) => c.label);

export interface PageChange {
  note: string;
  rename?: string;
  pinned?: boolean;
  /** place among the pinned notes, 1 = first (pins the note if needed), like dragging it in the app */
  pin_position?: number;
  /** add to (true) / take off (false) the ⌘N sidebar */
  sidebar?: boolean;
  /** one of TEMP_LABELS, or 'keep' to make it permanent */
  temporary?: string;
  collection?: string;
  copy_to_library?: string;
}

function ensureCollection(d: Dataset, name: string): { d: Dataset; id: string } {
  const c = d.folders.find((f) => f.space === 'pages' && lc(f.name) === lc(name));
  if (c) return { d, id: c.id };
  const nc: Folder = { id: uid('f'), name: name.trim(), parentId: null, color: DECK_COLORS[d.folders.length % DECK_COLORS.length], createdAt: Date.now(), space: 'pages' };
  return { d: { ...d, folders: [...d.folders, nc] }, id: nc.id };
}

export interface NotesBulk {
  notes: string[];
  action: 'move' | 'pin' | 'unpin' | 'delete' | 'export';
  /** move: collection name ("" = none; created if missing) */
  collection?: string;
  /** export: 'md' (default) or 'txt' */
  format?: 'md' | 'txt';
}

/** several Notes-section notes at once (like multi-select in the app): move, pin / unpin, delete (Bin) or export */
export function notesBulk(d0: Dataset, a: NotesBulk, now = Date.now()): Out & { text?: string } {
  const pool = d0.items.filter((i) => i.space === 'pages' && !i.draft);
  const found: Item[] = [];
  const errs: string[] = [];
  for (const ref of a.notes) {
    const { hit, err } = pick(pool, ref, (i) => i.title, 'note in the Notes section');
    if (hit) !found.includes(hit) && found.push(hit);
    else errs.push(err!);
  }
  if (errs.length) return { d: d0, msg: `Nothing changed. ${errs.join(' ')}` };
  if (!found.length) return { d: d0, msg: 'No notes given.' };
  const ids = found.map((n) => n.id);
  const label = `${found.length} note${found.length === 1 ? '' : 's'}`;
  switch (a.action) {
    case 'move': {
      if (a.collection === undefined) return { d: d0, msg: 'Pass "collection" (a name, or "" for none).' };
      if (!a.collection.trim()) return { d: moveNotes(d0, ids, null, now), msg: `${label} taken out of their collections.` };
      const r = ensureCollection(d0, a.collection);
      return { d: moveNotes(r.d, ids, r.id, now), msg: `${label} moved to collection ${a.collection.trim()}.` };
    }
    case 'pin':
    case 'unpin':
      return { d: pinNotes(d0, ids, a.action === 'pin'), msg: `${label} ${a.action === 'pin' ? 'pinned' : 'unpinned'}.` };
    case 'delete': {
      const r = binNotes(d0, ids, now);
      return { d: r.data, msg: `${label} moved to the Bin (restorable for 14 days).` };
    }
    case 'export': {
      const files = exportFiles(found, d0.folders, { format: a.format ?? 'md', title: true, images: false, together: true });
      return { d: d0, msg: `${label} as ${a.format === 'txt' ? 'plain text' : 'Markdown'} (pictures left out):`, text: files[0].text };
    }
  }
}

export function pageOrganize(d0: Dataset, a: PageChange, now = Date.now()): Out {
  const { hit: page, err } = pick(
    d0.items.filter((i) => i.space === 'pages' && !i.draft),
    a.note,
    (i) => i.title,
    'note in the Notes section',
  );
  if (!page) return { d: d0, msg: err! };
  let d = d0;
  const patch: Partial<Item> = {};
  const done: string[] = [];
  if (a.rename?.trim()) {
    patch.title = a.rename.trim();
    patch.autoTitle = undefined;
    done.push(`renamed to "${patch.title}"`);
  }
  if (a.pinned !== undefined) {
    patch.pinned = a.pinned || undefined;
    done.push(a.pinned ? 'pinned' : 'unpinned');
  }
  if (a.sidebar !== undefined) {
    const on = sidebarIds(d).includes(page.id);
    if (on !== a.sidebar) d = setSidebar(d, page.id, a.sidebar);
    done.push(a.sidebar ? 'on the ⌘N sidebar' : 'off the ⌘N sidebar');
  }
  if (a.temporary !== undefined) {
    if (lc(a.temporary) === 'keep') {
      patch.expiresAt = undefined;
      done.push('kept (no longer temporary)');
    } else {
      const c = TEMP_CHOICES.find((x) => lc(x.label) === lc(a.temporary!));
      if (!c) return { d: d0, msg: `"${a.temporary}" is not a choice. Use one of: ${TEMP_LABELS.join(', ')}, or keep.` };
      patch.expiresAt = now + c.ms;
      done.push(`temporary: goes to the Bin ${leftLabel(patch.expiresAt, now)}`);
    }
  }
  if (a.collection !== undefined) {
    if (a.collection.trim()) {
      const r = ensureCollection(d, a.collection);
      d = r.d;
      patch.folderId = r.id;
      done.push(`moved to collection ${a.collection.trim()}`);
    } else {
      patch.folderId = null;
      done.push('taken out of its collection');
    }
  }
  if (Object.keys(patch).length) d = { ...d, items: d.items.map((i) => (i.id === page.id ? { ...i, ...patch, updatedAt: now } : i)) };
  if (a.copy_to_library !== undefined) {
    let folderId: string | null = null;
    if (a.copy_to_library.trim()) {
      const f = pick(
        d.folders.filter((x) => x.space !== 'pages'),
        a.copy_to_library,
        (x) => x.name,
        'Library folder',
      );
      if (!f.hit) return { d: d0, msg: f.err! };
      folderId = f.hit.id;
    }
    const r = copyToLibrary(d, page.id, folderId);
    d = r.data;
    done.push(`copied to the Library${folderId ? ` (${fpath(d, folderId)})` : ''} as ${r.id}`);
  }
  if (a.pin_position !== undefined && a.pinned !== false) {
    const others = sortPinned(d.items.filter((i) => i.space === 'pages')).filter((i) => i.id !== page.id);
    const k = Math.max(1, Math.round(a.pin_position)) - 1;
    d = placePinned(d, page.id, others[k]?.id ?? null);
    done.push(`pinned at place ${Math.min(k, others.length) + 1} of ${others.length + 1}`);
  }
  if (!done.length) return { d: d0, msg: 'Nothing to change.' };
  return { d, msg: `"${page.title}": ${done.join(', ')}.` };
}

/* ------------------------------------------------------------------------------------------------ Bin */

export type BinKind = 'note' | 'file' | 'folder' | 'set';

export function binList(d: Dataset, now = Date.now()): string {
  if (!d.bin.length) return 'The Bin is empty.';
  const what = (e: BinEntry) =>
    e.kind === 'deck' ? `set, ${e.cards.length} cards` : e.kind === 'folder' ? `folder with ${e.items.length} item(s), ${e.decks.length} set(s)` : e.items[0]?.space === 'pages' ? 'note (Notes section)' : (e.items[0]?.kind ?? 'item');
  return [
    `# Bin (${d.bin.length}) — entries are removed for good after 14 days`,
    ...d.bin.map((e) => `- ${e.title} (${e.id}) · ${what(e)} · deleted ${new Date(e.deletedAt).toISOString().slice(0, 10)} · ${daysLeft(e, now)} day(s) left`),
  ].join('\n');
}

/** move a note / file / folder (Library folder or Notes collection) / set to the Bin, like ⌫ in the app */
export function binMove(d: Dataset, kind: BinKind, ref: string): Out {
  if (kind === 'set') {
    const { hit, err } = pick(d.decks, ref, (k) => k.title, 'set');
    if (!hit) return { d, msg: err! };
    const r = binOf(d, 'deck', hit.id);
    return { d: r.data, msg: `Set "${hit.title}" moved to the Bin (${r.entryId}); restorable for 14 days.` };
  }
  if (kind === 'folder') {
    const { hit, err } = pick(d.folders, ref, (f) => f.name, 'folder or collection');
    if (!hit) return { d, msg: err! };
    const r = binOf(d, 'folder', hit.id);
    const e = r.data.bin[0];
    return { d: r.data, msg: `${hit.space === 'pages' ? 'Collection' : 'Folder'} "${hit.name}" moved to the Bin with ${e.items.length} item(s) and ${e.decks.length} set(s) (${r.entryId}); restorable for 14 days.` };
  }
  const list = d.items.filter((i) => !i.draft && (kind === 'note' ? i.kind === 'note' : i.kind !== 'note'));
  const { hit, err } = pick(list, ref, (i) => i.title, kind);
  if (!hit) return { d, msg: err! };
  const r = binOf(d, 'item', hit.id);
  return { d: r.data, msg: `"${hit.title}" moved to the Bin (${r.entryId}); restorable for 14 days.` };
}

export function binRestore(d: Dataset, ref: string): Out {
  const { hit, err } = pick(d.bin, ref, (e) => e.title, 'Bin entry');
  if (!hit) return { d, msg: err!.replace('Use study_overview', 'Use bin_list') };
  return { d: restoreOf(d, hit.id), msg: `"${hit.title}" restored.` };
}

/* ------------------------------------------------------------------------------------------------ supersets */

/** a superset by id, by path ("Uni / Semester 3") or by a unique title — never creates one */
export function findGroup(d: Dataset, ref: string): { hit?: DeckGroup; err?: string } {
  const byId = d.deckGroups.find((g) => g.id === ref.trim());
  if (byId) return { hit: byId };
  const parts = ref
    .split(/\s*(?:\/|›|>)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    let parent: string | null = null;
    let g: DeckGroup | undefined;
    for (const t of parts) {
      g = d.deckGroups.find((x) => x.parentId === parent && lc(x.title) === lc(t));
      if (!g) return { err: `No superset "${ref.trim()}". Use study_overview to see the supersets.` };
      parent = g.id;
    }
    return { hit: g };
  }
  return pick(d.deckGroups, ref, (g) => g.title, 'superset');
}

export interface SupersetChange {
  superset: string;
  action: 'create' | 'rename' | 'move' | 'remove' | 'activate' | 'deactivate';
  /** rename: the new title; move: the new parent path ("" = top level) */
  to?: string;
}

export function supersetManage(d: Dataset, a: SupersetChange): Out {
  if (a.action === 'create') {
    const had = findGroup(d, a.superset).hit;
    const r = ensureGroupPath(d, a.superset);
    if (!r.id) return { d, msg: 'Give a superset path, e.g. "Uni / Semester 3".' };
    return { d: r.d, msg: had ? `Superset ${slash(r.d, r.id)} already exists (${r.id}).` : `Superset ${slash(r.d, r.id)} created (${r.id}).` };
  }
  const { hit: g, err } = findGroup(d, a.superset);
  if (!g) return { d, msg: err! };
  const label = slash(d, g.id);
  if (a.action === 'rename') {
    const t = a.to?.trim();
    if (!t) return { d, msg: 'rename needs "to": the new title.' };
    if (d.deckGroups.some((x) => x.id !== g.id && x.parentId === g.parentId && lc(x.title) === lc(t))) return { d, msg: `There already is a superset "${t}" next to it.` };
    const out = { ...d, deckGroups: d.deckGroups.map((x) => (x.id === g.id ? { ...x, title: t, updatedAt: Date.now() } : x)) };
    return { d: out, msg: `Superset ${label} renamed to ${slash(out, g.id)}.` };
  }
  if (a.action === 'move') {
    let dd = d;
    let parentId: string | null = null;
    if (a.to?.trim()) {
      const p = ensureGroupPath(d, a.to);
      dd = p.d;
      parentId = p.id;
    }
    if (parentId && (parentId === g.id || groupPath(dd, parentId).some((x) => x.id === g.id))) return { d, msg: `Can't move ${label} into itself.` };
    const out = moveGroup(dd, g.id, parentId);
    return { d: out, msg: `Superset moved: ${label} → ${slash(out, g.id)}.` };
  }
  if (a.action === 'remove') {
    const out = removeGroup(d, g.id);
    const up = g.parentId ? slash(d, g.parentId) : 'the top level';
    return { d: out, msg: `Superset ${label} removed; its sets and supersets moved up to ${up}. No cards were deleted.` };
  }
  const decks = decksInGroup(d, g.id);
  if (!decks.length) return { d, msg: `Superset ${label} holds no sets.` };
  const active = a.action === 'activate';
  return { d: setActive(d, decks.map((k) => k.id), active), msg: `${decks.length} set(s) in ${label} made ${active ? 'active' : 'inactive'}.` };
}

/* ------------------------------------------------------------------------------------------------ Library files */

export interface LibraryChange {
  /** what to change: a Library file (note, PDF, image, notebook) or folder — title / name, path, or id */
  target?: string;
  kind: 'file' | 'folder';
  action: 'create_folder' | 'rename' | 'move' | 'copy' | 'star' | 'unstar';
  /** not used by star / unstar; rename: the new name; move / copy: the destination folder path ("" = top level, created if missing); create_folder: the path */
  to?: string;
}

/** a Library folder by id, exact path ("Uni / Algebra") or unique name */
function libFolder(d: Dataset, ref: string): { hit?: Folder; err?: string } {
  const lib = d.folders.filter((f) => f.space !== 'pages');
  const byPath = lib.find((f) => lc(fpath(d, f.id)) === lc(ref.replace(/\s*\/\s*/g, ' / ')));
  if (byPath) return { hit: byPath };
  return pick(lib, ref, (f) => f.name, 'Library folder');
}

/** a Library folder path, created as needed; "" = top level */
export function ensureLibraryPath(d: Dataset, path: string): { d: Dataset; id: string | null } {
  let parent: string | null = null;
  let out = d;
  for (const name of path.split('/').map((x) => x.trim()).filter(Boolean)) {
    const hit = out.folders.find((f) => f.space !== 'pages' && f.parentId === parent && lc(f.name) === lc(name));
    if (hit) parent = hit.id;
    else {
      const f: Folder = { id: uid('f'), name, parentId: parent, color: DECK_COLORS[out.folders.length % DECK_COLORS.length], createdAt: Date.now() };
      out = { ...out, folders: [...out.folders, f] };
      parent = f.id;
    }
  }
  return { d: out, id: parent };
}

export function libraryOrganize(d0: Dataset, a: LibraryChange): Out {
  if (a.action === 'create_folder') {
    if (!a.to?.trim()) return { d: d0, msg: 'Pass the folder path in "to", e.g. "Uni / Algebra".' };
    const r = ensureLibraryPath(d0, a.to!);
    return { d: r.d, msg: r.d === d0 ? `The folder ${fpath(d0, r.id)} already exists (${r.id}).` : `Created ${fpath(r.d, r.id)} (${r.id}).` };
  }
  if (!a.target?.trim()) return { d: d0, msg: 'Pass the file or folder in "target".' };
  let p: Picked;
  let label: string;
  if (a.kind === 'folder') {
    const { hit, err } = libFolder(d0, a.target);
    if (!hit) return { d: d0, msg: err! };
    p = { items: [], folders: [hit.id] };
    label = `the folder ${fpath(d0, hit.id)}`;
  } else {
    const { hit, err } = pick(
      d0.items.filter((i) => i.space !== 'pages'),
      a.target,
      (i) => i.title,
      'Library file',
    );
    if (!hit) return { d: d0, msg: err! };
    p = { items: [hit.id], folders: [] };
    label = `"${hit.title}"`;
  }
  if (a.action === 'star' || a.action === 'unstar') {
    const on = a.action === 'star';
    const d = setStar(d0, a.kind === 'folder' ? 'folder' : 'item', p.folders[0] ?? p.items[0], on);
    return { d, msg: d === d0 ? `${label} is ${on ? 'already' : 'not'} a favourite.` : on ? `${label} is a favourite now.` : `${label} is no longer a favourite.` };
  }
  if (a.action === 'rename') {
    if (!a.to?.trim()) return { d: d0, msg: 'Pass the new name in "to".' };
    const d = renameEntry(d0, a.kind === 'folder' ? 'folder' : 'item', p.folders[0] ?? p.items[0], a.to!);
    return { d, msg: `Renamed ${label} to "${a.to!.trim()}".` };
  }
  const dest = ensureLibraryPath(d0, a.to ?? '');
  const where = dest.id ? fpath(dest.d, dest.id) : 'the Library top level';
  if (a.action === 'move') {
    const r = moveEntries(dest.d, p, dest.id);
    if (r.skipped) return { d: d0, msg: 'A folder can’t go inside itself.' };
    return { d: r.data, msg: r.moved ? `Moved ${label} to ${where}.` : `${label} is already in ${where}.` };
  }
  const r = copyEntries(dest.d, p, dest.id);
  const id = r.ids.folders[0] ?? r.ids.items[0];
  const copy = r.data.folders.find((f) => f.id === id)?.name ?? r.data.items.find((i) => i.id === id)?.title;
  return { d: r.data, msg: `Copied ${label} to ${where} as "${copy}" (${id}).` };
}

/* ------------------------------------------------------------------------------------------------ comments */

export interface CommentChange {
  /** note, page or PDF: title or id */
  document: string;
  action: 'list' | 'add' | 'edit' | 'resolve' | 'reopen' | 'delete' | 'restore';
  /** add: the words to comment on (notes: as they read in the note; PDFs: optional) */
  quote?: string;
  /** add / edit: the comment */
  text?: string;
  /** PDFs (add): the page it is on */
  page?: number;
  /** edit / resolve / reopen / delete / restore: the comment's id (from list) */
  id?: string;
}

/** a note's Markdown as it reads (signs that are only syntax left out), without whitespace — to check a quote */
const plain = (md: string) => strip(md.replace(/\\(.)/g, '$1').replace(/!?\[\[?([^\]]*)\]?\]\([^)]*\)/g, '$1').replace(/[*_=`#>~|[\]]/g, ''));

export function commentsChange(d: Dataset, a: CommentChange): Out & { text?: string } {
  const docs = d.items.filter((i) => !i.draft && (i.kind === 'note' || i.kind === 'pdf'));
  const { hit, err } = pick(docs, a.document, (i) => i.title, 'note or PDF');
  if (!hit) return { d, msg: err! };
  const list = hit.comments ?? [];
  const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  const label = (c: NoteComment) => `- (${c.id}) added ${day(c.createdAt)}${c.resolved && c.resolvedAt ? `, done ${day(c.resolvedAt)}` : c.resolved ? ' [done]' : ''}${c.page ? ` p. ${c.page}` : ''} on ${onWhat(c)}${alsoOn(c)}: ${commentBody(c)}`;
  if (a.action === 'list') {
    const gone = hit.deletedComments ?? [];
    if (!list.length && !gone.length) return { d, msg: `"${hit.title}" has no comments.` };
    const del = gone.length ? `\nDeleted (restore with action "restore"):\n${gone.map((c) => `${label(c)} [deleted ${day(c.deletedAt ?? c.createdAt)}]`).join('\n')}` : '';
    return { d, msg: `Comments on "${hit.title}" (${list.filter((c) => !c.resolved).length} open):\n${list.map(label).join('\n') || '(none)'}${del}` };
  }
  if (a.action === 'add') {
    const body = a.text?.trim();
    if (!body) return { d, msg: 'Pass the comment as "text".' };
    const quote = tidyQuote(a.quote ?? '');
    if (hit.kind === 'note') {
      if (!quote) return { d, msg: 'Pass "quote": the words of the note the comment is on.' };
      const q = plain(quote);
      const txt = plain(hit.content ?? '');
      if (!q || !txt.includes(q)) return { d, msg: `"${quote}" isn't in "${hit.title}". Quote words exactly as they read in the note (notes_read shows it).` };
    }
    const page = hit.kind === 'pdf' ? Math.min(Math.max(1, Math.round(a.page ?? 1)), hit.pages ?? Infinity) : undefined;
    const c: NoteComment = {
      id: uid('cm'),
      quote: quote || (page ? `Page ${page}` : ''),
      text: body,
      createdAt: Date.now(),
      // PDFs: the connector can't see where words are on the page, so the comment sits at the top of the page
      ...(page ? { page, rects: [[0.06, 0.04, 0, 0]] as [number, number, number, number][] } : {}),
    };
    return { d: addComment(d, hit.id, c), msg: `Comment added to "${hit.title}" (${c.id}); it shows beside ${page ? `page ${page}` : `“${c.quote}”`} in the app.` };
  }
  if (a.action === 'restore') {
    const g = hit.deletedComments?.find((x) => x.id === a.id?.trim());
    if (!g) return { d, msg: `No deleted comment ${a.id ? `"${a.id}" ` : ''}on "${hit.title}". Use action "list" to see the ids.` };
    return { d: restoreComment(d, hit.id, g.id), msg: `Comment on “${g.quote}” restored beside the text.` };
  }
  const c = list.find((x) => x.id === a.id?.trim());
  if (!c) return { d, msg: `No comment ${a.id ? `"${a.id}" ` : ''}on "${hit.title}". Use action "list" to see the ids.` };
  if (a.action === 'delete') return { d: removeComment(d, hit.id, c.id), msg: `Comment on “${c.quote}” deleted (kept in the history: action "restore" brings it back).` };
  if (a.action === 'edit') {
    if (!a.text?.trim()) return { d, msg: 'Pass the new comment as "text".' };
    return { d: patchComment(d, hit.id, c.id, { text: a.text.trim() }), msg: `Comment on “${c.quote}” changed.` };
  }
  const resolved = a.action === 'resolve';
  return { d: resolveComment(d, hit.id, c.id, resolved), msg: `Comment on “${c.quote}” ${resolved ? 'marked done (it stays in the comment history)' : 'reopened'}.` };
}

/* ------------------------------------------------------------------------------------------------ PDF annotations */

const alsoOn = (c: NoteComment) => (c.spots?.length ? ` (also ${c.spots.map((s) => `p. ${s.page} “${s.quote}”`).join(', ')})` : '');

/** everything the user did to a PDF, as Markdown: highlights, workspace (cards, groups, links), comments; '' = nothing */
export function pdfRead(d: Dataset, i: Item, ids = false): string {
  const title = (id: string) => d.items.find((x) => x.id === id)?.title;
  const out: string[] = [];
  const marks = marksInOrder(i.marks);
  if (marks.length) out.push(`## Highlights\n${marks.map((m) => `- p. ${m.page}: ${m.text}`).join('\n')}`);
  if (i.excerpts?.length) out.push(workspaceMarkdown(i, title).replace(/^# .*\n+/, '## Workspace\n\n').replace(/\n## (?!Workspace)/g, '\n### ').trim());
  if (ids && i.excerpts?.length) out.push(`## Card ids\n${i.excerpts.map((e) => `- ${e.id}: ${endLabel({ card: e.id }, i.excerpts!, title)}`).join('\n')}${i.wsGroups?.length ? `\nGroups: ${i.wsGroups.map((g) => `${g.id} (${g.title || 'no name'})`).join(', ')}` : ''}`);
  const inked = Object.entries(i.ink ?? {}).filter(([, s]) => s.length).map(([p]) => p);
  if (inked.length || i.wsInk?.length) out.push(`Handwriting (can't be read here): ${[inked.length ? `page ${inked.join(', ')}` : '', i.wsInk?.length ? 'on the workspace' : ''].filter(Boolean).join('; ')}`);
  if (i.wsDocs?.length) out.push(`PDFs read on the same workspace: ${i.wsDocs.map((x) => title(x) ?? 'a deleted PDF').join(', ')}`);
  const cm = (i.comments ?? []).filter((c) => !c.resolved);
  if (cm.length) out.push(`## Comments\n${cm.map((c) => `- (${c.id}) p. ${c.page} on “${c.quote}”${alsoOn(c)}: ${c.text}`).join('\n')}`);
  return out.join('\n\n');
}

/** "3 highlights, 8 cards, 2 links" for study_overview */
export const pdfCounts = (i: Item) =>
  ([[i.marks?.length, 'highlight'], [i.excerpts?.length, 'workspace card'], [i.wsLinks?.length, 'link']] as [number | undefined, string][])
    .filter(([n]) => n)
    .map(([n, w]) => `${n} ${w}${n! > 1 ? 's' : ''}`)
    .join(', ');

export interface PdfWorkspaceChange {
  pdf: string;
  action: 'read' | 'add_note' | 'link';
  /** add_note: the card's text (Markdown) */
  text?: string;
  /** add_note: the group it joins, by id or title (made when there is none) */
  group?: string;
  /** link: card ids or pages ("p3"); add_note: `to` = what the new card is linked to */
  from?: string;
  to?: string;
  label?: string;
}

export function pdfWorkspace(d: Dataset, a: PdfWorkspaceChange): Out {
  const { hit, err } = pick(d.items.filter((i) => i.kind === 'pdf' && !i.draft), a.pdf, (i) => i.title, 'PDF');
  if (!hit) return { d, msg: err! };
  if (a.action === 'read') return { d, msg: `# ${hit.title}\n\n${pdfRead(d, hit, true) || 'Nothing is marked in it and its workspace is empty.'}` };
  const b = boardOf(hit);
  const end = (ref: string | undefined): LinkEnd | null => {
    const r = ref?.trim() ?? '';
    if (b.excerpts.some((e) => e.id === r)) return { card: r };
    const p = /^(?:p\.?|page)?\s*(\d+)$/i.exec(r);
    return p && Number(p[1]) >= 1 && Number(p[1]) <= (hit.pages ?? Infinity) ? { page: Number(p[1]), x: 0.5, y: 0.05 } : null;
  };
  const save = (next: typeof b, msg: string): Out => ({ d: { ...d, items: d.items.map((i) => (i.id === hit.id ? { ...i, ...boardPatch(next), updatedAt: Date.now() } : i)) }, msg });
  const bad = (what: string, ref?: string) => ({ d, msg: `"${ref ?? ''}" is no card id or page of "${hit.title}" (${what}). action "read" lists the card ids; pages are "p3".` });
  if (a.action === 'link') {
    const from = end(a.from), to = end(a.to);
    if (!from) return bad('from', a.from);
    if (!to) return bad('to', a.to);
    const next = addLink(b, { id: uid('l'), a: from, b: to, color: LINK_COLORS[0], label: a.label?.trim() || undefined });
    return next.links.length === b.links.length ? { d, msg: 'These two are linked already (or are the same thing).' } : save(next, `Linked ${a.from} and ${a.to} on the workspace of "${hit.title}".`);
  }
  const body = a.text?.trim();
  if (!body) return { d, msg: 'Pass the card\'s text as "text".' };
  const to = a.to ? end(a.to) : null;
  if (a.to && !to) return bad('to', a.to);
  // free cards go below everything; heights aren't known here, so leave plenty of room
  const bottom = Math.max(0, ...b.excerpts.filter((e) => !e.group).map((e) => e.y + 160 + (e.ratio ? (e.w ?? 240) * e.ratio : 0)), ...b.groups.map((g) => g.y + 60 + 150 * membersOf(b.excerpts, g.id).length));
  let groups = b.groups;
  let gid: string | undefined;
  if (a.group?.trim()) {
    const known = groups.find((g) => g.id === a.group!.trim() || (g.title ?? '').toLowerCase() === a.group!.trim().toLowerCase());
    gid = known?.id ?? uid('g');
    if (!known) groups = [...groups, { id: gid, title: a.group.trim(), x: 24, y: Math.round(bottom + 24) }];
  }
  const c: Excerpt = { id: uid('x'), kind: 'note', text: body, color: CARD_COLORS[4], createdAt: Date.now(), x: gid ? 0 : 24, y: gid ? membersOf(b.excerpts, gid).length : Math.round(bottom + 24), ...(gid ? { group: gid } : {}) };
  let next = { excerpts: [...b.excerpts, c], groups, links: b.links };
  if (to) next = addLink(next, { id: uid('l'), a: { card: c.id }, b: to, color: LINK_COLORS[0], label: a.label?.trim() || undefined });
  return save(next, `Note card added to the workspace of "${hit.title}" (${c.id})${gid ? ` in the group "${groups.find((g) => g.id === gid)?.title ?? ''}"` : ''}${to ? `, linked to ${a.to}` : ''}.`);
}
