/*
 * Start-up of the iPad / iPhone app (only in the native build, called from main.tsx before the app renders):
 * the on-device API, the device class on <html> for the touch layouts in src/styles/mobile.css, no page zoom (pinch
 * zooms PDFs and notebooks instead), and the keyboard.
 */
import { Keyboard } from '@capacitor/keyboard';
import { App as CapApp } from '@capacitor/app';
import { installNativeApi } from './api';
import { deviceClass, IN_SHELL } from './platform';
import { kick } from './sync';
import { installLongPress } from './longPress';
import { installSmooth } from './smooth';
import { installKeyboard, setKeyboard } from './keyboard';
import '../styles/mobile.css';
import '../styles/tablet.css';

export async function bootNative() {
  const html = document.documentElement;
  html.dataset.native = '1';
  const setDevice = () => (html.dataset.device = deviceClass());
  setDevice();
  window.addEventListener('resize', setDevice);
  // the web view never zooms as a whole (no double-tap zoom, no pinch on the page)
  document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  for (const ev of ['gesturestart', 'gesturechange'] as const) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  installLongPress();
  installSmooth();
  installKeyboard();
  await installNativeApi();
  if (IN_SHELL) {
    void Keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => undefined);
    void Keyboard.addListener('keyboardWillShow', (i) => setKeyboard(i.keyboardHeight));
    void Keyboard.addListener('keyboardWillHide', () => setKeyboard(0));
    // back in the app: sync at once
    void CapApp.addListener('appStateChange', (s) => s.isActive && void kick());
  }
}
