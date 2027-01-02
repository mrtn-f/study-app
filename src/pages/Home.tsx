/*
 * Home, in four layouts that work in every design (lib/home.ts, picked in Settings → Design → Home):
 *   panels    A: the last pages as large previews, below them cards due, pinned (else recent) notes and what is up next
 *   number    B: the number of cards due, printed large, beside today's appointments; the last pages as cards
 *   timeline  C: today as a line across the page, the last pages, then cards due and up next as plain lists
 *   projects  D: every study project's lectures in one line, today's plan, what is due (components/Term.tsx)
 * Or an own start screen made of widgets (components/HomeGrid.tsx), which then stands in their place.
 * Files dropped anywhere are imported. With nothing in the app yet it shows the ways to begin. <HomePreview> is the same
 * page, scaled down and inert, for Settings. Layout: styles/home.css.
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { openProjectWizard } from '../lib/projectBus';
import { useStore } from '../store';
import { useNav } from '../nav';
import { useActionCtx } from '../components/Search';
import { MainButton } from '../components/Liquid';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { openImport } from '../components/ImportDialog';
import { BackupLine } from '../components/Backup';
import { Icon } from '../components/Icon';
import { ACTIONS, importAny } from '../lib/commands';
import { homeNotes, homeStyle, type HomeStyle } from '../lib/home';
import { fmtTime, useCalendarToday } from '../lib/useCalendar';
import { greeting, reviewMinutes } from '../lib/derived';
import { timeAgo } from '../lib/actions';
import { NewProjectButton, Term } from '../components/Term';
import { ExamLines } from './Exam';
import { activeProfile, type Profile } from '../lib/homeGrid';
import { PageStrip, plural, rowIcon, Rows, useHomeLists } from '../components/HomeParts';
import { DayLine } from '../components/HomeWidgets';
import { CustomizeButton, HomeGrid, HomeTray, useHomeEdit } from '../components/HomeGrid';
import '../styles/home.css';

const PAGES = 8;
const ROWS = 3;
export function HomePage() {
  const { data } = useStore();
  return <Home style={homeStyle(data.settings, data.projects)} own={activeProfile(data.settings.ui)} />;
}

function Home({ style, own, preview }: { style: HomeStyle; own?: Profile; preview?: boolean }) {
  const { data } = useStore();
  const edit = useHomeEdit(style, preview);
  const profile = (!preview && edit.editing?.profile) || own;
  const nav = useNav();
  const ctx = useActionCtx();
  const cal = useCalendarToday();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // the day moves on while the page is open
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const { due, pages, sets, next: allNext, review } = useHomeLists(now);
  const shown = pages.slice(0, PAGES);
  const setRows = sets.slice(0, ROWS);
  const moreSets = sets.length - setRows.length;
  const next = allNext.slice(0, ROWS);
  const icon = rowIcon;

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
    <section aria-label="Up next" data-part="next">
      <header>
        <h2>Up next</h2>
      </header>
      <Rows rows={next} />
      {!next.length && <p className="hm-none">Nothing waiting.</p>}
    </section>
  );
  const notes = homeNotes(data, ROWS);

  const strip = shown.length > 0 && <PageStrip pages={shown} cards={style === 'number'} />;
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
      {strip ? <div className="hm-cont" data-part="pages"><h2 className="hm-k">Continue</h2>{strip}</div> : begin}
      <div className="hm-trio">
        <section aria-label="Cards due" data-part="cards">
          {cardsHead}
          <Rows rows={setRows} />
          {caught}
        </section>
        <section data-part="notes" aria-label={notes.pinned ? 'Pinned notes' : 'Recent notes'}>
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
          <section className="hm-big" data-part="number" aria-label="Cards due">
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
            <section className="hm-day" data-part="day" aria-label="Today in MyCalendar">
              <h2>Today</h2>
              <Rows rows={coming.map((e) => ({ key: e.id, mark: <span className="hm-time">{e.allDay ? 'All day' : fmtTime(e.start)}</span>, title: e.title, meta: e.location }))} />
              {!coming.length && <p className="hm-none">Nothing else planned today.</p>}
            </section>
          ) : (
            cal && <div className="hm-day hm-next">{nextList}</div>
          )}
        </div>
        {strip ? <div className="hm-cont" data-part="pages"><h2 className="hm-k">Continue</h2>{strip}</div> : begin}
      </>
    );
  };

  const timeline = () => {
    return (
      <>
        {cal?.connected && <DayLine now={now} cal={cal} preview={preview} />}
        {strip || begin}
        <div className="hm-lists">
          <section aria-label="Cards due" data-part="cards">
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
      className={`start hm ${profile ? 'hm-own' : `hm-${style}`} ${edit.editing ? 'hm-edit' : ''}`}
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
            {!preview && <CustomizeButton edit={edit} own={own} />}
            {style === 'projects' && !own && <NewProjectButton />}
            {(style !== 'projects' || own) && <button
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
          </div>
        </header>
        {!preview && <BackupLine />}
        {!preview && !profile && (
          <div className="hm-exams" data-part="exams">
            <ExamLines own={style === 'projects'} />
          </div>
        )}
        {profile ? <HomeGrid profile={profile} now={now} cal={cal} preview={preview} edit={edit} /> : style === 'projects' ? <Term now={now} preview={preview} /> : style === 'number' ? number() : style === 'timeline' ? timeline() : panels()}
      </div>
      {edit.editing && !preview && <HomeTray edit={edit} style={style} now={now} cal={cal} />}
      {menu && <ContextMenu {...menu} items={newItems} onClose={() => setMenu(null)} />}
    </div>
  );
}

const PREVIEW_W = 1280;
/** the real page with your own things on it, small and not clickable */
export function HomePreview({ style, profile }: { style: HomeStyle; profile?: Profile }) {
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
          <Home style={style} own={profile} preview />
        </span>
      )}
    </span>
  );
}
