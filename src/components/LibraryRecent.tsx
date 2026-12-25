/*
 * "Recent" on the Library start page: the files opened last, as cards, a plain list or previews of their first page
 * (ui 'lib.recentView'). Cards and previews lie in one row that scrolls sideways or in two rows that scroll down
 * (ui 'lib.recentRows').
 */
import { useEffect, useRef, useState } from 'react';
import type { Item } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { inLibrary } from '../lib/spaces';
import { itemDetail } from '../lib/derived';
import { timeAgo } from '../lib/actions';
import { RECENT_ROWS, RECENT_VIEW, recentRows, recentView, type RecentView } from '../lib/homePrefs';
import { Icon, itemIcon } from './Icon';
import { KindWord } from './KindWord';
import { PagePreview } from './PagePreview';
import { ITEM_MIME } from './WindowManager';

const SHOWN = 24;
const VIEWS: { id: RecentView; label: string }[] = [
  { id: 'cards', label: 'Cards' },
  { id: 'list', label: 'List' },
  { id: 'pages', label: 'First pages' },
];

const Glyph = ({ d }: { d: string }) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const GLYPHS: Record<RecentView | 'one' | 'two', string> = {
  cards: 'M2.5 2.5h4.3v4.3H2.5zM9.2 2.5h4.3v4.3H9.2zM2.5 9.2h4.3v4.3H2.5zM9.2 9.2h4.3v4.3H9.2z',
  list: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  pages: 'M4 2h8v9H4zM6 14h4',
  one: 'M1.5 8h13M4.5 5l-3 3 3 3M11.5 5l3 3-3 3',
  two: 'M8 1.5v13M5 4.5l3-3 3 3M5 11.5l3 3 3-3',
};

export function LibraryRecent() {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const view = recentView(ui);
  const rows = recentRows(ui);
  const bold = data.settings.design === 'bold';
  const recent = data.items
    .filter(inLibrary)
    .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
    .slice(0, SHOWN);
  if (!recent.length) return null;

  const when = (i: Item) => timeAgo(i.lastOpenedAt ?? i.updatedAt);
  /** design B says the kind in the fat word already */
  const detail = (i: Item) => {
    const d = itemDetail(i);
    if (!bold) return `${d} · ${when(i)}`;
    const rest = [...d.split(' · ').slice(1), when(i)].join(' · ');
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  };
  const common = (i: Item) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => e.dataTransfer.setData(ITEM_MIME, i.id),
    onClick: () => nav.openItem(i.id),
    title: i.title,
  });
  const mark = (i: Item, size: number) =>
    bold ? (
      <KindWord kind={i.kind} />
    ) : (
      <span className={`ft-icon k-${i.kind}`}>
        <Icon name={itemIcon(i.kind)} size={size} />
      </span>
    );

  return (
    <section className="lr" aria-label="Recent">
      <div className="lr-head">
        <p className="eyebrow">Recent</p>
        {view !== 'list' && (
          <div className="seg" role="group" aria-label="Rows">
            {(['one', 'two'] as const).map((r) => (
              <button key={r} className={`tb-seg ${rows === r ? 'on' : ''}`} aria-pressed={rows === r} aria-label={r === 'one' ? 'One row, scrolls sideways' : 'Two rows, scroll down'} title={r === 'one' ? 'One row, scrolls sideways' : 'Two rows, scroll down'} onClick={() => setUi(RECENT_ROWS, r)}>
                <Glyph d={GLYPHS[r]} />
              </button>
            ))}
          </div>
        )}
        <div className="seg" role="group" aria-label="Show recent files as">
          {VIEWS.map((v) => (
            <button key={v.id} className={`tb-seg ${view === v.id ? 'on' : ''}`} aria-pressed={view === v.id} aria-label={v.label} title={v.label} onClick={() => setUi(RECENT_VIEW, v.id)}>
              <Glyph d={GLYPHS[v.id]} />
            </button>
          ))}
        </div>
      </div>
      <div key={view + rows} className={`lr-box ${view} ${view === 'list' ? '' : rows}`}>
        {recent.map((i) =>
          view === 'cards' ? (
            <button key={i.id} className="file-tile" {...common(i)}>
              {mark(i, 20)}
              <b>{i.title}</b>
              <span className="muted">{detail(i)}</span>
            </button>
          ) : view === 'list' ? (
            <button key={i.id} className="lr-row" {...common(i)}>
              {mark(i, 15)}
              <b>{i.title}</b>
              <span className="muted">{detail(i)}</span>
            </button>
          ) : (
            <button key={i.id} className="lr-page" {...common(i)}>
              <WhenSeen>
                <PagePreview item={i} first />
              </WhenSeen>
              <b>{i.title}</b>
              <span className="muted">{when(i)}</span>
            </button>
          ),
        )}
      </div>
    </section>
  );
}

/** pages are only drawn once they come near the visible part */
function WhenSeen({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return (
    <span className="lr-sheet" ref={ref}>
      {seen && children}
    </span>
  );
}
