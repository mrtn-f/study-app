/*
 * iPad / iPhone: the home screen icon follows Settings → App logo. The logos are alternate icons in the asset catalog
 * (`AppIcon-<id>.appiconset`, made by scripts/app-icons.mjs; the default logo is the main `AppIcon`), switched by
 * `AppIconBridge` in ios/App/App/SceneDelegate.swift through the `mystudyAppIcon` message handler. iOS shows its own
 * short "You have changed the icon" note each time; the bridge only switches when the icon really differs.
 */
import { IN_SHELL } from './platform';

type Handler = { postMessage: (body: string) => void };

export function setNativeAppIcon(name: string | null) {
  if (!IN_SHELL) return;
  const h = (window as unknown as { webkit?: { messageHandlers?: Record<string, Handler> } }).webkit?.messageHandlers?.mystudyAppIcon;
  h?.postMessage(name ?? '');
}
