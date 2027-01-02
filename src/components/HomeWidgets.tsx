/*
 * The widgets of own start screens (HomeGrid.tsx places them, lib/homeGrid.ts lists them). Each fills its box: lists show
 * as many whole rows as fit, sizes come from the box itself. Nothing in here knows whether the page is being arranged,
 * so arranging never changes what is inside a box.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Card, Item } from '../types';
import type { CalendarToday } from '../lib/api';
import { useStore } from '../store';
import { useNav } from '../nav';
import { ACTIONS, openSettings } from '../lib/commands';
import { createNote, timeAgo } from '../lib/actions';
import { cardAnswer, cardFace } from '../lib/cardFormat';
import { cardStats } from '../lib/cardStats';
import { greeting, queueFor, reviewMinutes } from '../lib/derived';
import { comingExams } from '../lib/examPlan';
import { focusStats, fmtLeft, fmtMinutes, leftMs } from '../lib/focus';
import { dayLine, homeNotes } from '../lib/home';
import { knownByCourse, type Widget, type WidgetType } from '../lib/homeGrid';
import { isNote, titleFrom } from '../lib/notes';
import { quizRow } from '../lib/quizPage';
import type { Grade } from '../lib/srs';
import { scheduleCard } from '../lib/studyOptions';
import { fmtTime } from '../lib/useCalendar';
import { ExamLines } from '../pages/Exam';
import { Md } from './CardView';
import { ExamFigures } from './ExamFigures';
import { HeatMap } from './CardStats';
import { quickFocus, startFocus, toggleFocus, useFocus, useTick } from './FocusTimer';
import { plural, PageStrip, ratioOf, rowIcon, Rows, useHomeLists, type Row } from './HomeParts';
import { Icon, itemIcon } from './Icon';
import { openImport } from './ImportDialog';
import { openLibraryAsk } from './LibraryAsk';
import { Liquid, MainButton } from './Liquid';
import { PagePreview, WhenSeen } from './PagePreview';
import { PlanCard } from './ProjectSteps';
import { useActionCtx } from './Search';
import { useStartSession } from './SideShell';
import { DueList, TermLines } from './Term';
import { toast } from './Toast';
import '../styles/stats.css';

export interface WidgetCtx {
  now: number;
  cal: CalendarToday | null;
  preview?: boolean;
}
export const HomeCtx = createContext<WidgetCtx>({ now: 0, cal: null });

/** the inner size of an element, known before the first paint; the page's scale in Settings doesn't count */
export function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, box] as const;
}

const Head = ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
  <header>
    <h2>{title}</h2>
    <span className="flex1" />
    {children}
  </header>
);
/** as many whole rows as the box has room for */
function Fit({ rows, none }: { rows: Row[]; none: ReactNode }) {
  const [ref, { h }] = useBox<HTMLDivElement>();
  return (
    <div className="hw-fit" ref={ref}>
      {rows.length ? <Rows rows={rows.slice(0, Math.max(1, Math.floor(h / 46)))} /> : <p className="hm-none">{none}</p>}
    </div>
  );
}

function Pages() {
  const { now } = useContext(HomeCtx);
  const { pages } = useHomeLists(now);
  const [ref, { h }] = useBox<HTMLDivElement>();
  return (
    <>
      <Head title="Continue" />
      <div className="hw-pages" ref={ref} style={{ '--sheet': `${Math.max(70, h - 58)}px` } as CSSProperties}>
        {pages.length ? h > 0 && <PageStrip pages={pages.slice(0, 8)} /> : <p className="hm-none">What you open shows up here.</p>}
      </div>
    </>
  );
}

