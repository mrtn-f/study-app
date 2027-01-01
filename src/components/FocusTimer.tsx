/*
 * The focus timer (arithmetic: lib/focus.ts). `startFocus()` opens it from anywhere; <FocusHost/> (App) ends rounds, plays
 * the sound and logs them to Dataset.focus; <FocusPill/> sits inside each frame's own bar, so it covers nothing, and only
 * while there is something to show. The running timer lives in localStorage: one per device, apart for demo mode.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { addLog, addMinutes, BREAK_MINUTES, doneText, fmtLeft, isOver, LENGTHS, leftMs, logOf, MIN_LOG, pause, resume, spentMinutes, startRun, type FocusRun } from '../lib/focus';
import { uid } from '../lib/ids';
import { toast } from './Toast';
import { Icon } from './Icon';
import { useActionCtx } from './Search';
import { openDocumentId } from '../lib/commands';
import '../styles/focus.css';

export const FOCUS_SOUND = 'focus.sound';
const LENGTH_KEY = 'focus.length';

interface State {
  run: FocusRun | null;
  /** the round that just ended: the pill keeps offering a break until it is closed */
  done: FocusRun | null;
}
type Panel = { itemId?: string; title?: string } | null;

let demoMode = false;
const key = () => (demoMode ? 'mystudy/focus.demo' : 'mystudy/focus');
function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(key()) ?? 'null') as State | null;
    return { run: s?.run ?? null, done: s?.done ?? null };
  } catch {
    return { run: null, done: null };
  }
}
let state: State = { run: null, done: null };
let panel: Panel = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => (version++, listeners.forEach((l) => l()));
function set(next: Partial<State>) {
  state = { ...state, ...next };
  try {
    localStorage.setItem(key(), JSON.stringify(state));
  } catch {
    /* memory only */
  }
  emit();
}
const setPanel = (p: Panel) => ((panel = p), emit());
export function useFocus() {
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => version);
  return { ...state, panel };
}

/** open the timer: ready to start for this document or title (default: the open document); a running one shows as it is */
export function startFocus(opts: { itemId?: string; title?: string } = {}) {
  setPanel(opts);
}
/** start a round right away (the widget on Home), or pause / go on with the one that runs */
export const quickFocus = (minutes: number) => begin(minutes, { title: '' });
export const toggleFocus = () => state.run && set({ run: state.run.pausedAt ? resume(state.run) : pause(state.run) });
export const focusRunning = () => !!state.run;
/** end the running round; at least 5 minutes of it are logged (by the host) */
export function stopFocus() {
  stopping?.();
}
let stopping: (() => void) | null = null;

/* a soft two-note chime, made on the spot; the context is opened by the click that starts a round */
let audio: AudioContext | null = null;
function wakeAudio() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    /* no sound here */
  }
}
function chime() {
  wakeAudio();
  if (!audio) return;
  [660, 880].forEach((hz, i) => {
    const o = audio!.createOscillator();
    const g = audio!.createGain();
    const t = audio!.currentTime + i * 0.22;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    o.connect(g).connect(audio!.destination);
    o.start(t);
    o.stop(t + 1.2);
  });
}

const begin = (minutes: number, what: { title: string; itemId?: string; rest?: boolean }) => {
  wakeAudio();
  set({ run: startRun(uid('fo'), minutes, what), done: null });
  setPanel(null);
};
const takeBreak = () => begin(BREAK_MINUTES, { title: state.done?.title ?? '', itemId: state.done?.itemId, rest: true });
const again = () => {
  const d = state.done;
  begin(Number(lastLength()) || 25, { title: d?.title ?? '', itemId: d?.itemId });
};
let lastLength = () => '25';

