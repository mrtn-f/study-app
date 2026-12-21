/*
 * Audio on flashcards. A sound sits in a card's text like in Anki: `[sound:SRC]`, where SRC is `file:<id>.<ext>` (a
 * stored file; the extension only tells the player the format, `fileIdsOf` reads the id before it), a web address or
 * a data: URL. The Markdown renderer turns it into a small play button (`.snd`, lib/markdown.ts); CardView plays a
 * side's sounds when it is revealed (Settings → Flashcards → Audio, `ui['cards.audio']`) and has a replay button.
 * Pure.
 */
import type { Card } from '../types';

export const SOUND_RE = /\[sound:([^\]\n]+)\]/g;

/** the sound sources in a text, in order */
export const soundsIn = (text: string | undefined): string[] => (text ? [...text.matchAll(SOUND_RE)].map((m) => m[1].trim()) : []);

/** the text without its sound tags (and the empty lines they leave) */
export const stripSounds = (text: string): string =>
  text
    .replace(SOUND_RE, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export type CardSide = 'front' | 'back';

/** the sounds a side of a card plays: the question's, or what the answer shows (back + explanation) */
export function cardSounds(card: Pick<Card, 'type' | 'front' | 'back' | 'explanation'>, side: CardSide): string[] {
  if (side === 'front') return soundsIn(card.front);
  return [...soundsIn(card.back), ...soundsIn(card.explanation)];
}

export const hasSounds = (card: Pick<Card, 'type' | 'front' | 'back' | 'explanation'>) => cardSounds(card, 'front').length + cardSounds(card, 'back').length > 0;

/** 'auto' (default): a side's audio plays when it is shown; 'manual': only with the play / replay buttons */
export type AudioMode = 'auto' | 'manual';
export const audioMode = (ui: Record<string, string | undefined>): AudioMode => (ui['cards.audio'] === 'manual' ? 'manual' : 'auto');

const AUDIO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  webm: 'audio/webm',
  '3gp': 'audio/3gpp',
  amr: 'audio/amr',
  spx: 'audio/ogg',
};
export const AUDIO_EXTS = Object.keys(AUDIO_MIME);
export const audioMime = (nameOrExt: string): string | undefined => AUDIO_MIME[(nameOrExt.split('.').pop() ?? '').toLowerCase()];

/** 'file:<id>.<ext>' → { id, ext }; anything else → null */
export function soundFile(src: string): { id: string; ext: string } | null {
  const m = /^file:([A-Za-z0-9_-]{4,64})(?:\.([A-Za-z0-9]{1,5}))?$/.exec(src.trim());
  return m ? { id: m[1], ext: (m[2] ?? '').toLowerCase() } : null;
}

/** a source the player may load (no javascript: or other schemes) */
export const playableSrc = (src: string) => /^(file:|https?:|blob:|data:audio\/|data:video\/|data:application\/octet-stream)/i.test(src.trim());

/* ------------------------------------------------------------------ cards imported before audio was kept */

/** a card side compared without its pictures, sounds and spacing (what an import before audio support made of it) */
export const plainKey = (s: string | undefined) =>
  (s ?? '')
    .replace(SOUND_RE, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** a card's identity for matching it with an Anki note: both sides, plain */
export const cardKey = (c: Pick<Card, 'type' | 'front' | 'back' | 'explanation'>) => `${plainKey(c.front)}\u0001${plainKey(c.type === 'gap' ? c.explanation : c.back)}`;

/** adds sounds to the end of a side (one line, after an empty line), skipping ones it already plays */
export function appendSounds(text: string | undefined, srcs: string[]): string | undefined {
  const have = new Set(soundsIn(text));
  const add = srcs.filter((s) => !have.has(s));
  if (!add.length) return text;
  const tags = add.map((s) => `[sound:${s}]`).join(' ');
  return text?.trim() ? `${text.trimEnd()}\n\n${tags}` : tags;
}

/**
 * Which of these cards get which sounds back: every card whose plain sides match an Anki note that has sounds
 * (`ankiSounds` in lib/anki.ts) and doesn't play all of them yet. Names are the Anki media names.
 */
export function planSoundRestore<C extends Pick<Card, 'id' | 'type' | 'front' | 'back' | 'explanation'>>(
  notes: { key: string; front: string[]; back: string[] }[],
  cards: C[],
): { cardId: string; front: string[]; back: string[] }[] {
  const byKey = new Map<string, { front: string[]; back: string[] }>();
  for (const n of notes) if (!byKey.has(n.key)) byKey.set(n.key, n);
  const out: { cardId: string; front: string[]; back: string[] }[] = [];
  for (const c of cards) {
    const n = byKey.get(cardKey(c));
    // cards that already play sounds were imported with audio (or got it back before)
    if (!n || soundsIn(c.front).length || soundsIn(c.back).length || soundsIn(c.explanation).length) continue;
    out.push({ cardId: c.id, front: n.front, back: n.back });
  }
  return out;
}

/** a card with its restored sounds (`src` maps an Anki media name to the stored source, e.g. 'file:<id>.mp3') */
export function withSounds<C extends Pick<Card, 'type' | 'front' | 'back' | 'explanation'>>(c: C, front: string[], back: string[], src: (name: string) => string | undefined): C {
  const f = front.map(src).filter((s): s is string => !!s);
  const b = back.map(src).filter((s): s is string => !!s);
  const next = { ...c, front: appendSounds(c.front, f) ?? c.front };
  if (c.type === 'gap') next.explanation = appendSounds(c.explanation, b);
  else next.back = appendSounds(c.back, b);
  return next;
}
