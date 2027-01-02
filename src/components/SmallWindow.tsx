/* A small window above another one (a prompt above the slides, where a file belongs): Esc closes only this one. */
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function SmallWindow({ label, title, text, children, onClose, wide, className = '' }: { label?: string; title: string; text?: ReactNode; children: ReactNode; onClose: () => void; wide?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.confirm-back')) return;
      // only the one in front
      const all = document.querySelectorAll('.sw-back');
      if (all[all.length - 1] !== box.current?.parentElement) return;
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('keydown', key, true);
    (box.current?.querySelector<HTMLElement>('[data-first]') ?? box.current)?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('keydown', key, true);
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="modal-back sw-back" onMouseDown={(e) => e.target === e.currentTarget && close.current()}>
      <div ref={box} className={`modal sl-body sw ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={label ?? title} tabIndex={-1}>
        <h2>{title}</h2>
        {text && <p className="sl-text">{text}</p>}
        {children}
      </div>
    </div>,
    document.body,
  );
}