function ReviewButton({ due, review }: { due: number; review: () => void }) {
  const { preview } = useContext(HomeCtx);
  return due > 0 ? (
    <MainButton onClick={review} title="Review all active sets" still={preview}>
      <Icon name="play" size={14} /> Review
    </MainButton>
  ) : null;
}
function Cards() {
  const { now } = useContext(HomeCtx);
  const { due, sets, review } = useHomeLists(now);
  return (
    <>
      <Head title={due ? `${plural(due, 'card')} due` : 'No cards due'}>
        <ReviewButton due={due} review={review} />
      </Head>
      <Fit rows={sets} none="All caught up for today." />
    </>
  );
}
function BigNumber() {
  const { now } = useContext(HomeCtx);
  const { due, sets, review } = useHomeLists(now);
  const [ref, { w, h }] = useBox<HTMLDivElement>();
  const digits = String(due).length;
  const beside = w >= 300;
  const size = Math.max(40, Math.min(beside ? h * 1.24 : (h - 92) * 1.24, ((beside ? w - 190 : w) / digits) * 1.55, 300));
  return (
    <div className={`hw-big ${beside ? '' : 'under'}`} ref={ref}>
      <span className="hm-num" style={{ fontSize: size }}>{due}</span>
      <div>
        <h2>{due === 1 ? 'card due' : 'cards due'}</h2>
        <p className="hm-m">{due ? `${beside ? `in ${plural(sets.length, 'set')}, ` : ''}about ${reviewMinutes(due)} min` : 'All caught up'}</p>
        <ReviewButton due={due} review={review} />
      </div>
    </div>
  );
}
function Notes({ w }: { w: Widget }) {
  const { data } = useStore();
  const nav = useNav();
  const recent = w.opt === 'recent';
  const list = recent ? { pinned: false, notes: data.items.filter((i) => isNote(i) && !i.draft).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 14) } : homeNotes(data, 14);
  return (
    <>
      <Head title={list.pinned ? 'Pinned notes' : 'Recent notes'} />
      <Fit rows={list.notes.map((i) => ({ key: i.id, mark: rowIcon(list.pinned ? 'pin' : 'page'), title: i.title || 'Untitled note', meta: timeAgo(i.updatedAt), run: () => nav.openPage(i.id) }))} none="Your notes show up here." />
    </>
  );
}
function Next() {
  const { now } = useContext(HomeCtx);
  return (
    <>
      <Head title="Up next" />
      <Fit rows={useHomeLists(now).next} none="Nothing waiting." />
    </>
  );
}

/** in place of appointments while MyCalendar isn't linked */
function NoCalendar() {
  const { cal } = useContext(HomeCtx);
  const ctx = useActionCtx();
  if (!cal) return null;
  return (
    <p className="hm-none">
      MyCalendar isn’t linked.{' '}
      <button className="hm-link" onClick={() => openSettings(ctx, 'calendar')}>
        Set it up
      </button>
    </p>
  );
}
function Day() {
  const { now, cal } = useContext(HomeCtx);
  const coming = (cal?.events ?? []).filter((e) => e.allDay || e.end > now);
  return (
    <>
      <Head title="Today" />
      {cal?.connected ? <Fit rows={coming.map((e) => ({ key: e.id, mark: <span className="hm-time">{e.allDay ? 'All day' : fmtTime(e.start)}</span>, title: e.title, meta: e.location }))} none="Nothing else planned today." /> : <NoCalendar />}
    </>
  );
}
/** today in MyCalendar as a line (also on the fixed page "Day line") */
export function DayLine({ now, cal, preview }: WidgetCtx) {
  const line = dayLine(cal?.events ?? [], now);
  const allDay = (cal?.events ?? []).filter((e) => e.allDay);
  return (
    <div className="hm-line-box" data-part="line">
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
  );
}
function Line() {
  const ctx = useContext(HomeCtx);
  return ctx.cal?.connected ? <DayLine {...ctx} /> : <NoCalendar />;
}

/** the heading and its buttons stay, the steps scroll */
function Plan({ w }: { w: Widget }) {
  const { now, preview } = useContext(HomeCtx);
  return <PlanCard now={now} preview={preview} bare columns={Number(w.opt) || undefined} />;
}
function Courses() {
  const { now, preview } = useContext(HomeCtx);
  return <div className="hw-scroll"><TermLines now={now} preview={preview} /></div>;
}
function Exams({ w }: { w: Widget }) {
  const { data } = useStore();
  const some = comingExams(data).length > 0;
  if (w.opt) return <ExamFigures design={w.opt} />;
  return <div className="hw-scroll hw-exams">{some ? <ExamLines max={9} /> : <p className="hm-none">No exam planned yet. New, then Exam plan makes one.</p>}</div>;
}

/* ------------------------------------------------------------------ files */

