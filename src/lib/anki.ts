/*
 * Anki packages, both ways. Pure TypeScript: the heavy libraries (jszip, sql.js, a zstd decoder) are handed in, so the
 * app loads them on demand (lib/apkg.ts) and the connector / tests use the Node builds.
 *
 * Reading (.apkg / .colpkg): a zip with an SQLite collection — `collection.anki2` / `collection.anki21` (old schema:
 * note types as JSON in col.models) or `collection.anki21b` (Anki 2.1.50+, zstd compressed, note types in the
 * notetypes / fields / templates tables with protobuf configs). Media: `media` = JSON {"0": "name.jpg"} (old) or a
 * zstd compressed protobuf list (new), the files themselves are stored as "0", "1" … (zstd compressed in new packages).
 *
 * The user decides what goes on each side (AnkiLayout per note type, front / back = field names); the default comes
 * from the note type's first card template: fields used in the question go on the front, the rest of the answer's on
 * the back. Cloze note types become gap cards.
 *
 * Writing: a legacy `collection.anki2` package (every Anki version imports it) with a Basic and a Cloze note type,
 * sub-decks for supersets, pictures as media. Cards start as new cards in Anki.
 */
import type { Card } from '../types';
import type { ParseResult, ParsedCard } from './cardFormat';
import { HIDDEN_QUESTION, hiddenHtml } from './hideParts';
import { splitAnswers } from './cardFormat';
import { ankiHtmlToMarkdown, parseCsv } from './importers';
import { audioMime, cardKey } from './sounds';

/* ------------------------------------------------------------------ types */

export interface AnkiModel {
  /** note type id (as text; Anki ids are 13-digit numbers) */
  id: string;
  name: string;
  fields: string[];
  cloze: boolean;
  /** first card template (empty for plain-text exports) */
  qfmt: string;
  afmt: string;
}
export interface AnkiNote {
  modelId: string;
  fields: string[];
  tags: string[];
  deck?: string;
}
export interface AnkiPackage {
  /** the deck most notes are in ("A::B" in Anki → "A / B") */
  deck?: string;
  models: AnkiModel[];
  notes: AnkiNote[];
  /** media file name → bytes */
  media: Map<string, Uint8Array>;
  /** a message when nothing could be read */
  error?: string;
}
/** what goes on each side of the cards of one note type */
export interface AnkiLayout {
  type: 'auto' | 'basic' | 'gap';
  front: string[];
  back: string[];
}
export type AnkiLayouts = Record<string, AnkiLayout>;

export interface AnkiDeps {
  JSZip: { loadAsync(data: ArrayBuffer | Uint8Array): Promise<ZipLike> };
  SQL: { Database: new (data?: Uint8Array) => SqlDb };
  zstd: (data: Uint8Array) => Uint8Array;
}
interface ZipLike {
  file(name: string): { async(t: 'uint8array'): Promise<Uint8Array>; async(t: 'string'): Promise<string> } | null;
}
interface SqlDb {
  exec(sql: string, params?: unknown[]): { columns: string[]; values: unknown[][] }[];
  run(sql: string, params?: unknown[]): unknown;
  export(): Uint8Array;
  close(): void;
}

/* ------------------------------------------------------------------ protobuf (just enough to read Anki's configs) */

type PbField = { n: number; v: number | Uint8Array };
export function pbFields(b: Uint8Array): PbField[] {
  const out: PbField[] = [];
  let i = 0;
  const varint = () => {
    let x = 0;
    let m = 1;
    for (;;) {
      const c = b[i++];
      if (c === undefined) throw new Error('bad protobuf');
      x += (c & 0x7f) * m;
      if (c < 0x80) return x;
      m *= 128;
    }
  };
  while (i < b.length) {
    const key = varint();
    const n = Math.floor(key / 8);
    const wt = key & 7;
    if (wt === 0) out.push({ n, v: varint() });
    else if (wt === 2) {
      const len = varint();
      out.push({ n, v: b.subarray(i, i + len) });
      i += len;
    } else if (wt === 1) i += 8;
    else if (wt === 5) i += 4;
    else throw new Error('bad protobuf');
  }
  return out;
}
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const pbString = (fs: PbField[], n: number) => {
  const f = fs.find((x) => x.n === n && x.v instanceof Uint8Array);
  return f ? utf8(f.v as Uint8Array) : '';
};
const pbNumber = (fs: PbField[], n: number) => {
  const f = fs.find((x) => x.n === n && typeof x.v === 'number');
  return f ? (f.v as number) : 0;
};
const asBytes = (v: unknown) => (v instanceof Uint8Array ? v : new Uint8Array());

