/*
 * Spoken cards: which words of a card side are read aloud, in which language, by which of the device's voices (Web Speech
 * API, no recordings). The choosing is pure (tests/speech.test.ts); playing it is at the end.
 */
import { useSyncExternalStore } from 'react';
import type { Card } from '../types';
import { splitGaps } from './cardFormat';
import { cardSounds, stripSounds, type CardSide } from './sounds';
import { stopSounds } from './audio';

export const SPEECH_LANGS: { id: string; name: string }[] = [
  { id: 'zh-CN', name: 'Chinese' },
  { id: 'zh-TW', name: 'Chinese (Taiwan)' },
  { id: 'ja-JP', name: 'Japanese' },
  { id: 'ko-KR', name: 'Korean' },
  { id: 'es-ES', name: 'Spanish' },
  { id: 'fr-FR', name: 'French' },
  { id: 'it-IT', name: 'Italian' },
  { id: 'pt-PT', name: 'Portuguese' },
  { id: 'en-GB', name: 'English' },
  { id: 'de-DE', name: 'German' },
  { id: 'ru-RU', name: 'Russian' },
  { id: 'el-GR', name: 'Greek' },
  { id: 'ar-SA', name: 'Arabic' },
];
export const langName = (lang: string) => SPEECH_LANGS.find((l) => l.id === lang)?.name ?? lang;

/* ------------------------------------------------------------------ the words */

/** Card Markdown → the words a voice should say: no formulas, code, pictures, sounds or marks; gaps already resolved */
export function plainWords(md: string): string {
  return stripSounds(md)
    .replace(/```[\s\S]*?(```|$)|~~~[\s\S]*?(~~~|$)/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|`[^`\n]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^\]|#]*)#?([^\]|]*)\|?([^\]]*)\]\]/g, (_, a, b, c) => c || b || a)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<rt>[\s\S]*?<\/rt>|<[^>\n]+>/g, ' ')
    .replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)]|:::.*)\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[*_~]+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** without what stands in brackets (pinyin, hints like "(informal)"), unless nothing else is there */
