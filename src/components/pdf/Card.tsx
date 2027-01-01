/*
 * One card of the PDF workspace: an excerpt (words or a cut-out area), a typed note, a picture, an audio / video file,
 * a web address or a document of the Library. Text is shown rendered (Markdown, $math$) and turns into a text field
 * when it is tapped, so a card can be dragged by any part of it.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Excerpt } from '../../types';
import { useStore } from '../../store';
import { useFileUrl } from '../../lib/api';
import { renderMarkdown } from '../../lib/markdown';
import { hostOf } from '../../lib/pdfWorkspace';
import { parseVideo, siteName } from '../../lib/video';
import { VideoFrame } from '../VideoLayer';
import { Icon, itemIcon } from '../Icon';

/** a text field as tall as its text */
function Grow({ value, placeholder, onSave, onDone }: { value: string; placeholder: string; onSave: (v: string) => void; onDone: (v: string, leave?: boolean) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [v, setV] = useState(value);
  const last = useRef(value);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  }, [v]);
  useLayoutEffect(() => {
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const save = () => {
    if (v !== last.current) onSave((last.current = v));
  };
  // typing is kept even when the view goes away without a blur
  const saveRef = useRef(save);
  saveRef.current = save;
  useLayoutEffect(() => () => saveRef.current(), []);
  return (
    <textarea
      ref={ref}
      className="wc-input"
      value={v}
      placeholder={placeholder}
      rows={1}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        save();
        // another app is in front: the field stays open for coming back
        if (document.hasFocus()) onDone(v);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        // ⌘↵ = finished with this card: it isn't picked any more either
        const leave = e.key === 'Enter' && (e.metaKey || e.ctrlKey);
        if (e.key === 'Escape' || leave) (e.preventDefault(), save(), onDone(v, leave));
      }}
    />
  );
}

function Text({ value, className }: { value: string; className: string }) {
  // a single line break stays one, as it was typed
  const html = useMemo(() => renderMarkdown(value.replace(/([^\n])\n(?=[^\n])/g, '$1  \n')), [value]);
  return <div className={`${className} md`} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Picture({ e }: { e: Excerpt }) {
  const url = useFileUrl(e.fileId, e.mime);
  return (
    <div className={`wc-pic ${e.round ? 'round' : ''}`} style={{ aspectRatio: e.ratio ? `1 / ${e.ratio}` : undefined }}>
      {url && <img src={url} alt={e.text || 'Picture'} draggable={false} />}
    </div>
  );
}

function Media({ e }: { e: Excerpt }) {
  const url = useFileUrl(e.fileId, e.mime);
  return e.mime?.startsWith('video/') ? (
    <video src={url || undefined} controls playsInline preload="metadata" />
  ) : (
    <div className="wc-audio">
      <audio src={url || undefined} controls preload="metadata" />
    </div>
  );
}

function Web({ e }: { e: Excerpt }) {
  const [play, setPlay] = useState(false);
  const vid = parseVideo(e.url ?? '', '', e.text);
  return (
    <>
      {vid && play ? (
        <VideoFrame video={vid} />
      ) : (
        <div className="wc-web">
          <span className="wc-badge">
            <Icon name={vid ? 'play' : 'link'} size={15} />
          </span>
          <span className="wc-webt">
            <b>{e.text || (vid ? `${siteName(vid)} video` : hostOf(e.url ?? ''))}</b>
            <small>{hostOf(e.url ?? '')}</small>
          </span>
        </div>
      )}
      <div className="wc-acts">
        {vid && (
          <button onClick={() => setPlay((p) => !p)}>{play ? 'Close the video' : 'Play here'}</button>
        )}
        <a href={e.url} target="_blank" rel="noreferrer noopener" draggable={false}>
          Open
        </a>
      </div>
    </>
  );
}

function Doc({ e, onOpen }: { e: Excerpt; onOpen: (id: string) => void }) {
  const { data } = useStore();
  const i = data.items.find((x) => x.id === e.itemId);
  return (
    <>
      <div className="wc-web">
        <span className="wc-badge">
          <Icon name={itemIcon(i?.kind ?? 'note')} size={15} />
        </span>
        <span className="wc-webt">
          <b>{i?.title ?? `${e.text} (deleted)`}</b>
          <small>{i ? (i.space === 'pages' ? 'Notes' : 'Library') : 'no longer there'}</small>
        </span>
      </div>
      {i && (
        <div className="wc-acts">
          <button onClick={() => onOpen(i.id)}>Open</button>
        </div>
      )}
    </>
  );
}

export function CardBody({
  e,
  source,
  editing,
  onEdit,
  onDone,
  onSave,
  onJump,
  onOpenItem,
}: {
  e: Excerpt;
  /** "p. 3" or "Slides · p. 3" */
  source: string;
  editing: boolean;
  onEdit: () => void;
  /** writing ended, with this text */
  /** `leave`: done with the card altogether (⌘↵), not only with writing */
  onDone: (text: string, leave?: boolean) => void;
  onSave: (patch: Partial<Excerpt>) => void;
  onJump: () => void;
  onOpenItem: (id: string) => void;
}) {
  const note = e.kind === 'note';
  const own = note ? e.text : (e.note ?? '');
  return (
    <>
      {e.kind === 'excerpt' && e.fileId && <Picture e={e} />}
      {e.kind === 'excerpt' && e.text && <p className="wc-quote">{e.text}</p>}
      {e.kind === 'image' && <Picture e={e} />}
      {e.kind === 'media' && (
        <>
          {e.text && <p className="wc-name">{e.text}</p>}
          <Media e={e} />
        </>
      )}
      {e.kind === 'link' && (e.itemId ? <Doc e={e} onOpen={onOpenItem} /> : <Web e={e} />)}
      {editing ? (
        <Grow value={own} placeholder={note ? 'Write a note…' : 'Your own words…'} onSave={(v) => onSave(note ? { text: v } : { note: v || undefined })} onDone={onDone} />
      ) : own.trim() ? (
        <div data-edit>
          <Text value={own} className={note ? 'wc-text' : 'wc-text own'} />
        </div>
      ) : note ? (
        <p className="wc-text empty" data-edit>
          Empty note
        </p>
      ) : null}
      {(e.page || !note) && (
        <div className="wc-foot">
          {e.page ? (
            <button className="wc-src" onClick={onJump} title="Go to this place in the PDF">
              <Icon name="chevronLeft" size={11} stroke={2.4} /> {source}
            </button>
          ) : (
            <span />
          )}
          {!own.trim() && !editing && !note && (
            <button className="wc-add" onClick={onEdit}>
              + note
            </button>
          )}
        </div>
      )}
    </>
  );
}