export function FocusHost() {
  const { data, update, demo } = useStore();
  demoMode = demo;
  lastLength = () => data.settings.ui[LENGTH_KEY] ?? '25';
  const sound = data.settings.ui[FOCUS_SOUND] !== '0';
  const f = useFocus();

  // the other mode's timer, and what another window of the app did
  useEffect(() => {
    const read = () => ((state = load()), emit());
    read();
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, [demo]);

  const finish = (r: FocusRun, ring: boolean) => {
    if (!r.rest) update((d) => addLog(d, logOf(r, r.minutes)));
    set({ run: null, done: r });
    if (ring && sound) chime();
    toast(doneText(r), r.rest ? [{ label: 'Another round', run: again }] : [{ label: `${BREAK_MINUTES} min break`, run: takeBreak }, { label: 'Another round', run: again }], 12_000);
  };
  const stop = () => {
    const r = state.run;
    if (!r) return;
    const spent = spentMinutes(r);
    if (!r.rest && spent >= MIN_LOG) {
      update((d) => addLog(d, logOf(r, spent)));
      toast(doneText(r, spent));
    } else if (!r.rest) toast(`Stopped. Rounds under ${MIN_LOG} minutes aren’t logged.`);
    set({ run: null, done: null });
    setPanel(null);
  };
  stopping = stop;

  const end = useRef(finish);
  end.current = finish;
  useEffect(() => {
    // also right away: a round that ended while the app was closed
    const check = () => state.run && isOver(state.run) && end.current(state.run, true);
    check();
    const t = window.setInterval(check, 500);
    document.addEventListener('visibilitychange', check);
    return () => (window.clearInterval(t), document.removeEventListener('visibilitychange', check));
  }, [demo]);

  // the round stays in the data even if a load that was still under way replaced it (a round that ended while closed)
  useEffect(() => {
    const d = state.done;
    if (d && !d.rest) update((x) => addLog(x, logOf(d, d.minutes)));
  }, [f.done, data.focus, update]);

  return f.panel ? <FocusPanel want={f.panel} /> : null;
}

/** minutes and seconds, redrawn each second */
export function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => set((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [on]);
}

export function FocusPill({ place }: { place: 'rail' | 'bold' | 'side' | 'float' | 'phone' | 'tablet' }) {
  const f = useFocus();
  useTick(!!f.run && !f.run.pausedAt);
  const r = f.run ?? f.done;
  if (!r) return null;
  const time = f.run ? fmtLeft(leftMs(f.run)) : 'Done';
  const title = r.rest ? 'Break' : r.title || 'Focus';
  const label = f.run ? `Focus timer, ${time} left, ${title}${f.run.pausedAt ? ', paused' : ''}` : `Focus timer finished: ${title}`;
  return (
    <button className={`focus-pill fp-${place} ${f.run?.pausedAt ? 'paused' : ''} ${f.done && !f.run ? 'done' : ''}`} onClick={() => setPanel(panel ? null : {})} aria-label={label} title={title}>
      <Icon name={f.run?.pausedAt ? 'pause' : f.run ? 'clock' : 'check'} size={15} />
      <b>{time}</b>
      <span>{title}</span>
    </button>
  );
}

/** the small window: at the pill while a round runs, else in the middle to set one up */
function FocusPanel({ want }: { want: NonNullable<Panel> }) {
  const f = useFocus();
  const { data, update } = useStore();
  const ctx = useActionCtx();
  useTick(!!f.run && !f.run.pausedAt);
  const docs = data.items.filter((i) => ['pdf', 'note', 'notebook'].includes(i.kind) && !i.draft);
  const [item, setItem] = useState(() => want.itemId ?? (want.title ? '' : (openDocumentId(ctx) ?? '')));
  const saved = data.settings.ui[LENGTH_KEY] ?? '25';
  const [len, setLen] = useState(Number(saved) || 25);
  const [own, setOwn] = useState(!LENGTHS.includes(Number(saved)) ? saved : '');
  const sound = data.settings.ui[FOCUS_SOUND] !== '0';
  const box = useRef<HTMLDivElement>(null);
  const [at] = useState(() => {
    const el = document.querySelector('.focus-pill')?.getBoundingClientRect();
    if (!el) return null;
    const w = 280;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, el.right + w + 8 < window.innerWidth && el.left < 120 ? el.right + 8 : el.left));
    // above the pill in the lower half, below it in the upper
    return el.top > window.innerHeight / 2 ? { left, bottom: el.left < 120 && left > el.right ? Math.max(8, window.innerHeight - el.bottom) : window.innerHeight - el.top + 8 } : { left, top: el.bottom + 8 };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), setPanel(null));
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest('.focus-pill') && setPanel(null);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    box.current?.querySelector<HTMLElement>('[data-first]')?.focus();
    return () => (window.removeEventListener('keydown', key, true), window.removeEventListener('pointerdown', down, true));
  }, []);

  const start = () => {
    const minutes = Math.min(600, Math.max(1, Math.round(own ? Number(own) : len) || 25));
    update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [LENGTH_KEY]: String(minutes) } } }));
    const doc = docs.find((i) => i.id === item);
    begin(minutes, { title: doc?.title ?? want.title ?? '', itemId: doc?.id });
  };
  const r = f.run;
  const body = r ? (
    <>
      <b className="fc-time">{fmtLeft(leftMs(r))}</b>
      <p>{r.rest ? 'Break' : r.title || 'Focus'}</p>
      <div className="fc-row">
        <button className="btn" data-first onClick={() => set({ run: r.pausedAt ? resume(r) : pause(r) })}>
          {r.pausedAt ? 'Resume' : 'Pause'}
        </button>
        <button className="btn" onClick={() => set({ run: addMinutes(r, 5) })}>
          +5 min
        </button>
        <button className="btn" onClick={stopFocus}>
          Stop
        </button>
      </div>
    </>
  ) : f.done && want.itemId === undefined && want.title === undefined ? (
    <>
      <p className="fc-done">{doneText(f.done)}</p>
      <div className="fc-row">
        {!f.done.rest && (
          <button className="btn" onClick={takeBreak}>
            {BREAK_MINUTES} min break
          </button>
        )}
        <button className="btn primary" data-first onClick={again}>
          Another round
        </button>
        <button className="icon-btn" aria-label="Close the timer" onClick={() => (set({ done: null }), setPanel(null))}>
          <Icon name="x" size={16} />
        </button>
      </div>
    </>
  ) : (
    <>
      <div className="seg-pick" role="radiogroup" aria-label="Length in minutes">
        {LENGTHS.map((m) => (
          <button key={m} role="radio" aria-checked={!own && len === m} className={!own && len === m ? 'on' : ''} onClick={() => (setLen(m), setOwn(''))}>
            {m}
          </button>
        ))}
        <input type="number" inputMode="numeric" min={1} max={600} placeholder="min" aria-label="Own length in minutes" value={own} className={own ? 'on' : ''} onChange={(e) => setOwn(e.target.value)} />
      </div>
      <select aria-label="Lecture" value={item} onChange={(e) => setItem(e.target.value)}>
        <option value="">{want.title || 'No lecture'}</option>
        {[...docs]
          .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))
          .map((i) => (
            <option key={i.id} value={i.id}>
              {i.title}
            </option>
          ))}
      </select>
      <div className="fc-row">
        <button className="btn primary" data-first onClick={start}>
          Start
        </button>
        <button
          className="icon-btn"
          role="switch"
          aria-checked={sound}
          aria-label="Sound at the end"
          title={sound ? 'A soft sound at the end' : 'No sound at the end'}
          onClick={() => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [FOCUS_SOUND]: sound ? '0' : '1' } } }))}
        >
          <Icon name={sound ? 'sound' : 'mute'} size={17} />
        </button>
      </div>
    </>
  );
  return createPortal(
    <div className={`fc-wrap ${at ? '' : 'centred'}`}>
      <div className="focus-card" ref={box} role="dialog" aria-label="Focus timer" style={at ?? undefined} onKeyDown={(e) => e.key === 'Enter' && !r && (e.target as HTMLElement).tagName === 'INPUT' && start()}>
        {body}
      </div>
    </div>,
    document.body,
  );
}
