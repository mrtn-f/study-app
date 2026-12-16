/*
 * The Markdown cheat sheet: shows while ⌘ / (Ctrl / elsewhere) is held in the Markdown editor, or stays open with
 * the "?" button. Every row is what it looks like (left) and how to write it (right). Also shown in the Text editor, where the same
 * syntax works as shortcuts while typing. Keep it in step with lib/markdown.ts.
 */
import { useEffect, useState } from 'react';
import { Md } from './CardView';
import { MOD } from './Search';

/** [what it looks like (Markdown, rendered), how to write it] */
const ROWS: [string, string][] = [
  ['# Heading 1', '# Heading 1'],
  ['## Heading 2', '## Heading 2 · ### Heading 3'],
  ['**bold** · *italic* · <u>underline</u>', '**bold** · *italic* · <u>underline</u>'],
  ['~~strike~~ · `code`', '~~strike~~ · `code`'],
  ['==highlight== =={green}colour==', '==highlight== · =={green}colour=='],
  ['$e^{i\\pi}+1=0$ inside a line', '$e^{i\\pi}+1=0$ inside a line'],
  ['$$\\int_0^1 x\\,dx$$', '$$ … $$ on its own line'],
  ['[[Page]]', '[[Page]] · [[Page#Section]]'],
  ['[text](https://example.com)', '[text](https://…)'],
  ['- item\n1. item', '- item · 1. item'],
  ['- [ ] task\n- [x] done', '- [ ] task · - [x] done'],
  ['> quote', '> quote'],
  ['```python\nprint("hi")\n```', '```python … ```'],
  ['| a | b |\n|---|---|\n| 1 | 2 |', '| a | b | rows'],
  ['---', '![alt](image url) · --- line'],
];

export function useHeldCheatsheet(enabled: boolean) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === '/' || e.code === 'Slash')) {
        e.preventDefault();
        setHeld(true);
      }
    };
    // macOS sends no keyup for "/" while ⌘ is down, so letting go of ⌘ (or /) hides it
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control' || e.key === '/' || e.code === 'Slash') setHeld(false);
    };
    const blur = () => setHeld(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
    };
  }, [enabled]);
  return held;
}

export function Cheatsheet({ onClose, text }: { onClose?: () => void; text?: boolean }) {
  return (
    <div className="cheatsheet" role="dialog" aria-label="Markdown cheat sheet">
      <div className="cs-head">
        <b>Markdown</b>
        <span className="muted">
          hold <kbd>{MOD}</kbd>
          <kbd>/</kbd> to peek · <kbd>{MOD}</kbd>
          <kbd>E</kbd> highlights the selection{text ? ' · in Text mode type these as you write' : ''}
        </span>
        {onClose && (
          <button className="cs-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        )}
      </div>
      <div className="cs-grid">
        {ROWS.map(([show, src]) => (
          <div key={src} className="cs-row">
            <Md className="cs-prev" src={show} />
            <code>{src}</code>
          </div>
        ))}
      </div>
    </div>
  );
}
