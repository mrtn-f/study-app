/*
 * Keyboard shortcuts.
 * - Navigation uses letters: ⌥⌘S Start, ⌥⌘P Projects, ⌥⌘L Library, ⌥⌘N Notes, ⌥⌘C Flashcards (the side bar calls them Cards), ⌥⌘Q Quizzes,
 *   ⌥⌘W a new card set, ⌥⌘B Bin, ⌘, Settings. (⌘H stays the system's Hide.)
 * - ⌘1 … ⌘9, ⌘0 run up to 10 favourite actions (search actions from lib/commands.ts). Star an action in the ⌘K
 *   search or in Settings → Shortcuts; the order there is the number order. Stored as `ui['cmd.favorites']` (JSON).
 *   A favourite can also open a fixed note: "note:<item id>" (Settings → Shortcuts → "Open a fixed note…", then pick
 *   the note at the top of that row; "note:" while none is picked yet).
 */
import type { Page } from '../nav';
import { isMacPlatform } from './platform';

export const MAX_FAVORITES = 10;

/** page shortcuts: `code` is KeyboardEvent.code (⌥ changes e.key on a Mac) */
export const NAV_KEYS: { page: Page; code: string; alt: boolean; label: string }[] = [
  { page: 'start', code: 'KeyS', alt: true, label: 'Home' },
  { page: 'projects', code: 'KeyP', alt: true, label: 'Projects' },
  { page: 'library', code: 'KeyL', alt: true, label: 'Library' },
  { page: 'pages', code: 'KeyN', alt: true, label: 'Notes' },
  { page: 'flashcards', code: 'KeyC', alt: true, label: 'Flashcards' },
  { page: 'quizzes', code: 'KeyQ', alt: true, label: 'Quizzes' },
  { page: 'workshop', code: 'KeyW', alt: true, label: 'New card set' },
  { page: 'bin', code: 'KeyB', alt: true, label: 'Bin' },
  { page: 'settings', code: 'Comma', alt: false, label: 'Settings' },
];

const MOD = isMacPlatform ? '⌘' : 'Ctrl+';
const ALT = isMacPlatform ? '⌥' : 'Alt+';
/** "⌥⌘L" (Mac) / "Alt+Ctrl+L" */
export function navKeyLabel(page: Page): string {
  const k = NAV_KEYS.find((n) => n.page === page);
  if (!k) return '';
  const key = k.code === 'Comma' ? ',' : k.code.replace('Key', '');
  return `${k.alt ? ALT : ''}${MOD}${key}`;
}
/** "⌘1" … "⌘0" for favourite n (0-based) */
export const favKeyLabel = (n: number) => `${MOD}${(n + 1) % 10}`;

export function parseFavorites(raw: string | undefined): string[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_FAVORITES) : [];
  } catch {
    return [];
  }
}

/** which page a key event asks for, if any */
export function navPageFor(e: KeyboardEvent): Page | null {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey) return null;
  const k = NAV_KEYS.find((n) => n.code === e.code && n.alt === e.altKey);
  return k ? k.page : null;
}

/** 0–9 for ⌘1 … ⌘0 (favourite index), else -1 */
export function favIndexFor(e: KeyboardEvent): number {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return -1;
  const m = /^Digit(\d)$/.exec(e.code);
  if (!m) return -1;
  const d = Number(m[1]);
  return d === 0 ? 9 : d - 1;
}

/** favourites that open a fixed note: "note:<item id>" ("note:" = not picked yet) */
export const NOTE_FAV = 'note:';
export const isNoteFav = (id: string) => id.startsWith(NOTE_FAV);
export const noteOfFav = (id: string) => (isNoteFav(id) ? id.slice(NOTE_FAV.length) : '');
