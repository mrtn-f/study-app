/*
 * A study project as a .zip with files that open anywhere: PDFs, Markdown, Anki … (Export project → Advanced, and
 * bundle_export of the connector). `exportParts` lists everything in a project to choose from, `zipPlan` says which files
 * there are and where, `packZip` makes them. What can only be made in the app (pictures of pages, a note as PDF) is handed
 * in as `ZipMakers`. The MyStudy file is made in studyFile.ts. Tested in tests/projectZip.test.ts.
 */
import type { Dataset, Item } from '../types';
import { commentsMarkdown, commentsText } from './comments';
import { deckCsv, deckMarkdown } from './deckText';
import { parseWiki } from './links';
import { toCardMarkdown } from './cardFormat';
import { collectionPath, noteMarkdown, notePlainText, safeName, upTo } from './noteBatch';
import { compareNote, mapNote } from './projectAcross';
import { buckets, inOrder, itemNames, numbers, projectOf, sessionName, sessionStates } from './projects';
import { typeOf } from './projectTypes';
import { projectBundle, type ProjectExportOptions } from './studyFile';

export interface ZipOptions {
  /** pages and texts */
  notes: 'md' | 'pdf' | 'txt';
  /** PDFs as they were imported, with highlights, handwriting and comments, or with the workspace beside the pages */
  pdfs: 'original' | 'notes' | 'workspace';
  notebooks: 'pdf' | 'images';
  cards: 'md' | 'apkg' | 'csv';
  /** a folder for each lecture, for each kind of file, or the folders of the Library */
  folders: 'parts' | 'kinds' | 'library';
  /** a page with all lectures and links to their files */
  overview: boolean;
}
export const ZIP_DEFAULTS: ZipOptions = { notes: 'md', pdfs: 'notes', notebooks: 'pdf', cards: 'md', folders: 'parts', overview: true };
const ALL: ProjectExportOptions = { comments: true, asks: true, cards: true, progress: true };

/* ------------------------------------------------------------------ what there is */

export type PartKind = 'pdf' | 'page' | 'text' | 'notebook' | 'image' | 'file' | 'cards' | 'quiz' | 'compare' | 'map';
export interface PartRow {
  /** the id for ProjectExportOptions.without */
  id: string;
  title: string;
  kind: PartKind;
  /** how many cards or questions */
  n?: number;
}
export interface PartGroup {
  id: string;
  title: string;
  rows: PartRow[];
}
const WHOLE = '#whole';
const OTHER = '#other';

/** everything a project's export can hold, by lecture: its files, the texts written from them, cards and quizzes */
export function exportParts(d: Dataset, projectId: string): PartGroup[] {
  const p = projectOf(d, projectId);
  if (!p) return [];
  const { items, extras } = projectBundle(d, projectId, ALL);
  const places = buckets(d, p);
  const at = new Map(places.flatMap((b) => b.docs.map((i) => [i.id, b.id] as const)));
  const groups: PartGroup[] = [...places.map((b) => ({ id: b.id, title: b.title, rows: [] as PartRow[] })), { id: WHOLE, title: 'Whole project', rows: [] }, { id: OTHER, title: 'Other files', rows: [] }];
  const put = (g: string, row: PartRow) => groups.find((x) => x.id === g)!.rows.push(row);
  /** the one place all of these are in */
  const one = (ids: string[]) => {
    const found = new Set(ids.flatMap((i) => at.get(i) ?? []));
    return found.size === 1 ? [...found][0] : WHOLE;
  };
  for (const i of items.filter((x) => !x.made)) put(at.get(i.id) ?? OTHER, { id: i.id, title: i.title, kind: i.kind === 'note' ? 'page' : i.kind });
  // a text about texts (a summary of a review) needs their place first
  let open = items.filter((x) => x.made);
  for (let more = true; more; ) {
    more = false;
    open = open.filter((i) => {
      if (!i.made!.from.some((x) => at.has(x))) return true;
      if (i.id.startsWith(`made_pj_${p.id}_`)) at.set(i.id, WHOLE);
      else at.set(i.id, one(i.made!.from));
      return !(more = true);
    });
  }
  for (const i of items.filter((x) => x.made)) put(at.get(i.id) ?? WHOLE, { id: i.id, title: i.title, kind: 'text' });
  if (p.compare) put(WHOLE, { id: '#compare', title: 'Comparison', kind: 'compare' });
  if (p.map) put(WHOLE, { id: '#map', title: 'Topic map', kind: 'map' });
  for (const k of extras.decks) {
    const cards = extras.cards.filter((c) => c.deckId === k.id);
    put(k.sourceItemId && at.has(k.sourceItemId) ? at.get(k.sourceItemId)! : one(cards.flatMap((c) => c.source?.itemId ?? [])), { id: k.id, title: k.title, kind: 'cards', n: cards.length });
  }
  for (const z of extras.quizSets) put(z.exam ? WHOLE : one(z.sourceItemIds), { id: z.id, title: z.title, kind: 'quiz', n: z.questions.length });
  return groups.filter((g) => g.rows.length);
}