const isZstd = (b: Uint8Array) => b.length > 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd;

/* ------------------------------------------------------------------ reading */

const deckLabel = (name: string) => name.split(/\x1f|::/).map((s) => s.trim()).filter(Boolean).join(' / ');

export async function readAnkiPackage(buf: ArrayBuffer | Uint8Array, deps: AnkiDeps): Promise<AnkiPackage> {
  const empty = (error: string): AnkiPackage => ({ models: [], notes: [], media: new Map(), error });
  let zip: ZipLike;
  try {
    zip = await deps.JSZip.loadAsync(buf);
  } catch {
    return empty('This is not an Anki package (.apkg).');
  }
  // prefer the newest collection: older ones in the same package are often a "please update Anki" stub
  let raw: Uint8Array | null = null;
  const b = zip.file('collection.anki21b');
  if (b) raw = deps.zstd(await b.async('uint8array'));
  else {
    const e = zip.file('collection.anki21') ?? zip.file('collection.anki2');
    if (e) raw = await e.async('uint8array');
  }
  if (!raw) return empty('No Anki collection found in this file.');
  if (isZstd(raw)) raw = deps.zstd(raw);

  let db = new deps.SQL.Database(raw);
  // new collections declare text columns COLLATE unicase, a collation only Anki has: sqlite then refuses to read those
  // tables ("no such collation sequence"). Switch it to nocase in this copy (we only read) and reopen.
  try {
    if (db.exec("select 1 from sqlite_master where sql like '%unicase%' limit 1").length) {
      db.run("PRAGMA writable_schema=1; UPDATE sqlite_master SET sql = replace(sql, 'unicase', 'nocase') WHERE sql LIKE '%unicase%'; PRAGMA writable_schema=0;");
      const fixed = db.export();
      db.close();
      db = new deps.SQL.Database(fixed);
    }
  } catch {
    /* read what we can */
  }
  try {
    const rows = (sql: string) => {
      try {
        return db.exec(sql)[0]?.values ?? [];
      } catch {
        return [];
      }
    };
    const models: AnkiModel[] = [];
    const deckNames = new Map<string, string>();
    const hasTable = (t: string) => rows(`select name from sqlite_master where type='table' and name='${t}'`).length > 0;

    if (hasTable('notetypes')) {
      for (const [id, name, config] of rows('select id, name, config from notetypes')) {
        const ntid = String(id);
        let cloze = false;
        try {
          cloze = pbNumber(pbFields(asBytes(config)), 1) === 1;
        } catch {
          /* unreadable config: a normal note type */
        }
        const fields = rows(`select name from fields where ntid = ${ntid} order by ord`).map((r) => String(r[0]));
        const t = rows(`select config from templates where ntid = ${ntid} order by ord limit 1`)[0];
        let qfmt = '';
        let afmt = '';
        try {
          const fs = pbFields(asBytes(t?.[0]));
          qfmt = pbString(fs, 1);
          afmt = pbString(fs, 2);
        } catch {
          /* no template */
        }
        models.push({ id: ntid, name: String(name), fields, cloze, qfmt, afmt });
      }
    }
    if (!models.length) {
      try {
        const m = JSON.parse(String(rows('select models from col limit 1')[0]?.[0] ?? '{}')) as Record<
          string,
          { id: number | string; name: string; type?: number; flds?: { name: string; ord: number }[]; tmpls?: { qfmt: string; afmt: string }[] }
        >;
        for (const [k, x] of Object.entries(m))
          models.push({
            id: String(x.id ?? k),
            name: x.name,
            fields: [...(x.flds ?? [])].sort((a, z) => a.ord - z.ord).map((f) => f.name),
            cloze: x.type === 1,
            qfmt: x.tmpls?.[0]?.qfmt ?? '',
            afmt: x.tmpls?.[0]?.afmt ?? '',
          });
      } catch {
        /* no models: fields get numbered names below */
      }
    }
    if (hasTable('decks')) for (const [id, name] of rows('select id, name from decks')) deckNames.set(String(id), String(name));
    if (!deckNames.size) {
      try {
        const d = JSON.parse(String(rows('select decks from col limit 1')[0]?.[0] ?? '{}')) as Record<string, { id: number; name: string }>;
        for (const [k, x] of Object.entries(d)) deckNames.set(String(x.id ?? k), x.name);
      } catch {
        /* no decks */
      }
    }
    // a note's deck = the deck of its first card
    const noteDeck = new Map<string, string>();
    for (const [nid, did] of rows('select nid, did from cards order by ord desc')) noteDeck.set(String(nid), String(did));

    const notes: AnkiNote[] = [];
    const deckCount = new Map<string, number>();
    for (const [id, mid, flds, tags] of rows('select id, mid, flds, tags from notes order by id')) {
      const did = noteDeck.get(String(id));
      const deck = did ? deckNames.get(did) : undefined;
      if (deck) deckCount.set(deck, (deckCount.get(deck) ?? 0) + 1);
      notes.push({
        modelId: String(mid),
        fields: String(flds ?? '').split('\x1f'),
        tags: String(tags ?? '').trim().split(/\s+/).filter(Boolean),
        deck: deck ? deckLabel(deck) : undefined,
      });
    }
    // note types the collection didn't describe (or without readable fields): numbered fields
    for (const m of models)
      if (!m.fields.length) {
        const n = notes.find((x) => x.modelId === m.id);
        if (n) m.fields = n.fields.map((_, i) => `Field ${i + 1}`);
      }
    for (const n of notes)
      if (!models.some((m) => m.id === n.modelId))
        models.push({ id: n.modelId, name: 'Notes', fields: n.fields.map((_, i) => `Field ${i + 1}`), cloze: false, qfmt: '', afmt: '' });

    // the stub note Anki 2.1.50+ writes into collection.anki2 when the real one is anki21b
    if (notes.length === 1 && /update to the latest version of anki/i.test(notes[0].fields.join(' ')))
      return empty('This deck was saved by a newer Anki in a form that could not be read. In Anki choose File → Export → “Anki Deck Package” with “Support older Anki versions” ticked, or “Notes in Plain Text”.');
    if (!notes.length) return { ...empty('The deck has no notes.'), models };

    const top = [...deckCount.entries()].filter(([n]) => n !== 'Default').sort((a, z) => z[1] - a[1])[0]?.[0];
    return { deck: top ? deckLabel(top).split(' / ').pop() : undefined, models, notes, media: await readMedia(zip, deps) };
  } finally {
    db.close();
  }
}

