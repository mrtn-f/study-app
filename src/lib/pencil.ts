/*
 * Apple Pencil double-tap and squeeze (iPad app): the native shell (ios/App/App/SceneDelegate.swift, UIPencilInteraction)
 * sends `mystudy:pencil` events with what the iPad's own Pencil setting asks for (Settings → Apple Pencil):
 *   action 'switchEraser' | 'switchPrevious' | 'showColorPalette' | 'showInkAttributes' | 'showContextualPalette' |
 *   'ignore' | …   kind 'tap' (double-tap) | 'squeeze' (Pencil Pro).
 * In a browser there is no such event; `firePencil` lets tests and the demo simulate one.
 */
export interface PencilEvent {
  kind: 'tap' | 'squeeze';
  action: string;
}

export const PENCIL_EVENT = 'mystudy:pencil';

export function onPencil(fn: (e: PencilEvent) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<PencilEvent>).detail ?? { kind: 'tap', action: 'switchEraser' });
  window.addEventListener(PENCIL_EVENT, h);
  return () => window.removeEventListener(PENCIL_EVENT, h);
}

export function firePencil(kind: PencilEvent['kind'] = 'tap', action = 'switchEraser') {
  window.dispatchEvent(new CustomEvent(PENCIL_EVENT, { detail: { kind, action } }));
}
