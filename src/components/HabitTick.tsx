/*
 * The one place that ticks the MyCalendar habit (Settings → MyCalendar), whatever earned it (lib/habit.ts), also studying
 * that arrived from the iPad / iPhone. Only on the Mac, never in demo mode, once a day: taken back in MyCalendar, it stays
 * open. <HabitTick/> sits in App.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import { api } from '../lib/api';
import { habitEarned } from '../lib/habit';
import { todayKey } from '../lib/ids';
import { NATIVE } from '../native/platform';

const DONE = 'mystudy/habit-ticked';
let tickedAt = 0;
let asking = false;
const listeners = new Set<() => void>();
/** when the habit was last ticked in this window (0 = not) — the end of a review says so */
export const useHabitTick = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => tickedAt);

export function HabitTick() {
  const { data, demo } = useStore();
  useEffect(() => {
    const habit = data.settings.reviewHabitId;
    if (NATIVE || demo || !habit || asking) return;
    const mark = `${todayKey()}:${habit}`;
    if (localStorage.getItem(DONE) === mark || !habitEarned(data)) return;
    asking = true;
    api<{ ok: boolean }>('/api/calendar/tick', { method: 'POST', json: { habitId: habit } })
      .then((r) => {
        if (!r.ok) return;
        localStorage.setItem(DONE, mark);
        tickedAt = Date.now();
        listeners.forEach((l) => l());
      })
      .catch(() => {})
      .finally(() => (asking = false));
  }, [data, demo]);
  return null;
}
