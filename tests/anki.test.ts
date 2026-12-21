import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import { decompress } from 'fzstd';
import { zstdCompressSync } from 'node:zlib';
import { Marked } from 'marked';
import {
  ankiTextToPackage,
  ankiToParsed,
  defaultLayout,
  markdownToAnki,
  readAnkiPackage,
  templateFields,
  usedMedia,
  writeAnkiPackage,
  type AnkiDeps,
} from '../src/lib/anki';
import type { Card } from '../src/types';

const SQLp = initSqlJs();
const deps = async (): Promise<AnkiDeps> => ({ JSZip: JSZip as never, SQL: (await SQLp) as never, zstd: (b) => decompress(b) });
const md = new Marked({ gfm: true, breaks: true });
const toHtml = (s: string) => md.parse(s, { async: false }) as string;

/* a tiny protobuf writer for the test fixtures */
const varint = (n: number) => {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
const pbStr = (field: number, s: string | Uint8Array) => {
  const b = typeof s === 'string' ? new TextEncoder().encode(s) : s;
  return [...varint(field * 8 + 2), ...varint(b.length), ...b];
};
const pbNum = (field: number, n: number) => [...varint(field * 8), ...varint(n)];

/** a package as Anki 2.1.50+ writes it: collection.anki21b (zstd) + protobuf media list + zstd files */
async function newStylePackage() {
  const SQL = await SQLp;
  const db = new SQL.Database();
  db.run(`CREATE TABLE col (id integer primary key, models text, decks text);
    CREATE TABLE notetypes (id integer primary key, name text, mtime_secs integer, usn integer, config blob);
    CREATE TABLE fields (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE NOCASE, config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
    CREATE UNIQUE INDEX idx_fields_name_ntid ON fields (name, ntid);
    CREATE TABLE templates (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE NOCASE, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
    CREATE UNIQUE INDEX idx_templates_name_ntid ON templates (name, ntid);
    CREATE TABLE decks (id integer primary key, name text COLLATE NOCASE);
    CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text);
    CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer);
    INSERT INTO col VALUES (1, '', '');`);
  db.run('INSERT INTO notetypes VALUES (10, ?, 0, 0, ?)', ['Vocab', new Uint8Array(pbNum(1, 0))]);
  ['Word', 'Meaning', 'Example', 'Picture'].forEach((f, i) => db.run('INSERT INTO fields VALUES (10, ?, ?, x\'\')', [i, f]));
  db.run('INSERT INTO templates VALUES (10, 0, ?, 0, 0, ?)', ['Card 1', new Uint8Array([...pbStr(1, '{{Word}}<br>{{Picture}}'), ...pbStr(2, '{{FrontSide}}<hr id=answer>{{Meaning}}{{#Example}}<i>{{Example}}</i>{{/Example}}')])]);
  db.run('INSERT INTO notetypes VALUES (20, ?, 0, 0, ?)', ['Cloze', new Uint8Array(pbNum(1, 1))]);
  ['Text', 'Back Extra'].forEach((f, i) => db.run('INSERT INTO fields VALUES (20, ?, ?, x\'\')', [i, f]));
  db.run('INSERT INTO templates VALUES (20, 0, ?, 0, 0, ?)', ['Cloze', new Uint8Array([...pbStr(1, '{{cloze:Text}}'), ...pbStr(2, '{{cloze:Text}}<br>{{Back Extra}}')])]);
  db.run("INSERT INTO decks VALUES (1, 'Default'), (5, 'Spanish\x1fVocab')");
  db.run('INSERT INTO notes VALUES (100, ?, 10, 0, 0, ?, ?, ?, 0, 0, ?)', ['g1', ' food ', ['perro', 'dog', 'El perro come.', '<img src="dog.png">'].join('\x1f'), 'perro', '']);
  db.run('INSERT INTO notes VALUES (101, ?, 10, 0, 0, ?, ?, ?, 0, 0, ?)', ['g2', '', ['gato', '<b>cat</b>', '', ''].join('\x1f'), 'gato', '']);
  db.run('INSERT INTO notes VALUES (102, ?, 20, 0, 0, ?, ?, ?, 0, 0, ?)', ['g3', '', ['La {{c1::casa::house}} es grande.', 'big house'].join('\x1f'), 'x', '']);
  db.run('INSERT INTO cards VALUES (1, 100, 5, 0), (2, 101, 5, 0), (3, 102, 5, 0)');
  // like real Anki: text columns use its own "unicase" collation, which sqlite elsewhere doesn't know
  db.run("PRAGMA writable_schema=1; UPDATE sqlite_master SET sql = replace(sql, 'NOCASE', 'unicase'); PRAGMA writable_schema=0;");
  const zip = new JSZip();
  zip.file('collection.anki21b', zstdCompressSync(db.export()));
  zip.file('collection.anki2', new Uint8Array([1, 2, 3])); // the stub; must not be read
  zip.file('media', zstdCompressSync(new Uint8Array(pbStr(1, new Uint8Array([...pbStr(1, 'dog.png'), ...pbNum(2, 3)])))));
  zip.file('0', zstdCompressSync(new Uint8Array([9, 8, 7])));
  db.close();
  return zip.generateAsync({ type: 'uint8array' });
}

describe('Anki packages', () => {
  it('reads template fields', () => {
    expect(templateFields('{{#Ex}}{{text:Word}} {{type:Answer}} {{FrontSide}} {{Deck}}{{/Ex}}', ['Word', 'Answer', 'Ex'])).toEqual(['Word', 'Answer']);
  });

  it('reads a new-style package (anki21b, zstd, protobuf note types and media)', async () => {
    const pkg = await readAnkiPackage(await newStylePackage(), await deps());
    expect(pkg.error).toBeUndefined();
    expect(pkg.deck).toBe('Vocab');
    expect(pkg.models.map((m) => [m.name, m.cloze])).toEqual([
      ['Vocab', false],
      ['Cloze', true],
    ]);
    const vocab = pkg.models[0];
    expect(defaultLayout(vocab)).toEqual({ type: 'auto', front: ['Word', 'Picture'], back: ['Meaning', 'Example'] });
    expect([...pkg.media.keys()]).toEqual(['dog.png']);
    expect([...pkg.media.get('dog.png')!]).toEqual([9, 8, 7]);

    const r = ankiToParsed(pkg, undefined, (n) => (n === 'dog.png' ? 'file:b_dog' : undefined));
    expect(r.cards).toHaveLength(3);
    expect(r.cards[0]).toMatchObject({ type: 'basic', front: 'perro\n\n![](file:b_dog)', back: 'dog\n\nEl perro come.', tags: ['food'] });
    expect(r.cards[1]).toMatchObject({ front: 'gato', back: '**cat**' });
    expect(r.cards[2]).toMatchObject({ type: 'gap', front: 'La {{casa|house}} es grande.', explanation: 'big house' });
    expect(usedMedia(pkg)).toEqual(['dog.png']);

    // the user's own layout: meaning on the front, the word and example behind
    const mine = ankiToParsed(pkg, { Vocab: { type: 'basic', front: ['Meaning'], back: ['Word', 'Example'] } });
    expect(mine.cards[0]).toMatchObject({ front: 'dog', back: 'perro\n\nEl perro come.' });
  });

  it('writes a package that reads back (basic, gap, multiple choice, sub-decks, pictures)', async () => {
    const SQL = await SQLp;
    const card = (id: string, p: Partial<Card>): Card => ({ id, deckId: 'd', type: 'basic', front: '', srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: 0, ...p });
    const buf = await writeAnkiPackage(
      [
        {
          name: 'Uni::Algorithms',
          cards: [
            card('c1', { front: 'What is $O(n)$?', back: 'Linear ==time==\n\n![](file:b_pic)', tags: ['big o'] }),
            card('c2', { type: 'gap', front: 'A {{heap|tree}} keeps the {{min/minimum}} on top.' }),
            card('c3', { type: 'mc', front: '2+2?', options: [{ text: '3', correct: false }, { text: '4', correct: true }] }),
          ],
        },
      ],
      { JSZip: JSZip as never, SQL: SQL as never, markdown: toHtml, readFile: async (id) => (id === 'b_pic' ? { data: new Uint8Array([1, 2]), ext: 'png' } : null) },
    );
    const zip = await JSZip.loadAsync(buf);
    expect(JSON.parse(await zip.file('media')!.async('string'))).toEqual({ 0: 'mystudy-b_pic.png' });
    const db = new SQL.Database(await zip.file('collection.anki2')!.async('uint8array'));
    const decks = Object.values(JSON.parse(String(db.exec('select decks from col')[0].values[0][0])) as Record<string, { name: string }>).map((d) => d.name);
    expect(decks).toEqual(expect.arrayContaining(['Default', 'Uni', 'Uni::Algorithms']));
    expect(db.exec('select count(*) from cards')[0].values[0][0]).toBe(4); // the gap note has two clozes
    db.close();

    const pkg = await readAnkiPackage(buf, await deps());
    expect(pkg.deck).toBe('Algorithms');
    const r = ankiToParsed(pkg, undefined, (n) => (n === 'mystudy-b_pic.png' ? 'file:b_pic' : undefined));
    expect(r.cards[0]).toMatchObject({ type: 'basic', front: 'What is $O(n)$?', tags: ['big_o'] });
    expect(r.cards[0].back).toContain('==time==');
    expect(r.cards[0].back).toContain('![](file:b_pic)');
    expect(r.cards[1]).toMatchObject({ type: 'gap', front: 'A {{heap|tree}} keeps the {{min}} on top.' });
    expect(r.cards[2].front).toContain('2+2?');
  });

  it('turns Markdown into Anki HTML', () => {
    expect(markdownToAnki('a $x_1$ and **b**', toHtml).html).toBe('a \\(x_1\\) and <strong>b</strong>');
    expect(markdownToAnki('{{one}} {{two|h}}', toHtml, { gaps: true }).html).toBe('{{c1::one}} {{c2::two::h}}');
  });

  it('reads plain-text exports as a package', () => {
    const pkg = ankiTextToPackage('#separator:tab\n#html:true\n#tags column:3\nQ1\tA1\ttag1\nQ2\tA2\t\n');
    expect(pkg.models[0].fields).toEqual(['Front', 'Back']);
    const r = ankiToParsed(pkg);
    expect(r.cards.map((c) => [c.front, c.back, c.tags])).toEqual([
      ['Q1', 'A1', ['tag1']],
      ['Q2', 'A2', undefined],
    ]);
  });
});

describe('card pictures count as used files', () => {
  it('fileIdsOf sees file: sources in cards (also in the Bin)', async () => {
    const { fileIdsOf } = await import('../src/lib/files');
    const ids = fileIdsOf({ cards: [{ front: '![](file:b_front1)', options: [{ text: '![](file:b_opt1)' }] }], bin: [{ cards: [{ back: '![](file:b_bin01)' }] }] });
    expect([...ids].sort()).toEqual(['b_bin01', 'b_front1', 'b_opt1']);
  });
});
