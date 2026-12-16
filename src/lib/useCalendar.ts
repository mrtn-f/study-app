import { useEffect, useState } from 'react';
import { api, type CalendarToday } from './api';

/** MyCalendar's appointments and habits for today (refreshed every 5 minutes) */
export function useCalendarToday() {
  const [cal, setCal] = useState<CalendarToday | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<CalendarToday>('/api/calendar/today')
        .then((c) => alive && setCal(c))
        .catch(() => alive && setCal({ connected: false, reason: 'server', events: [], habits: [] }));
    void load();
    const t = window.setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  return cal;
}

export const fmtTime = (iso: string | number) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** "Spanish class at 18:00, cards at 20:30" */
export function calendarLine(c: CalendarToday | null, max = 2): string {
  if (!c) return 'Loading MyCalendar…';
  if (!c.connected) return 'Connect MyCalendar to see today’s plan here.';
  const now = Date.now();
  const next = c.events.filter((e) => e.allDay || new Date(e.end).getTime() > now).slice(0, max);
  if (!next.length) return 'Nothing else planned today.';
  return next.map((e) => (e.allDay ? e.title : `${e.title} at ${fmtTime(e.start)}`)).join(', ') + '.';
}
