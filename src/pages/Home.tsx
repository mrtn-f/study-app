/*
 * Home, in four layouts that work in every design (lib/home.ts, picked in Settings → Design → Home):
 *   panels    A: the last pages as large previews, below them cards due, pinned (else recent) notes and what is up next
 *   number    B: the number of cards due, printed large, beside today's appointments; the last pages as cards
 *   timeline  C: today as a line across the page, the last pages, then cards due and up next as plain lists
 *   projects  D: every study project's lectures in one line, today's plan, what is due (components/Term.tsx)
 * Files dropped anywhere are imported. With nothing in the app yet it shows the ways to begin. <HomePreview> is the same
 * page, scaled down and inert, for Settings. Layout: styles/home.css.
 */
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { openProjectWizard } from '../lib/projectBus';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useStartSession } from '../components/SideShell';
import { useActionCtx } from '../components/Search';
import { PagePreview, WhenSeen } from '../components/PagePreview';
import { Liquid, MainButton } from '../components/Liquid';
import { KindWord } from '../components/KindWord';
import { isNote } from '../lib/notes';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { openImport } from '../components/ImportDialog';
import { BackupLine } from '../components/Backup';
import { Icon, itemIcon } from '../components/Icon';
import { ACTIONS, importAny } from '../lib/commands';
import { dayLine, homeNotes, homeStyle, type HomeStyle } from '../lib/home';
import { reviewDay, toReview } from '../lib/uniLinks';
import { fmtTime, useCalendarToday } from '../lib/useCalendar';
import { continueList, deckStats, greeting, queueFor, reviewMinutes } from '../lib/derived';
import { quizDue } from '../lib/quizzes';
import { groupPath } from '../lib/supersets';
import { timeAgo } from '../lib/actions';
import type { Item } from '../types';
import { NewProjectButton, Term } from '../components/Term';
import { ExamLines } from './Exam';
import '../styles/home.css';

const PAGES = 8;
const ROWS = 3;
/** a PDF page's width / height, kept while the app is open so its tile doesn't change shape again */
const ratios = new Map<string, number>();
const ratioOf = (i: Item) => ratios.get(i.id) ?? (i.kind === 'notebook' && i.sheets?.[0] ? 1 / i.sheets[0].ratio : i.kind === 'image' ? 1.25 : 0.707);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
function metaOf(i: Item) {
  const ago = timeAgo(i.lastOpenedAt);
  if (i.kind === 'pdf' && i.pages) return `Page ${i.page ?? 1} of ${i.pages} · ${ago}`;
  if (i.kind === 'notebook') return `${plural(i.sheets?.length ?? 0, 'page')} · ${ago}`;
  return ago.charAt(0).toUpperCase() + ago.slice(1);
}

