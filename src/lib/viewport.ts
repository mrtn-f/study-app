/*
 * The screen above the on-screen keyboard. On the iPad / iPhone the keyboard lies over the app (native/keyboard.ts), so
 * `innerHeight` stays the whole screen: menus and carets that must stay in sight ask `viewH()` instead.
 */
export const KEYBOARD_EVENT = 'mystudy:keyboard';
let kb = 0;
export const keyboardHeight = () => kb;
export const viewH = () => window.innerHeight - kb;
export function tellKeyboard(height: number) {
  kb = Math.max(0, height);
  window.dispatchEvent(new Event(KEYBOARD_EVENT));
}
