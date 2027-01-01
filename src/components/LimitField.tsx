/*
 * A daily-limit field (Review options): a ghost number when the level has no value of its own, a solid number when
 * it has one, a drop-down of typical values ("–" = no limit) when it is clicked, and typing still works.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NO_LIMIT, isNoLimit, type LimitKey } from '../lib/studyOptions';

export const LIMIT_CHOICES: Record<LimitKey, number[]> = {
  newPerDay: [NO_LIMIT, 5, 10, 15, 20, 25, 30, 50, 100],
  reviewsPerDay: [NO_LIMIT, 25, 50, 100, 150, 200, 300, 500],
};

/** what a limit looks like in the field */
export const limitText = (key: LimitKey, v: number | undefined) => (v === undefined ? '' : isNoLimit(key, v) ? '–' : String(v));

/** typed text → a limit (undefined = empty, i.e. none of its own), null = not a limit */
export function parseLimit(text: string): number | undefined | null {
  const t = text.trim();
  if (!t) return undefined;
  if (/^[-–—]$/.test(t)) return NO_LIMIT;
  return /^\d{1,4}$/.test(t) ? Number(t) : null;
}

export function LimitField({ limit, value, ghost, label, onChange }: { limit: LimitKey; value: number | undefined; ghost: string; label: string; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(limitText(limit, value));
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  // follow the stored value unless the user is typing
  useEffect(() => {
    if (!focused.current) setText(limitText(limit, value));
  }, [limit, value]);
  const place = () => {
    const r = input.current?.getBoundingClientRect();
    if (r) setBox({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 120) });
  };
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);
  const choices = LIMIT_CHOICES[limit];
  const pick = (v: number) => {
    setText(limitText(limit, v));
    onChange(v);
    setOpen(false);
    input.current?.blur();
  };
  return (
    <span className="so-num so-limit">
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        value={text}
        placeholder={ghost}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        onFocus={() => {
          focused.current = true;
          setHi(-1);
          setOpen(true);
        }}
        onBlur={() => {
          focused.current = false;
          setOpen(false);
          setText(limitText(limit, value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseLimit(e.target.value);
          if (v !== null) onChange(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length);
          } else if (e.key === 'Enter') {
            if (open && hi >= 0) pick(choices[hi]);
            else input.current?.blur();
          }
        }}
      />
      {open &&
        box &&
        createPortal(
          <div className="so-limit-menu" role="listbox" aria-label={label} style={{ left: box.left, top: box.top, minWidth: box.width }}>
            {choices.map((v, i) => {
              const on = value !== undefined && (isNoLimit(limit, v) ? isNoLimit(limit, value) : value === v);
              return (
                <button
                  key={v}
                  role="option"
                  aria-selected={on}
                  className={`${on ? 'on' : ''} ${i === hi ? 'hi' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHi(i)}
                  onClick={() => pick(v)}
                >
                  {isNoLimit(limit, v) ? (
                    <>
                      – <span className="muted">no limit</span>
                    </>
                  ) : (
                    v
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </span>
  );
}
