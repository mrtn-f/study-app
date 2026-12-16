/*
 * The three start pages (Settings → Design):
 *   A  Dusk      MyCalendar style: greeting, Continue, Today in MyCalendar, Library, Flashcards, Start something new
 *   B  Glass     sidebar with folders, a "Start something" drop zone, Continue; Today + Flashcards on the right
 *   C  Launcher  one question, a search / create field, side tiles, Pick up where you left off + Up next (drifting blob)
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { useNav } from '../nav';
import { continueList, greeting, longDate, partOfDay, queueFor, reviewMinutes, todoList, type ContinueEntry, type TodoEntry } from '../lib/derived';
import { calendarLine, fmtTime, useCalendarToday } from '../lib/useCalendar';
import { createFolder, createNote, importLibraryFiles, isCardFile } from '../lib/actions';
import { DECK_COLORS } from '../lib/palette';
import { Icon, itemIcon } from '../components/Icon';
import { pendingImport } from '../components/Workshop';
import { pendingSession } from './Practise';

function useStart() {
  const { data, update } = useStore();
  const nav = useNav();
  const cal = useCalendarToday();
  const due = queueFor(data, '').length;
  const cont = continueList(data, 3);
  const todo = todoList(data, 3);
  const fileInput = useRef<HTMLInputElement>(null);
  const [accept, setAccept] = useState('');

  const openEntry = (c: ContinueEntry) => (c.itemId ? nav.openItem(c.itemId) : c.deckId && nav.openTab('quiz', c.deckId));
  const openTodo = (t: TodoEntry) => {
    if (t.itemId) return nav.openItem(t.itemId);
    if (t.deckId) {
      pendingSession.v = { kind: 'review', deckId: t.deckId };
      nav.go('flashcards');
    }
  };
  const doneTodo = (t: TodoEntry) => {
    if (t.itemId) update((d) => ({ ...d, items: d.items.map((i) => (i.id === t.itemId ? { ...i, reviewDue: undefined } : i)) }));
    else openTodo(t);
  };
  const newPage = (title?: string) => nav.openItem(createNote(update, { title }));
  const pick = (acc: string) => {
    setAccept(acc);
    requestAnimationFrame(() => fileInput.current?.click());
  };
  const importFiles = async (files: File[]) => {
    const cards = files.filter((f) => isCardFile(f.name));
    const lib = files.filter((f) => !isCardFile(f.name));
    if (lib.length) {
      const ids = await importLibraryFiles(update, lib, null);
      if (ids[0]) nav.openItem(ids[0]);
    }
    if (cards.length) {
      pendingImport.files = cards;
      nav.openWorkshop({ panel: 'import' });
    }
  };
  const input = (
    <input
      ref={fileInput}
      type="file"
      multiple
      hidden
      accept={accept || '.pdf,.md,.markdown,.txt,.png,.jpg,.jpeg,.gif,.webp,.csv,.tsv,.apkg,.colpkg'}
      onChange={(e) => {
        void importFiles(Array.from(e.target.files ?? []));
        e.target.value = '';
      }}
    />
  );
  const startReview = () => {
    pendingSession.v = { kind: 'review', deckId: '' };
    nav.go('flashcards');
  };
  const folderCount = (id: string) => data.items.filter((i) => i.folderId === id).length + data.decks.filter((k) => k.folderId === id).length;
  return { data, update, nav, cal, due, startReview, cont, todo, openEntry, openTodo, doneTodo, newPage, pick, importFiles, input, folderCount };
}

const pct = (p?: number) => `${Math.round((p ?? 0) * 100)}%`;

function TodayEvents({ cal, max = 3, empty }: { cal: ReturnType<typeof useCalendarToday>; max?: number; empty: ReactNode }) {
  if (!cal) return <p className="muted">Loading…</p>;
  if (!cal.connected) return <>{empty}</>;
  const now = Date.now();
  const list = cal.events.filter((e) => e.allDay || new Date(e.end).getTime() > now).slice(0, max);
  if (!list.length) return <p className="muted">Nothing else planned today.</p>;
  return (
    <div className="today-events">
      {list.map((e) => (
        <div key={e.id} className={`te ${e.uni ? 'uni' : ''}`}>
          <span className="te-time">{e.allDay ? 'All day' : fmtTime(e.start)}</span>
          <span className="te-title">
            {e.title}
            {e.location && <span className="muted"> · {e.location}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ================================================================== A · Dusk */

