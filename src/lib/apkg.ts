/*
 * Anki .apkg / .colpkg import: a zip with an SQLite database (collection.anki21 or collection.anki2). The notes table's
 * `flds` column holds the fields separated by \x1f. Newer Anki versions may write only collection.anki21b (zstd
 * compressed), which we can't open here: then the user exports "Notes in Plain Text" instead.
 * Loaded on demand (jszip + sql.js are big).
 */
import type { ParseResult, ParsedCard } from './cardFormat';
import { ankiFieldsToCard } from './importers';

export async function parseApkg(buf: ArrayBuffer, name: string): Promise<ParseResult> {
  const [{ default: JSZip }, { default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('jszip'),
    import('sql.js'),
    import('sql.js/dist/sql-wasm-browser.wasm?url'),
  ]);
  const zip = await JSZip.loadAsync(buf);
  const entry = zip.file('collection.anki21') ?? zip.file('collection.anki2');
  if (!entry) {
    const msg = zip.file('collection.anki21b')
      ? 'This deck was saved by a newer Anki (compressed database). In Anki choose File → Export → "Notes in Plain Text" and import that file instead.'
      : 'No Anki collection found in this file.';
    return { meta: {}, cards: [], errors: [{ line: 0, message: msg }] };
  }
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database(new Uint8Array(await entry.async('arraybuffer')));
  try {
    let deck: string | undefined;
    try {
      const r = db.exec('select decks from col limit 1');
      const decks = JSON.parse(String(r[0]?.values[0]?.[0] ?? '{}')) as Record<string, { name: string; id: number }>;
      const names = Object.values(decks).map((d) => d.name).filter((n) => n !== 'Default');
      deck = names[0];
    } catch {
      /* newer schema: decks table */
    }
    const res = db.exec('select flds, tags from notes order by id');
    const rows = res[0]?.values ?? [];
    const cards: ParsedCard[] = [];
    rows.forEach((row, i) => {
      const fields = String(row[0] ?? '').split('\x1f');
      const tags = String(row[1] ?? '').trim().split(/\s+/).filter(Boolean);
      const c = ankiFieldsToCard(fields, tags, i + 1);
      if (c) cards.push(c);
    });
    // a placeholder note Anki 2.1.50+ writes when it also stores anki21b
    if (cards.length === 1 && /update to the latest version of anki/i.test(cards[0].front)) {
      return {
        meta: {},
        cards: [],
        errors: [{ line: 0, message: 'This deck was saved by a newer Anki. In Anki choose File → Export → "Notes in Plain Text" and import that file.' }],
      };
    }
    return { meta: { deck: deck ?? name.replace(/\.(apkg|colpkg)$/i, '') }, cards, errors: cards.length ? [] : [{ line: 0, message: 'The deck has no notes.' }] };
  } finally {
    db.close();
  }
}
