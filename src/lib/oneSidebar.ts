/*
 * Designs B (Bold) and C (Ribbed Glass) have one sidebar for the whole app (components/BoldShell.tsx, SideShell.tsx). This is what the pages and that
 * sidebar tell each other: whether it is there (then a page doesn't show its own file navigator), and which review /
 * quiz session is running (so it can be marked, started and ended from the sidebar).
 */
import type { StudyPage } from '../nav';
import { createContext, useContext, useSyncExternalStore } from 'react';

/** true inside the one-sidebar shell */
export const OneSidebar = createContext(false);
export const useOneSidebar = () => useContext(OneSidebar);

/** ui key: '1' = the sidebar is hidden (this device) */
export const SIDE_HIDDEN = 'side.hidden';

export type Session = { kind: 'review' | 'quiz'; deckId: string;
  /** where it was started from and leads back to: an exam plan, a lecture page, a project or Home */
  back?: { page: StudyPage; id: string } };

/** asks the open Flashcards / Quizzes page to start this session (null = back to its overview) */
export const SESSION_EVENT = 'mystudy:session';
export const askSession = (kind: Session['kind'], s: Session | null) => window.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: { kind, s } }));

let now: Session | null = null;
const listeners = new Set<() => void>();
export function setRunning(s: Session | null) {
  now = s;
  listeners.forEach((l) => l());
}
export const useRunning = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    () => now,
  );
