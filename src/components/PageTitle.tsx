import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** the title of a page inside a project (project, lecture, comparison, topic map, its exam plan): a round arrow back, left of the name on the same line */
export function PageTitle({ title, back, to, children }: { title: string; /** no arrow without it */ back?: () => void; /** where it goes, for the tooltip */ to: string; children?: ReactNode }) {
  return (
    <div className="pg-title">
      {back && (
        <button className="pg-back" onClick={back} aria-label={`Back to ${to}`} title={`Back to ${to}`}>
          <Icon name="arrowLeft" size={20} />
        </button>
      )}
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