type Row = { key: string; mark?: ReactNode; title: string; meta?: string; end?: ReactNode; tip?: string; run?: () => void };
const Rows = ({ rows }: { rows: Row[] }) => (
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

export function HomePage() {
  const { data } = useStore();
  return <Home style={homeStyle(data.settings, data.projects)} />;
}

function Home({ style, preview }: { style: HomeStyle; preview?: boolean }) {
  const { data } = useStore();
  const nav = useNav();
  const ctx = useActionCtx();
  const cal = useCalendarToday();
  const start = useStartSession();
  const [, redraw] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // the day moves on while the page is open
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const due = queueFor(data, '').length;
  const review = () => start({ kind: 'review', deckId: '' });
  const recent = continueList(data, 60);
  const pages = recent.map((c) => data.items.find((i) => i.id === c.itemId)).filter((i): i is Item => !!i);
  const shown = pages.slice(0, PAGES);

  const sets = data.decks
    .filter((k) => !k.inactive)
    .map((k) => ({ k, n: deckStats(data, k).due }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  const setRows: Row[] = sets.slice(0, ROWS).map(({ k, n }) => ({
    key: k.id,
    mark: <span className="dot" style={{ background: k.color }} />,
    title: k.title,
    meta: groupPath(data, k.groupId).pop()?.title,
    end: <b className="hm-n">{n}</b>,
    tip: `Review “${k.title}”`,
    run: () => start({ kind: 'review', deckId: k.id }),
  }));
  const moreSets = sets.length - setRows.length;

  const icon = (name: string) => <Icon name={name} size={17} />;
  // open quizzes, documents marked for review, quizzes that are due, then what was open before the pages above
  const next: Row[] = [
    ...recent.filter((c) => c.kind === 'quiz').map((c) => ({ key: c.key, mark: icon('quiz'), title: c.title, meta: c.detail, run: () => start({ kind: 'quiz', deckId: c.deckId! }) })),
    ...data.items
      .filter((i) => toReview(i) && new Date(`${reviewDay(i)}T00:00:00`).getTime() <= now)
      .map((i) => ({ key: `r-${i.id}`, mark: icon(itemIcon(i.kind)), title: i.title, meta: 'Marked for review', run: () => nav.openItem(i.id) })),
    ...data.quizSets
      .filter((z) => quizDue(data, z) <= now && !recent.some((c) => c.deckId === `qz:${z.id}`))
      .map((z) => ({ key: z.id, mark: icon('quiz'), title: z.title, meta: 'Quiz due', run: () => start({ kind: 'quiz', deckId: `qz:${z.id}` }) })),
    ...pages.slice(3).map((i) => ({ key: i.id, mark: icon(itemIcon(i.kind)), title: i.title, meta: timeAgo(i.lastOpenedAt), run: () => nav.openItem(i.id) })),
  ]
    .filter((r, n, all) => all.findIndex((x) => x.key.replace(/^r-/, '') === r.key.replace(/^r-/, '')) === n)
    .slice(0, ROWS);

  const act = (id: string, label: string, ico: string): MenuItem => ({
    label,
    icon: ico,
    run: () => {
      const a = ACTIONS.find((x) => x.id === id);
      if (a && (!a.when || a.when(ctx))) a.run(ctx);
    },
  });
  const newItems = [act('new-project', 'Study project', 'layers'), act('new-page', 'Note', 'page'), act('new-notebook', 'Notebook', 'notebook'), act('new-set', 'Card set', 'cards'), act('create-quiz', 'Quiz', 'quiz'), act('new-exam', 'Exam plan', 'calendar')];

  const reviewButton = due > 0 && (
    <MainButton onClick={review} title="Review all active sets" still={preview}>
      <Icon name="play" size={14} /> Review
    </MainButton>
  );
  const cardsHead = (
    <header>
      <h2>{due ? `${plural(due, 'card')} due` : 'No cards due'}</h2>
      {moreSets > 0 ? (
        <button className="hm-m hm-link" onClick={() => nav.go('flashcards')}>
          {plural(moreSets, 'more set')}
        </button>
      ) : (
        style === 'timeline' && due > 0 && <span className="hm-m">about {reviewMinutes(due)} min</span>
      )}
      <span className="flex1" />
      {reviewButton}
    </header>
  );
  const caught = !due && (
    <p className="hm-none">
      {data.decks.length ? 'All caught up for today.' : 'No card sets yet.'}{' '}
      <button className="hm-link" onClick={() => (data.decks.length ? nav.go('flashcards') : nav.openWorkshop({ panel: 'new' }))}>
        {data.decks.length ? 'See all sets' : 'Make one'}
      </button>
    </p>
  );
  const nextList = (
    <section aria-label="Up next">
      <header>
        <h2>Up next</h2>
      </header>
      <Rows rows={next} />
      {!next.length && <p className="hm-none">Nothing waiting.</p>}
    </section>
  );
  const notes = homeNotes(data, ROWS);

  const strip = shown.length > 0 && (
    <div className={`hm-pages ${style === 'number' ? 'cards' : ''}`}>
      {shown.map((i) => {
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
            {style === 'number' ? <KindWord kind={i.kind} inNotes={isNote(i)} /> : sheet}
            <b>{i.title}</b>
            <span className="hm-m">{metaOf(i)}</span>
            {style === 'number' && sheet}
          </button>
        );
      })}
    </div>
  );
  const begin = !shown.length && (
    <section className="hm-begin">
      <h2>Start with one of these</h2>
      <Rows
        rows={[
          { key: 'p', mark: icon('calendar'), title: 'Set up a course', meta: 'Its lectures, slides and exam', run: () => openProjectWizard() },
          { key: 'n', mark: icon('page'), title: 'Write a note', meta: 'With math, code, pictures and links', run: newItems[1].run },
          { key: 'i', mark: icon('upload'), title: 'Import files', meta: 'Or drop them here', run: () => openImport() },
          { key: 'c', mark: icon('cards'), title: 'Make a card set', meta: 'Write cards or import them', run: () => nav.openWorkshop({ panel: 'new' }) },
          { key: 'q', mark: icon('quiz'), title: 'Take a quiz', meta: 'Claude writes the questions', run: () => nav.go('quizzes') },
        ]}
      />
    </section>
  );

  /* ---------------------------------------------------------------- the three layouts */
  const panels = () => (
    <>
      {strip && <h2 className="hm-k">Continue</h2>}
      {strip || begin}
      <div className="hm-trio">
        <section aria-label="Cards due">
          {cardsHead}
          <Rows rows={setRows} />
          {caught}
        </section>
        <section aria-label={notes.pinned ? 'Pinned notes' : 'Recent notes'}>
          <header>
            <h2>{notes.pinned ? 'Pinned notes' : 'Recent notes'}</h2>
          </header>
          <Rows rows={notes.notes.map((i) => ({ key: i.id, mark: icon(notes.pinned ? 'pin' : 'page'), title: i.title || 'Untitled note', meta: timeAgo(i.updatedAt), run: () => nav.openPage(i.id) }))} />
          {!notes.notes.length && <p className="hm-none">Notes you pin show up here.</p>}
        </section>
        {nextList}
      </div>
    </>
  );

  const number = () => {
    const coming = (cal?.events ?? []).filter((e) => e.allDay || e.end > now).slice(0, ROWS);
    return (
      <>
        <div className="hm-top">
          <section className="hm-big" aria-label="Cards due">
            <span className={`hm-num d${String(due).length}`}>{due}</span>
            <div>
              <h2>{due === 1 ? 'card due' : 'cards due'}</h2>
              {due > 0 ? (
                <>
                  <p className="hm-m">
                    in {plural(sets.length, 'set')}, about {reviewMinutes(due)} min
                  </p>
                  {reviewButton}
                </>
              ) : (
                caught
              )}
            </div>
          </section>
          {cal?.connected ? (
            <section className="hm-day" aria-label="Today in MyCalendar">
              <h2>Today</h2>
              <Rows rows={coming.map((e) => ({ key: e.id, mark: <span className="hm-time">{e.allDay ? 'All day' : fmtTime(e.start)}</span>, title: e.title, meta: e.location }))} />
              {!coming.length && <p className="hm-none">Nothing else planned today.</p>}
            </section>
          ) : (
            cal && <div className="hm-day hm-next">{nextList}</div>
          )}
        </div>
        {strip && <h2 className="hm-k">Continue</h2>}
        {strip || begin}
      </>
    );
  };

  const timeline = () => {
    const line = dayLine(cal?.events ?? [], now);
    const allDay = (cal?.events ?? []).filter((e) => e.allDay);
    return (
      <>
        {cal?.connected && (
          <div className="hm-line-box">
            <div className="hm-line" role="group" aria-label="Today in MyCalendar">
              {line.marks.map((m) => (
                <div key={m.key} className="hm-mark" style={{ left: `${m.left}%`, width: `${m.room}%`, '--span': m.width / m.room } as CSSProperties} title={`${fmtTime(m.start)} ${m.title}`}>
                  <b>{m.title}</b>
                  <span>{fmtTime(m.start)}</span>
                  <i />
                </div>
              ))}
              {!line.marks.length && <span className="hm-free">{allDay.length ? '' : 'Nothing planned today'}</span>}
              {line.now !== null && (
                <span className="hm-now" style={{ left: `${line.now}%` }}>
                  {line.label && <span>Now</span>}
                  <i>{!preview && <Liquid width={12} height={12} />}</i>
                </span>
              )}
            </div>
            {allDay.length > 0 && <p className="hm-m hm-allday">All day: {allDay.map((e) => e.title).join(', ')}</p>}
          </div>
        )}
        {strip || begin}
        <div className="hm-lists">
          <section aria-label="Cards due">
            {cardsHead}
            <Rows rows={setRows} />
            {caught}
          </section>
          {nextList}
        </div>
      </>
    );
  };

  return (
    <div
      className={`start hm hm-${style}`}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void importAny(ctx, Array.from(e.dataTransfer.files));
      }}
    >
      <div className="hm-in">
        <header className="hm-head">
          <h1>{greeting(new Date(now))}</h1>
          <div className="lib-acts">
            {style === 'projects' && <NewProjectButton />}
            {style !== 'projects' && <button
              className="btn"
              data-pop-toggle
              aria-haspopup="menu"
              onClick={(e: MouseEvent) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(menu ? null : { x: r.left, y: r.bottom + 6 });
              }}
            >
              <Icon name="plus" size={15} /> New
            </button>}
            <button className="btn" onClick={() => openImport()} title="Import files, or drop them anywhere here">
              <Icon name="upload" size={15} /> Import
            </button>
          </div>
        </header>
        {!preview && <BackupLine />}
        {!preview && <ExamLines own={style === 'projects'} />}
        {style === 'projects' ? <Term now={now} preview={preview} /> : style === 'number' ? number() : style === 'timeline' ? timeline() : panels()}
      </div>
      {menu && <ContextMenu {...menu} items={newItems} onClose={() => setMenu(null)} />}
    </div>
  );
}

const PREVIEW_W = 1280;
/** the real page with your own things on it, small and not clickable */
export function HomePreview({ style }: { style: HomeStyle }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span className="hm-mini" ref={ref} aria-hidden="true" {...({ inert: '' } as object)}>
      {w > 0 && (
        <span className="hm-mini-in" style={{ width: PREVIEW_W, transform: `scale(${w / PREVIEW_W})` }}>
          <Home style={style} preview />
        </span>
      )}
    </span>
  );
}
