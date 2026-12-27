/*
 * Videos in notes and pages. A video is one line of Markdown, written like a picture:
 *   ![Title](https://www.youtube.com/watch?v=ID&t=90s)          YouTube (also youtu.be, shorts, live, embed links)
 *   ![Title](https://vimeo.com/ID#t=90s "poster=https://…")     Vimeo (unlisted ones keep their /HASH)
 *   ![Title](file:<id>#t=90 "video/mp4 poster=file:<id>")       an own short clip (at most MAX_CLIP_MB)
 * Only the link is saved, so it syncs with the text and the video streams from YouTube / Vimeo. `t` = where it starts.
 * A timestamp is an ordinary link to the same video with a time ([1:30](https://youtu.be/ID?t=90)): in the app it jumps
 * in the player on the page, anywhere else it opens YouTube there. Playing: lib/videoPlayer.ts. This file is pure.
 */

/** own clips are stored and synced like pictures, so they stay small; longer ones belong on YouTube (unlisted) */
export const MAX_CLIP_MB = 25;
export const clipTooBig = (f: { type: string; size: number }) => f.type.startsWith('video/') && f.size > MAX_CLIP_MB * 1024 * 1024;
export const tooBigText = (f: { name: string; size: number }) =>
  `“${f.name}” is ${Math.round(f.size / 1024 / 1024)} MB. Own clips can have up to ${MAX_CLIP_MB} MB; upload longer ones to YouTube as “unlisted” and paste the link.`;

export interface Video {
  kind: 'yt' | 'vm' | 'clip';
  id: string;
  /** the same video whatever its start time: what timestamps are matched by */
  key: string;
  /** where it starts, in seconds */
  t: number;
  /** Vimeo: the key of an unlisted video */
  hash?: string;
  /** a YouTube Short (upright) */
  tall?: boolean;
  /** preview picture (Vimeo, clips): https or file:<id>; YouTube's follows from its id */
  poster?: string;
  mime?: string;
  title: string;
}

export const youtubeId = (url: string): string | null => /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(url)?.[1] ?? null;

