/*
 * The guided tour of the PDF tools: small bubbles beside the thing they are about, each with one thing to try. Trying it
 * ticks the step and moves on; every step, or all of it, can be skipped. Nothing is blocked meanwhile, the whole view
 * works as usual. Starts by itself the first time a PDF is open (settings.ui['pdf.tour']), later from the ? (Help.tsx) or ⌘K.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Icon } from '../Icon';

/** what the view holds right now: a step is done once its number went up (or the tools moved) */
export interface TourNow {
  marks: number;
  excerpts: number;
  notes: number;
  links: number;
  cuts: number;
  folds: number;
  dock: string;
}

type Where = 'middle' | 'page' | 'ws' | 'dock' | 'help';
interface Step {
  at: Where;
  /** what gets the ring, when it isn't `at` itself */
  ring?: string;
  title: string;
  text: string;
  touch?: string;
  done?: (now: TourNow, then: TourNow) => boolean;
  dockOnly?: boolean;
}

const STEPS: Step[] = [
  { at: 'middle', title: 'New here? Try it for a minute', text: 'Seven small things to try right on this page. What you make on the way can be undone at the end.' },
  { at: 'page', title: 'Highlight', text: 'Select a few words with the mouse, then pick a colour in the little bar.', touch: 'Hold a word to select it, then pick a colour in the little bar.', done: (n, t) => n.marks > t.marks },
  { at: 'page', title: 'Pull it out', text: 'Select something again and drag “Excerpt” over here onto the workspace. The card always leads back to its place.', done: (n, t) => n.excerpts > t.excerpts },
  { at: 'ws', title: 'Write a note', text: 'Double-click an empty place on the workspace and type.', touch: 'Tap an empty place on the workspace twice and type.', done: (n, t) => n.notes > t.notes },
  { at: 'ws', title: 'Link two things', text: 'Double-click a card. A string hangs on your cursor: click another card or a line in the PDF.', touch: 'Tap a card twice, then tap another card or a line in the PDF.', done: (n, t) => n.links > t.links },
  { at: 'page', ring: '.pdf-dock, .view-toolbar', title: 'Cut out a figure', text: 'Point at the tools and take the scissors. Click them again to draw a line around something instead of a box.', touch: 'Tap ··· in the tools and take the scissors. Tap them again to draw a line around something instead of a box.', done: (n, t) => n.cuts > t.cuts },
  { at: 'dock', title: 'Move the tools', text: 'Drag this bubble to a side or along the bottom, wherever it is out of your way.', done: (n, t) => n.dock !== t.dock, dockOnly: true },
  { at: 'page', title: 'Fold a part away', text: 'Hold ⌥ (Alt) and drag down over a few lines. Click the crease to open it again.', touch: 'Put two fingers on the page, one above the other, and pinch. Tap the crease to open it again.', done: (n, t) => n.folds > t.folds },
  { at: 'help', title: 'That’s all you need', text: 'Right-click the workspace for pictures, recordings and web links. The ? up here shows everything again in short clips.', touch: 'Hold a finger on the workspace for pictures, recordings and web links. The ? up here shows everything again in short clips.' },
];

const W = 284;