/* ------------------------------------------------------------------ which files */

export type ZipFile = { path: string } & (
  | { as: 'text'; text: string }
  | { as: 'page'; item: Item; comments: boolean }
  | { as: 'file' | 'notes' | 'workspace' | 'notebook' | 'images'; item: Item }
  | { as: 'apkg'; deckId: string }
);

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv' };
const HAS_EXT = /\.[a-z0-9]{1,5}$/i;
const line = (t: string) => t.replace(/\s*\n\s*/g, ' ').trim();

/** the questions to Claude that were saved on a document */
function asksText(i: Item, md: boolean): string {
  if (!i.asks?.length) return '';
  const on = (a: NonNullable<Item['asks']>[number]) => [a.quote && `“${line(a.quote).slice(0, 200)}”`, a.page && `page ${a.page}`].filter(Boolean).join(', ');
  return `\n${md ? '---\n\n## Questions to Claude' : '————————————\nQuestions to Claude'}\n\n${i.asks
    .map((a) => [`${md ? '### ' : ''}${line(a.q)}`, ...(on(a) ? [md ? `*${on(a)}*` : on(a)] : []), a.a, ...(a.more ?? []).flatMap((t) => [md ? `**${line(t.q)}**` : line(t.q), t.a])].join('\n\n'))
    .join('\n\n')}\n`;
}