export function StartA() {
  const s = useStart();
  const { data, nav } = s;
  return (
    <div className="start start-a">
      {s.input}
      <header className="sa-head">
        <div>
          <p className="sa-date">{longDate()}</p>
          <h1>{greeting()}</h1>
        </div>
        <button className="pill ghost" onClick={() => s.pick('')}>
          Import files
        </button>
        <button className="pill glow" onClick={() => s.newPage()}>
          + New page
        </button>
      </header>

      <div className="sa-grid">
        <section className="card sa-continue">
          <div>
            <h2 className="h2">Continue where you left off</h2>
            <p className="sub">Opens at the exact page and spot you stopped</p>
          </div>
          <div className="sa-acts">
            {s.cont.length ? (
              s.cont.map((c) => (
                <button key={c.key} className="act col" onClick={() => s.openEntry(c)}>
                  <span className="act-kicker" style={{ color: c.kind === 'quiz' ? '#a9e3cf' : c.itemId && data.items.find((i) => i.id === c.itemId)?.kind === 'pdf' ? '#ffd2a6' : '#c9c0ff' }}>
                    {c.detail.toUpperCase()}
                  </span>
                  <b>{c.title}</b>
                  {c.progress !== undefined && (
                    <span className="bar">
                      <span style={{ width: pct(c.progress) }} />
                    </span>
                  )}
                </button>
              ))
            ) : (
              <p className="sub">Things you open show up here.</p>
            )}
          </div>
        </section>

        <section className="card sa-today">
          <div className="row-between">
            <div>
              <h2 className="h2">Today in MyCalendar</h2>
              <p className="sub">{s.cal?.connected ? 'Your plan for today' : 'Not connected'}</p>
            </div>
            <Icon name="calendar" size={20} />
          </div>
          <TodayEvents cal={s.cal} empty={<p className="sub">MyCalendar wasn’t found on this Mac.</p>} />
        </section>

        <section className="card sa-library">
          <div className="row-between">
            <div>
              <h2 className="h2">Library</h2>
              <p className="sub">
                {data.items.length} file{data.items.length === 1 ? '' : 's'} in {data.folders.length} folder{data.folders.length === 1 ? '' : 's'}
              </p>
            </div>
            <button className="link" onClick={() => nav.go('library')}>
              Open →
            </button>
          </div>
          <div className="sa-folders">
            {data.folders.slice(0, 6).map((f) => (
              <button key={f.id} className="act" onClick={() => nav.go('library')}>
                <span className="ico" style={{ color: f.color }}>
                  <Icon name="folder" size={18} />
                </span>
                <span>
                  <b>{f.name}</b>
                  <span className="sub">{s.folderCount(f.id)} items</span>
                </span>
              </button>
            ))}
            {!data.folders.length && <p className="sub">Folders you make show up here.</p>}
          </div>
        </section>

        <section className="card sa-cards">
          <div className="row-between">
            <div>
              <h2 className="h2">Flashcards</h2>
              <p className="sub">{s.due ? `${s.due} due · about ${reviewMinutes(s.due)} min` : 'All caught up'}</p>
            </div>
            <span className="big-num">{s.due}</span>
          </div>
          <button className="pill glow wide" disabled={!s.due} onClick={s.startReview}>
            Start review
          </button>
          <button className="link" onClick={() => nav.openWorkshop({ panel: 'sets' })}>
            Flashcard Workshop →
          </button>
        </section>
      </div>

      <section className="sa-new">
        <p className="eyebrow">START SOMETHING NEW</p>
        <div className="sa-new-row">
          {(
            [
              ['page', 'Blank page', 'Notes with math, code and links', () => s.newPage()],
              ['pdf', 'Read a PDF', 'Import it, read and write on it', () => s.pick('.pdf')],
              ['cards', 'Flashcard deck', 'Write, import or tailor a set', () => nav.openWorkshop({ panel: 'new' })],
              ['quiz', 'Quiz', 'Test yourself on a set', () => nav.go('quizzes')],
            ] as const
          ).map(([icon, title, sub, fn]) => (
            <button key={title} className="act" onClick={fn}>
              <span className="ico">
                <Icon name={icon} size={20} />
              </span>
              <span>
                <b>{title}</b>
                <span className="sub">{sub}</span>
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ================================================================== B · Glass */

export function StartB() {
  const s = useStart();
  const { data, nav } = s;
  const [over, setOver] = useState(false);
  return (
    <div className="start start-b">
      {s.input}
      <aside className="glass sb-side">
        <div className="sb-logo">
          <span className="logo-tile">
            <Icon name="book" size={18} stroke={2.2} />
          </span>
          <b>MyStudy</b>
        </div>
        <button className="tr on">Start</button>
        <button className="tr" onClick={() => nav.setLibFilter('note')}>
          Pages
        </button>
        <button className="tr between" onClick={() => nav.go('flashcards')}>
          Flashcards {s.due > 0 && <span className="badge">{s.due}</span>}
        </button>
        <button className="tr" onClick={() => nav.go('quizzes')}>
          Quizzes
        </button>
        <button className="tr" onClick={() => nav.openWorkshop({ panel: 'sets' })}>
          Flashcard Workshop
        </button>
        <div className="sb-k">
          <p className="k">LIBRARY</p>
          <button
            aria-label="New folder"
            onClick={() => {
              createFolder(s.update, 'New folder', null, DECK_COLORS[data.folders.length % DECK_COLORS.length]);
              nav.go('library');
            }}
          >
            +
          </button>
        </div>
        <div className="sb-tree">
          {data.folders
            .filter((f) => !f.parentId)
            .map((f) => (
              <div key={f.id}>
                <button className="tr" onClick={() => nav.go('library')}>
                  <span style={{ color: f.color, display: 'flex' }}>
                    <Icon name="folder" size={15} stroke={2} />
                  </span>
                  {f.name}
                  <span className="cnt">{s.folderCount(f.id)}</span>
                </button>
                {data.items
                  .filter((i) => i.folderId === f.id)
                  .slice(0, 3)
                  .map((i) => (
                    <button key={i.id} className="tr sub" onClick={() => nav.openItem(i.id)}>
                      {i.title}
                    </button>
                  ))}
              </div>
            ))}
          {data.items.some((i) => !i.folderId) && (
            <button className="tr dim" onClick={() => nav.go('library')}>
              <Icon name="folder" size={15} /> Unsorted <span className="cnt">{data.items.filter((i) => !i.folderId).length}</span>
            </button>
          )}
        </div>
        <div className="flex1" />
        <button className="tr dim" onClick={() => nav.go('settings')}>
          Settings
        </button>
      </aside>

      <section className="sb-center">
        <div>
          <p className="sb-date">{longDate()}</p>
          <h1>{greeting()}</h1>
        </div>
        <div
          className={`sb-drop ${over ? 'over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void s.importFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <div className="sb-drop-head">
            <span className="plus-tile">+</span>
            <div>
              <b>Start something</b>
              <p>Create a page, or drop a PDF, slides, photos or a card file anywhere here to file them.</p>
            </div>
          </div>
          <div className="pills">
            <button className="pill on" onClick={() => s.newPage()}>
              Blank page
            </button>
            <button className="pill" onClick={() => s.pick('.pdf')}>
              Import a PDF
            </button>
            <button className="pill" onClick={() => nav.openWorkshop({ panel: 'new' })}>
              New flashcard deck
            </button>
            <button className="pill" onClick={() => nav.openWorkshop({ panel: 'tailor' })}>
              Cards from a file
            </button>
            <button
              className="pill"
              onClick={() => {
                createFolder(s.update, 'New folder', null, DECK_COLORS[data.folders.length % DECK_COLORS.length]);
                nav.go('library');
              }}
            >
              New folder
            </button>
          </div>
        </div>

        <div className="sb-list">
          <div className="row-between">
            <b>Continue where you left off</b>
            <button className="link" onClick={() => nav.go('library')}>
              Library
            </button>
          </div>
          {s.cont.map((c) => (
            <button key={c.key} className="row" onClick={() => s.openEntry(c)}>
              <span className="row-ico" style={{ color: c.color }}>
                <Icon name={c.kind === 'quiz' ? 'quiz' : itemIcon(data.items.find((i) => i.id === c.itemId)?.kind ?? 'file')} size={17} />
              </span>
              <span className="row-text">
                <b>{c.title}</b>
                <span className="muted">{c.detail}</span>
              </span>
              {c.progress !== undefined && (
                <span className="bar small">
                  <span style={{ width: pct(c.progress) }} />
                </span>
              )}
            </button>
          ))}
          {!s.cont.length && <p className="muted">Things you open show up here.</p>}
          {s.todo.length > 0 && (
            <>
              <div className="row-between top-gap">
                <b>Up next</b>
              </div>
              {s.todo.map((t) => (
                <div key={t.key} className="row">
                  <button className="tick" aria-label="Done" onClick={() => s.doneTodo(t)} />
                  <button className="row-text plain" onClick={() => s.openTodo(t)}>
                    <b>{t.title}</b>
                    <span className="muted">{t.detail}</span>
                  </button>
                  <span className={`when ${t.urgent ? 'urgent' : ''}`}>{t.when}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      <section className="sb-right">
        <div className="glass sb-card">
          <div className="row-between">
            <b>Today in MyCalendar</b>
            <Icon name="calendar" size={17} />
          </div>
          <TodayEvents cal={s.cal} max={4} empty={<p className="muted">MyCalendar isn’t connected.</p>} />
        </div>
        <div className="glass sb-card">
          <div className="row-between">
            <b>Flashcards</b>
            <span className="badge">{s.due} due</span>
          </div>
          <p className="muted">{s.due ? `About ${reviewMinutes(s.due)} minute${reviewMinutes(s.due) === 1 ? '' : 's'}.` : 'Nothing due — nice.'}</p>
          <button className="pill on wide" disabled={!s.due} onClick={s.startReview}>
            Start review
          </button>
          <button className="link" onClick={() => nav.openWorkshop({ panel: 'sets' })}>
            Flashcard Workshop →
          </button>
        </div>
      </section>
    </div>
  );
}

/* ================================================================== C · Launcher */

export function StartC() {
  const s = useStart();
  const { data, nav } = s;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return data.items.filter((i) => i.title.toLowerCase().includes(t)).slice(0, 6);
  }, [q, data.items]);
  const submit = () => {
    if (hits[sel]) nav.openItem(hits[sel].id);
    else s.newPage(q.trim() || undefined);
  };
  const tile = (icon: string, title: string, sub: string, onClick: () => void, badge?: ReactNode) => (
    <button className="sc-tile" onClick={onClick}>
      <Icon name={icon} size={20} stroke={1.6} />
      <span className="sc-tile-text">
        <b>
          {title}
          {badge ?? <span className="arrow">→</span>}
        </b>
        <span>{sub}</span>
      </span>
    </button>
  );
  return (
    <div className="start start-c">
      {s.input}
      <div className="sc-blob" aria-hidden="true" />
      <section className="sc-center">
        <p className="sc-when">{partOfDay()}</p>
        <h1>
          What are you
          <br />
          learning today?
        </h1>
        <div className="sc-search-wrap">
          <label className="sc-search">
            <Icon name="search" size={18} stroke={2} />
            <input
              placeholder="Search your library, or name a new page"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setSel(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
                if (e.key === 'ArrowDown') setSel((n) => Math.min(hits.length, n + 1));
                if (e.key === 'ArrowUp') setSel((n) => Math.max(0, n - 1));
                if (e.key === 'Escape') setQ('');
              }}
            />
            <button onClick={() => s.newPage(q.trim() || undefined)}>Create page</button>
          </label>
          {q.trim() && (
            <div className="sc-results">
              {hits.map((i, n) => (
                <button key={i.id} className={n === sel ? 'on' : ''} onMouseEnter={() => setSel(n)} onClick={() => nav.openItem(i.id)}>
                  <Icon name={itemIcon(i.kind)} size={15} /> {i.title}
                </button>
              ))}
              <button className={sel === hits.length ? 'on' : ''} onMouseEnter={() => setSel(hits.length)} onClick={() => s.newPage(q.trim())}>
                <Icon name="plus" size={15} /> Create page “{q.trim()}”
              </button>
            </div>
          )}
        </div>
        <p className="sc-links">
          or <button onClick={() => s.pick('.pdf')}>import a PDF</button>·<button onClick={() => nav.openWorkshop({ panel: 'new' })}>start a flashcard deck</button>·
          <button onClick={() => nav.openWorkshop({ panel: 'tailor' })}>make cards from a file</button>
        </p>
      </section>

      <nav className="sc-side left" aria-label="Your files">
        {tile('folder', 'Library', `All your files and pages, in folders. ${data.items.length} files.`, () => nav.go('library'))}
        {tile('page', 'Pages', 'Write notes with math, code, images and links.', () => nav.setLibFilter('note'))}
      </nav>
      <nav className="sc-side right" aria-label="Practise and plan">
        {tile(
          'cards',
          'Flashcards',
          s.due ? `About ${reviewMinutes(s.due)} minute${reviewMinutes(s.due) === 1 ? '' : 's'}. Review now to keep your streak.` : 'All caught up. Make a new set in the Workshop.',
          () => nav.go('flashcards'),
          s.due ? <span className="due">{s.due} due</span> : undefined,
        )}
        {tile('quiz', 'Quizzes', 'Test yourself on any card set.', () => nav.go('quizzes'))}
        {tile('calendar', 'Today', s.cal?.connected ? `From MyCalendar: ${calendarLine(s.cal)}` : 'Connect MyCalendar to see your day here.', () => nav.go('settings'))}
      </nav>

      <section className="sc-bottom">
        <div>
          <div className="sc-sec-head">
            <p>PICK UP WHERE YOU LEFT OFF</p>
            <button onClick={() => nav.go('library')}>All files</button>
          </div>
          {s.cont.map((c) => (
            <button key={c.key} className="sc-row" onClick={() => s.openEntry(c)}>
              <span className="dot" style={{ background: c.color }} />
              <span className="sc-row-text">
                <b>{c.title}</b>
                <span>{c.detail}</span>
              </span>
              <span className="sc-progress">
                <span style={{ width: pct(c.progress ?? 0) }} />
              </span>
            </button>
          ))}
          {!s.cont.length && <p className="sc-empty">Things you open show up here.</p>}
        </div>
        <div>
          <div className="sc-sec-head">
            <p>UP NEXT</p>
            <button onClick={() => nav.go('flashcards')}>All to-dos</button>
          </div>
          {s.todo.map((t) => (
            <div key={t.key} className="sc-row">
              <button className="sc-tick" aria-label="Mark done" onClick={() => s.doneTodo(t)} />
              <button className="sc-row-text plain" onClick={() => s.openTodo(t)}>
                <b>{t.title}</b>
                <span>{t.detail}</span>
              </button>
              <span className={`sc-when ${t.urgent ? 'urgent' : ''}`}>{t.when}</span>
            </div>
          ))}
          {!s.todo.length && <p className="sc-empty">Nothing waiting. Mark a page “for review” and it shows here.</p>}
        </div>
      </section>
    </div>
  );
}

