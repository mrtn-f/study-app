/*
 * "?" in the PDF view: the main features as a slideshow of short clips with a line of text each. The clips are recorded
 * from the app itself: `node scripts/pdf-clips.mjs` (after `npm run build:demo`) makes them again when the look changes.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

const CLIPS = import.meta.glob<string>('../../assets/pdf-clips/*.webp', { eager: true, query: '?url', import: 'default' });
const clip = (id: string) => CLIPS[`../../assets/pdf-clips/${id}.webp`];

/** id = the clip's file name */
const SLIDES: { id: string; title: string; text: string; touch?: string }[] = [
  { id: 'highlight', title: 'Highlight', text: 'Select words and pick a colour, or take the highlighter and draw over them.' },
  { id: 'excerpt', title: 'Excerpts', text: 'Drag “Excerpt” onto the workspace. A click on the card goes back to its place in the PDF.' },
  { id: 'note', title: 'Notes', text: 'Double-click an empty place on the workspace and write.', touch: 'Tap an empty place on the workspace twice and write.' },
  { id: 'link', title: 'Links', text: 'Double-click a card or a highlight, then click what it belongs to. A click on the line names it, colours it or removes it.', touch: 'Tap a card or a highlight twice, then tap what it belongs to. Tap the line to name, colour or remove it.' },
  { id: 'cut', title: 'Cut out', text: 'The scissors take a figure along as a picture. Click them again to draw a line around it: it becomes a rectangle or a circle.' },
  { id: 'group', title: 'Groups', text: 'Drop a card at the edge of another and they stick together. Give the group a name, or fold it up.' },
  { id: 'squeeze', title: 'Fold parts away', text: 'Hold ⌥ (Alt) and drag over what you don’t need. The squeeze button can also show only what you marked.', touch: 'Pinch with two fingers above each other. The squeeze button can also show only what you marked.' },
  { id: 'media', title: 'Pictures, sound and web', text: 'Right-click the workspace to add pictures, voice notes, videos, web links and documents.', touch: 'Hold a finger on the workspace to add pictures, voice notes, videos, web links and documents.' },
  { id: 'pen', title: 'Pen and Pencil', text: 'Write on the page and on the workspace. A line drawn from the page to a card links the two.' },
  { id: 'dock', title: 'The tools', text: 'Point at the bubble to see more tools. Drag it to the bottom or to a side.', touch: 'Tap ··· to see more tools. Drag the bubble to the bottom or to a side.' },
];

export function Help({ touch, onTour, onClose }: { touch: boolean; onTour: () => void; onClose: () => void }) {
  const [i, setI] = useState(0);
  const dlg = useRef<HTMLDivElement>(null);
  const s = SLIDES[i];
  const go = (n: number) => setI((n + SLIDES.length) % SLIDES.length);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    dlg.current?.focus();
    return () => was?.focus?.();
  }, []);
  useEffect(() => {
    // the next clip is there before it is asked for
    new Image().src = clip(SLIDES[(i + 1) % SLIDES.length].id) ?? '';
  }, [i]);
  const x0 = useRef<number | null>(null);
  return createPortal(
    <div className="ph-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dlg}
        tabIndex={-1}
        className="ph"
        role="dialog"
        aria-modal="true"
        aria-label="What you can do with a PDF"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
          else if (e.key === 'ArrowRight') go(i + 1);
          else if (e.key === 'ArrowLeft') go(i - 1);
          else if (e.key === 'Tab') {
            const b = Array.from(dlg.current!.querySelectorAll('button'));
            const k = b.indexOf(document.activeElement as HTMLButtonElement);
            e.preventDefault();
            b[(k + (e.shiftKey ? -1 : 1) + b.length) % b.length]?.focus();
          }
        }}
      >
        <button className="tb-btn ph-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
        <div className="ph-pic" onPointerDown={(e) => (x0.current = e.clientX)} onPointerUp={(e) => x0.current !== null && Math.abs(e.clientX - x0.current) > 40 && go(i + (e.clientX < x0.current ? 1 : -1))}>
          <img key={s.id} src={clip(s.id)} alt="" draggable={false} />
        </div>
        <div className="ph-text" aria-live="polite" key={s.id}>
          <h3>{s.title}</h3>
          <p>{(touch && s.touch) || s.text}</p>
        </div>
        <div className="ph-foot">
          <button className="btn small" onClick={onTour}>
            Take the tour
          </button>
          <span className="tour-dots">
            {SLIDES.map((k, n) => (
              <button key={k.id} className={n === i ? 'on' : ''} aria-label={k.title} title={k.title} onClick={() => setI(n)} />
            ))}
          </span>
          <span className="ph-nav">
            <button className="tb-btn" aria-label="Previous" onClick={() => go(i - 1)}>
              <Icon name="chevronLeft" size={17} />
            </button>
            <button className="tb-btn" aria-label="Next" onClick={() => go(i + 1)}>
              <Icon name="chevronRight" size={17} />
            </button>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