/** the files of the zip. `o.progress` only shows in the overview, and cards in Markdown carry their questions to Claude */
export function zipPlan(d: Dataset, projectId: string, o: ProjectExportOptions, z: ZipOptions): ZipFile[] {
  const p = projectOf(d, projectId)!;
  const without = new Set(o.without);
  const asks = o.asks ?? o.comments;
  const items = new Map(projectBundle(d, projectId, o).items.map((i) => [i.id, i]));
  const groups = exportParts(d, projectId)
    .map((g) => ({ ...g, rows: g.rows.filter((r) => !without.has(r.id) && (o.cards || (r.kind !== 'cards' && r.kind !== 'quiz'))) }))
    .filter((g) => g.rows.length);
  const pad = String(groups.length).length;

  const used = new Set<string>();
  const free = (dir: string, name: string, ext: string) => {
    const base = `${dir ? `${dir}/` : ''}${safeName(name, 'Untitled').replace(/^\.+|[. ]+$/g, '') || 'Untitled'}`;
    let path = `${base}${ext}`;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${base} ${n}${ext}`;
    used.add(path.toLowerCase());
    return path;
  };
  const KINDS: Record<PartKind, string> = { pdf: 'Documents', page: 'Documents', notebook: 'Documents', image: 'Documents', file: 'Documents', text: 'Texts', compare: 'Texts', map: 'Texts', cards: 'Flashcards', quiz: 'Quizzes' };
  const root = collectionPath(d.folders, p.folderId);
  const inLibrary = (folderId: string | null | undefined) => {
    const full = collectionPath(d.folders, folderId);
    return full.startsWith(`${root}/`) ? full.slice(root.length + 1) : '';
  };
  const folderOf = (g: PartGroup, n: number, r: PartRow) =>
    z.folders === 'parts'
      ? `${g.id.startsWith(WHOLE) || g.id === OTHER ? '' : `${String(n + 1).padStart(pad, '0')} `}${safeName(g.title)}`
      : z.folders === 'kinds'
        ? KINDS[r.kind]
        : inLibrary((d.items.find((i) => i.id === r.id) ?? d.decks.find((k) => k.id === r.id) ?? d.quizSets.find((q) => q.id === r.id))?.folderId);

  const noteExt = { md: '.md', pdf: '.pdf', txt: '.txt' }[z.notes];
  const deckExt = { md: '.cards.md', apkg: '.apkg', csv: '.csv' }[z.cards];
  const overview = z.overview ? free('', 'Overview', noteExt) : '';
  // all names first: the texts link to each other
  const paths = new Map<string, string>();
  groups.forEach((g, n) => {
    for (const r of g.rows) {
      const i = items.get(r.id);
      const ext =
        r.kind === 'cards' ? deckExt : r.kind === 'quiz' ? '.quiz.md' : r.kind === 'notebook' ? (z.notebooks === 'pdf' ? '.pdf' : '.zip') : r.kind === 'pdf' ? '.pdf' : i && i.kind !== 'note' ? (HAS_EXT.exec(i.title)?.[0] ?? (EXT[i.mime ?? ''] ? `.${EXT[i.mime!]}` : '')) : noteExt;
      const title = r.kind === 'pdf' ? r.title.replace(/\.pdf$/i, '') : i && i.kind !== 'note' && i.kind !== 'notebook' ? r.title.replace(HAS_EXT, '') : r.title;
      paths.set(r.id, free(folderOf(g, n, r), title, ext));
    }
  });

  const href = (from: string, to: string) => `${upTo(from)}${to}`.split('/').map((x) => encodeURIComponent(x).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))).join('/');
  /** links between documents lead to their files; to one that stays here only the words are left */
  const linked = (text: string, from: string) =>
    text.replace(/!?\[\[(id:[^\]\n]+)\]\]/g, (_all, w: string) => {
      const { id, section, text: label } = parseWiki(w.replace(/\\\|/g, '|'));
      const words = label ?? d.items.find((i) => i.id === id)?.title ?? '';
      const to = id && paths.get(id);
      const page = section && /^p\d+$/.test(section) ? `#page=${section.slice(1)}` : '';
      return to && z.notes === 'md' ? `[${words.replace(/[[\]]/g, '')}](${href(from, to)}${to.endsWith('.pdf') ? page : ''})` : words;
    });
  const out: ZipFile[] = [];
  const page = (item: Item, path: string) => {
    // pictures placed freely on the page come after the text
    const free = (item.floats ?? []).map((f) => `\n\n![](${f.src})`).join('');
    const i = { ...item, content: linked(item.content ?? '', path) + free };
    if (z.notes === 'pdf') out.push({ path, as: 'page', item: i, comments: !!i.comments?.length });
    else out.push({ path, as: 'text', text: z.notes === 'md' ? noteMarkdown(i) + commentsMarkdown(i) + asksText(i, true) : notePlainText(i) + commentsText(i) + asksText(i, false) });
  };
  /** what can't go into the file itself lies beside it */
  const beside = (i: Item, path: string, comments: boolean) => {
    const c = { comments: comments ? i.comments : undefined };
    if (!c.comments?.length && !i.asks?.length) return;
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const name = path.slice(dir ? dir.length + 1 : 0).replace(HAS_EXT, '');
    out.push({ path: free(dir, `${name} (${c.comments?.length ? 'comments' : 'questions'})`, '.md'), as: 'text', text: `# ${i.title}\n${commentsMarkdown(c)}${asksText(i, true)}` });
  };
  const pseudo = (id: string, title: string, content: string): Item => ({ id, kind: 'note', title, content, folderId: null, createdAt: 0, updatedAt: 0 });

  for (const g of groups)
    for (const r of g.rows) {
      const path = paths.get(r.id)!;
      const i = items.get(r.id);
      if (r.kind === 'compare') page(pseudo('#compare', 'Comparison', compareNote(d, { ...p.compare!, rows: p.compare!.rows.filter((x) => items.has(x.itemId)) })), path);
      else if (r.kind === 'map') page(pseudo('#map', 'Topic map', mapNote(d, { ...p.map!, topics: p.map!.topics.map((t) => ({ ...t, items: t.items.filter((x) => items.has(x.itemId)) })) })), path);
      else if (r.kind === 'cards') out.push(z.cards === 'apkg' ? { path, as: 'apkg', deckId: r.id } : { path, as: 'text', text: z.cards === 'csv' ? deckCsv(d, d.decks.find((k) => k.id === r.id)!) : deckMarkdown(d, d.decks.find((k) => k.id === r.id)!, { asks }) });
      else if (r.kind === 'quiz') {
        const q = d.quizSets.find((x) => x.id === r.id)!;
        out.push({ path, as: 'text', text: toCardMarkdown({ deck: q.title, description: q.description }, q.questions, (id) => d.items.find((x) => x.id === id)?.title, { asks }) });
      } else if (!i) continue;
      else if (i.kind === 'note') {
        page(i, path);
        if (z.notes === 'pdf') beside(i, path, false);
      } else if (i.kind === 'notebook') {
        out.push({ path, as: z.notebooks === 'pdf' ? 'notebook' : 'images', item: i });
        beside(i, path, true);
      } else if (i.kind === 'pdf') {
        // nothing of your own in it: the file as it is
        const marked = !!(i.marks?.length || i.comments?.length || Object.values(i.ink ?? {}).some((s) => s.length));
        const board = !!(i.excerpts?.length || i.wsInk?.length);
        const as = z.pdfs === 'workspace' && board ? 'workspace' : z.pdfs !== 'original' && marked ? 'notes' : 'file';
        out.push({ path, as, item: i });
        beside(i, path, as === 'file');
      } else {
        out.push({ path, as: 'file', item: i });
        beside(i, path, true);
      }
    }
  if (overview) page(pseudo('#overview', p.title, overviewText(d, projectId, o, groups)), overview);
  return out;
}

