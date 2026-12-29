/*
 * What the iPhone / iPad widget and the daily reminder show: the number of cards to review on each of the next two weeks
 * (as if nothing is reviewed until then), and the next exam. Pure (tests/widget.test.ts); sent to iOS by src/native/widget.tsx.
 */
import type { Dataset } from '../types';
import { queueFor } from './derived';
import { comingExams, daysUntil } from './examPlan';
import { studyDayStart, todayKey } from './ids';

export interface WidgetData {
  /** cards per flashcard day (they start at 3 am, lib/ids.ts); the first one is today */
  days: { day: string; from: number; due: number }[];
  exam?: { title: string; date: string };
  colors: { bg: string; ink: string };
  reminder: { on: boolean; hour: number; minute: number };
}
export const REMINDER = { on: 'reminder.on', at: 'reminder.at' } as const;
export const DAYS = 14;

/** ui = settings.ui of this device: 'reminder.on' = '1', 'reminder.at' = "18:00" */
export function widgetData(d: Dataset, ui: Record<string, string | undefined>, colors: WidgetData['colors'], now = Date.now()): WidgetData {
  const days = Array.from({ length: DAYS }, (_, i) => {
    const from = studyDayStart(now, i);
    return { day: todayKey(new Date(from)), from, due: queueFor(d, '', i ? from + 36e5 : now).length };
  });
  const x = comingExams(d, now)[0];
  const [h, m] = (ui[REMINDER.at] || '18:00').split(':').map(Number);
  return {
    days,
    ...(x && daysUntil(x.date, now) <= 60 ? { exam: { title: x.title, date: x.date } } : {}),
    colors,
    reminder: { on: ui[REMINDER.on] === '1', hour: Number.isInteger(h) && h >= 0 && h < 24 ? h : 18, minute: Number.isInteger(m) && m >= 0 && m < 60 ? m : 0 },
  };
}