export function withoutBrackets(text: string): string {
  let out = text;
  for (let n = 0; n < 3; n++) out = out.replace(/\([^()]*\)|（[^（）]*）|\[[^[\]]*\]|【[^【】]*】/g, ' ');
  out = out.replace(/[ \t]+/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
  return /\p{L}/u.test(out) ? out : text;
}

/** what a side of a card says. The question of a gap card keeps its answers to itself: they are said after turning */
export function sideWords(card: Card, side: CardSide): string {
  const gaps = (answered: boolean) => splitGaps(card.front).map((p) => (typeof p === 'string' ? p : answered ? (p.answers[0] ?? '') : '…')).join('');
  let md = '';
  if (card.type === 'gap') md = gaps(side === 'back');
  else if (side === 'front') md = card.front;
  else if (card.type === 'mc') md = (card.options ?? []).filter((o) => o.correct).map((o) => o.text).join('\n');
  else if (card.type === 'basic') md = card.back ?? '';
  return withoutBrackets(plainWords(md));
}

/* ------------------------------------------------------------------ the language */

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** writing that says the language by itself; Greek and Cyrillic need two letters in a row (λ in a formula is not Greek) */
const SCRIPTS: { lang: string; test: RegExp; run: string }[] = [
  { lang: 'ja-JP', test: KANA, run: '\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Han}ー々' },
  { lang: 'ko-KR', test: /\p{Script=Hangul}/u, run: '\\p{Script=Hangul}' },
  { lang: 'zh-CN', test: HAN, run: '\\p{Script=Han}' },
  { lang: 'ru-RU', test: /\p{Script=Cyrillic}{2}/u, run: '\\p{Script=Cyrillic}\\p{M}' },
  { lang: 'el-GR', test: /\p{Script=Greek}{2}/u, run: '\\p{Script=Greek}\\p{M}' },
  { lang: 'ar-SA', test: /\p{Script=Arabic}/u, run: '\\p{Script=Arabic}\\p{M}' },
];
const PUNCT = '0-9\\s.,!?;:…\'"’“”、。，！？；：「」《》·¿¡-';

/** only used in traditional Chinese */
const TRADITIONAL = /[這個們來說國學時對會過還點樂愛讓開關門馬車長東麼裡後現實發經當與寫聽讀書買賣龍鳥魚麵體雙氣電話語謝請問]/;

const words = (t: string) => t.toLowerCase().match(/\p{L}+/gu) ?? [];
const set = (s: string) => new Set(s.split(' '));
/** Spanish words that German and English don't have; one is enough */
const SURE = set('hola gracias adiós buenos buenas está estoy estás están cómo qué dónde cuándo quién usted ustedes también muy porque quiero tienes español el una unos unas');
/** these need a second one */
const HINTS = set('la los las un del al pero soy eres tengo tiene hay yo tú mi su con por para como más noche día');
/** a side with these is German or English, whatever else it looks like */
const OTHER = set('der die das und ist nicht ein eine mit für auf ich du wir sie zu den dem the and is are of to with not you what how which');

/** strong signs of Spanish in Latin writing */
export function looksSpanish(text: string): boolean {
  if (/[¿¡]|\p{L}ñ|ñ\p{L}/u.test(text)) return true;
  const w = words(text);
  if (/[äöüß]/i.test(text) || w.some((x) => OTHER.has(x))) return false;
  return w.some((x) => SURE.has(x)) || new Set(w.filter((x) => HINTS.has(x))).size >= 2;
}

/**
 * What to say of a side's words, and in which language; null = nothing (no language recognised).
 * `chosen` is the set's option ('auto' = from the writing); `context` = the whole card (kana anywhere makes it Japanese).
 */
export function readable(text: string, chosen = 'auto', context = text): { lang: string; text: string } | null {
  if (!/\p{L}/u.test(text)) return null;
  const want = chosen === 'auto' ? '' : chosen;
  const scripted = (lang: string) => SCRIPTS.find((s) => s.lang.slice(0, 2) === lang.slice(0, 2));
  let script = want ? scripted(want) : SCRIPTS.find((s) => s.test.test(text));
  if (script?.lang === 'zh-CN' && !want && KANA.test(context)) script = SCRIPTS[0];
  // Japanese written in kanji alone
  const test = script?.lang === 'ja-JP' ? /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u : script?.test;
  if (script) {
    if (!test!.test(text)) return null;
    const lang = want || (script.lang === 'zh-CN' && TRADITIONAL.test(text) ? 'zh-TW' : script.lang);
    // a mixed side ("你好 – hello") reads only its own part
    const own = new RegExp(`[${script.run}]`, 'gu');
    const letters = text.match(/\p{L}/gu)!.length;
    if ((text.match(own)?.length ?? 0) / letters > 0.7) return { lang, text };
    const runs = text.match(new RegExp(`[${script.run}][${script.run}${PUNCT}]*`, 'gu')) ?? [];
    return { lang, text: runs.map((r) => r.replace(/[\s\-"'“”‘’(]+$/u, '')).join(', ') };
  }
  // Latin writing from here on
  if (SCRIPTS.some((s) => s.test.test(text))) return null;
  if (want) {
    const w = words(text);
    const foreign = !/^(de|en)/.test(want) && !looksSpanish(text) && (/[äöüß]/i.test(text) || w.filter((x) => OTHER.has(x)).length >= 2);
    return foreign ? null : { lang: want, text };
  }
  return looksSpanish(text) ? { lang: 'es-ES', text } : null;
}

/** what a side of a card would say; a side with a recording keeps the recording */
export function spoken(card: Card, side: CardSide, chosen = 'auto'): { lang: string; text: string } | null {
  if (cardSounds(card, side).length) return null;
  const all = `${sideWords(card, 'front')}\n${sideWords(card, 'back')}`;
  return readable(sideWords(card, side), chosen, all);
}

/* ------------------------------------------------------------------ the voice */

export interface Voice {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}
const norm = (l: string) => l.replace('_', '-').toLowerCase();

/** the best voice on this device for a language, or null */
export function pickVoice<V extends Voice>(voices: V[], lang: string): V | null {
  const [base, region] = norm(lang).split('-');
  const score = (v: V) => {
    const [b, r] = [norm(v.lang).split('-')[0], norm(v.lang).split('-').pop()!];
    if (b !== base) return -1;
    let n = r === region ? 100 : 0;
    // Mandarin: the other script's voice before Cantonese
    if (base === 'zh') n += r === 'hk' ? -60 : r === 'cn' || r === 'tw' ? 40 : 0;
    if (/premium/i.test(v.name)) n += 30;
    else if (/enhanced/i.test(v.name)) n += 20;
    if (v.localService) n += 10;
    return n + (v.default ? 1 : 0) + 1000;
  };
  return voices.reduce<V | null>((best, v) => (score(v) > (best ? score(best) : -1) ? v : best), null);
}

/** long texts in pieces: some engines stop after a quarter of a minute of one utterance */
export function chunks(text: string, max = 160): string[] {
  const out: string[] = [];
  for (const part of text.match(/[^.!?。！？\n]+[.!?。！？]*|[.!?。！？]+/g) ?? []) {
    let s = part.trim();
    while (s.length > max) {
      const cut = Math.max(s.lastIndexOf(' ', max), s.lastIndexOf('，', max), s.lastIndexOf(',', max));
      const at = cut > 40 ? cut + 1 : max;
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (/[\p{L}\p{N}]/u.test(s)) out.push(s);
  }
  return out;
}

/* ------------------------------------------------------------------ playing */

const synth = () => (typeof window === 'undefined' ? undefined : (window.speechSynthesis as SpeechSynthesis | undefined));
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
let speaking = false;
let run = 0;
let voices: SpeechSynthesisVoice[] = [];
let listening = false;
function listen(f: () => void) {
  subs.add(f);
  const s = synth();
  if (s && !listening) {
    listening = true;
    // voices often arrive after the first question
    s.addEventListener?.('voiceschanged', () => ((voices = s.getVoices()), changed()));
    voices = s.getVoices();
  }
  return () => void subs.delete(f);
}
export function useVoices(): SpeechSynthesisVoice[] {
  // getVoices() makes a new array each time: the same one is handed out until the voices change
  return useSyncExternalStore(listen, () => voices);
}
export const useSpeaking = () => useSyncExternalStore(listen, () => speaking);

/** ⌘K "Read the card aloud": the card on screen listens */
export const SPEAK_EVENT = 'mystudy:speak';

export function stopSpeaking() {
  run++;
  if (speaking) synth()?.cancel();
  if (speaking) ((speaking = false), changed());
}

/** say it with the best voice; false = the device has none for the language */
export function speak(text: string, lang: string): boolean {
  const s = synth();
  const voice = s && pickVoice(s.getVoices(), lang);
  if (!s || !voice) return false;
  stopSounds();
  s.cancel();
  const me = ++run;
  const list = chunks(text);
  const end = () => me === run && ((speaking = false), changed());
  list.forEach((t, i) => {
    const u = new SpeechSynthesisUtterance(t);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    u.onerror = end;
    if (i === list.length - 1) u.onend = end;
    s.speak(u);
  });
  speaking = list.length > 0;
  changed();
  return true;
}
