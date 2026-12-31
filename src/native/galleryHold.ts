/*
 * A finger or the Pencil on a gallery picture: only holding it still opens it large. A tap, or a finger that scrolls the
 * page (or stops it), never does. The mouse keeps its click (GalleryViewer.tsx, RichEditor.tsx ask `byTouch`).
 */
export const HOLD_MS = 380;
/** this far the finger may tremble */
const STILL = 8;

let touch = false;
/** the press that is going on, or the last one, came from a finger or the Pencil */
export const byTouch = () => touch;

/** `pic`: the gallery picture at an element; `open`: shows it large */
export function installGalleryHold(pic: (el: Element) => HTMLImageElement | null, open: (img: HTMLImageElement) => void) {
  let timer = 0;
  let from: { x: number; y: number } | null = null;
  let opened = false;
  /** in a text being written a tap on a picture must not call up the keyboard */
  let inText = false;
  const stop = () => (window.clearTimeout(timer), (from = null));
  document.addEventListener('pointerdown', (e) => void (touch = e.pointerType === 'touch' || e.pointerType === 'pen'), true);
  document.addEventListener(
    'touchstart',
    (e) => {
      stop();
      opened = inText = false;
      const img = e.touches.length === 1 ? pic(e.target as Element) : null;
      if (!img) return;
      inText = !!img.closest('[contenteditable="true"]');
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = window.setTimeout(() => {
        if (!from || !img.isConnected) return;
        opened = true;
        from = null;
        open(img);
      }, HOLD_MS);
    },
    { passive: true, capture: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches[0];
      if (from && (e.touches.length > 1 || Math.hypot(t.clientX - from.x, t.clientY - from.y) > STILL)) stop();
    },
    { passive: true, capture: true },
  );
  // whatever scrolls under the finger, also a page that was still rolling when it was touched
  document.addEventListener('scroll', stop, { passive: true, capture: true });
  document.addEventListener(
    'touchend',
    (e) => {
      stop();
      // the lift after a hold is not a tap on what lies there now
      if ((opened || inText) && e.cancelable) e.preventDefault();
      opened = false;
    },
    { passive: false, capture: true },
  );
  document.addEventListener('touchcancel', stop, { passive: true, capture: true });
}