async function readMedia(zip: ZipLike, deps: AnkiDeps): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const m = zip.file('media');
  if (!m) return out;
  let names: string[] = [];
  const bytes = await m.async('uint8array');
  try {
    if (isZstd(bytes)) {
      // MediaEntries { repeated MediaEntry entries = 1 }  MediaEntry { string name = 1; … }
      names = pbFields(deps.zstd(bytes))
        .filter((f) => f.n === 1 && f.v instanceof Uint8Array)
        .map((f) => pbString(pbFields(f.v as Uint8Array), 1));
    } else {
      const j = JSON.parse(utf8(bytes)) as Record<string, string>;
      for (const [k, v] of Object.entries(j)) names[Number(k)] = v;
    }
  } catch {
    return out;
  }
  for (let i = 0; i < names.length; i++) {
    const f = names[i] && zip.file(String(i));
    if (!f) continue;
    let b = await f.async('uint8array');
    if (isZstd(b)) {
      try {
        b = deps.zstd(b);
      } catch {
        continue;
      }
    }
    out.set(names[i], b);
  }
  return out;
}

/** Anki's "Notes in Plain Text" export → a package with one note type (fields numbered; header lines respected) */
export function ankiTextToPackage(text: string): AnkiPackage {
  let sep = '\t';
  let tagsCol = -1;
  let deck: string | undefined;
  let html = true;
  const notes: AnkiNote[] = [];
  let width = 0;
  for (const l of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (l.startsWith('#')) {
      const m = /^#([\w ]+):(.*)$/.exec(l);
      if (m?.[1] === 'separator') sep = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', space: ' ' }[m[2].trim().toLowerCase()] ?? m[2];
      if (m?.[1] === 'tags column') tagsCol = Number(m[2]) - 1;
      if (m?.[1] === 'deck') deck = m[2].trim();
      if (m?.[1] === 'html') html = m[2].trim() === 'true';
      continue;
    }
    if (!l.trim()) continue;
    const f = parseCsv(l, sep)[0] ?? [];
    const tags = tagsCol >= 0 ? (f[tagsCol] ?? '').split(/\s+/).filter(Boolean) : [];
    const fields = f.filter((_, i) => i !== tagsCol).map((x) => (html ? x : x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')));
    width = Math.max(width, fields.length);
    notes.push({ modelId: 'text', fields, tags });
  }
  const cloze = notes.some((n) => /\{\{c\d+::/.test(n.fields[0] ?? ''));
  return {
    deck,
    models: [{ id: 'text', name: cloze ? 'Cloze' : 'Notes', fields: Array.from({ length: width }, (_, i) => (i === 0 ? 'Front' : i === 1 ? (cloze ? 'Extra' : 'Back') : `Field ${i + 1}`)), cloze, qfmt: '', afmt: '' }],
    notes,
    media: new Map(),
    error: notes.length ? undefined : 'No notes found in this Anki export.',
  };
}

/* ------------------------------------------------------------------ layout */

const SPECIAL = new Set(['FrontSide', 'Tags', 'Deck', 'Subdeck', 'Card', 'CardFlag', 'Type']);

/** field names a card template shows, in order ({{Field}}, {{cloze:Text}}, {{type:Answer}} …; not conditionals) */
export function templateFields(fmt: string, fields: string[]): string[] {
  const out: string[] = [];
  for (const m of fmt.matchAll(/\{\{([^#/^!}][^}]*)\}\}/g)) {
    const name = m[1].split(':').pop()!.trim();
    if (SPECIAL.has(name) || !fields.includes(name) || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

/** front = the question template's fields, back = the answer template's others (no template: field 1 | field 2) */
export function defaultLayout(m: AnkiModel): AnkiLayout {
  let front = templateFields(m.qfmt, m.fields);
  let back = templateFields(m.afmt, m.fields).filter((f) => !front.includes(f));
  if (!front.length) front = m.fields.slice(0, 1);
  if (!back.length && !m.qfmt) back = m.fields.slice(1, 2);
  return { type: 'auto', front, back };
}

/** the saved layout for a note type (by name, so a re-import remembers), checked against its fields */
export function layoutFor(m: AnkiModel, saved?: AnkiLayouts): AnkiLayout {
  const s = saved?.[m.name];
  if (s) {
    const front = s.front.filter((f) => m.fields.includes(f));
    const back = s.back.filter((f) => m.fields.includes(f));
    if (front.length) return { type: s.type ?? 'auto', front, back };
  }
  return defaultLayout(m);
}

/** an image in a field: the name as Anki stores it → a source for the card (file:<id>, a blob URL) or nothing */
export type MediaSrc = (name: string) => string | undefined;

/** one side's fields → Markdown (fields joined by an empty line; pictures and sounds mapped through `media`, dropped
 *  when it has no source for them). A sound becomes `[sound:<src>]` (lib/sounds.ts), a stored one with its extension. */
export function sideMarkdown(m: AnkiModel, n: AnkiNote, names: string[], media?: MediaSrc): string {
  const resolve = (src: string) => {
    let name = src;
    try {
      name = decodeURIComponent(src);
    } catch {
      /* keep it */
    }
    return media?.(name) ?? media?.(src);
  };
  return names
    .map((name) => n.fields[m.fields.indexOf(name)] ?? '')
    .map((html) => {
      // sounds wait as plain words while the HTML becomes Markdown (so nothing in their names gets escaped)
      const sounds: string[] = [];
      const md = ankiHtmlToMarkdown(
        html
          .replace(/\[sound:([^\]]*)\]/g, (_s, name: string) => {
            const to = resolve(name.trim());
            if (!to) return '';
            const ext = name.trim().split('.').pop()?.toLowerCase() ?? '';
            sounds.push(to.startsWith('file:') && /^[a-z0-9]{1,5}$/.test(ext) && !/\.[a-z0-9]{1,5}$/i.test(to) ? `${to}.${ext}` : to);
            return ` MYSTUDYSOUND${sounds.length - 1}X `;
          })
          // src='a.jpg' / src=a.jpg → src="a.jpg"
          .replace(/(<img[^>]*?\ssrc=)(?:'([^']*)'|([^\s"'>]+))/gi, (_m, pre: string, a?: string, b?: string) => `${pre}"${a ?? b}"`),
      ).replace(/!\[\]\(([^)]+)\)/g, (_s, src: string) => {
        const to = resolve(src);
        return to ? `![](${to})` : '';
      });
      return md
        .replace(/MYSTUDYSOUND(\d+)X/g, (_s, i: string) => `[sound:${sounds[Number(i)]}]`)
        .replace(/ {2,}(\[sound:)/g, ' $1')
        .replace(/(\[sound:[^\]\n]+\]) {2,}/g, '$1 ')
        .replace(/^ +(\[sound:)/gm, '$1')
        .replace(/(\[sound:[^\]\n]+\]) +$/gm, '$1');
    })
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n');
}

/** one note → a card with the given layout (null when its front is empty) */
export function noteToCard(m: AnkiModel, n: AnkiNote, layout: AnkiLayout, media?: MediaSrc, line = 0): ParsedCard | null {
  const front = sideMarkdown(m, n, layout.front, media);
  if (!front) return null;
  const back = sideMarkdown(m, n, layout.back, media);
  const tags = n.tags.length ? n.tags : undefined;
  const gap = layout.type === 'gap' || (layout.type === 'auto' && (m.cloze || /\{\{c\d+::/.test(layout.front.map((f) => n.fields[m.fields.indexOf(f)] ?? '').join(' '))));
  if (gap && /\{\{[^}]+\}\}/.test(front)) return { type: 'gap', front, explanation: back || undefined, tags, line };
  return { type: 'basic', front, back, tags, line };
}

/** the whole package → cards, each note type with its layout */
export function ankiToParsed(pkg: AnkiPackage, layouts?: AnkiLayouts, media?: MediaSrc): ParseResult {
  if (pkg.error && !pkg.notes.length) return { meta: {}, cards: [], errors: [{ line: 0, message: pkg.error }] };
  const byId = new Map(pkg.models.map((m) => [m.id, m]));
  const lay = new Map(pkg.models.map((m) => [m.id, layoutFor(m, layouts)]));
  const cards: ParsedCard[] = [];
  let empty = 0;
  pkg.notes.forEach((n, i) => {
    const m = byId.get(n.modelId);
    const c = m && noteToCard(m, n, lay.get(m.id)!, media, i + 1);
    if (c) cards.push(c);
    else empty++;
  });
  const errors = empty ? [{ line: 0, message: `${empty} note${empty === 1 ? '' : 's'} left out: nothing on the front with this layout.` }] : [];
  return { meta: { deck: pkg.deck }, cards, errors };
}

/** picture and sound names the cards of this package use with these layouts (only those get stored) */
export function usedMedia(pkg: AnkiPackage, layouts?: AnkiLayouts): string[] {
  const used = new Set<string>();
  ankiToParsed(pkg, layouts, (name) => {
    if (pkg.media.has(name)) used.add(name);
    return undefined;
  });
  return [...used];
}

/** sound names on each side of every note (with these layouts) next to the card an import without audio made of it
 *  (`cardKey` in lib/sounds.ts) — for giving cards imported before audio support their sounds back */
export function ankiSounds(pkg: AnkiPackage, layouts?: AnkiLayouts): { key: string; front: string[]; back: string[] }[] {
  const byId = new Map(pkg.models.map((m) => [m.id, m]));
  const out: { key: string; front: string[]; back: string[] }[] = [];
  for (const n of pkg.notes) {
    const m = byId.get(n.modelId);
    if (!m) continue;
    const l = layoutFor(m, layouts);
    const names = (fields: string[]) =>
      fields.flatMap((f) => [...(n.fields[m.fields.indexOf(f)] ?? '').matchAll(/\[sound:([^\]]*)\]/g)].map((x) => x[1].trim())).filter((x) => pkg.media.has(x));
    const front = names(l.front);
    const back = names(l.back);
    if (!front.length && !back.length) continue;
    // what the import made of it back then: no media at all
    const plain = noteToCard(m, n, l);
    if (!plain) continue;
    out.push({ key: cardKey({ type: plain.type, front: plain.front, back: plain.back, explanation: plain.explanation }), front, back });
  }
  return out;
}

export const mimeOf = (name: string) =>
  audioMime(name) ??
  ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' })[
    name.split('.').pop()?.toLowerCase() ?? ''
  ] ?? 'application/octet-stream';

/* ------------------------------------------------------------------ writing */

export interface AnkiExportDeck {
  /** Anki deck name, "::" between levels (superset path + set title) */
  name: string;
  cards: Card[];
}
export interface AnkiWriteDeps {
  JSZip: new () => {
    file(name: string, data: string | Uint8Array): unknown;
    generateAsync(o: { type: 'uint8array'; compression?: 'DEFLATE' }): Promise<Uint8Array>;
  };
  SQL: { Database: new (data?: Uint8Array) => SqlDb };
  /** markdown → HTML (marked without our extensions; math is protected before) */
  markdown: (md: string) => string;
  /** bytes of a stored picture ('file:<id>' sources) */
  readFile?: (id: string) => Promise<{ data: Uint8Array; ext: string } | null>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** our Markdown → Anki field HTML: math as \( \) / \[ \], ==marks== as <mark>, gaps as {{cN::answer::hint}} */
export function markdownToAnki(md: string, toHtml: (s: string) => string, opts: { gaps?: boolean } = {}): { html: string; images: string[] } {
  const keep: string[] = [];
  const put = (s: string) => `\u0000${keep.push(s) - 1}\u0000`;
  let s = md;
  if (opts.gaps) {
    let k = 0;
    s = s.replace(/\{\{([^}]+)\}\}/g, (_m, g: string) => {
      const [ans, hint] = g.split('|');
      return put(`{{c${++k}::${esc(splitAnswers(ans)[0] ?? '')}${hint ? `::${esc(hint.trim())}` : ''}}}`);
    });
  }
  // sounds stay Anki's own [sound:name] (renamed to the media file below)
  s = s.replace(/\[sound:([^\]\n]+)\]/g, (m) => put(m));
  s = s
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, x: string) => put(`\\[${esc(x.trim())}\\]`))
    .replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (_m, pre: string, x: string) => pre + put(`\\(${esc(x)}\\)`))
    .replace(/==([^=\n]+)==/g, (_m, x: string) => `<mark>${x}</mark>`);
  let html = toHtml(s).trim();
  // a single paragraph needs no <p>
  if (/^<p>[\s\S]*<\/p>$/.test(html) && html.indexOf('<p>', 1) < 0) html = html.slice(3, -4);
  html = html.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => keep[Number(i)]);
  const images = [...html.matchAll(/<img[^>]*src="file:([A-Za-z0-9_-]+)"/g), ...html.matchAll(/\[sound:file:([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  return { html: html.replace(/\n/g, ''), images };
}

/** sides of one of our cards for Anki: [front, back] (or [text, extra] for a gap card) */
export function cardToAnkiFields(c: Card, toHtml: (s: string) => string): { cloze: boolean; fields: [string, string]; images: string[] } {
  const conv = (md: string, gaps = false) => markdownToAnki(md, toHtml, { gaps });
  const parts: { html: string; images: string[] }[] = [];
  let cloze = false;
  let front = '';
  let back = '';
  if (c.type === 'gap') {
    cloze = true;
    const f = conv(c.front, true);
    const e = conv(c.explanation ?? '');
    parts.push(f, e);
    front = f.html;
    back = e.html;
  } else if (c.type === 'mc') {
    const q = conv(c.front);
    const opts = (c.options ?? []).map((o) => conv(o.text));
    const right = (c.options ?? []).map((o, i) => (o.correct ? opts[i].html : '')).filter(Boolean);
    const e = conv(c.explanation ?? '');
    parts.push(q, ...opts, e);
    front = `${q.html}<ol type="A">${opts.map((o) => `<li>${o.html}</li>`).join('')}</ol>`;
    back = right.join('<br>') + (e.html ? `<br><br>${e.html}` : '');
  } else if (c.type === 'tf') {
    const q = conv(c.front);
    const e = conv(c.explanation ?? '');
    parts.push(q, e);
    front = `${q.html}<br><i>True or false?</i>`;
    back = (c.truth ? 'True' : 'False') + (e.html ? `<br><br>${e.html}` : '');
  } else {
    const q = conv(c.front);
    const a = conv(c.back ?? '');
    const e = conv(c.explanation ?? '');
    parts.push(q, a, e);
    front = q.html;
    back = a.html + (e.html ? `<br><br>${e.html}` : '');
    // a picture card: the picture covered in front, uncovered behind
    if (c.hide) {
      parts.push({ html: '', images: [c.hide.fileId] });
      front = `${q.html || HIDDEN_QUESTION}<br>${hiddenHtml(c.hide, false)}`;
      back = `${hiddenHtml(c.hide, true)}<br>${back}`;
    }
  }
  return { cloze, fields: [front, back], images: [...new Set(parts.flatMap((p) => p.images))] };
}

/* sha1 (Anki's note checksum: first 8 hex digits of the sha1 of the first field's text) */
function sha1Hex(str: string): string {
  const b = new TextEncoder().encode(str);
  const len = b.length;
  const words = new Uint32Array((((len + 8) >> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= b[i] << (24 - (i % 4) * 8);
  words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 1] = len * 8;
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let o = 0; o < words.length; o += 16) {
    for (let t = 0; t < 80; t++) w[t] = t < 16 ? words[o + t] : rol(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    let [a, bb, c, d, e] = [h0, h1, h2, h3, h4];
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (bb & c) | (~bb & d) : t < 40 ? bb ^ c ^ d : t < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const tmp = (rol(a, 5) + f + e + k + w[t]) >>> 0;
      e = d;
      d = c;
      c = rol(bb, 30) >>> 0;
      bb = a;
      a = tmp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + bb) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}
const stripHtml = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
const GUID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~';
/** a stable guid per card id, so exporting again updates the same notes in Anki */
function guidOf(id: string): string {
  const h = sha1Hex(`mystudy:${id}`);
  let n = BigInt(`0x${h.slice(0, 16)}`);
  let s = '';
  const base = BigInt(GUID_CHARS.length);
  while (n > 0n) {
    s = GUID_CHARS[Number(n % base)] + s;
    n /= base;
  }
  return s || 'a';
}

const CSS = '.card { font-family: -apple-system, Helvetica, Arial, sans-serif; font-size: 20px; text-align: center; color: black; background-color: white; }\n.cloze { font-weight: bold; color: #2563eb; }\nmark { background: #fde68a; }';

/** a legacy .apkg (collection.anki2 + media) with the given decks */
export async function writeAnkiPackage(decks: AnkiExportDeck[], deps: AnkiWriteDeps, now = Date.now()): Promise<Uint8Array> {
  const db = new deps.SQL.Database();
  try {
    db.run(`CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn); CREATE INDEX ix_cards_usn on cards (usn); CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid); CREATE INDEX ix_cards_sched on cards (did, queue, due); CREATE INDEX ix_revlog_cid on revlog (cid); CREATE INDEX ix_notes_csum on notes (csum);`);
    const sec = Math.floor(now / 1000);
    const basicId = 1734000000001;
    const clozeId = 1734000000002;
    const field = (name: string, ord: number) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] });
    const model = (id: number, name: string, type: number, flds: string[], qfmt: string, afmt: string) => ({
      id,
      name,
      type,
      mod: sec,
      usn: -1,
      sortf: 0,
      did: 1,
      tmpls: [{ name: type ? 'Cloze' : 'Card 1', ord: 0, qfmt, afmt, did: null, bqfmt: '', bafmt: '' }],
      flds: flds.map(field),
      css: CSS,
      latexPre: '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
      latexPost: '\\end{document}',
      latexsvg: false,
      req: [[0, 'any', [0]]],
      tags: [],
      vers: [],
    });
    const models = {
      [basicId]: model(basicId, 'MyStudy Basic', 0, ['Front', 'Back'], '{{Front}}', '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}'),
      [clozeId]: model(clozeId, 'MyStudy Cloze', 1, ['Text', 'Extra'], '{{cloze:Text}}', '{{cloze:Text}}<br>\n{{Extra}}'),
    };
    const deckJson = (id: number, name: string) => ({
      id,
      name,
      mod: sec,
      usn: -1,
      desc: '',
      dyn: 0,
      conf: 1,
      collapsed: false,
      browserCollapsed: false,
      extendNew: 0,
      extendRev: 0,
      newToday: [0, 0],
      revToday: [0, 0],
      lrnToday: [0, 0],
      timeToday: [0, 0],
    });
    const deckMap: Record<string, ReturnType<typeof deckJson>> = { 1: deckJson(1, 'Default') };
    // parent decks of sub-decks must exist too
    const names = new Set<string>();
    for (const d of decks) {
      const parts = d.name.split('::');
      for (let i = 1; i <= parts.length; i++) names.add(parts.slice(0, i).join('::'));
    }
    const deckId = new Map<string, number>();
    [...names].forEach((n, i) => {
      const id = 1734000001000 + i;
      deckId.set(n, id);
      deckMap[id] = deckJson(id, n);
    });
    const dconf = {
      1: {
        id: 1,
        name: 'Default',
        mod: 0,
        usn: 0,
        maxTaken: 60,
        autoplay: true,
        timer: 0,
        replayq: true,
        dyn: false,
        new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
        lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 },
        rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 200 },
      },
    };
    const conf = { activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: String(basicId), nextPos: 1, sortType: 'noteFld', sortBackwards: false, addToCur: true };
    db.run('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)', [sec, now, now, JSON.stringify(conf), JSON.stringify(models), JSON.stringify(deckMap), JSON.stringify(dconf), '{}']);

    // sides first, then the pictures they use (numbered files in the zip, `media` maps them to their names)
    const prepared = decks.map((d) => ({ did: deckId.get(d.name)!, cards: d.cards.map((c) => ({ c, f: cardToAnkiFields(c, deps.markdown) })) }));
    const zip = new deps.JSZip();
    const media: Record<string, string> = {};
    const rename = new Map<string, string>();
    // a sound keeps the extension written in its tag (the file itself has none)
    const soundExt = new Map<string, string>();
    for (const d of prepared) for (const { f } of d.cards) for (const h of f.fields) for (const m of h.matchAll(/\[sound:file:([A-Za-z0-9_-]+)\.([A-Za-z0-9]{1,5})\]/g)) soundExt.set(m[1], m[2].toLowerCase());
    for (const id of new Set(prepared.flatMap((d) => d.cards.flatMap((x) => x.f.images)))) {
      const f = await deps.readFile?.(id);
      if (!f) continue;
      const name = `mystudy-${id}.${soundExt.get(id) ?? f.ext}`;
      media[String(rename.size)] = name;
      zip.file(String(rename.size), f.data);
      rename.set(id, name);
    }
    let nid = now;
    let cid = now;
    let pos = 0;
    for (const d of prepared) {
      for (const { c, f } of d.cards) {
        const fields = f.fields.map((h) =>
          h
            .replace(/src="file:([A-Za-z0-9_-]+)"/g, (_m, id: string) => `src="${rename.get(id) ?? id}"`)
            .replace(/\[sound:file:([A-Za-z0-9_-]+)(?:\.[A-Za-z0-9]{1,5})?\]/g, (_m, id: string) => (rename.has(id) ? `[sound:${rename.get(id)}]` : '')),
        );
        const id = ++nid;
        const sfld = stripHtml(fields[0]);
        const csum = parseInt(sha1Hex(sfld).slice(0, 8), 16);
        const tags = (c.tags ?? []).map((t) => t.replace(/\s+/g, '_')).join(' ');
        db.run('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, ?)', [id, guidOf(c.id), f.cloze ? clozeId : basicId, sec, tags ? ` ${tags} ` : '', fields.join('\x1f'), sfld, csum, '']);
        const ords = f.cloze ? [...new Set([...fields[0].matchAll(/\{\{c(\d+)::/g)].map((m) => Number(m[1]) - 1))] : [0];
        pos++;
        for (const ord of ords.length ? ords : [0]) db.run('INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?)', [++cid, id, d.did, ord, sec, pos, '']);
      }
    }
    zip.file('collection.anki2', db.export());
    zip.file('media', JSON.stringify(media));
    return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  } finally {
    db.close();
  }
}
