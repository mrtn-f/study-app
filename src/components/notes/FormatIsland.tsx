/*
 * A slim pill at the bottom centre of the New note box. Pointing at it (or focusing it) stretches it open into the
 * format bar: headings, bold / italic / underline / strike, lists, to-do and highlight. The buttons act on the text
 * where the cursor was (RichEditor keeps the last range), so the selection survives the click.
 */
import type { MutableRefObject, ReactNode } from 'react';
import type { RichApi } from '../RichEditor';
import { MOD } from '../Search';
import { ListGlyph } from './NoteEditor';

export function FormatIsland({ api }: { api: MutableRefObject<RichApi | null> }) {
  const b = (label: ReactNode, title: string, run: () => void) => (
    <button type="button" className="fi-btn" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {label}
    </button>
  );
  return (
    <div className="fn-island" tabIndex={0} aria-label="Formatting">
      <span className="fi-hint" aria-hidden="true" />
      <div className="fi-bar">
        {b('H1', 'Heading', () => api.current?.block('h1'))}
        {b('H2', 'Subheading', () => api.current?.block('h2'))}
        {b('H3', 'Small heading', () => api.current?.block('h3'))}
        <span className="fi-sep" />
        {b(<b>B</b>, `Bold  ${MOD}B`, () => api.current?.fmt('bold'))}
        {b(<i>I</i>, `Italic  ${MOD}I`, () => api.current?.fmt('italic'))}
        {b(<u>U</u>, `Underline  ${MOD}U`, () => api.current?.fmt('underline'))}
        {b(<s>S</s>, `Strikethrough  ${MOD}⇧X`, () => api.current?.fmt('strikeThrough'))}
        <span className="fi-sep" />
        {b(<ListGlyph kind="ul" />, 'Bulleted list', () => api.current?.block('ul'))}
        {b(<ListGlyph kind="ol" />, 'Numbered list', () => api.current?.block('ol'))}
        {b(<ListGlyph kind="todo" />, 'To-do list', () => api.current?.run('todo'))}
        {b(<span className="nfb-hl">ab</span>, `Highlight  ${MOD}E`, () => api.current?.highlight('yellow'))}
      </div>
    </div>
  );
}
