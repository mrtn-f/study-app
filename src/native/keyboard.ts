/*
 * iPad / iPhone: the keyboard lies over the app instead of squeezing it (Capacitor's `resize: 'none'`), so nothing on the
 * page jumps or is laid out again when it comes. What is typed in stays in sight: the scrolling area gets room at its end
 * as high as the keyboard and scrolls just far enough; windows rise (mobile.css, `[data-kb]`), a floating box is lifted.
 */
import { keyboardHeight, tellKeyboard, viewH } from '../lib/viewport';

const GAP = 18;
/** puts back what was changed for the field typed in before */
let undo: (() => void)[] = [];
let at: Element | null = null;

const field = () => {
  const el = document.activeElement as HTMLElement | null;
  return el && (el.isContentEditable || el.matches('textarea, input')) ? el : null;
};
function style(el: HTMLElement, name: string, value: string) {
  const was = [el.style.getPropertyValue(name), el.style.getPropertyPriority(name)] as const;
  el.style.setProperty(name, value, 'important');
  undo.push(() => (was[0] ? el.style.setProperty(name, was[0], was[1]) : el.style.removeProperty(name)));
}
const up = (el: HTMLElement, ok: (c: CSSStyleDeclaration, e: HTMLElement) => boolean) => {
  for (let e: HTMLElement | null = el; e && e !== document.body; e = e.parentElement) if (ok(getComputedStyle(e), e)) return e;
  return null;
};
const scrolls = (c: CSSStyleDeclaration) => c.overflowY === 'auto' || c.overflowY === 'scroll';
/** the writing mark, or the field itself */
function caret(el: HTMLElement): DOMRect {
  const s = window.getSelection();
  if (el.isContentEditable && s?.rangeCount) {
    const r = s.getRangeAt(0).getClientRects();
    if (r.length) return r[r.length - 1];
    // an empty line has no mark of its own
    const n = s.focusNode as Node;
    const e = (n instanceof Element ? n.children[s.focusOffset] ?? n : n.parentElement) as Element | null;
    if (e && e !== el) return e.getBoundingClientRect();
  }
  return el.getBoundingClientRect();
}

/** room for the field that is typed in now */
function makeRoom() {
  undo.reverse().forEach((f) => f());
  undo = [];
  const el = (at = field()) as HTMLElement | null;
  if (!el || !keyboardHeight()) return;
  const layer = up(el, (c) => c.position === 'fixed');
  if (layer) {
    const r = layer.getBoundingClientRect();
    const over = r.bottom + 8 - viewH();
    // a whole-screen backdrop gives way in CSS
    if (r.height < window.innerHeight - 2 && over > 0) {
      const y = Math.min(over, Math.max(0, r.top - 8));
      if (y > 0) style(layer, 'translate', `0 ${-y}px`);
      if (over > y) style(layer, 'max-height', `${Math.max(140, viewH() - 16)}px`);
    }
  }
  const r = el.getBoundingClientRect();
  // a text that scrolls in itself ends above the keyboard
  if (el instanceof HTMLTextAreaElement && r.height > 200 && r.bottom > viewH()) return style(el, 'max-height', `${Math.max(120, viewH() - r.top - 8)}px`);
  const pane = up(el, scrolls);
  const hidden = pane ? pane.getBoundingClientRect().bottom - viewH() : 0;
  if (pane && hidden > 0) style(pane, 'padding-bottom', `${parseFloat(getComputedStyle(pane).paddingBottom) + hidden}px`);
}

function reveal(smooth: boolean) {
  const el = field();
  if (!el || !keyboardHeight()) return;
  const pane = up(el, scrolls);
  const over = caret(el).bottom + GAP - viewH();
  if (pane && over > 0) pane.scrollBy({ top: over, behavior: smooth ? 'smooth' : 'auto' });
}

/** the keyboard covers `height` pixels of the screen now (0: it is gone) */
export function setKeyboard(height: number) {
  const html = document.documentElement;
  html.style.setProperty('--kb', `${height}px`);
  if (height > 0) html.dataset.kb = '';
  else delete html.dataset.kb;
  tellKeyboard(height);
  makeRoom();
  reveal(true);
}

export function installKeyboard() {
  let raf = 0;
  const later = () => {
    if (!keyboardHeight() || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (field() !== at) makeRoom();
      reveal(false);
    });
  };
  for (const ev of ['focusin', 'input', 'selectionchange']) document.addEventListener(ev, later, { passive: true });
  // iOS may push the whole page up for a field near the bottom: the app itself never scrolls
  window.addEventListener('scroll', () => (window.scrollX || window.scrollY) && window.scrollTo(0, 0));
}
