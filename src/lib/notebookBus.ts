/*
 * ⌘K actions that act on the notebook in use (tools, colour window, zoom, paste): lib/commands.ts sends a command,
 * the focused NotebookView (active tab) runs it.
 */
export type NbCommand =
  | { cmd: 'tool'; tool: 'hand' | 'pen' | 'marker' | 'eraser' | 'shape' | 'lasso' | 'laser' | 'text' }
  | { cmd: 'colors' }
  | { cmd: 'penOptions' }
  | { cmd: 'zoom'; to: 'in' | 'out' | 'reset' }
  | { cmd: 'paste' }
  | { cmd: 'tidyPage' }
  | { cmd: 'eraserMode' }
  | { cmd: 'laserMode'; mode: 'dot' | 'trail' | 'stay' };

export const NB_EVENT = 'mystudy:notebook';

export function notebookCmd(c: NbCommand) {
  window.dispatchEvent(new CustomEvent(NB_EVENT, { detail: c }));
}