/** "1:02:03", "90", "90s", "1h2m3s" → seconds; NaN when it is no time */
export function parseTime(s: string): number {
  const v = s.trim().toLowerCase();
  if (/^\d+(\.\d+)?s?$/.test(v)) return Math.floor(parseFloat(v));
  if (/^\d{1,3}(:[0-5]?\d){1,2}$/.test(v)) return v.split(':').reduce((a, p) => a * 60 + Number(p), 0);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  return v && m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : NaN;
}
/** seconds → "1:05", "1:02:03" */
export function timeLabel(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

const timeIn = (url: string) => {
  const m = /[?&#](?:t|start)=([\dhms.:]+)/i.exec(url);
  const t = m ? parseTime(m[1]) : 0;
  return Number.isFinite(t) ? t : 0;
};

/** the video a link or picture source points to; null for anything else. `title` = the picture's "…" part */
export function parseVideo(src: string, title = '', name = ''): Video | null {
  const url = src.trim();
  const poster = /(?:^|\s)poster=(https:\/\/\S+|file:[A-Za-z0-9_-]{4,64})(?=\s|$)/.exec(title)?.[1];
  const more = { t: timeIn(url), title: name, ...(poster ? { poster } : {}) };
  const clip = /^file:([A-Za-z0-9_-]{4,64})(?:#t=[\d.]+)?$/.exec(url);
  if (clip) {
    const mime = /^video\/[\w.+-]+/.exec(title.trim())?.[0];
    // a stored file is a picture unless it says it is a video, or the link has a time
    return mime || url.includes('#t=') ? { kind: 'clip', id: clip[1], key: `clip:${clip[1]}`, ...more, ...(mime ? { mime } : {}) } : null;
  }
  if (!/^https?:\/\/[^\s"<>()]+$/i.test(url)) return null;
  const host = /^https?:\/\/(?:www\.|m\.|music\.|player\.)?([a-z.-]+)/i.exec(url)?.[1].toLowerCase();
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const id = youtubeId(url);
    return id ? { kind: 'yt', id, key: `yt:${id}`, ...more, ...(/\/shorts\//.test(url) ? { tall: true } : {}) } : null;
  }
  if (host === 'vimeo.com') {
    const m = /vimeo\.com\/(?:video\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d{5,12})(?:\/([0-9a-f]{6,20}))?(?=[/?#]|$)/i.exec(url);
    const hash = m?.[2] ?? /[?&]h=([0-9a-f]{6,20})/i.exec(url)?.[1];
    return m ? { kind: 'vm', id: m[1], key: `vm:${m[1]}`, ...more, ...(hash ? { hash } : {}) } : null;
  }
  return null;
}

/** the address of a video, starting at `t` (default: its own start) */
export function videoUrl(v: Video, t = v.t): string {
  const s = Math.floor(t);
  if (v.kind === 'clip') return `file:${v.id}${s ? `#t=${s}` : ''}`;
  if (v.kind === 'vm') return `https://vimeo.com/${v.id}${v.hash ? `/${v.hash}` : ''}${s ? `#t=${s}s` : ''}`;
  return v.tall ? `https://www.youtube.com/shorts/${v.id}${s ? `?t=${s}` : ''}` : `https://www.youtube.com/watch?v=${v.id}${s ? `&t=${s}s` : ''}`;
}

const cleanTitle = (s: string) => s.replace(/[[\]\\\n\r|]+/g, ' ').replace(/\s+/g, ' ').trim();

/** the line of Markdown for a video */
export function videoMd(v: Video): string {
  const extra = [v.kind === 'clip' ? (v.mime ?? 'video/mp4') : '', v.poster ? `poster=${v.poster}` : ''].filter(Boolean).join(' ');
  return `![${cleanTitle(v.title)}](${videoUrl(v)}${extra ? ` "${extra}"` : ''})`;
}

/** a timestamp: [1:30](link to that moment). Moment 0 keeps its time, so it still counts as a timestamp */
export function timeHref(v: Video, t: number): string {
  const s = Math.max(0, Math.floor(t));
  if (v.kind === 'clip') return `file:${v.id}#t=${s}`;
  if (v.kind === 'vm') return `https://vimeo.com/${v.id}${v.hash ? `/${v.hash}` : ''}#t=${s}s`;
  return `https://youtu.be/${v.id}?t=${s}`;
}
export const timeMd = (v: Video, t: number) => `[${timeLabel(t)}](${timeHref(v, t)})`;
/** the moment a link points to, null when it is no timestamp */
export function timeLink(href: string): { key: string; t: number } | null {
  if (!/[?&#](?:t|start)=/i.test(href)) return null;
  const v = parseVideo(href);
  return v && { key: v.key, t: v.t };
}

/** a video standing alone on its line (group 1 title, 2 source, 3 the "…" part) */
export const VIDEO_LINE = /^!\[([^\]\n]*)\]\(\s*([^\s()]+)(?:\s+"([^"\n]*)")?\s*\)[ \t]*(?:\n+|$)/;
/** where the next video line starts (for the Markdown reader) */
export function nextVideoLine(src: string): number | undefined {
  for (const m of src.matchAll(/^!\[/gm)) {
    const l = VIDEO_LINE.exec(src.slice(m.index));
    if (l && parseVideo(l[2], l[3], l[1])) return m.index;
  }
  return undefined;
}

/** videos as plain links, own clips as their name: for texts that leave the app */
export const videosAsLinks = (md: string) =>
  md.replace(/!\[([^\]\n]*)\]\(\s*([^\s()]+)(?:\s+"([^"\n]*)")?\s*\)/g, (all, name: string, src: string, title?: string) => {
    const v = parseVideo(src, title, name);
    if (!v) return all;
    return v.kind === 'clip' ? `${v.title || 'Video'} (video clip, in MyStudy)` : `[${v.title || 'Video'}](${videoUrl(v)})`;
  }).replace(/\[([^\]\n]*)\]\(file:[A-Za-z0-9_-]{4,64}#t=[\d.]+\)/g, '$1');

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const siteName = (v: Video) => (v.kind === 'yt' ? 'YouTube' : v.kind === 'vm' ? 'Vimeo' : '');

/** a video's block: its preview picture with a play button, below it title and buttons (editor only). No player in it. */
export function videoHtml(v: Video, resolve: (src: string) => string, editable: boolean): string {
  const poster = v.kind === 'yt' ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : v.poster ? resolve(v.poster) : '';
  const url = videoUrl(v);
  const title = v.title || (v.kind === 'clip' ? 'Video' : `${siteName(v)} video`);
  const pic = poster ? `<img src="${esc(poster)}" alt="" loading="lazy" draggable="false">` : '';
  const open = v.kind === 'clip' ? '' : ` href="${esc(url)}" target="_blank" rel="noreferrer"`;
  const btn = (act: string, label: string, hint: string) => `<button type="button" tabindex="-1" data-act="${act}" title="${hint}">${label}</button>`;
  return (
    `<div class="vid-block${v.tall ? ' tall' : ''}" data-video="${esc(url)}" data-name="${esc(v.title)}"${v.poster ? ` data-poster="${esc(v.poster)}"` : ''}${v.mime ? ` data-mime="${esc(v.mime)}"` : ''}${editable ? ' contenteditable="false"' : ''}>` +
    `<a class="vid-frame ${v.kind}"${open} aria-label="Play ${esc(title)}">${pic}<span class="vid-play" aria-hidden="true"></span>${v.t ? `<span class="vid-from" data-cm-skip data-find-skip>from ${timeLabel(v.t)}</span>` : ''}</a>` +
    `<div class="vid-bar" data-cm-skip data-find-skip><span class="vid-title">${esc(title)}</span>` +
    (editable ? btn('time', '+ Timestamp', 'Add a link to this moment of the video to your text (⌥⌘T)') + btn('edit', 'Edit', 'Title, start time, show as a link') : '') +
    (v.kind === 'clip' ? '' : `<a class="vid-open"${open}>Open in ${siteName(v)}</a>`) +
    (editable ? btn('remove', '×', 'Remove the video') : '') +
    '</div></div>'
  );
}

/** the video of a block on the page */
export function videoOfElement(el: HTMLElement): Video | null {
  const d = el.dataset;
  const extra = [d.mime ?? '', d.poster ? `poster=${d.poster}` : ''].filter(Boolean).join(' ');
  return parseVideo(d.video ?? '', extra, d.name ?? '');
}
