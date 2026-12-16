/*
 * A small "Are you sure?" dialog. `await confirmDialog({...})` from anywhere resolves true (confirmed) or false
 * (cancelled, Esc, click outside). Enter confirms. Mounted once in App (<ConfirmHost />).
 */
import { useEffect, useRef, useState } from 'react';

interface Ask {
  title: string;
  body?: string;
  ok?: string;
  danger?: boolean;
}
interface Pending extends Ask {
  resolve: (v: boolean) => void;
}
let show: ((p: Pending) => void) | null = null;

export function confirmDialog(ask: Ask): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.confirm(ask.title));
    show({ ...ask, resolve });
  });
}

export function ConfirmHost() {
  const [p, setP] = useState<Pending | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show = setP;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!p) return;
    okRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);
  const done = (v: boolean) => {
    p?.resolve(v);
    setP(null);
  };
  if (!p) return null;
  return (
    <div className="modal-back confirm-back" onMouseDown={(e) => e.target === e.currentTarget && done(false)}>
      <div className="modal confirm-modal" role="alertdialog" aria-label={p.title}>
        <h2>{p.title}</h2>
        {p.body && <p className="muted">{p.body}</p>}
        <div className="modal-acts">
          <button className="btn ghost" onClick={() => done(false)}>
            Cancel
          </button>
          <button ref={okRef} className={`btn ${p.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>
            {p.ok ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
