/*
 * The Markdown cheat sheet: shows while ⌘ / (Ctrl / elsewhere) is held in the Markdown editor, or stays open with
 * the "?" button. Every row is what it looks like (left) and how to write it (right). Also shown in the Text editor, where the same
 * syntax works as shortcuts while typing. Keep it in step with lib/markdown.ts.
 */
import { useEffect, useState } from 'react';
import { Md } from './CardView';
import { MOD } from './Search';

/** one entry per row, grouped: [what it looks like (Markdown, rendered), how to write it (one line)] */
const SECTIONS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Text',
    rows: [
      ['**bold**', '**bold**'],
      ['*italic*', '*italic*'],
      ['<u>underline</u>', '<u>underline</u>'],
      ['~~strike~~', '~~strike~~'],
      ['`code`', '`code`'],
      ['==highlight==', '==highlight=='],
      ['=={green}colour==', '=={green}colour=='],
    ],
  },
  {
    title: 'Headings and blocks',
    rows: [
      ['# Heading 1', '# Heading 1'],
      ['## Heading 2', '## Heading 2'],
      ['### Heading 3', '### Heading 3'],
      ['- item', '- item'],
      ['1. item', '1. item'],
      ['- [ ] task', '- [ ] task'],
      ['- [x] done', '- [x] done'],
      ['> quote', '> quote'],
      ['---', '---'],
    ],
  },
  {
    title: 'Math, links, code',
    rows: [
      ['$x^2$ in a line', '$x^2$'],
      ['$$\\sum_{k=1}^n k$$', '$$ … $$'],
      ['[[Page]]', '[[Page]]'],
      ['[[Page#Section]]', '[[Page#Section]]'],
      ['[[Page|own text]]', '[[Page|own text]]'],
      ['[text](https://example.com)', '[text](https://…)'],
      ['IMG', '![alt](image url)'],
      ['VIDEO', '![Title](YouTube or Vimeo link)'],
      ['DOCUMENT', '![[Title of a document]]'],
      ['GALLERY', '::: gallery m ↵ ![Header](url) Caption ↵ :::'],
      ['```python\nprint("hi")\n```', '```python ↵ … ↵ ```'],
      ['```mermaid\nflowchart LR\n  A --> B\n```', '```mermaid ↵ flowchart LR ↵ A --> B ↵ ```'],
      ['| a | b |\n|---|---|\n| 1 | 2 |', '| a | b |'],
    ],
  },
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
        {SECTIONS.map((sec) => (
          <section key={sec.title} className="cs-sec">
            <p className="cs-k">{sec.title}</p>
            {sec.rows.map(([show, src]) => (
              <div key={src} className="cs-row">
                {show === 'IMG' || show === 'GALLERY' ? <ImagePreview /> : <Md className="cs-prev" src={show} />}
                <code>{src}</code>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/** a tiny picture for the image row (Markdown images need a real URL) */
function ImagePreview() {
  return (
    <span className="cs-prev">
      <svg width="44" height="26" viewBox="0 0 44 26" aria-label="image" role="img" style={{ verticalAlign: 'middle' }}>
        <rect width="44" height="26" rx="4" fill="#a896f5" />
        <path d="M4 22l10-10 8 7 6-5 12 8z" fill="#ffffff88" />
        <circle cx="33" cy="8" r="3" fill="#fff" />
      </svg>
    </span>
  );
}
