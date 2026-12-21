/*
 * Anki packages in the app: loads jszip + sql.js + the zstd decoder on demand (they are big) and hands them to the pure
 * reader / writer in lib/anki.ts.
 */
import type { ParseResult } from './cardFormat';
import { ankiToParsed, readAnkiPackage, writeAnkiPackage, type AnkiDeps, type AnkiExportDeck, type AnkiLayouts, type AnkiPackage } from './anki';

async function deps(): Promise<AnkiDeps & { JSZipCtor: unknown }> {
  const [{ default: JSZip }, { default: initSqlJs }, { default: wasmUrl }, { decompress }] = await Promise.all([
    import('jszip'),
    import('sql.js'),
    import('sql.js/dist/sql-wasm-browser.wasm?url'),
    import('fzstd'),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  return { JSZip: JSZip as unknown as AnkiDeps['JSZip'], JSZipCtor: JSZip, SQL: SQL as unknown as AnkiDeps['SQL'], zstd: (b) => decompress(b) };
}

export async function readApkg(buf: ArrayBuffer): Promise<AnkiPackage> {
  return readAnkiPackage(buf, await deps());
}

/** the package as cards with the default layout (pictures left out) */
export async function parseApkg(buf: ArrayBuffer, name: string, layouts?: AnkiLayouts): Promise<ParseResult> {
  const pkg = await readApkg(buf);
  const r = ankiToParsed(pkg, layouts);
  return { ...r, meta: { ...r.meta, deck: r.meta.deck ?? name.replace(/\.(apkg|colpkg)$/i, '') } };
}

export async function writeApkg(decks: AnkiExportDeck[], readFile?: (id: string) => Promise<{ data: Uint8Array; ext: string } | null>): Promise<Uint8Array> {
  const d = await deps();
  const { Marked } = await import('marked');
  const md = new Marked({ gfm: true, breaks: true });
  return writeAnkiPackage(decks, {
    JSZip: d.JSZipCtor as never,
    SQL: d.SQL,
    markdown: (s) => md.parse(s, { async: false }) as string,
    readFile,
  });
}
