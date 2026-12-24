/*
 * The start page of design C (Ribbed Glass): the last pages as large real previews, below them today's cards and what
 * else to pick up as two plain lists. Files dropped anywhere are imported. With nothing in the app yet it shows the
 * ways to begin instead.
 */
import { useState } from 'react';
import { useStart } from './Start';
import { useStartSession } from '../components/SideShell';
import { PagePreview } from '../components/PagePreview';
import { LiquidButton } from '../components/Liquid';
import { Icon, itemIcon } from '../components/Icon';
import { reviewDay, toReview } from '../lib/uniLinks';
import { calendarLine } from '../lib/useCalendar';
import { continueList, deckStats, greeting, reviewMinutes } from '../lib/derived';
import { quizDue } from '../lib/quizzes';
import { groupPath } from '../lib/supersets';
import { timeAgo } from '../lib/actions';
import type { Item } from '../types';

const SHOWN = 3;
/** PDFs whose page is wider than high: they get the wide place (kept while the app is open, so Home doesn't jump again) */
const wideIds = new Set<string>();
const ROWS = 4;

function metaOf(i: Item) {
  const ago = timeAgo(i.lastOpenedAt);
  if (i.kind === 'pdf' && i.pages) return `Page ${i.page ?? 1} of ${i.pages}, ${ago}`;
  if (i.kind === 'notebook') {
    const n = i.sheets?.length ?? 0;
    return `${n} page${n === 1 ? '' : 's'}, ${ago}`;
  }
  return ago.charAt(0).toUpperCase() + ago.slice(1);
}

export function StartD() {
  const s = useStart();
  const { data, nav, cal, due } = s;
  const start = useStartSession();
  const [, redraw] = useState(0);
  const recent = continueList(data, 40);
  const itemOf = (id?: string) => data.items.find((i) => i.id === id);
  const pages = recent.map((c) => itemOf(c.itemId)).filter((i): i is Item => !!i);
  const last = pages.slice(0, SHOWN);
  const slide = last.find((i) => wideIds.has(i.id));
  const shown = slide ? [slide, ...last.filter((i) => i !== slide)] : last;

  const sets = data.decks
    .filter((k) => !k.inactive)
    .map((k) => ({ k, n: deckStats(data, k).due }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);

  const now = Date.now();
  const again: { key: string; icon: string; title: string; meta: string; open: () => void }[] = [
    ...recent.filter((c) => c.kind === 'quiz').map((c) => ({ key: c.key, icon: 'quiz', title: c.title, meta: c.detail, open: () => start({ kind: 'quiz', deckId: c.deckId! }) })),
    ...data.items
      .filter((i) => toReview(i) && new Date(`${reviewDay(i)}T00:00:00`).getTime() <= now && !shown.includes(i))
      .map((i) => ({ key: `r-${i.id}`, icon: itemIcon(i.kind), title: i.title, meta: 'Marked for review', open: () => nav.openItem(i.id) })),
    ...data.quizSets
      .filter((z) => quizDue(data, z) <= now && !recent.some((c) => c.deckId === `qz:${z.id}`))
      .map((z) => ({ key: z.id, icon: 'quiz', title: z.title, meta: 'Quiz due', open: () => start({ kind: 'quiz', deckId: `qz:${z.id}` }) })),
  ].slice(0, ROWS - 1);
  for (const i of pages.slice(SHOWN)) {
    if (again.length >= ROWS) break;
    if (!again.some((a) => a.key === `r-${i.id}`)) again.push({ key: i.id, icon: itemIcon(i.kind), title: i.title, meta: timeAgo(i.lastOpenedAt), open: () => nav.openItem(i.id) });
  }

  return (
    <div
      className="start start-d"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void s.importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {s.input}
      <header className="sd-head">
        <h1>{greeting()}</h1>
        {cal?.connected && (
          <p className="sd-cal" title="Today in MyCalendar">
            <Icon name="calendar" size={17} />
            <span>{calendarLine(cal).replace(/\.$/, '')}</span>
          </p>
        )}
      </header>

      {shown.length > 0 ? (
        <section className={`sd-pages n${shown.length}`} aria-label="Continue where you left off">
          {shown.map((i) => (
            <button key={i.id} className="sd-page" onClick={() => nav.openItem(i.id)}>
              <PagePreview
                item={i}
                onWide={() => {
                  if (wideIds.has(i.id)) return;
                  wideIds.add(i.id);
                  redraw((n) => n + 1);
                }}
              />
              <b>{i.title}</b>
              <span>{metaOf(i)}</span>
            </button>
          ))}
        </section>
      ) : (
        <section className="sd-begin">
          <h2>Start with one of these</h2>
          {(
            [
              ['page', 'Write a note', 'With math, code, pictures and links', () => s.newPage()],
              ['upload', 'Import files', 'PDFs, pictures, Markdown. You can also drop them here', () => s.pick('')],
              ['cards', 'Make a card set', 'Write cards or import them, also from Anki', () => nav.openWorkshop({ panel: 'new' })],
              ['quiz', 'Take a quiz', 'Claude writes the questions from your documents', () => nav.go('quizzes')],
            ] as const
          ).map(([icon, title, sub, run]) => (
            <button key={title} className="sd-row" onClick={run}>
              <Icon name={icon} size={17} />
              <span className="sd-t">{title}</span>
              <span className="sd-m">{sub}</span>
            </button>
          ))}
        </section>
      )}

      {(data.decks.length > 0 || again.length > 0) && (
        <div className="sd-lists">
          {data.decks.length > 0 && (
            <section>
              <header>
                <h2>{due ? `${due} card${due === 1 ? '' : 's'} due` : 'No cards due'}</h2>
                <span className="sd-m">{due ? `About ${reviewMinutes(due)} minute${reviewMinutes(due) === 1 ? '' : 's'}` : 'All caught up for today'}</span>
                {due > 0 && (
                  <LiquidButton onClick={s.startReview} title="Review all active sets">
                    Review
                  </LiquidButton>
                )}
              </header>
              {sets.slice(0, ROWS).map(({ k, n }) => (
                <button key={k.id} className="sd-row" onClick={() => start({ kind: 'review', deckId: k.id })} title={`Study “${k.title}”`}>
                  <span className="dot" style={{ background: k.color }} />
                  <span className="sd-t">{k.title}</span>
                  <span className="sd-m sd-where">{groupPath(data, k.groupId).pop()?.title}</span>
                  <span className="sd-n">{n}</span>
                </button>
              ))}
              {sets.length > ROWS && (
                <button className="sd-row sd-more" onClick={() => nav.go('flashcards')}>
                  {sets.length - ROWS} more set{sets.length - ROWS === 1 ? '' : 's'}
                </button>
              )}
            </section>
          )}
          {again.length > 0 && (
            <section>
              <header>
                <h2>Pick up again</h2>
              </header>
              {again.map((a) => (
                <button key={a.key} className="sd-row" onClick={a.open}>
                  <Icon name={a.icon} size={17} />
                  <span className="sd-t">{a.title}</span>
                  <span className="sd-m">{a.meta}</span>
                </button>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