const docsOf = (items: Item[]) => items.filter((i) => !i.draft && !isNote(i)).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
function OneDoc({ w }: { w: Widget }) {
  const { data } = useStore();
  const nav = useNav();
  const item = w.opt ? data.items.find((i) => i.id === w.opt) : docsOf(data.items)[0];
  if (!item) return <p className="hm-none">{w.opt ? 'This document is gone.' : 'No document yet.'} Right-click here to choose one.</p>;
  return (
    <button className="hw-one" onClick={() => (isNote(item) ? nav.openPage(item.id) : nav.openItem(item.id))} title={item.title}>
      <WhenSeen className="hm-sheet" style={{ '--r': ratioOf(item) } as CSSProperties}>
        <PagePreview item={item} />
      </WhenSeen>
      <b>{item.title}</b>
    </button>
  );
}
function FolderFiles({ w }: { w: Widget }) {
  const { data } = useStore();
  const nav = useNav();
  const folders = data.folders.filter((f) => f.space !== 'pages');
  const f = w.opt ? folders.find((x) => x.id === w.opt) : folders.find((x) => data.items.some((i) => i.folderId === x.id));
  const files = f ? docsOf(data.items.filter((i) => i.folderId === f.id)) : [];
  return (
    <>
      <Head title={f?.name ?? 'Folder'} />
      <Fit rows={files.map((i) => ({ key: i.id, mark: rowIcon(itemIcon(i.kind)), title: i.title, meta: timeAgo(i.lastOpenedAt), run: () => nav.openItem(i.id) }))} none={f ? 'This folder is empty.' : 'Right-click here to choose a folder.'} />
    </>
  );
}

/* ------------------------------------------------------------------ progress */

function Streak() {
  const { data } = useStore();
  const { now } = useContext(HomeCtx);
  const day = new Date(now).toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const s = useMemo(() => cardStats(data, '', now, { weeks: 53, trend: 1, ahead: 1 }), [data.reviews, data.cards, data.decks, day]);
  const [ref, { w, h }] = useBox<HTMLDivElement>();
  const cell = Math.max(8, Math.min(26, (h - 24) / 7));
  const weeks = Math.max(4, Math.min(Math.ceil(s.days.length / 7), Math.round((w + 4) / (cell + 2))));
  const first = (Math.ceil(s.days.length / 7) - weeks) * 7;
  return (
    <>
      <Head title={s.streak ? `${plural(s.streak, 'day')} in a row` : 'No streak yet'}>{s.best > s.streak && <span className="hm-m">best {s.best}</span>}</Head>
      <div className="st hw-heat" ref={ref}>
        {h > 0 && <HeatMap days={s.days.slice(first)} />}
      </div>
    </>
  );
}
function Know() {
  const { data } = useStore();
  const { now } = useContext(HomeCtx);
  const nav = useNav();
  const day = new Date(now).toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const list = useMemo(() => knownByCourse(data, now), [data.cards, data.decks, data.projects, data.items, data.deckGroups, day]);
  const pct = (x: (typeof list)[number]) => Math.round((x.known / x.cards) * 100);
  return (
    <>
      <Head title="What you know" />
      <Fit
        rows={list.map((x) => ({
          key: x.key,
          title: x.title,
          tip: `${x.known} of ${plural(x.cards, 'card')} known: they can rest for a week or longer`,
          end: (
            <>
              <span className="xp-bar"><i style={{ width: `${pct(x)}%` }} /></span>
              <b className="hm-n">{pct(x)}%</b>
            </>
          ),
          run: () => (x.projectId ? nav.openStudy('project', x.projectId) : nav.go('flashcards')),
        }))}
        none="Cards you know show up here."
      />
    </>
  );
}

/* ------------------------------------------------------------------ cards */

