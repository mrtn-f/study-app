/*
 * What the fixed Home pages (pages/Home.tsx) and the widgets of own start screens (HomeWidgets.tsx) share: rows, the
 * strip of last pages, and the lists worked out from the library.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useStartSession } from './SideShell';
import { PagePreview, WhenSeen } from './PagePreview';
import { KindWord } from './KindWord';
import { Icon, itemIcon } from './Icon';
import { isNote } from '../lib/notes';
import { reviewDay, toReview } from '../lib/uniLinks';
import { continueList, deckStats, queueFor } from '../lib/derived';
import { quizDue } from '../lib/quizzes';
import { groupPath } from '../lib/supersets';
import { timeAgo } from '../lib/actions';

/** a PDF page's width / height, kept while the app is open so its tile doesn't change shape again */
const ratios = new Map<string, number>();
export const ratioOf = (i: Item) => ratios.get(i.id) ?? (i.kind === 'notebook' && i.sheets?.[0] ? 1 / i.sheets[0].ratio : i.kind === 'image' ? 1.25 : 0.707);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export function metaOf(i: Item) {
  const ago = timeAgo(i.lastOpenedAt);
  if (i.kind === 'pdf' && i.pages) return `Page ${i.page ?? 1} of ${i.pages} · ${ago}`;
  if (i.kind === 'notebook') return `${plural(i.sheets?.length ?? 0, 'page')} · ${ago}`;
  return ago.charAt(0).toUpperCase() + ago.slice(1);
}

export type Row = { key: string; mark?: ReactNode; title: string; meta?: string; end?: ReactNode; tip?: string; run?: () => void };
export const Rows = ({ rows }: { rows: Row[] }) => (
  <>
    {rows.map((r) => {
      const inside = (
        <>
          {r.mark}
          <span className="hm-t">{r.title}</span>
          {r.meta && <span className="hm-m">{r.meta}</span>}
          {r.end}
        </>
      );
      return r.run ? (
        <button key={r.key} className="hm-row" onClick={r.run} title={r.tip}>
          {inside}
        </button>
      ) : (
        <div key={r.key} className="hm-row" title={r.tip}>
          {inside}
        </div>
      );
    })}
  </>
);

export const rowIcon = (name: string) => <Icon name={name} size={17} />;

/** cards due, the sets they are in, the last pages and what is up next, all as long lists: the page cuts them */
export function useHomeLists(now: number) {
  const { data } = useStore();
  const nav = useNav();
  const start = useStartSession();
  const due = queueFor(data, '').length;
  const recent = continueList(data, 60);
  const pages = recent.map((c) => data.items.find((i) => i.id === c.itemId)).filter((i): i is Item => !!i);
  const sets: Row[] = data.decks
    .filter((k) => !k.inactive)
    .map((k) => ({ k, n: deckStats(data, k).due }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map(({ k, n }) => ({
      key: k.id,
      mark: <span className="dot" style={{ background: k.color }} />,
      title: k.title,
      meta: groupPath(data, k.groupId).pop()?.title,
      end: <b className="hm-n">{n}</b>,
      tip: `Review “${k.title}”`,
      run: () => start({ kind: 'review', deckId: k.id }),
    }));
  // open quizzes, documents marked for review, quizzes that are due, then what was open before the pages above
  const next: Row[] = [
    ...recent.filter((c) => c.kind === 'quiz').map((c) => ({ key: c.key, mark: rowIcon('quiz'), title: c.title, meta: c.detail, run: () => start({ kind: 'quiz', deckId: c.deckId! }) })),
    ...data.items
      .filter((i) => toReview(i) && new Date(`${reviewDay(i)}T00:00:00`).getTime() <= now)
      .map((i) => ({ key: `r-${i.id}`, mark: rowIcon(itemIcon(i.kind)), title: i.title, meta: 'Marked for review', run: () => nav.openItem(i.id) })),
    ...data.quizSets
      .filter((z) => quizDue(data, z) <= now && !recent.some((c) => c.deckId === `qz:${z.id}`))
      .map((z) => ({ key: z.id, mark: rowIcon('quiz'), title: z.title, meta: 'Quiz due', run: () => start({ kind: 'quiz', deckId: `qz:${z.id}` }) })),
    ...pages.slice(3).map((i) => ({ key: i.id, mark: rowIcon(itemIcon(i.kind)), title: i.title, meta: timeAgo(i.lastOpenedAt), run: () => nav.openItem(i.id) })),
  ].filter((r, n, all) => all.findIndex((x) => x.key.replace(/^r-/, '') === r.key.replace(/^r-/, '')) === n);
  return { due, pages, sets, next, review: () => start({ kind: 'review', deckId: '' }) };
}

/** the last pages as large previews in a row that scrolls sideways; `cards` = with the kind of file printed above */
export function PageStrip({ pages, cards }: { pages: Item[]; cards?: boolean }) {
  const nav = useNav();
  const [, redraw] = useState(0);
  return (
    <div className={`hm-pages ${cards ? 'cards' : ''}`}>
      {pages.map((i) => {
        const sheet = (
          <WhenSeen className="hm-sheet" style={{ '--r': ratioOf(i) } as CSSProperties}>
            <PagePreview
              item={i}
              onRatio={(r) => {
                if (ratios.get(i.id) === r) return;
                ratios.set(i.id, r);
                redraw((n) => n + 1);
              }}
            />
          </WhenSeen>
        );
        return (
          <button key={i.id} className="hm-page" onClick={() => nav.openItem(i.id)} title={i.title}>
            {cards ? <KindWord kind={i.kind} inNotes={isNote(i)} /> : sheet}
            <b>{i.title}</b>
            <span className="hm-m">{metaOf(i)}</span>
            {cards && sheet}
          </button>
        );
      })}
    </div>
  );
}
