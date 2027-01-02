/*
 * What stays on this device when syncing (server/sync.ts on the Mac, src/native/sync.ts on the iPad / iPhone).
 *
 * Synced = content and progress: pages, notes, files, folders and collections, flashcards with their SRS state,
 * review logs, quizzes and results, comments, the Bin, `newPerDay`, notebook papers (custom papers are files).
 * Per device = the interface: design, colour theme, start page style and everything in `settings.ui` (collapsed
 * sidebars and collections, open sections, views and sorting, the outline / comment panels, the iPad tab bar,
 * logo, highlight style, shortcuts …) plus everything about the MyCalendar link (MyCalendar only exists on the Mac). Open tabs and
 * windows live in localStorage and never reach the data file at all.
 *
 * New `ui` keys are per device automatically. A `ui` key that should follow you to every device goes in SHARED_UI.
 * Pure (tests/deviceState.test.ts).
 */
import { sameJson } from './patch';

type Doc = Record<string, unknown> & { settings?: Record<string, unknown> & { ui?: Record<string, string> } };

/** top-level settings fields that belong to the device */
export const DEVICE_SETTINGS = ['design', 'theme', 'startStyle', 'reviewHabitId', 'focusToCalendar', 'habitCounts', 'habitLinks', 'calendarLink', 'calendarUni', 'calendarToday', 'calendarExams', 'calendarCourses', 'calendarUniTick', 'calendarStudy'] as const;
/** `settings.ui` keys that do sync (everything else in `ui` stays on the device) */
export const SHARED_UI: readonly string[] = [];

const sharedUi = (ui: Record<string, string> | undefined) => Object.fromEntries(Object.entries(ui ?? {}).filter(([k]) => SHARED_UI.includes(k)));

/** the copy that goes to (and is compared with) the cloud: no device state */
export function cloudCopy<T extends object>(doc: T): T {
  const d = doc as Doc;
  if (!d.settings) return doc;
  const s: Record<string, unknown> = { ...d.settings };
  for (const k of DEVICE_SETTINGS) delete s[k];
  const ui = sharedUi(d.settings.ui);
  if (Object.keys(ui).length) s.ui = ui;
  else delete s.ui;
  return { ...d, settings: s } as T;
}

/** a doc from the cloud (or a merge) with this device's own interface state put back */
export function withDevice<T extends object>(cloud: T, device: object | null | undefined): T {
  const c = cloudCopy(cloud) as Doc;
  const dev = (device ?? {}) as Doc;
  const ds = dev.settings ?? {};
  const s: Record<string, unknown> = { ...(c.settings ?? {}) };
  for (const k of DEVICE_SETTINGS) if (ds[k] !== undefined) s[k] = ds[k];
  // device keys from here, shared keys from the cloud
  const ui: Record<string, string> = {};
  for (const [k, v] of Object.entries(ds.ui ?? {})) if (!SHARED_UI.includes(k)) ui[k] = v;
  Object.assign(ui, (c.settings?.ui as Record<string, string> | undefined) ?? {});
  s.ui = ui;
  return { ...c, settings: s } as T;
}

/** `settings.ui` keys that differ between two versions of this device's flags */
export const changedUi = (a: Record<string, string>, b: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(b).filter(([k, v]) => a[k] !== v));

/** a reloaded doc with the flags that were changed here but not saved yet put back (an open folder stays open) */
export const keepUi = <T extends { settings: { ui: Record<string, string> } }>(doc: T, unsaved: Record<string, string>): T =>
  Object.keys(unsaved).length ? { ...doc, settings: { ...doc.settings, ui: { ...doc.settings.ui, ...unsaved } } } : doc;

/** the two copies hold the same content (rev and interface state ignored) */
export function sameContent(a: object, b: object): boolean {
  return sameJson({ ...cloudCopy(a), rev: 0 }, { ...cloudCopy(b), rev: 0 });
}