export function Tour({ host, now, touch, dock, tried, onEnd }: { host: RefObject<HTMLElement | null>; now: TourNow; touch: boolean; /** the tools are in the bubble */ dock: boolean; /** something was made during the tour */ tried: boolean; onEnd: (undo: boolean) => void }) {
  const steps = STEPS.filter((s) => dock || !s.dockOnly);
  const [i, setI] = useState(0);
  const [ok, setOk] = useState(false);
  const then = useRef(now);
  const step = steps[Math.min(i, steps.length - 1)];
  const last = i === steps.length - 1;
  const go = (n: number) => {
    then.current = now;
    setOk(false);
    setI(Math.max(0, Math.min(steps.length - 1, n)));
  };
  const goRef = useRef(go);
  goRef.current = go;

  const did = !!step.done?.(now, then.current);
  useEffect(() => {
    if (did) setOk(true);
  }, [did]);
  useEffect(() => {
    if (!ok) return;
    const t = window.setTimeout(() => goRef.current(i + 1), 1300);
    return () => window.clearTimeout(t);
  }, [ok, i]);

  /* where the bubble and the ring go */
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ style: CSSProperties; side: string; ring: CSSProperties | null }>({ style: { visibility: 'hidden' }, side: '', ring: null });
  const place = useRef(() => undefined as void);
  place.current = () => {
    const h = host.current, b = el.current;
    if (!h || !b || !h.clientWidth) return;
    const o = h.getBoundingClientRect();
    const box = (q: string) => {
      const x = h.querySelector(q)?.getBoundingClientRect();
      return x && x.width ? new DOMRect(x.left - o.left, x.top - o.top, x.width, x.height) : null;
    };
    const w = Math.min(W, o.width - 24), bh = b.offsetHeight;
    const page = box('.pdf-col'), ws = box('.pdf-ws'), dk = box('.pdf-dock .dk-main'), q = box('.pdf-help');
    let x = (o.width - w) / 2, y = Math.max(60, (o.height - bh) / 2.4), side = '';
    const under = !!page && !!ws && ws.top > page.top + 40;
    if (step.at === 'help' && q) (x = q.x + q.width / 2 - w + 30), (y = q.bottom + 12), (side = 'up');
    else if (step.at === 'dock' && dk) {
      if (dk.width > dk.height) (x = dk.x + dk.width / 2 - w / 2), (y = dk.y > o.height / 2 ? dk.y - bh - 14 : dk.bottom + 14), (side = dk.y > o.height / 2 ? 'down' : 'up');
      else (x = dk.x < o.width / 2 ? dk.right + 14 : dk.x - w - 14), (y = dk.y + dk.height / 2 - bh / 2), (side = dk.x < o.width / 2 ? 'left' : 'right');
    } else if (step.at !== 'middle' && page) {
      // beside the line between PDF and workspace, on the half that isn't needed
      if (!ws) (x = o.width - w - 14), (y = page.y + 14);
      else if (under) (y = step.at === 'page' ? ws.y + 12 : ws.y - bh - 12), (side = step.at === 'page' ? 'up' : 'down');
      else (x = step.at === 'page' ? ws.x + 14 : ws.x - w - 14), (y = page.y + Math.min(90, page.height / 6)), (side = step.at === 'page' ? 'left' : 'right');
    }
    x = Math.max(12, Math.min(o.width - w - 12, x));
    y = Math.max(8, Math.min(o.height - bh - 8, y));
    const r = step.at === 'middle' ? null : step.ring ? step.ring.split(', ').map(box).find(Boolean) : step.at === 'help' ? q : step.at === 'dock' ? dk : step.at === 'ws' ? ws : page;
    const next = { style: { left: Math.round(x), top: Math.round(y), width: w }, side, ring: r ? { left: r.x + 3, top: r.y + 3, width: r.width - 6, height: r.height - 6 } : null };
    setPos((p) => (JSON.stringify(p) === JSON.stringify(next) ? p : next));
  };
  useLayoutEffect(() => place.current());
  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const ro = new ResizeObserver(() => place.current());
    ro.observe(h);
    const col = h.querySelector('.pdf-col');
    if (col) ro.observe(col);
    return () => ro.disconnect();
  }, [host]);

  return (
    <div className="pdf-tour">
      {pos.ring && !ok && <div key={`r${i}`} className="tour-ring" style={pos.ring} aria-hidden />}
      <div ref={el} className={`tour-tip ${pos.side}`} style={pos.style} role="region" aria-label="Guided tour">
        <div key={i} className="tour-in" aria-live="polite">
          <b>
            {ok && (
              <span className="tour-ok">
                <Icon name="check" size={13} stroke={3} />
              </span>
            )}
            {step.title}
          </b>
          <p>{(touch && step.touch) || step.text}</p>
        </div>
        <div className="tour-foot">
          {i === 0 ? (
            <>
              <button className="tour-quiet" onClick={() => onEnd(false)}>
                Skip the tour
              </button>
              <span className="flex1" />
              <button className="btn small primary" onClick={() => go(1)}>
                Start
              </button>
            </>
          ) : last ? (
            <>
              <span className="flex1" />
              {tried && (
                <button className="btn small" title="Takes back the highlights, cards and links from this tour" onClick={() => onEnd(true)}>
                  Undo what I tried
                </button>
              )}
              <button className="btn small primary" onClick={() => onEnd(false)}>
                {tried ? 'Keep it' : 'Done'}
              </button>
            </>
          ) : (
            <>
              <span className="tour-dots" aria-label={`Step ${i} of ${steps.length - 2}`}>
                {steps.slice(1, -1).map((_, k) => (
                  <button key={k} className={k + 1 === i ? 'on' : k + 1 < i ? 'past' : ''} aria-label={`Step ${k + 1}`} onClick={() => go(k + 1)} />
                ))}
              </span>
              <span className="flex1" />
              <button className="tour-quiet" onClick={() => onEnd(false)}>
                End tour
              </button>
              <button className="btn small" onClick={() => go(i + 1)}>
                {ok ? 'Next' : 'Skip'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