/** one due card after the other, rated here; the same schedule as in a review */
function OneCard() {
  const { data, update } = useStore();
  const queue = queueFor(data, '');
  // the card stays while other things change the queue
  const [id, setId] = useState('');
  const [turned, setTurned] = useState(false);
  const [last, setLast] = useState<{ card: Card; at: number } | null>(null);
  const card = queue.find((c) => c.id === id && !c.hide) ?? queue.find((c) => !c.hide);
  useEffect(() => setId(card?.id ?? ''), [card?.id]);
  const rate = (grade: Grade) => {
    if (!card) return;
    const at = Date.now();
    const srs = scheduleCard(data, card, grade, at);
    update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, srs, seenAt: c.seenAt ?? at } : c)), reviews: [...d.reviews, { cardId: card.id, deckId: card.deckId, at, grade }] }));
    setLast({ card, at });
    setTurned(false);
    setId(queue.find((c) => c.id !== card.id && !c.hide)?.id ?? '');
  };
  const undo = () => {
    if (!last) return;
    update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === last.card.id && c.srs.last === last.at ? { ...c, srs: last.card.srs, seenAt: last.card.seenAt } : c)), reviews: d.reviews.filter((r) => !(r.cardId === last.card.id && r.at === last.at)) }));
    setId(last.card.id);
    setLast(null);
    setTurned(false);
  };
  return (
    <>
      <Head title="One card">
        {last && (
          <button className="btn small ghost" onClick={undo} title="Take the last rating back">
            <Icon name="undo" size={14} /> Undo
          </button>
        )}
        {card && <span className="hm-m">{queue.length} due</span>}
      </Head>
      {card ? (
        <>
          <button className="hw-flip" onClick={() => setTurned(!turned)} aria-label={turned ? 'Show the question' : 'Show the answer'}>
            <Md src={(turned ? cardAnswer(card) : cardFace(card)) || ' '} />
          </button>
          <div className={`hw-rate ${turned ? '' : 'off'}`} {...(turned ? {} : ({ inert: '' } as object))}>
            <button className="btn" onClick={() => rate(1)}>Again</button>
            <button className="btn primary" onClick={() => rate(3)}>Knew it</button>
          </div>
        </>
      ) : (
        <p className="hm-none">{queue.length ? 'Only picture cards are left, review them on the Cards page.' : 'No cards due.'}</p>
      )}
    </>
  );
}
function QuizToday() {
  const { data } = useStore();
  const { now } = useContext(HomeCtx);
  const start = useStartSession();
  const row = useMemo(() => quizRow(data, now, 1), [data, now]);
  const open = row.open[0];
  const due = row.due.find((x) => x.at <= now);
  const pick = open ? { quiz: open.quiz, why: `${open.attempt.answered} of ${open.attempt.total} answered` } : due ? { quiz: due.quiz, why: 'Due again' } : row.picks[0];
  return (
    <>
      <Head title="Quiz for today" />
      {pick ? (
        <div className="hw-quiz">
          <b>{pick.quiz.title}</b>
          <span className="hm-m">{pick.why}</span>
          <button className="btn primary" onClick={() => start({ kind: 'quiz', deckId: `qz:${pick.quiz.id}` })}>
            <Icon name="play" size={14} /> {open ? 'Go on' : 'Take it'}
          </button>
        </div>
      ) : (
        <p className="hm-none">No quiz is waiting.</p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ tools */

export const focusMinutes = (w: Widget) => Number(w.opt) || 25;
function Focus({ w }: { w: Widget }) {
  const { data } = useStore();
  const { now } = useContext(HomeCtx);
  const f = useFocus();
  useTick(!!f.run && !f.run.pausedAt);
  const [ref, { h }] = useBox<HTMLDivElement>();
  const today = useMemo(() => focusStats(data, now).today, [data, now]);
  return (
    <div className="hw-focus" ref={ref}>
      <b>{f.run ? fmtLeft(leftMs(f.run)) : `${focusMinutes(w)}:00`}</b>
      {f.run ? (
        <div>
          <button className="btn primary" onClick={toggleFocus}>{f.run.pausedAt ? 'Resume' : 'Pause'}</button>
          <button className="btn" onClick={() => startFocus()} aria-label="More for the focus timer"><Icon name="more" size={16} /></button>
        </div>
      ) : (
        <button className="btn primary" onClick={() => quickFocus(focusMinutes(w))}>
          <Icon name="play" size={14} /> Focus
        </button>
      )}
      {h > 165 && <span className="hm-m">{today ? `${fmtMinutes(today)} today` : f.run?.title || 'Nothing logged today'}</span>}
    </div>
  );
}
/** unsaved words stay on this device until they are saved as a note */
const quickKey = (demo: boolean, id: string) => `mystudy/home.quick${demo ? '.demo' : ''}.${id}`;
const stored = (key: string) => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
function Quick({ w }: { w: Widget }) {
  const { update, demo } = useStore();
  const { preview } = useContext(HomeCtx);
  const nav = useNav();
  const key = quickKey(demo, w.id);
  const [text, setText] = useState(() => stored(key));
  const write = useCallback((v: string) => {
    setText(v);
    try {
      if (v) localStorage.setItem(key, v);
      else localStorage.removeItem(key);
    } catch {
      /* kept while the page is open */
    }
  }, [key]);
  const save = () => {
    const content = text.trim();
    if (!content) return;
    const id = createNote(update, { space: 'pages', title: titleFrom(content), content });
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, autoTitle: true } : i)) }));
    write('');
    toast('Saved in Notes', { label: 'Open', run: () => nav.openPage(id) });
  };
  return (
    <>
      <Head title="Quick note">
        <button className={`btn small primary ${text.trim() ? '' : 'hw-hid'}`} onClick={save} tabIndex={text.trim() ? 0 : -1} title="Save as a note (⌘↵)">Save</button>
      </Head>
      <textarea className="hw-text" aria-label="Quick note" placeholder="Write something down" value={text} tabIndex={preview ? -1 : undefined} onChange={(e) => write(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.preventDefault(), save())} />
    </>
  );
}
function Habits() {
  const { cal } = useContext(HomeCtx);
  return (
    <>
      <Head title="Habits" />
      {cal?.connected ? (
        <Fit rows={cal.habits.map((x) => ({ key: x.id, mark: <span className={`hw-tick ${x.done ? 'on' : ''}`}>{x.done && <Icon name="check" size={13} stroke={3} />}</span>, title: x.name, tip: x.done ? 'Done today' : 'Open today' }))} none="No habits for today." />
      ) : (
        <NoCalendar />
      )}
    </>
  );
}
function Ask() {
  return (
    <button className="hw-ask" onClick={() => openLibraryAsk()}>
      <Icon name="comment" size={17} /> <span>Ask your library</span>
    </button>
  );
}
function Make() {
  const ctx = useActionCtx();
  const run = (id: string) => () => {
    const a = ACTIONS.find((x) => x.id === id);
    if (a && (!a.when || a.when(ctx))) a.run(ctx);
  };
  const all: [string, string, () => void][] = [['page', 'Note', run('new-page')], ['notebook', 'Notebook', run('new-notebook')], ['cards', 'Card set', run('new-set')], ['upload', 'Import', () => openImport()]];
  return (
    <div className="hw-make">
      {all.map(([icon, name, go]) => (
        <button key={name} onClick={go}>
          <Icon name={icon} size={18} /> <span>{name}</span>
        </button>
      ))}
    </div>
  );
}
function Words({ w }: { w: Widget }) {
  const [ref, { h }] = useBox<HTMLDivElement>();
  return (
    <div className="hw-words" ref={ref}>
      <h2 style={{ fontSize: Math.max(20, Math.min(46, h * 0.55)) }}>{w.opt || greeting()}</h2>
    </div>
  );
}

const DRAW: Record<WidgetType, (p: { w: Widget }) => ReactNode> = {
  pages: Pages, cards: Cards, number: BigNumber, notes: Notes, next: Next, day: Day, line: Line, term: () => <Courses />, plan: Plan,
  due: DueWidget, exams: Exams, one: OneDoc, folder: FolderFiles, streak: Streak, know: Know, focus: Focus, card: OneCard, quiz: QuizToday, quick: Quick, habits: Habits, ask: Ask, make: Make, words: Words,
};
function DueWidget({ w }: { w: Widget }) {
  const { now } = useContext(HomeCtx);
  const [ref, { h }] = useBox<HTMLDivElement>();
  // the heading and the space around it, 58 = a row
  return <div className="hw-fit hw-due" ref={ref}><DueList now={now} max={Math.max(1, Math.floor((h - (w.look === 'plain' ? 64 : 40)) / 58))} /></div>;
}
export function WidgetBody({ w }: { w: Widget }) {
  const Body = DRAW[w.t];
  return <Body w={w} />;
}
