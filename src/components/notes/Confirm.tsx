/** a small "are you sure?" dialog: `await confirmNote({...})` from anywhere (host mounted by QuickNoteHost) */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

interface Ask {
  title: string;
  text?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  done: (ok: boolean) => void;
}
let show: ((a: Ask) => void) | null = null;

export function confirmNote(a: Omit<Ask, 'done'>): Promise<boolean> {
  return new Promise((done) => {
    if (!show) return done(window.confirm(a.title));
    show({ ...a, done });
  });
}

export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    show = setAsk;
    return () => void (show = null);
  }, []);
  useEffect(() => {
    if (!ask) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), finish(false));
      if (e.key === 'Enter') (e.preventDefault(), e.stopPropagation(), finish(true));
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  if (!ask) return null;
  function finish(ok: boolean) {
    ask!.done(ok);
    setAsk(null);
  }
  return createPortal(
    <div className="nc-back" onMouseDown={(e) => e.target === e.currentTarget && finish(false)}>
      <div className="nc-box" role="alertdialog" aria-modal="true" aria-label={ask.title}>
        <h3>{ask.title}</h3>
        {ask.text && <p>{ask.text}</p>}
        <div className="nc-acts">
          <button className="btn ghost" onClick={() => finish(false)}>
            {ask.no ?? 'Cancel'}
          </button>
          <button className={`btn primary ${ask.danger ? 'danger' : ''}`} autoFocus onClick={() => finish(true)}>
            {ask.yes}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
