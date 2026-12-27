/*
 * The players behind the video blocks (lib/video.ts): YouTube and Vimeo in a frame, steered with the messages of their
 * player APIs (no script of theirs runs in the app), own clips in a <video>. Each has the same few controls.
 *
 * YouTube refuses to play (error 153) when the page around the player doesn't say who it is. The Mac app and the
 * browser do (http://127.0.0.1…), the iPad / iPhone app's own pages can't. There the frame loads the small player page
 * of the sync backend (azure/functions, /api/player), which shows YouTube's player and passes the messages on. The video
 * itself always streams from YouTube straight to the device.
 */
import { ensureFile, fileUrl } from './api';
import { videoOfElement, videoUrl, type Video } from './video';
import { toast } from '../components/Toast';
import { IN_SHELL } from '../native/platform';
import { cloudUrl } from '../native/sync';

export interface Player {
  el: HTMLElement;
  video: Video;
  /** seconds into the video, null while nothing is known yet */
  time: () => number | null;
  seek: (t: number) => void;
  pause: () => void;
  destroy: () => void;
}

/** the player used last, for "add a timestamp" (⌥⌘T, ⌘K) */
let last: Player | null = null;
export const currentVideo = (): { video: Video; t: number } | null => {
  const t = last?.el.isConnected ? last.time() : null;
  return last && t !== null ? { video: last.video, t } : null;
};

export const NEEDS_CLOUD = 'YouTube only plays inside the iPad and iPhone app through your sync server. Connect this device in Settings → Sync.';

/** the address of the YouTube / Vimeo player; '' when it can't play on this device */
export function embedSrc(v: Video, t = v.t): string {
  const at = Math.floor(t);
  if (v.kind === 'vm') return `https://player.vimeo.com/video/${v.id}?${v.hash ? `h=${v.hash}&` : ''}autoplay=1&playsinline=1&dnt=1${at ? `#t=${at}s` : ''}`;
  if (v.kind !== 'yt') return '';
  if (IN_SHELL) {
    const base = cloudUrl();
    return base ? `${base}/api/player?v=${v.id}${at ? `&t=${at}` : ''}` : '';
  }
  return `https://www.youtube-nocookie.com/embed/${v.id}?enablejsapi=1&autoplay=1&playsinline=1&rel=0${at ? `&start=${at}` : ''}&origin=${encodeURIComponent(location.origin)}`;
}

/** `onFail`: it can't be played here (embedding switched off by its owner, deleted, offline …), with the reason */
export function createPlayer(v: Video, t: number, onFail: (why: string) => void): Player {
  const p = v.kind === 'clip' ? clipPlayer(v, t, onFail) : framePlayer(v, t, onFail);
  last = p;
  const { seek, destroy } = p;
  p.seek = (x) => ((last = p), seek(x));
  p.destroy = () => {
    if (last === p) last = null;
    destroy();
  };
  p.el.addEventListener('pointerenter', () => (last = p));
  return p;
}

function clipPlayer(v: Video, t: number, onFail: (why: string) => void): Player {
  const el = document.createElement('video');
  Object.assign(el, { controls: true, autoplay: true, playsInline: true });
  let gone = false;
  let blob = '';
  let want = t;
  el.addEventListener('loadedmetadata', () => want && (el.currentTime = want));
  el.addEventListener('error', () => !gone && el.src && onFail('This clip can’t be played on this device.'));
  void (async () => {
    try {
      if (!(await ensureFile(v.id))) throw new Error('missing');
      // loaded as a whole (clips are small): jumping to a moment works at once, whatever serves the file
      const r = await fetch(fileUrl(v.id, v.mime));
      if (!r.ok) throw new Error('missing');
      const b = await r.blob();
      if (gone) return;
      blob = URL.createObjectURL(b.type.startsWith('video/') ? b : new Blob([b], { type: v.mime ?? 'video/mp4' }));
      el.src = blob;
    } catch {
      if (!gone) onFail('This clip isn’t on this device yet, and it couldn’t be loaded.');
    }
  })();
  return {
    el,
    video: v,
    time: () => (el.readyState > 0 ? el.currentTime : null),
    seek: (x) => {
      want = x;
      if (el.readyState > 0) el.currentTime = x;
      void el.play().catch(() => undefined);
    },
    pause: () => el.pause(),
    destroy: () => {
      gone = true;
      el.pause();
      el.remove();
      if (blob) URL.revokeObjectURL(blob);
    },
  };
}

const YT_ERRORS: Record<number, string> = {
  2: 'YouTube doesn’t know this video.',
  5: 'YouTube’s player couldn’t play this video.',
  100: 'This video was deleted or is private.',
  101: 'The owner of this video doesn’t allow playing it outside YouTube.',
  150: 'The owner of this video doesn’t allow playing it outside YouTube.',
  153: 'YouTube refused to play this video inside the app.',
};
/** silence for this long after opening = the player page didn't load */
const SILENT_MS = 12_000;

