/*
 * Is this the iPad / iPhone app? `VITE_NATIVE=1` is set by `npm run ios:build` (dist-ios/), and Capacitor says so at
 * run time. The Mac app and `npm run dev` never take this path. Everything iOS-specific lives in src/native/.
 */
import { Capacitor } from '@capacitor/core';

export const NATIVE = import.meta.env.VITE_NATIVE === '1';
/** running inside the real iOS shell (not the browser preview of the native build) */
export const IN_SHELL = NATIVE && Capacitor.isNativePlatform();

/** 'phone' | 'tablet' | 'desktop' — from the screen, so the iPad in Split View still counts as a tablet */
export function deviceClass(): 'phone' | 'tablet' | 'desktop' {
  const touch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
  if (!touch) return 'desktop';
  return Math.min(screen.width, screen.height) < 600 ? 'phone' : 'tablet';
}
