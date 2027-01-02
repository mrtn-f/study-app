/**
 * Is this element in the page that is being looked at? Tabs in the back and the Library while another page is open stay
 * laid out (`content-visibility: hidden`, base.css), so coming back to them costs nothing; such an element still has a size,
 * and `getClientRects()` alone would call it visible.
 */
export function onScreen(el: Element | null | undefined): el is Element {
  return !!el && el.isConnected && el.getClientRects().length > 0 && (el as Element & { checkVisibility?: () => boolean }).checkVisibility?.() !== false;
}

/** sent to the window when a tab comes to the front or goes to the back (its size doesn't change, so no observer says so) */
export const TAB_SHOWN = 'mystudy:tab-shown';
/** sent to the window when the Library goes behind another page: a menu opened there closes (nothing was unmounted) */
export const LIBRARY_LEFT = 'mystudy:library-left';
