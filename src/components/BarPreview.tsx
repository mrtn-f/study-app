/*
 * Settings → Design, design B: the sidebar closed and open, side by side, with sample names. Made of the bar's own classes
 * (BoldShell.tsx, Navigator) and the same switches (barClasses), so what is switched shows here at once as it will look.
 */
import { useRef, type CSSProperties } from 'react';
import { useUi } from '../store';
import { autoCollapse, barClasses, shortName, softName } from '../lib/bold';
import { useBarMotion } from '../lib/barMotion';
import { PAGES } from './SideShell';
import { Icon } from './Icon';

/** three pages are enough here, so the switches stay in view beside it */
const SHOWN = PAGES.filter((p) => ['library', 'pages', 'flashcards'].includes(p.page));

const file = (title: string, depth = 0, on = false) => (
  <div key={title} className={`tr file ${on ? 'on' : ''}`} style={{ '--d': depth } as CSSProperties} data-soft={softName(title)}>
    <span className="tr-label">{title}</span>
  </div>
);
const folder = (name: string, open = false) => (
  <div key={name} className="tr folder" style={{ '--d': 0 } as CSSProperties} data-short={shortName(name)}>
    <span className={`tr-caret ${open ? 'open' : ''}`}>
      <Icon name="chevronRight" size={11} stroke={2.4} />
    </span>
    <span className="tr-label">{name}</span>
  </div>
);

function Sample({ open }: { open: boolean }) {
  const { ui } = useUi();
  const frame = useRef<HTMLDivElement>(null);
  useBarMotion(frame, barClasses(ui));
  return (
    <div ref={frame} className={`bs ${open ? 'open' : 'auto'} ${barClasses(ui)}`}>
      <div className="os bs-bar">
        <div className="bs-pages">
          {SHOWN.map((p) => (
            <div key={p.page} className={`bs-row bs-page ${p.page === 'pages' ? 'on' : ''}`}>
              <span className="bs-i">
                <Icon name={p.icon} size={19} />
              </span>
              <span className="bs-t">{p.label}</span>
            </div>
          ))}
        </div>
        <div className="bs-mid">
          <div className="bs-tree">
            <div className="navigator embedded">
              <div className="nav-tree">
                <p className="k">Pinned</p>
                {file('Exam checklist')}
                <p className="k">Collections</p>
                {folder('Biology', true)}
                {file('Lecture 1', 1, true)}
                {file('Lecture 2', 1)}
                {folder('Linear Algebra')}
                <p className="k">Notes</p>
                {file('Shopping list')}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BarPreview() {
  const { ui } = useUi();
  const auto = autoCollapse(ui);
  return (
    <div className="bar-pre" role="img" aria-label="Preview of the sidebar, closed and open">
      <figure className={auto ? '' : 'unused'}>
        <Sample open={false} />
        <figcaption className="muted">{auto ? 'Closed' : 'Closed (not used)'}</figcaption>
      </figure>
      <figure>
        <Sample open />
        <figcaption className="muted">Open</figcaption>
      </figure>
    </div>
  );
}
