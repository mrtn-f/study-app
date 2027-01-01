/* Links between documents: where they open and where their preview stands (components/DocLinks.tsx). */
import { createContext } from 'react';

export type OpenDoc = (itemId: string, anchor?: string) => void;
/** set by a window around its document */
export const DocLinkCtx = createContext<OpenDoc | null>(null);

/** how a link to another document opens: 'split' = in a window beside this one (default), 'here' = in the same window */
export const LINKS_KEY = 'links.open';
export const linksSplit = (ui: Record<string, string>) => ui[LINKS_KEY] !== 'here';
/** a phone has no room for two */
export const roomForTwo = () => typeof document !== 'undefined' && document.documentElement.dataset.device !== 'phone' && window.innerWidth > 760;

export const PREVIEW_W = 380;
const PREVIEW_H = 330;
const GAP = 6;
/** below the link, above it when there is more room, never higher than that room (pure) */
export function previewSpot(r: { left: number; top: number; bottom: number }, w: number, h: number): { up: boolean; style: Record<string, number> } {
  const below = h - r.bottom - GAP - 12;
  const above = r.top - GAP - 12;
  const up = below < PREVIEW_H && above > below;
  const width = Math.min(PREVIEW_W, w - 24);
  return {
    up,
    style: { left: Math.max(12, Math.min(r.left, w - width - 12)), width, maxHeight: Math.min(PREVIEW_H, up ? above : below), ...(up ? { bottom: h - r.top + GAP } : { top: r.bottom + GAP }) },
  };
}
