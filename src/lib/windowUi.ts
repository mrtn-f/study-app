/*
 * Library windows (split view, floating windows) are independent: what you switch in one (comments, the history
 * sidebar, Text / Markdown, where the PDF tools lie, the open button box …) stays in that window.
 *   - `useUi()` (store.tsx) inside a window reads `group.ui[key]` first, then the device setting;
 *   - writing one of the keys below changes the device setting (the next document starts the way you left the last one)
 *     and this window; the other open windows are pinned to what they showed;
 *   - a new window beside another one starts as a copy of it (workspace.tsx).
 */
import { createContext } from 'react';

const KEYS = new Set(['comments.show', 'comments.side', 'comments.resolved', 'note.outlinePin', 'note.editor', 'note.split', 'pdf.dock', 'pdf.wsSize', 'toolbox.open']);
export const perWindow = (key: string) => KEYS.has(key);

export interface WindowUi {
  ui?: Record<string, string>;
  set: (key: string, value: string) => void;
}
export const WindowUiCtx = createContext<WindowUi | null>(null);

/** the device settings as this window sees them */
export const windowUi = (ui: Record<string, string>, own?: Record<string, string>) => (own && Object.keys(own).length ? { ...ui, ...own } : ui);

/**
 * `own` choices of a window after `key` was changed in window `changed`. The other windows keep what they showed
 * (`before`, the device setting until now); a single window simply follows the device setting.
 */
export function windowUiAfter(own: Record<string, string> | undefined, key: string, value: string, before: string, changed: boolean, windows: number): Record<string, string> | undefined {
  if (windows > 1) return changed ? { ...own, [key]: value } : own && key in own ? own : { ...own, [key]: before };
  return withoutUi(own, key);
}
export function withoutUi(own: Record<string, string> | undefined, key: string): Record<string, string> | undefined {
  if (!own || !(key in own)) return own;
  const { [key]: _, ...rest } = own;
  return Object.keys(rest).length ? rest : undefined;
}

/** the element is in the window used last (or in no window at all): ⌘K commands and keys act only there */
export function inFocusedWindow(el: Element | null | undefined) {
  const w = el?.closest('.wm .wm-group');
  return !w || w.classList.contains('focused') || !document.querySelector('.wm .wm-group.focused');
}
