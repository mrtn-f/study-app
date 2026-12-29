/*
 * Plays flashcard sounds (lib/sounds.ts). One sound at a time: a new play stops what is playing, a list plays one
 * after the other (like Anki). Stored files are fetched once and kept as typed blob URLs, so every platform plays
 * them the same way (the Mac server sends no Content-Type for files and WebKit wants range requests for media URLs;
 * a blob needs neither). `useSoundPlaying` lets buttons show which sound is playing.
 */
import { useSyncExternalStore } from 'react';
import { ensureFile, fileUrl } from './api';
import { audioMime, playableSrc, soundFile } from './sounds';

const cache = new Map<string, Promise<string>>();

/** a URL the <audio> element can play for a sound source */
function urlFor(src: string): Promise<string> {
  const f = soundFile(src);
  if (!f) return Promise.resolve(src);
  let p = cache.get(src);
  if (!p) {
    p = (async () => {
      await ensureFile(f.id);
      const res = await fetch(fileUrl(f.id));
      if (!res.ok) throw new Error(`Audio not found (${res.status})`);
      const blob = await res.blob();
      const type = audioMime(f.ext) ?? (blob.type || 'audio/mpeg');
      return URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type }));
    })();
    p.catch(() => cache.delete(src));
    cache.set(src, p);
  }
  return p;
}

let el: HTMLAudioElement | null = null;
let run = 0;
let playing: string | null = null;
const subs = new Set<() => void>();
const set = (s: string | null) => {
  playing = s;
  subs.forEach((f) => f());
};

/** stops whatever is playing (and the rest of its list) */
export function stopSounds() {
  run++;
  if (el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  set(null);
}

/** plays the sources one after the other; resolves when done, stopped or replaced. false = the browser refused to
 *  play (autoplay rules) or a file is missing */
export async function playSounds(srcs: string[]): Promise<boolean> {
  stopSounds();
  window.speechSynthesis?.cancel(); // a spoken card stops for a recording
  const me = run;
  const list = srcs.filter(playableSrc);
  if (!list.length) return true;
  el ??= new Audio();
  const a = el;
  for (const src of list) {
    let url: string;
    try {
      url = await urlFor(src);
    } catch {
      if (me === run) set(null);
      return false;
    }
    if (me !== run) return true;
    set(src);
    const ok = await new Promise<boolean>((done) => {
      const end = (r: boolean) => {
        a.onended = a.onerror = null;
        window.clearInterval(watch);
        done(r);
      };
      // stopped or replaced meanwhile: let the next play take over
      const watch = window.setInterval(() => me !== run && end(true), 200);
      a.onended = () => end(true);
      a.onerror = () => end(false);
      a.src = url;
      a.currentTime = 0;
      a.play().catch(() => end(false));
    });
    if (me !== run) return true;
    if (!ok) {
      set(null);
      return false;
    }
  }
  if (me === run) set(null);
  return true;
}

/** the source playing now (or null) */
export function useSoundPlaying(): string | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => playing,
  );
}

/** click handler for rendered Markdown: a `.snd` button plays its sound; true when it handled the click */
export function soundClick(e: { target: EventTarget | null; preventDefault(): void; stopPropagation(): void }): boolean {
  const b = (e.target as HTMLElement | null)?.closest?.('button.snd') as HTMLButtonElement | null;
  if (!b) return false;
  e.preventDefault();
  e.stopPropagation();
  const src = b.dataset.sound ?? '';
  if (playing === src) stopSounds();
  else void playSounds([src]);
  return true;
}
