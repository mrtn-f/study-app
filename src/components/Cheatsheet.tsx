/*
 * The Markdown cheat sheet: shows while ⌘ / (Ctrl / elsewhere) is held in the Markdown editor, or stays open with
 * the "?" button. Every row is the syntax and what it turns into. Keep it in step with lib/markdown.ts.
 */
import { useEffect, useState } from 'react';
import { Md } from './CardView';
import { MOD } from './Search';

const ROWS: [string, string][] = [
  ['# Heading 1', ''],
  ['## Heading 2 · ### Heading 3', ''],
  ['**bold** · *italic* · <u>underline</u>', '**bold** · *italic* · <u>underline</u>'],
  ['~~strike~~ · `code`', '~~strike~~ · `code`'],
  ['==highlight==', '==highlight=='],
  ['=={green}colour== (yellow green blue pink orange purple)', '=={green}colour=='],
  ['$e^{i\\pi}+1=0$', '$e^{i\\pi}+1=0$'],
  ['$$ … $$ (formula on its own line)', ''],
  ['[[Page]] · [[Page#Section]]', ''],
  ['[text](https://…)', '[text](https://example.com)'],
  ['- item · 1. item', ''],
  ['- [ ] task · - [x] done', ''],
  ['> quote', ''],
  ['```python … ``` (code with colours)', ''],
  ['| a | b | table rows', ''],
  ['![alt](image url) · --- line', ''],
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

export function Cheatsheet({ onClose }: { onClose?: () => void }) {
  return (
    <div className="cheatsheet" role="dialog" aria-label="Markdown cheat sheet">
      <div className="cs-head">
        <b>Markdown</b>
        <span className="muted">
          hold <kbd>{MOD}</kbd>
          <kbd>/</kbd> to peek · <kbd>{MOD}</kbd>
          <kbd>E</kbd> highlights the selection
        </span>
        {onClose && (
          <button className="cs-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        )}
      </div>
      <div className="cs-grid">
        {ROWS.map(([src, show]) => (
          <div key={src} className="cs-row">
            <code>{src}</code>
            {show ? <Md inline src={show} /> : <span />}
          </div>
        ))}
      </div>
    </div>
  );
}
