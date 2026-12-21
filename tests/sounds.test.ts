import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import { decompress } from 'fzstd';
import { Marked } from 'marked';
import { ankiSounds, ankiToParsed, mimeOf, readAnkiPackage, usedMedia, writeAnkiPackage, type AnkiDeps, type AnkiPackage } from '../src/lib/anki';
import { appendSounds, audioMode, cardKey, cardSounds, planSoundRestore, playableSrc, soundFile, soundsIn, stripSounds, withSounds } from '../src/lib/sounds';
import { fileIdsOf } from '../src/lib/files';
import { renderMarkdown } from '../src/lib/markdown';
import type { Card } from '../src/types';

const SQLp = initSqlJs();
const deps = async (): Promise<AnkiDeps> => ({ JSZip: JSZip as never, SQL: (await SQLp) as never, zstd: (b) => decompress(b) });
const md = new Marked({ gfm: true, breaks: true });
const toHtml = (s: string) => md.parse(s, { async: false }) as string;
const card = (id: string, p: Partial<Card>): Card => ({ id, deckId: 'd', type: 'basic', front: '', srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: 0, ...p });

/** a vocabulary deck with the word's pronunciation in its own field, and a cloze note with a sound in the text */
const pkg = (): AnkiPackage => ({
  deck: 'Spanish',
  models: [
    { id: '1', name: 'Vocab', fields: ['Word', 'Meaning', 'Audio'], cloze: false, qfmt: '{{Word}}{{Audio}}', afmt: '{{FrontSide}}<hr id=answer>{{Meaning}}' },
    { id: '2', name: 'Cloze', fields: ['Text', 'Back Extra'], cloze: true, qfmt: '{{cloze:Text}}', afmt: '{{cloze:Text}}<br>{{Back Extra}}' },
  ],
  notes: [
    { modelId: '1', fields: ['perro', 'dog', '[sound:perro.mp3]'], tags: [] },
    { modelId: '1', fields: ['gato', 'cat [sound:cat_en.ogg]', ''], tags: [] },
    { modelId: '1', fields: ['casa', 'house', ''], tags: [] },
    { modelId: '2', fields: ['El {{c1::perro}} come. [sound:come.mp3]', ''], tags: [] },
  ],
  media: new Map([
    ['perro.mp3', new Uint8Array([1])],
    ['cat_en.ogg', new Uint8Array([2])],
    ['come.mp3', new Uint8Array([3])],
  ]),
});

