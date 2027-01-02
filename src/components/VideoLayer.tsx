/*
 * Plays the video blocks of a page (lib/video.ts) and jumps to timestamps. The players float in a layer over the page's
 * blocks instead of inside them: the editor's DOM is the saved text, and Split's preview is drawn again with every
 * letter, which would restart a player standing in it. Rendered beside the text (`root`) in a positioned box, so it
 * scrolls along. `VideoPop` is the small window to add or edit a video.
 */
import { onScreen, TAB_SHOWN } from '../lib/onScreen';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_CLIP_MB, parseTime, parseVideo, siteName, timeLabel, timeLink, videoOfElement, videoUrl, type Video } from '../lib/video';
import { createPlayer, type Player } from '../lib/videoPlayer';
import { Icon } from './Icon';
import { toast } from './Toast';
import '../styles/video.css';

interface Live {
  key: string;
  n: number;
  box: HTMLElement;
  player: Player | null;
}

/** in place of a player that can't play */
function failCard(v: Video, why: string): HTMLElement {
  const d = document.createElement('div');
  d.className = 'vid-fail';
  d.append(Object.assign(document.createElement('p'), { textContent: why }));
  if (v.kind !== 'clip') d.append(Object.assign(document.createElement('a'), { textContent: `Open in ${siteName(v)}`, href: videoUrl(v), target: '_blank', rel: 'noreferrer' }));
  return d;
}