function framePlayer(v: Video, t: number, onFail: (why: string) => void): Player {
  const el = document.createElement('iframe');
  el.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  el.allowFullscreen = true;
  // YouTube wants to know which page shows its player
  el.referrerPolicy = 'strict-origin-when-cross-origin';
  el.title = v.title || 'Video';
  const src = embedSrc(v, t);
  let now: number | null = null;
  let moved = false;
  let heard = false;
  /** a jump asked for before the player answered */
  let want: number | null = null;
  const send = (m: unknown) => el.contentWindow?.postMessage(JSON.stringify(m), src ? new URL(src).origin : '*');
  const yt = (func: string, args: unknown[] = []) => send({ event: 'command', func, args, id: 1, channel: 'widget' });
  const go = (x: number) => {
    if (v.kind === 'yt') {
      yt('seekTo', [x, true]);
      yt('playVideo');
    } else {
      send({ method: 'setCurrentTime', value: x });
      send({ method: 'play' });
    }
  };
  const alive = () => {
    if (heard) return;
    heard = true;
    if (want !== null) go(want);
    want = null;
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== el.contentWindow) return;
    let m: { event?: string; info?: unknown; data?: { seconds?: number; name?: string; message?: string } };
    try {
      m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (v.kind === 'yt') {
      if (m.event === 'onReady') alive();
      if (m.event === 'infoDelivery' || m.event === 'initialDelivery') {
        const s = (m.info as { currentTime?: unknown } | null)?.currentTime;
        if (typeof s === 'number') {
          moved ||= s > 0;
          // it says 0 until it has jumped to its start
          now = moved ? s : Math.floor(t);
        }
      }
      if (m.event === 'onError') onFail(YT_ERRORS[Number(m.info)] ?? 'YouTube couldn’t play this video.');
      return;
    }
    if (m.event === 'ready') {
      send({ method: 'addEventListener', value: 'timeupdate' });
      send({ method: 'addEventListener', value: 'seeked' });
      send({ method: 'addEventListener', value: 'error' });
      alive();
    }
    if ((m.event === 'timeupdate' || m.event === 'seeked') && typeof m.data?.seconds === 'number') now = m.data.seconds;
    if (m.event === 'error' && /NotFound|Privacy|Password/i.test(m.data?.name ?? '')) onFail('Vimeo doesn’t allow playing this video here.');
  };
  window.addEventListener('message', onMessage);
  // YouTube starts talking once it was greeted
  const greet = v.kind === 'yt' ? window.setInterval(() => (heard ? window.clearInterval(greet) : send({ event: 'listening', id: 1, channel: 'widget' })), 400) : 0;
  const silent = window.setTimeout(() => !heard && onFail('The player couldn’t be loaded. Are you online?'), SILENT_MS);
  if (src) el.src = src;
  else window.setTimeout(() => onFail(NEEDS_CLOUD), 0);
  return {
    el,
    video: v,
    time: () => now,
    seek: (x) => {
      now = x;
      if (heard) go(x);
      else want = x;
    },
    pause: () => (v.kind === 'yt' ? yt('pauseVideo') : send({ method: 'pause' })),
    destroy: () => {
      window.clearInterval(greet);
      window.clearTimeout(silent);
      window.removeEventListener('message', onMessage);
      el.remove();
    },
  };
}

/** title and preview picture of a YouTube / Vimeo video (their public oEmbed service); {} when it can't be asked */
export async function videoInfo(v: Video): Promise<{ title?: string; poster?: string }> {
  if (v.kind === 'clip') return {};
  const of = encodeURIComponent(videoUrl(v, 0));
  try {
    const r = await fetch(v.kind === 'yt' ? `https://www.youtube.com/oembed?format=json&url=${of}` : `https://vimeo.com/api/oembed.json?width=1280&url=${of}`, { signal: AbortSignal.timeout(8000), credentials: 'omit' });
    if (!r.ok) return {};
    const j = (await r.json()) as { title?: string; thumbnail_url?: string };
    const pic = j.thumbnail_url && /^https:\/\/[^\s"]+$/.test(j.thumbnail_url) ? j.thumbnail_url : undefined;
    return { title: j.title, ...(v.kind === 'vm' && pic ? { poster: pic } : {}) };
  } catch {
    return {};
  }
}

/** a frame from the start of a clip as its preview picture; null when this device can't decode it */
export function clipPoster(file: Blob): Promise<Blob | null> {
  return new Promise((res) => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    let ended = false;
    const end = (b: Blob | null) => {
      if (ended) return;
      ended = true;
      window.clearTimeout(timer);
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
      res(b);
    };
    const timer = window.setTimeout(() => end(null), 8000);
    Object.assign(el, { muted: true, playsInline: true, preload: 'auto' });
    el.onerror = () => end(null);
    // a little into it: the very first frame is often black
    el.onloadeddata = () => (el.currentTime = Math.min(1, (el.duration || 0) / 4) || 0.01);
    el.onseeked = () => {
      const k = Math.min(1, 1280 / Math.max(el.videoWidth, el.videoHeight, 1));
      const c = document.createElement('canvas');
      c.width = Math.round(el.videoWidth * k);
      c.height = Math.round(el.videoHeight * k);
      if (!c.width || !c.height) return end(null);
      c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
      c.toBlob((b) => end(b), 'image/jpeg', 0.8);
    };
    el.src = url;
  });
}

/** a click on a video outside a document (a flashcard, a preview): it plays in its place there */
export function videoClick(e: { target: EventTarget | null; metaKey: boolean; ctrlKey: boolean; preventDefault: () => void; stopPropagation: () => void }): boolean {
  const frame = (e.target as HTMLElement | null)?.closest?.('a.vid-frame') as HTMLElement | null;
  const v = frame && !e.metaKey && !e.ctrlKey ? videoOfElement(frame.parentElement!) : null;
  if (!frame || !v) return false;
  e.preventDefault();
  e.stopPropagation();
  const box = document.createElement('div');
  box.className = 'vid-frame on';
  const p = createPlayer(v, v.t, (why) => {
    p.destroy();
    box.replaceWith(frame);
    toast(why);
  });
  box.append(p.el);
  frame.replaceWith(box);
  return true;
}
