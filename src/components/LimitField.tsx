/*
 * The fields of the Review options window, all one look:
 *   - NumField: a number with a ghost value when the level has none of its own (solid once it has), a drop-down of
 *     typical values when clicked, typing still works, no spin arrows.
 *   - LimitField: a NumField for a daily limit ("–" = no limit).
 *   - MenuField: the same field for a choice from a list (the language to read in).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  return /^\d{1,5}$/.test(t) ? Number(t) : null;
}

/** the drop-down under a field, portalled to <body> */
function useMenu(anchor: React.RefObject<HTMLElement | null>, open: boolean) {
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      setBox({ left: Math.min(r.left, window.innerWidth - 180), top: below > 240 ? r.bottom + 4 : Math.max(8, r.top - 284), width: Math.max(r.width, 120) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor]);
  return box;
}

type Opt<V> = { v: V; label: ReactNode };

function Menu<V>({ box, label, opts, on, hi, setHi, pick }: { box: { left: number; top: number; width: number }; label: string; opts: Opt<V>[]; on: (v: V) => boolean; hi: number; setHi: (i: number) => void; pick: (v: V) => void }) {
  return createPortal(
    <div className="so-limit-menu" role="listbox" aria-label={label} style={{ left: box.left, top: box.top, minWidth: box.width }}>
      {opts.map((o, i) => (
        <button
          key={String(o.v)}
          role="option"
          aria-selected={on(o.v)}
          className={`${on(o.v) ? 'on' : ''} ${i === hi ? 'hi' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setHi(i)}
          onClick={() => pick(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** a number field: ghost when empty, drop-down of typical values, typing works */
export function NumField({
  value,
  ghost,
  label,
  choices,
  unit,
  text = (v) => (v === undefined ? '' : String(v)),
  parse = (t) => (t.trim() === '' ? undefined : /^\d{1,5}$/.test(t.trim()) ? Number(t.trim()) : null),
  optionLabel,
  onChange,
}: {
  value: number | undefined;
  ghost: string;
  label: string;
  choices: number[];
  unit?: string;
  text?: (v: number | undefined) => string;
  parse?: (t: string) => number | undefined | null;
  optionLabel?: (v: number) => ReactNode;
  onChange: (v: number | undefined) => void;
}) {
  const [typed, setTyped] = useState(text(value));
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  const box = useMenu(input, open);
  // follow the stored value unless the user is typing
  useEffect(() => {
    if (!focused.current) setTyped(text(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (v: number) => {
    setTyped(text(v));
    onChange(v);
    setOpen(false);
    input.current?.blur();
  };
  return (
    <span className="so-field">
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        className={value === undefined ? 'ghosted' : ''}
        value={typed}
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
          setTyped(text(value));
        }}
        onChange={(e) => {
          setTyped(e.target.value);
          const v = parse(e.target.value);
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
      {unit && <span className="so-unit">{unit}</span>}
      {open && box && <Menu box={box} label={label} opts={choices.map((v) => ({ v, label: optionLabel ? optionLabel(v) : String(v) }))} on={(v) => value === v} hi={hi} setHi={setHi} pick={pick} />}
    </span>
  );
}

/** a daily limit ("–" = no limit) */
export function LimitField({ limit, value, ghost, label, onChange }: { limit: LimitKey; value: number | undefined; ghost: string; label: string; onChange: (v: number | undefined) => void }) {
  return (
    <NumField
      value={value === undefined ? undefined : isNoLimit(limit, value) ? NO_LIMIT : value}
      ghost={ghost}
      label={label}
      choices={LIMIT_CHOICES[limit]}
      text={(v) => limitText(limit, v)}
      parse={parseLimit}
      optionLabel={(v) =>
        isNoLimit(limit, v) ? (
          <>
            – <span className="muted">no limit</span>
          </>
        ) : (
          v
        )
      }
      onChange={onChange}
    />
  );
}

/** a choice from a list in the same field look (ghost = inherited) */
export function MenuField<V extends string>({ value, inherited, label, opts, onChange }: { value: V; inherited: boolean; label: string; opts: { v: V; label: string }[]; onChange: (v: V) => void }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useMenu(btn, open);
  return (
    <span className="so-field">
      <button
        ref={btn}
        className={`so-menu-btn ${inherited ? 'ghosted' : ''}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length);
          } else if (e.key === 'Enter' && open && hi >= 0) {
            e.preventDefault();
            onChange(opts[hi].v);
            setOpen(false);
          }
        }}
      >
        {opts.find((o) => o.v === value)?.label ?? value}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {open && box && (
        <Menu
          box={box}
          label={label}
          opts={opts}
          on={(v) => v === value}
          hi={hi}
          setHi={setHi}
          pick={(v) => {
            onChange(v);
            setOpen(false);
          }}
        />
      )}
    </span>
  );
}