export function VideoLayer({ root }: { root: HTMLElement | null }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const layer = host.current;
    if (!root || !layer) return;
    const live: Live[] = [];
    const blocksOf = (key: string) => Array.from(root.querySelectorAll<HTMLElement>('.vid-block')).filter((b) => videoOfElement(b)?.key === key);
    const drop = (l: Live) => {
      l.player?.destroy();
      l.box.remove();
      live.splice(live.indexOf(l), 1);
    };
    const place = () => {
      const o = layer.getBoundingClientRect();
      for (const l of [...live]) {
        const frame = blocksOf(l.key)[l.n]?.querySelector('.vid-frame');
        if (!frame) {
          drop(l);
          continue;
        }
        const r = frame.getBoundingClientRect();
        // folded away, or its tab is in the back
        const shown = r.width > 0 && onScreen(frame);
        if (!shown && l.box.style.display !== 'none') l.player?.pause();
        Object.assign(l.box.style, { display: shown ? '' : 'none', left: `${r.left - o.left}px`, top: `${r.top - o.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      }
    };
    let raf = 0;
    const soon = () => {
      if (live.length && !raf) raf = requestAnimationFrame(() => ((raf = 0), place()));
    };
    const play = (block: HTMLElement, t?: number) => {
      const v = videoOfElement(block);
      if (!v) return;
      const n = blocksOf(v.key).indexOf(block);
      const on = live.find((l) => l.key === v.key && l.n === n);
      if (on?.player) return void (t !== undefined && on.player.seek(t));
      if (on) drop(on);
      const box = document.createElement('div');
      box.className = 'vid-player';
      const l: Live = { key: v.key, n, box, player: null };
      l.player = createPlayer(v, t ?? v.t, (why) => {
        l.player?.destroy();
        l.player = null;
        box.replaceChildren(failCard(v, why));
      });
      box.append(l.player.el);
      layer.append(box);
      live.push(l);
      place();
    };
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      const frame = el.closest?.('.vid-frame');
      if (frame) {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        return play(frame.closest('.vid-block') as HTMLElement);
      }
      const a = el.closest?.('a');
      const at = a && !a.closest('.vid-block') && !e.metaKey && !e.ctrlKey ? timeLink(a.getAttribute('href') ?? '') : null;
      const block = at && blocksOf(at.key)[0];
      if (at?.key.startsWith('clip:') && !block) {
        e.preventDefault();
        e.stopPropagation();
        return toast('The clip of this timestamp isn’t on this page anymore');
      }
      if (!at || !block) return;
      e.preventDefault();
      e.stopPropagation();
      play(block, at.t);
      const r = block.getBoundingClientRect();
      if (r.top < 60 || r.bottom > window.innerHeight) block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    // buttons and the picture leave the caret where it is
    const onDown = (e: MouseEvent) => (e.target as HTMLElement).closest?.('.vid-block') && e.preventDefault();
    root.addEventListener('click', onClick, true);
    root.addEventListener('mousedown', onDown, true);
    const mo = new MutationObserver(soon);
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    const ro = new ResizeObserver(soon);
    ro.observe(root);
    window.addEventListener('resize', soon);
    window.addEventListener(TAB_SHOWN, soon);
    return () => {
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('mousedown', onDown, true);
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', soon);
      window.removeEventListener(TAB_SHOWN, soon);
      cancelAnimationFrame(raf);
      for (const l of [...live]) drop(l);
    };
  }, [root]);
  return <div className="vid-layer" ref={host} contentEditable={false} data-find-skip data-cm-skip />;
}

/** one YouTube / Vimeo player in a box of its own (a card on a PDF's workspace) */
export function VideoFrame({ video }: { video: Video }) {
  const box = useRef<HTMLDivElement>(null);
  const url = videoUrl(video);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const p = createPlayer(video, video.t, (why) => (p.destroy(), b.replaceChildren(failCard(video, why))));
    b.replaceChildren(p.el);
    return () => p.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return <div className="vid-solo" ref={box} />;
}

/** add a video (`video` null: its link, or a clip) or edit one (title, start time, show as a link) */
export function VideoPop({
  at,
  video,
  onSave,
  onFile,
  onLink,
  onClose,
}: {
  at: { x: number; y: number };
  video: Video | null;
  onSave: (v: Video) => void;
  onFile?: (f: File) => void;
  onLink?: () => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState(video?.title ?? '');
  const [start, setStart] = useState(video?.t ? timeLabel(video.t) : '');
  const box = useRef<HTMLFormElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close.current();
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, []);
  const found = video ?? parseVideo(url);
  const t = start.trim() ? parseTime(start) : video ? 0 : (found?.t ?? 0);
  const ok = !!found && Number.isFinite(t);
  const pick = () => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'video/*';
    i.onchange = () => i.files?.[0] && onFile?.(i.files[0]);
    i.click();
  };
  return createPortal(
    <form
      ref={box}
      className="rt-pop vid-pop"
      style={{ left: Math.max(12, Math.min(at.x, window.innerWidth - 352)), top: Math.max(12, Math.min(at.y, window.innerHeight - 250)) }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (found && ok) onSave({ ...found, t, title: video ? title.trim() : found.title });
      }}
    >
      {video ? (
        <label>
          Title
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Video" />
        </label>
      ) : (
        <label>
          YouTube or Vimeo link
          <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" inputMode="url" />
        </label>
      )}
      <label>
        Start at
        <input value={start} onChange={(e) => setStart(e.target.value)} placeholder={found?.t && !video ? timeLabel(found.t) : '0:00'} aria-invalid={!Number.isFinite(t)} />
      </label>
      {url.trim() && !found && <p className="rt-hint">Only links to a YouTube or Vimeo video work here.</p>}
      {!Number.isFinite(t) && <p className="rt-hint">Write the time as 1:30 or 1:02:30.</p>}
      <div className="vid-pop-row">
        {onFile && (
          <button type="button" className="btn ghost" onClick={pick} title={`A short clip, up to ${MAX_CLIP_MB} MB`}>
            <Icon name="upload" size={14} /> Own clip (max {MAX_CLIP_MB} MB)
          </button>
        )}
        {video && onLink && video.kind !== 'clip' && (
          <button type="button" className="btn ghost" onClick={onLink}>
            Show as a link
          </button>
        )}
        <button type="submit" className="btn primary" disabled={!ok}>
          {video ? 'Save' : 'Add video'}
        </button>
      </div>
    </form>,
    document.body,
  );
}
