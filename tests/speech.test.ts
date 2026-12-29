// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pinyin } from 'pinyin-pro';
import { chunks, pickVoice, readable, sideWords, spoken } from '../src/lib/speech';
import { effectiveOptions, sanitizeOptions, setOptions } from '../src/lib/studyOptions';
import { emptyDataset, type Card } from '../src/types';

const card = (c: Partial<Card>): Card => ({ id: 'c', deckId: 'd', type: 'basic', front: '', back: '', createdAt: 0, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0, last: 0 }, ...c });

describe('the words of a side', () => {
  it('drops marks, formulas, code, pictures, hints and pinyin in brackets', () => {
    expect(sideWords(card({ front: '**你好** (nǐ hǎo) ![x](file:a) $x^2$ `code`' }), 'front')).toBe('你好');
    expect(sideWords(card({ back: 'la casa (f.) [sound:]' }), 'back')).toBe('la casa');
    expect(sideWords(card({ front: '(hola)' }), 'front')).toBe('(hola)');
  });
  it('says a gap only after turning', () => {
    const c = card({ type: 'gap', front: '我{{喜欢/爱|like}}茶。' });
    expect(sideWords(c, 'front')).toBe('我…茶。');
    expect(sideWords(c, 'back')).toBe('我喜欢茶。');
  });
  it('reads the right options, and nothing for true / false', () => {
    expect(sideWords(card({ type: 'mc', options: [{ text: 'no', correct: false }, { text: '对', correct: true }] }), 'back')).toBe('对');
    expect(sideWords(card({ type: 'tf', truth: true }), 'back')).toBe('');
  });
});

describe('the language', () => {
  it('is recognised from the writing', () => {
    expect(readable('你好')).toEqual({ lang: 'zh-CN', text: '你好' });
    expect(readable('學習漢語')?.lang).toBe('zh-TW');
    expect(readable('ありがとう')?.lang).toBe('ja-JP');
    expect(readable('日本', 'auto', '日本\nにほん')?.lang).toBe('ja-JP');
    expect(readable('안녕')?.lang).toBe('ko-KR');
    expect(readable('спасибо')?.lang).toBe('ru-RU');
    expect(readable('καλημέρα')?.lang).toBe('el-GR');
    expect(readable('مرحبا')?.lang).toBe('ar-SA');
  });
  it('reads only the card language’s part of a mixed side', () => {
    expect(readable('你好 – hello')).toEqual({ lang: 'zh-CN', text: '你好' });
    expect(readable('Ich heiße 王伟, ja')?.text).toBe('王伟,');
  });
  it('takes Latin writing only with strong signs', () => {
    for (const t of ['¿Dónde está?', 'el perro', 'muchas gracias', 'mañana', 'la casa de los niños']) expect(readable(t)?.lang, t).toBe('es-ES');
    for (const t of ['der Hund und die Katze', 'The dog', 'Was heißt „gracias“?', 'Photosynthesis', 'Er las die Zeitung', 'α-Helix', 'Los geht’s', 'la casa', '42']) expect(readable(t), t).toBeNull();
  });
  it('follows a chosen language, but not onto a clearly German side', () => {
    expect(readable('la casa', 'es-ES')?.lang).toBe('es-ES');
    expect(readable('das Haus ist groß', 'es-ES')).toBeNull();
    expect(readable('hello', 'zh-CN')).toBeNull();
    expect(readable('日本', 'ja-JP')?.lang).toBe('ja-JP');
    expect(readable('bonjour', 'fr-FR')?.lang).toBe('fr-FR');
  });
  it('leaves a side with a recording to the recording', () => {
    expect(spoken(card({ front: '你好 [sound:file:abcd.mp3]' }), 'front')).toBeNull();
    expect(spoken(card({ front: 'hello', back: '你好' }), 'back')?.text).toBe('你好');
  });
});

describe('the voice', () => {
  const v = (name: string, lang: string, localService = true) => ({ name, lang, localService });
  const all = [v('Sinji', 'zh-HK'), v('Meijia (Premium)', 'zh-TW'), v('Cloud', 'zh-CN', false), v('Tingting', 'zh-CN'), v('Lili (Enhanced)', 'zh_CN'), v('Monica', 'es-ES'), v('Paulina (Premium)', 'es-MX')];
  it('prefers the region, then premium, enhanced and local', () => {
    expect(pickVoice(all, 'zh-CN')?.name).toBe('Lili (Enhanced)');
    expect(pickVoice(all, 'zh-TW')?.name).toBe('Meijia (Premium)');
    expect(pickVoice(all, 'es-ES')?.name).toBe('Monica');
    expect(pickVoice([all[0], all[1]], 'zh-CN')?.name).toBe('Meijia (Premium)');
    expect(pickVoice(all, 'ja-JP')).toBeNull();
  });
  it('cuts long texts at sentences', () => {
    const parts = chunks('Una frase. '.repeat(3) + 'palabra '.repeat(60));
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => p.length <= 160)).toBe(true);
  });
});

it('is set and inherited like the other options', () => {
  let d = emptyDataset();
  d.decks = [{ id: 'd', title: 'S', folderId: null, color: '', createdAt: 0, updatedAt: 0 }];
  d = setOptions(d, 'root', sanitizeOptions({ speak: 'both', speakLang: 'es-ES', pinyin: 'answer' }));
  expect(effectiveOptions(d, 'd')).toMatchObject({ speak: 'both', speakLang: 'es-ES', pinyin: 'answer' });
  expect(sanitizeOptions({ speak: 'loud', pinyin: 'x', speakLang: 'nope' })).toEqual({});
});

it('pinyin reads polyphones by their context', () => {
  expect(pinyin('银行', { type: 'array' })).toEqual(['yín', 'háng']);
});