describe('sounds on cards', () => {
  it('finds, strips and appends sound tags', () => {
    expect(soundsIn('Hola [sound:file:b_1.mp3] y [sound:https://x.org/a.mp3]')).toEqual(['file:b_1.mp3', 'https://x.org/a.mp3']);
    expect(stripSounds('dog\n\n[sound:file:b_1.mp3]')).toBe('dog');
    expect(appendSounds('dog', ['file:b_1.mp3'])).toBe('dog\n\n[sound:file:b_1.mp3]');
    expect(appendSounds('dog\n\n[sound:file:b_1.mp3]', ['file:b_1.mp3'])).toBe('dog\n\n[sound:file:b_1.mp3]');
    expect(appendSounds(undefined, ['file:b_1.mp3'])).toBe('[sound:file:b_1.mp3]');
    expect(soundFile('file:b_abc1.mp3')).toEqual({ id: 'b_abc1', ext: 'mp3' });
    expect(soundFile('https://x.org/a.mp3')).toBeNull();
    expect(playableSrc('javascript:alert(1)')).toBe(false);
    expect(playableSrc('file:b_abc1.mp3')).toBe(true);
    expect(cardSounds(card('a', { front: 'Q [sound:file:b_q1.mp3]', back: 'A', explanation: '[sound:file:b_e1.mp3]' }), 'back')).toEqual(['file:b_e1.mp3']);
    expect(mimeOf('x.mp3')).toBe('audio/mpeg');
  });

  it('plays automatically unless switched to manual', () => {
    expect(audioMode({})).toBe('auto');
    expect(audioMode({ 'cards.audio': 'manual' })).toBe('manual');
  });

  it('keeps sounds on import, mapped to stored files with their extension', () => {
    const p = pkg();
    expect(usedMedia(p).sort()).toEqual(['cat_en.ogg', 'come.mp3', 'perro.mp3']);
    const r = ankiToParsed(p, undefined, (n) => (p.media.has(n) ? `file:b_${n.split('.')[0]}` : undefined));
    expect(r.cards[0]).toMatchObject({ front: 'perro\n\n[sound:file:b_perro.mp3]', back: 'dog' });
    expect(r.cards[1]).toMatchObject({ front: 'gato', back: 'cat [sound:file:b_cat_en.ogg]' });
    expect(r.cards[3]).toMatchObject({ type: 'gap', front: 'El {{perro}} come. [sound:file:b_come.mp3]' });
    // the stored ids are still found by the file clean-up / sync
    expect([...fileIdsOf({ cards: r.cards })].sort()).toEqual(['b_cat_en', 'b_come', 'b_perro']);
    // without media (Deck Tailor, previews of other tools) the sounds drop out as before
    expect(ankiToParsed(p).cards[0].front).toBe('perro');
  });

  it('gives cards imported before audio support their sounds back', () => {
    const p = pkg();
    // what an older import made of this deck: sounds dropped
    const old = ankiToParsed(p).cards.map((c, i) => card(`c${i}`, { type: c.type, front: c.front, back: c.back, explanation: c.explanation }));
    // one of them was edited since, one already has audio
    old[2] = { ...old[2], front: 'la casa' };
    const notes = ankiSounds(p);
    expect(notes.map((n) => n.key)).toEqual([cardKey(old[0]), cardKey(old[1]), cardKey(old[3])]);
    const plan = planSoundRestore(notes, old);
    expect(plan).toEqual([
      { cardId: 'c0', front: ['perro.mp3'], back: [] },
      { cardId: 'c1', front: [], back: ['cat_en.ogg'] },
      { cardId: 'c3', front: ['come.mp3'], back: [] },
    ]);
    const src = (n: string) => `file:b_${n.replace('.', '-')}.${n.split('.').pop()}`;
    const fixed = plan.map((x) => withSounds(old.find((c) => c.id === x.cardId)!, x.front, x.back, src));
    expect(fixed[0]).toMatchObject({ front: 'perro\n\n[sound:file:b_perro-mp3.mp3]', back: 'dog' });
    expect(fixed[1]).toMatchObject({ front: 'gato', back: 'cat\n\n[sound:file:b_cat_en-ogg.ogg]' });
    expect(fixed[2].type).toBe('gap');
    expect(fixed[2].front).toContain('[sound:file:b_come-mp3.mp3]');
    // running it again changes nothing
    expect(planSoundRestore(notes, fixed)).toEqual([]);
  });

  it('renders a play button (and leaves the tag as text in the editor)', () => {
    const html = renderMarkdown('Hola [sound:file:b_1.mp3]');
    expect(html).toContain('class="snd"');
    expect(html).toContain('data-sound="file:b_1.mp3"');
    expect(renderMarkdown('Hola [sound:file:b_1.mp3]', { editable: true })).toContain('[sound:file:b_1.mp3]');
  });

  it('exports sounds to Anki as media and reads them back', async () => {
    const SQL = await SQLp;
    const buf = await writeAnkiPackage(
      [{ name: 'Spanish', cards: [card('c1', { front: 'perro\n\n[sound:file:b_snd1.mp3]', back: 'dog' })] }],
      { JSZip: JSZip as never, SQL: SQL as never, markdown: toHtml, readFile: async (id) => (id === 'b_snd1' ? { data: new Uint8Array([9]), ext: 'png' } : null) },
    );
    const zip = await JSZip.loadAsync(buf);
    expect(JSON.parse(await zip.file('media')!.async('string'))).toEqual({ 0: 'mystudy-b_snd1.mp3' });
    const db = new SQL.Database(await zip.file('collection.anki2')!.async('uint8array'));
    expect(String(db.exec('select flds from notes')[0].values[0][0])).toContain('[sound:mystudy-b_snd1.mp3]');
    db.close();
    const back = await readAnkiPackage(buf, await deps());
    const r = ankiToParsed(back, undefined, (n) => (n === 'mystudy-b_snd1.mp3' ? 'file:b_snd1' : undefined));
    expect(r.cards[0].front).toContain('[sound:file:b_snd1.mp3]');
  });
});
