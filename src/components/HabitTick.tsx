/*
 * The one place that ticks MyCalendar habits (Settings → MyCalendar), whatever earned them (lib/habit.ts), also studying
 * that arrived from the iPad / iPhone. Only on the Mac, never in demo mode, each once a day: taken back in MyCalendar, it stays
 * open. <HabitTick/> sits in App.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import { api } from '../lib/api';
import { habitEarned, habitLinks } from '../lib/habit';
import { todayKey } from '../lib/ids';
import { NATIVE } from '../native/platform';

const DONE = 'mystudy/habit-ticked';
/** the habits ticked today (an older version kept "<day>:<habit>") */
function ticked(): string[] {
  const raw = localStorage.getItem(DONE) ?? '';
  if (raw.startsWith(`${todayKey()}:`)) return [raw.slice(todayKey().length + 1)];
  try {
    const v = JSON.parse(raw) as { day: string; ids: string[] };
    return v.day === todayKey() ? v.ids : [];
  } catch {
    return [];
  }
}
let tickedAt = 0;
let asking = false;
const listeners = new Set<() => void>();
/** when the habit was last ticked in this window (0 = not) — the end of a review says so */
export const useHabitTick = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => tickedAt);

export function HabitTick() {
  const { data, demo } = useStore();
  const [round, again] = useState(0);
  useEffect(() => {
    if (NATIVE || demo || asking) return;
    const marks = ticked();
    const next = habitLinks(data.settings).find((l) => l.habitId && !marks.includes(l.habitId) && habitEarned(data, l));
    if (!next) return;
    asking = true;
    api<{ ok: boolean }>('/api/calendar/tick', { method: 'POST', json: { habitId: next.habitId } })
      .then((r) => {
        if (!r.ok) return;
        localStorage.setItem(DONE, JSON.stringify({ day: todayKey(), ids: [...ticked(), next.habitId] }));
        tickedAt = Date.now();
        listeners.forEach((l) => l());
        again((n) => n + 1); // another habit may have been earned too
      })
      .catch(() => {})
      .finally(() => (asking = false));
  }, [data, demo, round]);
  return null;
}