/** the first page of the zip: every lecture with its day, its files and, if wanted, how far it is */
function overviewText(d: Dataset, projectId: string, o: ProjectExportOptions, groups: PartGroup[]): string {
  const p = projectOf(d, projectId)!;
  const t = typeOf(p);
  const dates = o.dates !== false;
  const names = itemNames(d);
  const nos = numbers(p, names);
  const states = new Map(sessionStates(d, p).map((s) => [s.s.id, s]));
  const day = (x: string) => new Date(`${x}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const link = (r: PartRow) => (r.kind === 'cards' || r.kind === 'quiz' || r.kind === 'compare' || r.kind === 'map' ? `[[id:${r.id}|${r.title}]]` : `[[id:${r.id}]]`);
  const facts = [
    `*${t.name}*`,
    ...(dates ? [...(d.exams ?? []).filter((x) => x.projectId === p.id), ...(p.goals ?? [])].sort((a, b) => a.date.localeCompare(b.date)).map((x) => `${x.title}: ${day(x.date)}`) : []),
  ];
  const sessions = new Map(inOrder(p.sessions, names).map((s) => [s.id, s]));
  return [
    facts.map((f) => `- ${f}`).join('\n'),
    ...groups.flatMap((g) => {
      const s = sessions.get(g.id);
      const points = o.progress && s?.points ? `${s.points.got} of ${s.points.of} points` : '';
      const about = [dates && s?.date ? day(s.date) : '', o.progress && states.get(g.id)?.done ? 'done' : '', points].filter(Boolean).join(', ');
      return [`## ${s ? sessionName(s, nos.get(s.id), p) : g.title}`, ...(about ? [about] : []), g.rows.map((r) => `- ${link(r)}${r.n === undefined ? '' : ` (${r.n} ${r.kind === 'quiz' ? 'question' : 'card'}${r.n === 1 ? '' : 's'})`}`).join('\n')];
    }),
  ].join('\n\n');
}

/* ------------------------------------------------------------------ making it */

