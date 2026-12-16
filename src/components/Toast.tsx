/** small notices at the bottom of the window ("Moved to the Bin · Undo"). Call toast() from anywhere. */
import { useEffect, useState } from 'react';

interface ToastMsg {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
let next = 1;
const listeners = new Set<(t: ToastMsg) => void>();

export function toast(text: string, action?: ToastMsg['action']) {
  const t = { id: next++, text, action };
  listeners.forEach((l) => l(t));
}

export function ToastHost() {
  const [list, setList] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const add = (t: ToastMsg) => {
      setList((l) => [...l.slice(-2), t]);
      window.setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 6000);
    };
    listeners.add(add);
    return () => void listeners.delete(add);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run();
                setList((l) => l.filter((x) => x.id !== t.id));
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
