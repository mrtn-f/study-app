/*
 * Anki packages for the connector (Node): jszip + sql.js + fzstd for lib/anki.ts. The sql.js wasm ships next to the
 * bundle (build:mcp copies it to mcp/sql-wasm.wasm; the Mac app has it beside study-mcp.mjs).
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import { decompress } from 'fzstd';
import { Marked } from 'marked';
import type { AnkiDeps, AnkiWriteDeps } from '../src/lib/anki';

let sql: Promise<unknown> | null = null;
function wasmPath() {
  const here = join(dirname(fileURLToPath(import.meta.url)), 'sql-wasm.wasm');
  if (existsSync(here)) return here;
  try {
    return createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');
  } catch {
    return here;
  }
}
const SQL = () => (sql ??= initSqlJs({ locateFile: () => wasmPath() }));

export async function readDeps(): Promise<AnkiDeps> {
  return { JSZip: JSZip as never, SQL: (await SQL()) as never, zstd: (b) => decompress(b) };
}
export async function writeDeps(readFile: AnkiWriteDeps['readFile']): Promise<AnkiWriteDeps> {
  const md = new Marked({ gfm: true, breaks: true });
  return { JSZip: JSZip as never, SQL: (await SQL()) as never, markdown: (s) => md.parse(s, { async: false }) as string, readFile };
}