export interface ZipMakers {
  file(id: string): Promise<Uint8Array | null>;
  /** highlights, handwriting and comments in the PDF itself */
  notes(i: Item): Promise<Uint8Array>;
  workspace(i: Item): Promise<Uint8Array>;
  notebook(i: Item): Promise<Uint8Array>;
  /** a zip with one picture a page */
  images?(i: Item): Promise<Uint8Array>;
  page?(i: Item, comments: boolean): Promise<Uint8Array>;
  apkg(deckId: string): Promise<Uint8Array>;
}

/** what a stored file is, from its first bytes */
export function extOfBytes(b: Uint8Array): string {
  const s = String.fromCharCode(...b.subarray(0, 12));
  if (s.startsWith('\x89PNG')) return 'png';
  if (s.startsWith('\xff\xd8')) return 'jpg';
  if (s.startsWith('GIF8')) return 'gif';
  if (s.startsWith('RIFF')) return s.endsWith('WEBP') ? 'webp' : 'wav';
  if (s.startsWith('%PDF')) return 'pdf';
  if (s.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  if (s.startsWith('OggS')) return 'ogg';
  if (s.slice(4, 8) === 'ftyp') return /M4A/.test(s) ? 'm4a' : 'mp4';
  if (/^\s*<(\?xml|svg)/.test(s)) return 'svg';
  return 'bin';
}

export async function packZip(files: ZipFile[], make: ZipMakers, onProgress?: (done: number, total: number, name: string) => void): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const zip = new (await import('jszip')).default();
  const problems: string[] = [];
  const pictures = new Map<string, string | null>();
  /** a picture or sound of a text: once in the zip, however often it is used */
  const picture = async (id: string) => {
    if (!pictures.has(id)) {
      const b = await make.file(id).catch(() => null);
      const path = b && `Pictures/${pictures.size + 1}.${extOfBytes(b)}`;
      if (b && path) zip.file(path, b, { compression: 'STORE' });
      else problems.push('a picture is missing');
      pictures.set(id, path);
    }
    return pictures.get(id);
  };
  // only where a text shows one (no lookbehind: older iPads don't know it)
  const SHOWN = /(\]\(|\[sound:|@hide )file:([A-Za-z0-9_-]{4,64})(?:\.[a-z0-9]{2,4}(?=\]))?/g;
  for (const [n, f] of files.entries()) {
    onProgress?.(n, files.length, f.path.slice(f.path.lastIndexOf('/') + 1));
    if (f.as === 'text') {
      const to = new Map<string, string>();
      for (const m of f.text.matchAll(SHOWN)) {
        const path = await picture(m[2]);
        if (path) to.set(m[2], path);
      }
      zip.file(f.path, f.text.replace(SHOWN, (all, before: string, id: string) => (to.has(id) ? `${before}${upTo(f.path)}${to.get(id)}` : all)));
      continue;
    }
    try {
      const bytes =
        f.as === 'apkg' ? await make.apkg(f.deckId)
        : f.as === 'page' ? await make.page!(f.item, f.comments)
        : f.as === 'notes' ? await make.notes(f.item)
        : f.as === 'workspace' ? await make.workspace(f.item)
        : f.as === 'notebook' ? await make.notebook(f.item)
        : f.as === 'images' ? await make.images!(f.item)
        : await make.file(f.item.fileId ?? '');
      if (!bytes) throw new Error('its file is missing');
      zip.file(f.path, bytes, { compression: f.as === 'file' ? 'STORE' : 'DEFLATE' });
    } catch (e) {
      // one broken file doesn't keep back the others; a PDF that can't be written on goes out as it is
      const pdf = 'item' in f && f.item.kind === 'pdf' ? f.item : undefined;
      const plain = pdf?.fileId && f.as !== 'file' ? await make.file(pdf.fileId).catch(() => null) : null;
      if (plain) zip.file(f.path, plain, { compression: 'STORE' });
      problems.push(plain ? `“${pdf!.title}” is in it without your notes` : `“${f.path}” is missing (${(e as Error).message})`);
    }
  }
  onProgress?.(files.length, files.length, '');
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/zip' }), problems };
}
