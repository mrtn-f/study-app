/*
 * A window that is gone through one slide at a time (new project, catching up, setting up MyCalendar): one question per
 * slide, Next as the main button, Skip beside it where a slide can be left out. The dots lead to every slide that was
 * already open, or to all of them with `free`. ↵ = Next, Esc closes. Styles: styles/slides.css.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import '../styles/slides.css';

export interface Slide {
  id: string;
  title: string;
  /** one line below the title */
  text?: ReactNode;
  /** `go` leads to another slide */
  body: ReactNode | ((go: (id: string) => void) => ReactNode);
  /** false = Next has to wait for an answer */
  ready?: boolean;
  /** shows Skip; it runs first (to forget what was entered) */
  skip?: () => void;
  /** the main button's words (default Next, on the last slide `done`) */
  next?: string;
}

export function Slides({ label, slides, start, free, wide, early, done, onDone, onClose }: { label: string; slides: Slide[]; start?: string; free?: boolean; wide?: boolean; /** `done` can be pressed on every slide (something that exists is changed) */ early?: boolean; done: string; onDone: () => void; onClose: () => void }) {
  const [at, setAt] = useState(start ?? slides[0].id);
  // an answer can take the next slide away: then the one that took its place
  const was = useRef(0);
  const found = slides.findIndex((s) => s.id === at);
  const n = found >= 0 ? found : Math.min(was.current, slides.length - 1);
  was.current = n;
  const [far, setFar] = useState(n);
  const [back, setBack] = useState(false);
  const s = slides[n];
  const box = useRef<HTMLFormElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const go = (i: number) => {
    was.current = i;
    setBack(i < n);
    setAt(slides[i].id);
    setFar((f) => Math.max(f, i));
  };
  const next = () => (n === slides.length - 1 ? onDone() : go(n + 1));
  const last = n === slides.length - 1;
  const ready = s.ready !== false;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.confirm-back, .sw-back')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  // the keyboard starts at the slide's first field, else at the main button
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    const el = body.current?.querySelector<HTMLElement>('[data-first]') ?? box.current?.querySelector<HTMLElement>('.sl-next');
    el?.focus({ preventScroll: true });
  }, [s.id]);
  return createPortal(
    <div className="modal-back sl-back">
      <form ref={box} className={`modal sl ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={label} onSubmit={(e) => (e.preventDefault(), ready && next())}>
        <header className="sl-top">
          <div className="sl-dots" role="group" aria-label={`Step ${n + 1} of ${slides.length}`}>
            {slides.map((x, i) => (
              <button key={x.id} type="button" className={i === n ? 'on' : i < n || free ? 'was' : ''} disabled={!free && i > far} aria-current={i === n ? 'step' : undefined} aria-label={x.title} title={x.title} onClick={() => go(i)} />
            ))}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={17} />
          </button>
        </header>
        <div key={s.id} className={`sl-body ${back ? 'back' : ''}`} ref={body}>
          <h2>{s.title}</h2>
          {s.text && <p className="sl-text">{s.text}</p>}
          {typeof s.body === 'function' ? s.body((id) => slides.some((x) => x.id === id) && go(slides.findIndex((x) => x.id === id))) : s.body}
        </div>
        <footer className="sl-foot">
          {n > 0 && (
            <button type="button" className="btn ghost big" onClick={() => go(n - 1)}>
              Back
            </button>
          )}
          <span className="flex1" />
          {s.skip && !last && !early && (
            <button type="button" className="btn big" onClick={() => (s.skip!(), next())}>
              Skip
            </button>
          )}
          {early && !last && (
            <button type="button" className="btn big" disabled={!ready} onClick={onDone}>
              {done}
            </button>
          )}
          <button className="btn primary big sl-next" disabled={!ready}>
            {s.next ?? (last ? done : 'Next')}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

/** a big choice on a slide: one of several, or on / off */
export function Pick({ on, icon, title, text, onClick, multi, disabled }: { on: boolean; icon?: string; title: string; text?: string; onClick: () => void; multi?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className={`sl-pick ${on ? 'on' : ''}`} role={multi ? 'checkbox' : 'radio'} aria-checked={on} disabled={disabled} onClick={onClick}>
      {icon && <Icon name={icon} size={19} />}
      <span>
        <b>{title}</b>
        {text && <span>{text}</span>}
      </span>
      <i className={multi ? 'box' : ''} aria-hidden="true">{on && <Icon name="check" size={13} stroke={3} />}</i>
    </button>
  );
}
/** a line with a switch */
export function SwitchRow({ on, title, text, onChange, disabled }: { on: boolean; title: string; text?: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="sl-switch">
      <div>
        <b>{title}</b>
        {text && <span>{text}</span>}
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={title} className={`switch ${on ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(!on)} />
    </div>
  );
}
