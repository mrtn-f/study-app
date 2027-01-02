/*
 * The editor that was used last (the Text editor or a Markdown textarea) registers itself here, so search actions
 * ("Insert inline math" …) can act on it even though the search box has the focus while they run.
 */
import { onScreen } from './onScreen';
export type EditorCmd = 'math-inline' | 'math-block' | 'highlight' | 'undo' | 'redo' | 'code-lang' | 'move-section' | 'gallery' | 'linegen' | 'linegen-jump' | 'video' | 'embed' | 'video-time' | 'link' | 'mermaid';
type Handler = (cmd: EditorCmd) => void;

let current: { handler: Handler; el: HTMLElement } | null = null;

export function setActiveEditor(el: HTMLElement, handler: Handler) {
  current = { el, handler };
}
export function clearActiveEditor(el: HTMLElement) {
  if (current?.el === el) current = null;
}
/** true when an editor is still on screen */
export const hasEditor = () => onScreen(current?.el);
/** runs the command in the last used editor; false when there is none */
export function runEditorCmd(cmd: EditorCmd): boolean {
  if (!hasEditor()) return false;
  // let the search box close and give the focus back first
  const h = current!.handler;
  window.setTimeout(() => h(cmd), 30);
  return true;
}
/** the Text / Markdown editor used last, while it is on screen */
export const activeEditorEl = (): HTMLElement | null => (onScreen(current?.el) ? current!.el : null);
/** "Full width" for the note / page the last used editor belongs to, or with detail "menu" its text width menu (TextWidth.tsx listens) */
export const NOTE_WIDE_EVENT = 'mystudy:note-wide';
/** the open Library page: 'split' switches Edit ↔ Split, 'preview' closes / shows the preview beside the Markdown */
export const NOTE_VIEW_EVENT = 'mystudy:note-view';
/** false when no Library page is open (NoteView marks the event as handled) */
export const switchNoteView = (what: 'split' | 'preview') => !window.dispatchEvent(new CustomEvent(NOTE_VIEW_EVENT, { detail: what, cancelable: true }));
export function toggleNoteWide(what?: 'menu'): boolean {
  const el = activeEditorEl();
  if (!el) return false;
  el.dispatchEvent(new CustomEvent(NOTE_WIDE_EVENT, { bubbles: true, detail: what }));
  return true;
}
