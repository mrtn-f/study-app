/*
 * Settings, in categories (lib/settingsIndex.ts: menu + search): the design (layout: A Rail · B Bold · C
 * Ribbed Glass), the Home page (lib/home.ts) and the colour theme (lib/themes.ts), notes / comments / notebooks, a pointer to the flashcard review options (Flashcards page), shortcuts, the way to
 * Claude (Claude Code login or an API key, kept on this Mac only) and the connector, sync, the link to MyCalendar (components/CalendarSetup.tsx), backups.
 */
import { HIDDEN_KEY, HIDDEN_LOOKS, hiddenLook } from '../lib/comments';
import { LINKS_KEY, linksSplit } from '../lib/docLinks';
import { LEFT_OFF_KEY, leftOffShown } from '../lib/leftOff';
import { LogoSettings } from '../components/AppLogo';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PaperPicker, usePapers } from '../components/PaperPicker';
import { useInkPrefs } from '../components/notebook/inkPrefs';
import { Toggle } from '../components/notebook/InkToolbar';
import { paperLabel } from '../lib/notebook';
import type { Design } from '../types';
import { HOMES, homeStyle, withHome } from '../lib/home';
import { activeProfile, MAX_PROFILES, pickProfile, profilesOf, showFixed } from '../lib/homeGrid';
import { homeBus } from '../lib/homeBus';
import { HomePreview } from './Home';
import { SOFT, THEMES, softOn, swatch, themeOf, withDesign, type ThemeDef } from '../lib/themes';
import { AUTOCORRECT_KEY, autocorrectOn } from '../lib/autocorrect';
import { TOOLBOX_MODE } from '../lib/toolbox';
import { useStore } from '../store';
import { api, type ClaudeStatus } from '../lib/api';
import { FOCUS_SOUND } from '../components/FocusTimer';
import { useNav } from '../nav';
import { useUi } from '../store';
import { connectionCode, connectWithCode, downloadAllFiles, saveSync, syncNow, syncStatus, type SyncStatus } from '../lib/syncClient';
import { RECENT_DAYS, type StorageMode } from '../lib/storageModes';
import { NATIVE } from '../native/platform';
import { useTablet } from '../native/TabletShell';
import { DOCK_KEY, dockOf, DOCKS, SIDE_KEY } from '../lib/menuBar';
import { REMINDER } from '../lib/widget';
import { openBackupDialog, openRestoreDialog } from '../components/Backup';
import { timeAgo } from '../lib/actions';
import { BIN_DAYS } from '../lib/bin';
import { AUDIO_RESTORE_TEXT, AudioModePick, AudioRestoreButton, audioModeText, openStudyOptions } from '../components/StudyOptions';
import { audioMode } from '../lib/sounds';
import { ACTIONS } from '../lib/commands';
import { MOD } from '../components/Search';
import { MAX_FAVORITES, NAV_KEYS, NOTE_FAV, favKeyLabel, isNoteFav, navKeyLabel, noteOfFav, parseFavorites } from '../lib/shortcuts';
import type { Item } from '../types';
import { DEMO } from '../demo';
import { hasExamples, removeExamples } from '../lib/seed';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { FanSettings } from '../components/notes/CollectionFan';
import { NotesPrefsRows } from '../components/notes/NotesPrefs';
import { autoCollapse, BAR_FILES, BAR_OPEN, BAR_PLACE, BAR_SLIM, BOLD_ACCENTS, BOLD_COLLAPSE, BOLD_METAL } from '../lib/bold';
import { BarPreview } from '../components/BarPreview';
import { SETTINGS_CATS, SETTINGS_SECTIONS, catLabel, catOf, onSettingsTarget, searchSettings, sectionOf, takeSettingsTarget, type SettingsCat } from '../lib/settingsIndex';
import { CalendarSettings } from '../components/CalendarSetup';
import { AUTO_EXCERPT, DOCK_OFF, PINCH_FOLD, THREADS } from '../lib/pdfBus';

const DESIGNS: { id: Design; name: string; letter: string; desc: string }[] = [
  { id: 'dusk', letter: 'A', name: 'Rail', desc: 'A rail on the left and a rounded stage.' },
  { id: 'bold', letter: 'B', name: 'Bold', desc: 'Edge to edge with fat type. One sidebar for the menu and your files that can collapse by itself. Colour accents and moving metal if you like.' },
  { id: 'ribbed', letter: 'C', name: 'Ribbed Glass', desc: 'One sidebar for pages, files, notes and card sets that you can hide, and small touches of moving light. Comes with its black theme.' },
];

type Info = { dataDir: string; mcp: string; node: string; mcpBuilt: boolean } | null;

/**
 * The page: a menu of categories on the left (lib/settingsIndex.ts) with a search bar on top, and the chosen category's
 * sections on the right. While searching, the right side shows every section with a match (the matching rows marked),
 * grouped by category; ↵ jumps to the first match. ⌘K actions open a section with `requestSettings`.
 */
export function SettingsPage() {
  const { ui, setUi } = useUi();
  const [info, setInfo] = useState<Info>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const saved = ui['settings.cat'] as SettingsCat | undefined;
  const cat: SettingsCat = SETTINGS_CATS.some((c) => c.id === saved) ? saved! : 'look';
  useEffect(() => {
    api<Info>('/api/info').then(setInfo).catch(() => setInfo(null));
  }, []);

  const shown = (sectionId: string) => !(DEMO && sectionId === 'demo');
  const hits = useMemo(() => searchSettings(q).filter((h) => shown(h.section.id)), [q]);
  const hitSections = useMemo(() => new Set(hits.map((h) => h.section.id)), [hits]);
  const hitIds = useMemo(() => new Set(hits.map((h) => h.entry.id)), [hits]);
  const searching = q.trim().length > 0;

  /** show one section / setting: its category, scrolled to it, a short flash */
  const [target, setTarget] = useState<string | null>(null);
  const goTo = (id: string) => {
    if (id === 'search') {
      window.setTimeout(() => searchRef.current?.focus(), 30);
      return;
    }
    const c = catOf(id);
    if (!c) return;
    setQ('');
    if (c !== cat) setUi('settings.cat', c);
    setTarget(id);
  };
  const takeTarget = () => {
    const t = takeSettingsTarget();
    if (t) goTo(t);
  };
  useEffect(takeTarget, []); // asked for before the page was open
  useEffect(() => onSettingsTarget(takeTarget));
  useEffect(() => {
    if (!target || searching) return;
    const c = catOf(target);
    if (c && c !== cat) {
      setUi('settings.cat', c);
      return;
    }
    if (target.startsWith('cat:')) {
      bodyRef.current?.scrollTo({ top: 0 });
      setTarget(null);
      return;
    }
    const t = window.setTimeout(() => {
      const root = bodyRef.current;
      const sec = sectionOf(target);
      const el = root?.querySelector<HTMLElement>(`[data-sid="${target}"]`) ?? (sec ? root?.querySelector<HTMLElement>(`[data-sid="${sec.id}"]`) : null);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: el.matches('.set-group') ? 'start' : 'center' });
        el.classList.remove('set-flash');
        void el.offsetWidth;
        el.classList.add('set-flash');
        window.setTimeout(() => el.classList.remove('set-flash'), 1600);
      }
      setTarget(null);
    }, 60);
    return () => window.clearTimeout(t);
  }, [target, cat, searching]);

  // mark the matching rows while searching (rows carry data-sid = their entry id)
  useEffect(() => {
    bodyRef.current?.querySelectorAll<HTMLElement>('[data-sid]').forEach((el) => el.classList.toggle('set-hit', searching && hitIds.has(el.dataset.sid!)));
  });

  // ⌘F / "/" focuses the search while on this page
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]');
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pickCat = (c: SettingsCat) => {
    setQ('');
    setUi('settings.cat', c);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  const section = (id: string): ReactNode => {
    switch (id) {
      case 'design': return <DesignSettings />;
      case 'theme': return <ThemeSettings />;
      case 'app-logo': return <LogoSettings />;
      case 'notes': return <NoteSettings />;
      case 'comments': return <CommentSettings />;
      case 'pdfs': return <PdfSettings />;
      case 'notebooks': return <NotebookSettings />;
      case 'flashcards': return <FlashcardSettings />;
      case 'focus': return <FocusSettings />;
      case 'shortcuts': return <ShortcutSettings />;
      case 'claude': return <ClaudeSettings />;
      case 'connector': return <ConnectorSettings info={info} />;
      case 'sync': return <SyncSettings />;
      case 'mycalendar': return <CalendarSettings />;
      case 'backups': return <BackupSettings />;
      case 'demo': return <DemoSettings />;
      case 'data': return <DataSettings info={info} />;
      default: return null;
    }
  };
  const catDef = SETTINGS_CATS.find((c) => c.id === cat)!;
  const catSections = SETTINGS_SECTIONS.filter((s) => s.cat === cat);
  const solo = catSections.length === 1 && catSections[0].label === catDef.label;
  // the chosen category stays in view in the narrow (chip row) layout
  const navRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('.set-cat.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cat]);
  const count = (c: SettingsCat) => hits.filter((h) => h.section.cat === c).length;

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
        </div>
      </header>
      <div className="settings-wrap">
        <nav className="set-nav" aria-label="Settings sections">
          <label className="set-search">
            <Icon name="search" size={15} />
            <input
              ref={searchRef}
              value={q}
              placeholder="Search settings"
              aria-label="Search settings"
              onChange={(e) => (setQ(e.target.value), setSel(0))}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (q) e.stopPropagation();
                  setQ('');
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSel((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
                } else if (e.key === 'Enter' && hits[sel]) {
                  goTo(hits[sel].entry.id);
                  e.currentTarget.blur();
                }
              }}
            />
            {q && (
              <button className="set-search-x" onClick={() => (setQ(''), searchRef.current?.focus())} aria-label="Clear the search">
                <Icon name="x" size={13} />
              </button>
            )}
          </label>
          {searching && (
            <div className="set-results" role="listbox" aria-label="Matching settings">
              {hits.slice(0, 8).map((h, k) => (
                <button key={h.entry.id} role="option" aria-selected={k === sel} className={k === sel ? 'on' : ''} onMouseMove={() => setSel(k)} onClick={() => goTo(h.entry.id)}>
                  <b>{h.entry.label}</b>
                  <small className="muted">
                    {catLabel(h.section.cat)} › {h.section.label}
                  </small>
                </button>
              ))}
              {!hits.length && <p className="muted">No setting matches “{q.trim()}”.</p>}
            </div>
          )}
          <div className="set-cats" ref={navRef}>
            {SETTINGS_CATS.map((c) => {
              const n = searching ? count(c.id) : 0;
              return (
                <button
                  key={c.id}
                  className={`set-cat ${!searching && cat === c.id ? 'on' : ''} ${searching && !n ? 'dim' : ''}`}
                  aria-current={!searching && cat === c.id ? 'page' : undefined}
                  onClick={() => pickCat(c.id)}
                  title={c.blurb}
                >
                  <Icon name={c.icon} size={16} />
                  <span>{c.label}</span>
                  {searching && n > 0 && <i className="set-cat-n">{n}</i>}
                </button>
              );
            })}
          </div>
        </nav>
        <div className="page-body settings-body" ref={bodyRef}>
          {searching ? (
            hits.length ? (
              SETTINGS_CATS.filter((c) => count(c.id)).map((c) => (
                <div key={c.id} className="set-cat-block">
                  <p className="eyebrow set-cat-head">{c.label}</p>
                  {SETTINGS_SECTIONS.filter((s) => s.cat === c.id && hitSections.has(s.id)).map((s) => (
                    <Fragment key={s.id}>{section(s.id)}</Fragment>
                  ))}
                </div>
              ))
            ) : (
              <div className="set-empty">
                <p>No setting matches “{q.trim()}”.</p>
                <p className="muted">Try another word, or pick a section on the left.</p>
              </div>
            )
          ) : (
            <div key={cat} className={`set-cat-block ${solo ? 'solo' : ''}`}>
              <div className="set-cat-title">
                <h2>{catDef.label}</h2>
                <p className="muted">{catDef.blurb}</p>
              </div>
              {SETTINGS_SECTIONS.filter((s) => s.cat === cat && shown(s.id)).map((s) => (
                <Fragment key={s.id}>{section(s.id)}</Fragment>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Settings → Appearance → Design: the layout (A Rail / B Bold / C Ribbed Glass), Home and B's options */
function DesignSettings() {
  const { data, update } = useStore();
  const set = (design: Design) => update((d) => ({ ...d, settings: withDesign(d.settings, design) }));
  return (
    <section className="set-group" data-sid="design">
      <h2>Design</h2>
      <p className="muted">The design is the layout; the theme is only the colours. Every theme works in every design.</p>
      <div className="design-picker" data-sid="design-pick">
        {DESIGNS.map((d) => (
          <button key={d.id} className={`design-opt ${data.settings.design === d.id ? 'on' : ''}`} onClick={() => set(d.id)}>
            <span className={`design-mini mini-${d.id}`}>
              <i />
              <i />
              <i />
            </span>
            <b>
              {d.letter} · {d.name}
            </b>
            <span className="muted">{d.desc}</span>
          </button>
        ))}
      </div>
      <MenuBarRow />
      <HomeRow />
      <BoldRows />
    </section>
  );
}

function ThemeSettings() {
  return (
    <section className="set-group" data-sid="theme">
      <h2>Theme</h2>
      <p className="muted">Only the colours. Changes at once; “Next colour theme” in {MOD}K steps through them.</p>
      <ThemePicker />
    </section>
  );
}

function FlashcardSettings() {
  const nav = useNav();
  const { ui } = useUi();
  const open = () => {
    nav.go('flashcards');
    openStudyOptions('root');
  };
  return (
    <section className="set-group" data-sid="flashcards">
      <h2>Flashcards</h2>
      <div className="set-row" data-sid="new-per-day">
        <div>
          <b>Review options moved to Flashcards</b>
          <p className="muted">New cards per day, reviews per day, order, card types and timing are set on the Flashcards page, for all sets or for each set and superset.</p>
        </div>
        <button className="btn" onClick={open}>
          <Icon name="sliders" size={14} /> Review options
        </button>
      </div>
      {NATIVE && <ReminderRow />}
      <div className="set-row" data-sid="card-audio">
        <div>
          <b>Audio</b>
          <p className="muted">{audioModeText(audioMode(ui))}</p>
        </div>
        <AudioModePick />
      </div>
      <div className="set-row" data-sid="card-audio-restore">
        <div>
          <b>Audio for cards imported earlier</b>
          <p className="muted">{AUDIO_RESTORE_TEXT}</p>
        </div>
        <AudioRestoreButton />
      </div>
      <div className="set-row" data-sid="highlights">
        <div>
          <b>Highlights</b>
          <p className="muted">How highlights appear on cards is in the same place, under Card look.</p>
        </div>
        <button className="btn ghost" onClick={open}>
          Open
        </button>
      </div>
    </section>
  );
}

/** iPad: which edge the floating menu bar sits at (native/TabletShell.tsx); dragging it does the same */
function MenuBarRow() {
  const { ui, setUi } = useUi();
  if (!useTablet()) return null;
  const now = ui[SIDE_KEY] === '1' ? null : dockOf(ui);
  return (
    <div className="set-row" data-sid="menu-bar">
      <div>
        <b>Menu bar</b>
        <p className="muted">Drag the bar to any edge, or pick one here. In an open document it is one button, tap it to open the bar.</p>
      </div>
      <div className="seg-pick" role="radiogroup" aria-label="Menu bar">
        {DOCKS.map((d) => (
          <button key={d.id} role="radio" aria-checked={now === d.id} className={now === d.id ? 'on' : ''} onClick={() => (setUi(SIDE_KEY, '0'), setUi(DOCK_KEY, d.id))}>
            {d.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** iPad / iPhone: one notification a day while cards are due (src/native/widget.tsx) */
function ReminderRow() {
  const { ui, setUi } = useUi();
  const on = ui[REMINDER.on] === '1';
  return (
    <div className="set-row" data-sid="reminder">
      <div>
        <b>Daily reminder</b>
        <p className="muted">Only on days with cards to review</p>
      </div>
      <div className="set-inline">
        {on && <input type="time" aria-label="Time of the reminder" value={ui[REMINDER.at] || '18:00'} onChange={(e) => e.target.value && setUi(REMINDER.at, e.target.value)} />}
        <button role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} aria-label="Daily reminder" onClick={() => setUi(REMINDER.on, on ? '' : '1')} />
      </div>
    </div>
  );
}

function FocusSettings() {
  const { ui, setUi } = useUi();
  const on = ui[FOCUS_SOUND] !== '0';
  return (
    <section className="set-group" data-sid="focus">
      <h2>Focus timer</h2>
      <div className="set-row" data-sid="focus-sound">
        <div>
          <b>Sound at the end of a round</b>
        </div>
        <button role="switch" aria-checked={on} aria-label="Sound at the end of a round" className={`switch ${on ? 'on' : ''}`} onClick={() => setUi(FOCUS_SOUND, on ? '0' : '1')} />
      </div>
    </section>
  );
}

function ClaudeSettings() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [key, setKey] = useState('');
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status').then(setStatus).catch(() => setStatus(null));
  }, []);
  const saveKey = async (k: string) => {
    try {
      setStatus(await api<ClaudeStatus>('/api/claude/key', { method: 'POST', json: { key: k } }));
      setKey('');
    } catch (e) {
      alert((e as Error).message);
    }
  };
  return (
    <section className="set-group" data-sid="claude">
      <h2>Claude (Deck Tailor)</h2>
      <p className={`claude-status ${status?.available ? 'ok' : 'off'}`} data-sid="claude-status">
        {status === null
          ? NATIVE ? 'Checking…' : 'The local server is not running.'
          : status.available
            ? status.via === 'cli'
              ? 'Ready — uses your Claude Code login on this Mac. Runs count towards your Claude plan.'
              : NATIVE
                ? 'Ready — your server asks Claude with your API key, also while your Mac is off.'
                : 'Ready — uses your Anthropic API key (billed to your API account).'
            : status.queue
              ? status.reason
              : `Not available: ${status.reason}`}
      </p>
      <div className="set-row" data-sid="api-key">
        <div>
          <b>Anthropic API key</b>
          <p className="muted">
            {NATIVE
              ? status?.hasKey
                ? 'Your key is kept on your server and never on this device. Change or remove it on your Mac with “npm run azure:claude-key”.'
                : 'With a key on your server, Claude also answers here while your Mac is off. Add it on your Mac with “npm run azure:claude-key”. It never comes to this device.'
              : 'Only needed without Claude Code. Stored in MyStudy’s folder on this Mac (never in the browser or the repository). Uses Claude Opus 5.5 with automatic fallback to another model if a request is declined.'}
          </p>
        </div>
        {NATIVE ? (
          status?.limit !== undefined && (
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>
              Today about ${(status.spent ?? 0).toFixed(2)} of ${status.limit}
            </span>
          )
        ) : (
          <div className="key-field">
            <input type="password" placeholder={status?.hasKey ? 'A key is saved' : 'sk-ant-…'} value={key} onChange={(e) => setKey(e.target.value)} aria-label="Anthropic API key" />
            <button className="btn" disabled={!key.trim()} onClick={() => void saveKey(key)}>
              Save
            </button>
            {status?.hasKey && (
              <button className="btn ghost" onClick={() => void saveKey('')}>
                Remove
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ConnectorSettings({ info }: { info: Info }) {
  const [copied, setCopied] = useState('');
  const desktopJson = info ? JSON.stringify({ mcpServers: { 'my-study': { command: info.node, args: [info.mcp] } } }, null, 2) : '';
  const codeCmd = info ? `claude mcp add --scope user my-study -- "${info.node}" "${info.mcp}"` : '';
  const copy = (t: string, what: string) => {
    void navigator.clipboard?.writeText(t);
    setCopied(what);
    window.setTimeout(() => setCopied(''), 1500);
  };
  return (
    <section className="set-group" data-sid="connector">
      <h2>Claude connector</h2>
      <p className="muted">
        Lets Claude work in MyStudy: make card sets (with the lecture note they link to) and quizzes, write and organise notes, sort sets into supersets, and move
        things to the Bin or restore them. Then say e.g. “Make flashcards from this lecture and import them into MyStudy” or “Add five questions to my Cells quiz”.
      </p>
      {info ? (
        <>
          {!info.mcpBuilt && <p className="err">Run “npm run build:mcp” in the MyStudy folder first.</p>}
          <div className="set-row col" data-sid="connector-desktop">
            <b>Claude desktop app</b>
            <p className="muted">Settings → Developer → Edit Config, add this under “mcpServers” and restart Claude.</p>
            <pre className="code">{desktopJson}</pre>
            <button className="btn small" onClick={() => copy(desktopJson, 'desktop')}>
              {copied === 'desktop' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="set-row col" data-sid="connector-code">
            <b>Claude Code</b>
            <pre className="code">{codeCmd}</pre>
            <button className="btn small" onClick={() => copy(codeCmd, 'code')}>
              {copied === 'code' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </>
      ) : (
        <p className="muted">Start MyStudy with “npm run dev” to see the setup.</p>
      )}
    </section>
  );
}

function DataSettings({ info }: { info: Info }) {
  const { offline } = useStore();
  return (
    <section className="set-group" data-sid="data">
      <h2>Data</h2>
      <p className="muted" data-sid="data-folder">
        {offline ? 'Offline: saved in this browser only.' : info ? `Saved in ${info.dataDir}` : 'Saved on this Mac.'}
      </p>
    </section>
  );
}

/** Settings → Sync: Azure cloud sync (server/sync.ts). Off until switched on here; the token never reaches the page. */
function SyncSettings() {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const { setUi } = useUi();
  const { data } = useStore();
  useEffect(() => {
    const load = () =>
      syncStatus()
        .then((x) => {
          setSt(x);
          setUrl((u) => u || x.url);
        })
        .catch(() => setSt(null));
    void load();
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, []);
  const save = async (patch: Parameters<typeof saveSync>[0]) => {
    setErr('');
    try {
      const x = await saveSync(patch);
      setSt(x);
      setUi('sync.enabled', x.enabled ? '1' : '0');
      if (patch.token) setToken('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <section className="set-group" id="sync" data-sid="sync">
      <h2>Sync</h2>
      <p className="muted">
        Keeps MyStudy the same on all your devices through your own Azure storage. Changes show up on the other devices within a few seconds. Set up the backend once with{' '}
        <code>npm run azure:deploy</code> (fills in the address and key below).
      </p>
      <p className="muted">
        What syncs: your files, pages, notes, collections, flashcards and their progress, quizzes, comments and the Bin. What stays on each device: the
        design and colour theme, folded sidebars and collections, open panels and tabs, views and sorting.
      </p>
      <div className="set-row" data-sid="sync-on">
        <div>
          <b>Sync with the cloud</b>
          <p className="muted">
            {!st
              ? 'The local server is not running.'
              : !st.configured
                ? 'Add the backend address and access key first.'
                : st.enabled
                  ? st.paused
                    ? 'Paused: cross-device sync is off on your Mac (MyStudy → Settings → Sync there).'
                    : st.lastError
                    ? `Can’t reach the cloud: ${st.lastError} · syncs as soon as the connection is back`
                    : st.lastSync
                      ? `On · last synced ${timeAgo(st.lastSync)} with ${st.host}`
                      : `On · connecting to ${st.host}…`
                  : 'Off'}
          </p>
        </div>
        <button
          role="switch"
          aria-checked={!!st?.enabled}
          className={`switch ${st?.enabled ? 'on' : ''}`}
          disabled={!st?.configured}
          onClick={() => void save({ enabled: !st?.enabled })}
          aria-label="Sync with the cloud"
        />
      </div>
      {NATIVE ? (
        <div className="set-row" data-sid="sync-code">
          <div>
            <b>Connection code</b>
            <p className="muted">On your Mac: MyStudy → Settings → Sync → Copy connection code. Paste it here to sync this device with the Mac.</p>
          </div>
          <div className="key-field">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="mystudy1:…" autoCapitalize="off" autoCorrect="off" />
            <button
              className="btn"
              disabled={!code.trim()}
              onClick={async () => {
                setErr('');
                try {
                  // this device already has its own things: combine them with the Mac's, or take the Mac's data
                  const own = data.items.some((i) => !i.draft) || data.decks.length > 0;
                  let take = true;
                  if (own) {
                    take = await confirmDialog({
                      title: 'Use the data from your Mac?',
                      body: 'This device already has its own notes or files. “Use the Mac’s data” replaces them with what is in the cloud; this device’s copy is kept aside on the device, not synced.',
                      ok: 'Use the Mac’s data',
                    });
                    if (
                      !take &&
                      !(await confirmDialog({
                        title: 'Combine both instead?',
                        body: 'Everything on this device is added to the Mac’s data, on every device. Cancel connects nothing.',
                        ok: 'Combine',
                      }))
                    )
                      return;
                  }
                  setSt(await connectWithCode(code, take));
                  setUi('sync.enabled', '1');
                  setCode('');
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              Connect
            </button>
          </div>
        </div>
      ) : (
        st?.configured &&
        st.crossDevice && (
          <div className="set-row" data-sid="sync-code">
            <div>
              <b>iPad and iPhone</b>
              <p className="muted">Copy the connection code and paste it in MyStudy on your iPad or iPhone (Settings → Sync). It contains the access key — keep it to yourself.</p>
            </div>
            <button
              className="btn"
              onClick={async () => {
                setErr('');
                try {
                  await navigator.clipboard.writeText(await connectionCode());
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              {copied ? 'Copied' : 'Copy connection code'}
            </button>
          </div>
        )
      )}
      {st?.enabled && <StorageRows st={st} setSt={setSt} setErr={setErr} />}
      <div className="set-row" data-sid="sync-url">
        <div>
          <b>Backend address</b>
          <p className="muted">Your Azure Function, e.g. https://mystudy-sync-1a2b3c.azurewebsites.net</p>
        </div>
        <div className="key-field">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…azurewebsites.net" disabled={!st} />
          <button className="btn" disabled={!st || !url.trim() || url.trim() === st?.url} onClick={() => void save({ url })}>
            Save
          </button>
        </div>
      </div>
      <div className="set-row" data-sid="sync-key">
        <div>
          <b>Access key</b>
          <p className="muted">{NATIVE ? 'Kept in the MyStudy app on this device only.' : 'Kept in MyStudy’s folder on this Mac only.'}</p>
        </div>
        <div className="key-field">
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={st?.hasToken ? 'A key is saved' : 'Paste the key'} disabled={!st} />
          <button className="btn" disabled={!token.trim()} onClick={() => void save({ token: token.trim() })}>
            Save
          </button>
        </div>
      </div>
      {st?.enabled && (
        <button className="btn small" onClick={() => void syncNow().then(setSt)}>
          Sync now
        </button>
      )}
      {err && <p className="err">{err}</p>}
    </section>
  );
}

const STORAGE: Record<StorageMode, { label: string; text: string }> = {
  local: { label: 'All on this device', text: 'Every file is kept here as well as in the cloud. Everything opens offline.' },
  recent: {
    label: `Last ${RECENT_DAYS} days`,
    text: `Files opened or changed in the last ${RECENT_DAYS} days stay here; older ones live only in the cloud and download when you open them.`,
  },
  cloud: { label: 'All in the cloud', text: 'Files live in the cloud and download when you open them (kept here for a day). Opening one needs a connection.' },
};

/** Settings → Sync: cross-device sync (the Mac that owns the cloud decides), where this device keeps its files
 *  (src/lib/storageModes.ts) and when they download */
function StorageRows({ st, setSt, setErr }: { st: SyncStatus; setSt: (s: SyncStatus) => void; setErr: (e: string) => void }) {
  const save = async (patch: Parameters<typeof saveSync>[0]) => {
    setErr('');
    try {
      setSt(await saveSync(patch));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const pickStorage = async (m: StorageMode) => {
    if (m === st.storage) return;
    if (m !== 'local') {
      const ok = await confirmDialog({
        title: m === 'cloud' ? 'Keep files only in the cloud?' : `Keep only the last ${RECENT_DAYS} days on this device?`,
        body:
          'Files that are only in the cloud can’t be opened without an internet connection, and a backup made on this device won’t contain them. ' +
          'Notes, flashcards, quizzes, every list and the previews stay on this device. A file is removed here only after the cloud has it.',
        ok: 'Switch',
        danger: true,
      });
      if (!ok) return;
    }
    await save({ storage: m });
  };
  const local = st.storage !== 'cloud';
  return (
    <>
      <div className="set-row" data-sid="sync-devices">
        <div>
          <b>Other devices</b>
          <p className="muted">
            {st.primary
              ? st.crossDevice
                ? 'Cross-device sync is on: your iPad, iPhone and other Macs connected with the code stay the same as this Mac. When one connects, its data and this Mac’s are combined.'
                : 'Off: the cloud only keeps this Mac’s data. Switch on to connect your iPad and iPhone; every device then has the same, live.'
              : st.crossDevice
                ? 'Cross-device sync is on (switched on your Mac).'
                : 'Cross-device sync is off on your Mac, so this device is paused. Switch it on there: MyStudy → Settings → Sync.'}
          </p>
        </div>
        {st.primary && (
          <button
            role="switch"
            aria-checked={st.crossDevice}
            className={`switch ${st.crossDevice ? 'on' : ''}`}
            onClick={() => void save({ crossDevice: !st.crossDevice })}
            aria-label="Cross-device sync"
          />
        )}
      </div>
      <div className="set-row" data-sid="sync-storage">
        <div>
          <b>Storage on this device</b>
          <p className="muted">
            {STORAGE[st.storage].text} {st.files.total ? `${st.files.local} of ${st.files.total} files are here${st.downloading ? `, ${st.downloading} downloading` : ''}.` : ''}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Storage on this device">
          {(['local', 'recent', 'cloud'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={st.storage === m} className={st.storage === m ? 'on' : ''} onClick={() => void pickStorage(m)}>
              {STORAGE[m].label}
            </button>
          ))}
        </div>
      </div>
      {local && (
        <div className="set-row">
          <div>
            <b>Download</b>
            <p className="muted">
              {st.download === 'complete'
                ? 'Complete: every file this device keeps is downloaded in the background as soon as it is in the cloud.'
                : 'Dynamic: a file downloads the first time you open it. Lists and previews show everything right away.'}
            </p>
          </div>
          <div className="seg-pick" role="radiogroup" aria-label="Download">
            {(['complete', 'dynamic'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={st.download === m} className={st.download === m ? 'on' : ''} onClick={() => void save({ download: m })}>
                {m === 'complete' ? 'Complete' : 'Dynamic'}
              </button>
            ))}
          </div>
        </div>
      )}
      {st.files.cloudOnly > 0 && (
        <div className="set-row">
          <div>
            <b>Download everything now</b>
            <p className="muted">
              {st.files.cloudOnly} file{st.files.cloudOnly === 1 ? ' is' : 's are'} only in the cloud.{' '}
              {st.storage === 'local' ? 'Fetch them all at once.' : st.storage === 'recent' ? `Fetch the ones from the last ${RECENT_DAYS} days at once.` : 'Fetch them all for now (they leave again after a day unused).'}
            </p>
          </div>
          <button
            className="btn"
            onClick={async () => {
              try {
                const r = await downloadAllFiles();
                setSt(r);
                toast(r.queued ? `Downloading ${r.queued} file${r.queued === 1 ? '' : 's'}…` : 'Nothing to download');
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Download
          </button>
        </div>
      )}
    </>
  );
}

/** Settings → Shortcuts: page letters and the favourite actions on ⌘1 … ⌘0 (lib/shortcuts.ts) */
function ShortcutSettings() {
  const { ui, setUi } = useUi();
  const { data } = useStore();
  const notes = useMemo(() => data.items.filter((i) => i.kind === 'note' && !i.draft).sort((a, b) => b.updatedAt - a.updatedAt), [data.items]);
  const favs = parseFavorites(ui['cmd.favorites']);
  const save = (list: string[]) => setUi('cmd.favorites', JSON.stringify(list.slice(0, MAX_FAVORITES)));
  const move = (i: number, d: number) => {
    const l = [...favs];
    const j = i + d;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    save(l);
  };
  const free = ACTIONS.filter((a) => !favs.includes(a.id)).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <section className="set-group" id="shortcuts" data-sid="shortcuts">
      <h2>Shortcuts</h2>
      <p className="muted">
        Up to {MAX_FAVORITES} favourite actions run with {favKeyLabel(0)} … {favKeyLabel(9)}. Add one here or with the star next to an action in the search ({MOD}K). “Open a fixed note…” puts one note of your choice on a key.
      </p>
      <div className="fav-list" data-sid="favorites">
        {favs.map((id, i) => {
          const a = ACTIONS.find((x) => x.id === id);
          const noteFav = isNoteFav(id);
          const note = noteFav ? notes.find((n) => n.id === noteOfFav(id)) : undefined;
          const name = noteFav
            ? note
              ? `Open “${note.title || 'Untitled note'}”`
              : noteOfFav(id)
                ? 'Open a fixed note (the note is gone: pick another)'
                : 'Open a fixed note (pick the note above)'
            : a
              ? a.title
              : `${id} (no longer exists)`;
          const row = (
            <div className="fav-row">
              <kbd>{favKeyLabel(i)}</kbd>
              <span className="fav-name">{name}</span>
              <button className="btn ghost small icon-only" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" title="Move up">
                ↑
              </button>
              <button className="btn ghost small icon-only" onClick={() => move(i, 1)} disabled={i === favs.length - 1} aria-label="Move down" title="Move down">
                ↓
              </button>
              <button className="btn ghost small icon-only" onClick={() => save(favs.filter((_, j) => j !== i))} aria-label="Remove" title="Remove">
                ×
              </button>
            </div>
          );
          if (!noteFav) return <div key={`${id}-${i}`}>{row}</div>;
          return (
            <div key={`${id}-${i}`} className="fav-note">
              <NotePick notes={notes} value={note?.id ?? ''} keyLabel={favKeyLabel(i)} onPick={(nid) => save(favs.map((f, j) => (j === i ? NOTE_FAV + nid : f)))} />
              {row}
            </div>
          );
        })}
        {favs.length < MAX_FAVORITES && (
          <div className="fav-row add">
            <kbd>{favKeyLabel(favs.length)}</kbd>
            <select
              value=""
              onChange={(e) => e.target.value && save([...favs, e.target.value])}
              aria-label="Add a favourite action"
            >
              <option value="">Add a favourite action…</option>
              <option value={NOTE_FAV} disabled={favs.includes(NOTE_FAV)}>
                Open a fixed note…
              </option>
              {free.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="set-row col" data-sid="nav-keys">
        <div>
          <b>Go to a page</b>
          <p className="muted">Letters, so the number keys stay free for your favourites.</p>
        </div>
        <div className="nav-keys">
          {NAV_KEYS.map((k) => (
            <span key={k.page}>
              <kbd>{navKeyLabel(k.page)}</kbd> {k.label}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * The note picker on top of an "Open a fixed note" shortcut row: the chosen note, or a search over all notes (Notes
 * and Library pages, latest first). Opens by itself while no note is picked yet.
 */
function NotePick({ notes, value, keyLabel, onPick }: { notes: Item[]; value: string; keyLabel: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(!value);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const cur = notes.find((n) => n.id === value);
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (t ? notes.filter((n) => (n.title || '').toLowerCase().includes(t)) : notes).slice(0, 8);
  }, [notes, q]);
  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
    setQ('');
  };
  if (!open && cur)
    return (
      <div className="fav-pick chosen">
        <span className="muted">{keyLabel} opens</span>
        <b>{cur.title || 'Untitled note'}</b>
        <span className="muted">{cur.space === 'pages' ? 'Notes' : 'Library'}</span>
        <button className="btn ghost small" onClick={() => setOpen(true)}>
          Change
        </button>
      </div>
    );
  return (
    <div className="fav-pick">
      <input
        autoFocus
        value={q}
        placeholder={`Which note should ${keyLabel} open? Search…`}
        aria-label={`Note for ${keyLabel}`}
        onChange={(e) => (setQ(e.target.value), setSel(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && hits[sel]) pick(hits[sel].id);
          else if (e.key === 'Escape' && cur) setOpen(false);
        }}
      />
      <div className="fav-pick-list" role="listbox">
        {hits.map((n, k) => (
          <button key={n.id} role="option" aria-selected={k === sel} className={`${k === sel ? 'on' : ''} ${n.id === value ? 'cur' : ''}`} onMouseMove={() => setSel(k)} onClick={() => pick(n.id)}>
            <span className="fav-name">{n.title || 'Untitled note'}</span>
            <small className="muted">{n.space === 'pages' ? 'Notes' : 'Library'}</small>
          </button>
        ))}
        {!hits.length && <p className="muted">{notes.length ? 'No note with that name.' : 'No notes yet. Write one first.'}</p>}
      </div>
      {cur && (
        <button className="btn ghost small" onClick={() => setOpen(false)}>
          Keep “{cur.title || 'Untitled note'}”
        </button>
      )}
    </div>
  );
}

/** Settings → Backups and Bin */
function BackupSettings() {
  const { ui, setUi } = useUi();
  const nav = useNav();
  const { data } = useStore();
  const last = Number(ui['backup.last'] || 0);
  return (
    <section className="set-group" data-sid="backups">
      <h2>Backups and Bin</h2>
      <div className="set-row" data-sid="backup-remind">
        <div>
          <b>Monthly backup reminder</b>
          <p className="muted">
            Once a month MyStudy offers to copy everything to a folder or an external drive. It also keeps a copy of your data by itself every day you use it. {last ? `Last backup ${timeAgo(last)}.` : 'No backup yet.'}
          </p>
        </div>
        <button
          role="switch"
          aria-checked={ui['backup.remind'] !== '0'}
          className={`switch ${ui['backup.remind'] !== '0' ? 'on' : ''}`}
          onClick={() => setUi('backup.remind', ui['backup.remind'] === '0' ? '1' : '0')}
          aria-label="Monthly backup reminder"
        />
      </div>
      <div className="set-row" data-sid="backup-now">
        <div>
          <b>Back up now</b>
          <p className="muted">{ui['backup.dir'] ? `Last place: ${ui['backup.dir']}` : 'Default: Documents → MyStudy Backups.'}</p>
        </div>
        <button className="btn" onClick={openBackupDialog}>
          Back up…
        </button>
      </div>
      <div className="set-row" data-sid="backup-restore">
        <div>
          <b>Restore from a backup</b>
          <p className="muted">
            {NATIVE
              ? 'Goes back to an automatic copy of the last 7 days you used MyStudy. What you have now is kept as a copy.'
              : 'Goes back to a backup or to one of the automatic copies (the last 14 days you used MyStudy). Your current data is saved as a backup first.'}
          </p>
        </div>
        <button className="btn" onClick={openRestoreDialog}>
          Restore…
        </button>
      </div>
      <div className="set-row" data-sid="bin">
        <div>
          <b>Bin</b>
          <p className="muted">
            Deleted things are kept {BIN_DAYS} days. {data.bin.length ? `${data.bin.length} in the Bin now.` : 'The Bin is empty.'}
          </p>
        </div>
        <button className="btn" onClick={() => nav.go('bin')}>
          Open the Bin
        </button>
      </div>
    </section>
  );
}

/** Settings → Demo mode: sample data in memory only (store.tsx `setDemo`); and the examples older installs started with */
function DemoSettings() {
  const { data, demo, setDemo, update } = useStore();
  const nav = useNav();
  const examples = !demo && hasExamples(data);
  const clear = async () => {
    const ok = await confirmDialog({
      title: 'Remove the examples?',
      body: 'The welcome page, the eigenvalue lecture note and the example set go to the Bin. Everything else stays.',
      ok: 'Move to Bin',
    });
    if (!ok) return;
    update(removeExamples);
    toast('Examples moved to the Bin', { label: 'Open the Bin', run: () => nav.go('bin') });
  };
  return (
    <section className="set-group" data-sid="demo">
      <h2>Demo mode</h2>
      <div className="set-row" data-sid="demo-on">
        <div>
          <b>Show sample data</b>
          <p className="muted">
            Try MyStudy with a made-up library: folders, notes, a PDF, pages and two card sets. It lives in this window only and is never saved, synced
            or seen by Claude; switching off (or reloading) brings your own data back. Settings you change meanwhile stay changed.
          </p>
        </div>
        <button role="switch" aria-checked={demo} className={`switch ${demo ? 'on' : ''}`} onClick={() => setDemo(!demo)} aria-label="Demo mode" />
      </div>
      {examples && (
        <div className="set-row" data-sid="demo-examples">
          <div>
            <b>Remove the examples</b>
            <p className="muted">Your library still has the example pages and set MyStudy made on its first start. They are in demo mode now.</p>
          </div>
          <button className="btn" onClick={() => void clear()}>
            Remove
          </button>
        </div>
      )}
    </section>
  );
}

/** Settings → Notes: line spacing (App.tsx sets html[data-line-spacing], notes.css) */
function NoteSettings() {
  const { ui, setUi } = useUi();
  const spacing = ui['notes.lineSpacing'] === 'roomy' ? 'roomy' : 'tight';
  const leftOff = leftOffShown(ui);
  const corrects = autocorrectOn(ui);
  const boxHover = ui[TOOLBOX_MODE] === 'hover';
  const split = linksSplit(ui);
  return (
    <section className="set-group" data-sid="notes">
      <h2>Notes</h2>
      <div className="set-row col" data-sid="notes-page">
        <div>
          <b>Notes start page</b>
          <p className="muted">What it shows. The wheel at its top right has the same options.</p>
        </div>
        <NotesPrefsRows inSettings />
      </div>
      <div className="set-row col" data-sid="collections-open">
        <FanSettings />
      </div>
      <div className="set-row" data-sid="line-spacing">
        <div>
          <b>Line spacing</b>
          <p className="muted">
            {spacing === 'tight'
              ? 'Tight: a new line made with Enter sits as close as pasted lines and list items.'
              : 'Roomy: every line made with Enter gets a small gap below it, like a paragraph.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Line spacing">
          {(['tight', 'roomy'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={spacing === v} className={spacing === v ? 'on' : ''} onClick={() => setUi('notes.lineSpacing', v)}>
              {v === 'tight' ? 'Tight' : 'Roomy'}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="autocorrect">
        <div>
          <b>Automatic corrections</b>
          <p className="muted">
            {corrects
              ? 'While you type in notes and documents, != becomes ≠, -> becomes →, and so do <=, >=, ~=, +-, =>, <-> and <-. Esc right after takes it back. Only at the start of a word, never in code.'
              : 'What you type stays exactly as you type it.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Automatic corrections">
          {([true, false] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={corrects === v} className={corrects === v ? 'on' : ''} onClick={() => setUi(AUTOCORRECT_KEY, v ? '1' : '0')}>
              {v ? 'On' : 'Off'}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="doc-links">
        <div>
          <b>Links to other documents</b>
          <p className="muted">
            {split ? 'A click opens the document in a split window, beside the one you are reading.' : 'A click opens the document in the same window.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Links to other documents">
          {([true, false] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={split === v} className={split === v ? 'on' : ''} onClick={() => setUi(LINKS_KEY, v ? 'split' : 'here')}>
              {v ? 'Split window' : 'Same window'}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="toolbox">
        <div>
          <b>Button box</b>
          <p className="muted">
            The tinted box at the top right of a document. Drag buttons into it to fold them away.{' '}
            {boxHover ? 'It opens while you point at it.' : 'It stays open or closed until you click its arrow.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Button box">
          {([false, true] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={boxHover === v} className={boxHover === v ? 'on' : ''} onClick={() => setUi(TOOLBOX_MODE, v ? 'hover' : 'lock')}>
              {v ? 'Hover' : 'Locked'}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="left-off">
        <div>
          <b>Where you left off</b>
          <p className="muted">
            {leftOff
              ? 'Notes, pages, PDFs and notebooks show a highlighted line with a bubble where you stopped reading when you last closed them or left their tab. ⌘K “Jump to where you left off” takes you there, and so does ↓ as the first key after opening.'
              : 'Hidden. The spot is still remembered, so switching this back on shows it again.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Where you left off">
          {([true, false] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={leftOff === v} className={leftOff === v ? 'on' : ''} onClick={() => setUi(LEFT_OFF_KEY, v ? '1' : '0')}>
              {v ? 'Show' : 'Hide'}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Settings → Design: which Home (lib/home.ts), each shown as it really looks with your own things and theme */
function HomeRow() {
  const { data, update } = useStore();
  const nav = useNav();
  const fixed = homeStyle(data.settings, data.projects);
  const own = profilesOf(data.settings.ui);
  const active = activeProfile(data.settings.ui)?.id;
  const now = active ? '' : fixed;
  return (
    <div className="set-block" data-sid="start-page">
      <b>Home</b>
      <p className="muted">Works in every design. Until you pick one, Home shows your term as soon as you have a study project, else it follows the design. You can also make up to {MAX_PROFILES} start screens of your own and switch between them on Home.</p>
      <div className="home-picker" role="radiogroup" aria-label="Home">
        {HOMES.map((h) => (
          <div key={h.id} className={`home-opt ${now === h.id ? 'on' : ''}`}>
            <HomePreview style={h.id} />
            <b>
              {h.letter} · {h.name}
            </b>
            <span className="muted">{h.desc}</span>
            <button role="radio" aria-checked={now === h.id} aria-label={`${h.name}. ${h.desc}`} onClick={() => update((d) => ({ ...d, settings: showFixed(withHome(d.settings, h.id, d.projects)) }))} />
          </div>
        ))}
        {own.map((p) => (
          <div key={p.id} className={`home-opt ${active === p.id ? 'on' : ''}`}>
            <HomePreview style={fixed} profile={p} />
            <b>{p.name}</b>
            <span className="muted">Your own, made of widgets.</span>
            <button role="radio" aria-checked={active === p.id} aria-label={p.name} onClick={() => update((d) => ({ ...d, settings: pickProfile(d.settings, p.id) }))} />
          </div>
        ))}
      </div>
      {own.length < MAX_PROFILES && (
        <button className="btn home-new" onClick={() => (nav.go('start'), homeBus.ask('new'))}>
          <Icon name="plus" size={15} /> New start screen
        </button>
      )}
    </div>
  );
}

/** Settings → Design: design B's options (lib/bold.ts) */
function BoldRows() {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  if (data.settings.design !== 'bold') return null;
  const auto = autoCollapse(ui);
  const slim = ui[BAR_SLIM] !== '0';
  const files = ui[BAR_FILES] !== '0';
  const place = ui[BAR_PLACE] !== '0';
  const tree = ui[BAR_OPEN] !== '0';
  const accents = ui[BOLD_ACCENTS] === '1';
  const metal = ui[BOLD_METAL] === '1';
  return (
    <>
      <div className="set-row" data-sid="bold-collapse">
        <div>
          <b>Auto collapse the sidebar</b>
          <p className="muted">{auto ? 'The sidebar is a slim bar that opens while you point at it.' : 'The sidebar stays open and the page sits beside it.'}</p>
        </div>
        <button className={`switch ${auto ? 'on' : ''}`} role="switch" aria-checked={auto} aria-label="Auto collapse the sidebar" onClick={() => setUi(BOLD_COLLAPSE, auto ? '0' : '1')} />
      </div>
      {!NATIVE && (
        <div className="bar-set">
          <BarPreview />
          <div className="bar-rows">
            <div className={`set-row ${!auto ? 'is-off' : ''}`} data-sid="bar-slim">
              <div>
                <b>Folders and files in the closed sidebar</b>
                <p className="muted">{auto ? 'Their first three letters stand below the icons. Off: only the menu.' : 'Counts once the sidebar collapses by itself (Auto collapse).'}</p>
              </div>
              <button className={`switch ${slim ? 'on' : ''}`} role="switch" aria-checked={slim} aria-label="Folders and files in the closed sidebar" disabled={!auto} onClick={() => setUi(BAR_SLIM, slim ? '0' : '1')} />
            </div>
            <div className={`set-row ${!auto || !slim ? 'is-off' : ''}`} data-sid="bar-files">
              <div>
                <b>Files and notes in the closed sidebar</b>
                <p className="muted">Three small grey letters for each file and note. Off: only the folders.</p>
              </div>
              <button className={`switch ${files ? 'on' : ''}`} role="switch" aria-checked={files} aria-label="Files and notes in the closed sidebar" disabled={!auto || !slim} onClick={() => setUi(BAR_FILES, files ? '0' : '1')} />
            </div>
            <div className={`set-row ${!auto || !slim ? 'is-off' : ''}`} data-sid="bar-place">
              <div>
                <b>Names in their place in the closed sidebar</b>
                <p className="muted">{place ? 'Each name stands at the height it has in the open sidebar, so nothing moves when it opens.' : 'The names are one list that starts at the top, wherever they stand in the open sidebar.'}</p>
              </div>
              <button className={`switch ${place ? 'on' : ''}`} role="switch" aria-checked={place} aria-label="Names in their place in the closed sidebar" disabled={!auto || !slim} onClick={() => setUi(BAR_PLACE, place ? '0' : '1')} />
            </div>
            <div className="set-row" data-sid="bar-open">
              <div>
                <b>Folders and files in the open sidebar</b>
                <p className="muted">The list of your folders and files below the menu. Off: only the menu.</p>
              </div>
              <button className={`switch ${tree ? 'on' : ''}`} role="switch" aria-checked={tree} aria-label="Folders and files in the open sidebar" onClick={() => setUi(BAR_OPEN, tree ? '0' : '1')} />
            </div>
          </div>
        </div>
      )}
      <div className="set-row" data-sid="bold-accents">
        <div>
          <b>Colour accents</b>
          <p className="muted">Small touches of colour: folders and collections show theirs, and each kind of file gets a tint.</p>
        </div>
        <button className={`switch ${accents ? 'on' : ''}`} role="switch" aria-checked={accents} aria-label="Colour accents" onClick={() => setUi(BOLD_ACCENTS, accents ? '0' : '1')} />
      </div>
      <div className="set-row" data-sid="bold-metal">
        <div>
          <b>Moving metal</b>
          <p className="muted">A slow metallic shimmer on the main buttons and on whatever is selected. In colour when colour accents are on.</p>
        </div>
        <button className={`switch ${metal ? 'on' : ''}`} role="switch" aria-checked={metal} aria-label="Moving metal" onClick={() => setUi(BOLD_METAL, metal ? '0' : '1')} />
      </div>
    </>
  );
}

/** Settings → Design → Theme: every colour theme as a swatch tile (lib/themes.ts) */
function ThemePicker() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const on = themeOf(data.settings).id;
  const alt = SOFT[on];
  const soft = softOn(on, ui);
  const altRow = alt && (
    <>
      <div>
        <b>{alt.label}</b>
        <p className="muted">{alt.hint}</p>
      </div>
      <button className={`switch ${soft ? 'on' : ''}`} role="switch" aria-checked={soft} aria-label={alt.label} onClick={() => setUi(alt.key, soft ? '' : '1')} />
    </>
  );
  const pick = (id: string) => update((d) => ({ ...d, settings: { ...d.settings, theme: id } }));
  const groups: [string, ThemeDef[]][] = [
    ['Dark', THEMES.filter((t) => t.dark === true)],
    ['Light', THEMES.filter((t) => t.dark === false)],
    ['Like the device', THEMES.filter((t) => t.dark === 'auto')],
  ];
  return (
    <div className="theme-picker" data-sid="theme-pick">
      {groups.map(([label, list]) => (
        <div key={label}>
          <p className="muted theme-group">{label}</p>
          <div className="theme-grid" role="radiogroup" aria-label={`Themes: ${label}`}>
            {list.map((t) => (
              <button key={t.id} role="radio" aria-checked={on === t.id} className={`theme-opt ${on === t.id ? 'on' : ''}`} onClick={() => pick(t.id)} title={t.blurb}>
                <span className="theme-swatch" style={{ background: swatch(t) }} />
                <span className="theme-name">{t.name}</span>
                <span className="muted theme-blurb">{t.blurb}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {on === 'moonglass' && <div className="set-row" data-sid="moon-soft">{altRow}</div>}
      {on === 'pine' && <div className="set-row" data-sid="pine-light">{altRow}</div>}
    </div>
  );
}

/** Settings → PDFs: highlights, link lines and the squeeze gesture (views/PdfView.tsx) */
function PdfSettings() {
  const { ui, setUi } = useUi();
  const row = (label: string, text: string, key: string, now: string, choices: [string, string][]) => (
    <>
      <div>
        <b>{label}</b>
        <p className="muted">{text}</p>
      </div>
      <div className="seg-pick" role="radiogroup" aria-label={label}>
        {choices.map(([v, l]) => (
          <button key={v} role="radio" aria-checked={now === v} className={now === v ? 'on' : ''} onClick={() => setUi(key, v)}>
            {l}
          </button>
        ))}
      </div>
    </>
  );
  return (
    <section className="set-group" data-sid="pdfs">
      <h2>PDFs</h2>
      <div className="set-row" data-sid="pdf-dock">
        {row('Tools', 'In a small bubble over the page: drag it to the bottom or to a side, and point at it to see more tools. Or fixed in the bar at the top.', DOCK_OFF, ui[DOCK_OFF] === '1' ? '1' : '0', [['0', 'Bubble'], ['1', 'Top bar']])}
      </div>
      <div className="set-row" data-sid="pdf-auto">
        {row('Highlights go to the workspace', 'With this on, every highlight you make also becomes a card on the workspace beside the PDF.', AUTO_EXCERPT, ui[AUTO_EXCERPT] === '1' ? '1' : '0', [['1', 'On'], ['0', 'Off']])}
      </div>
      <div className="set-row" data-sid="pdf-threads">
        {row('Lines from cards to their passage', 'A thin dotted line from an excerpt to where it stands in the PDF. Links you draw yourself always show.', THREADS, ['all', 'off'].includes(ui[THREADS]) ? ui[THREADS] : 'selected', [['selected', 'Picked card'], ['all', 'All'], ['off', 'None']])}
      </div>
      <div className="set-row" data-sid="pdf-pinch">
        {row('Pinch to squeeze', 'Put two fingers on the page, one above the other, and pinch: the part between them folds away. Pinching sideways, or when zoomed in, zooms as usual.', PINCH_FOLD, ui[PINCH_FOLD] === '0' ? '0' : '1', [['1', 'On'], ['0', 'Off']])}
      </div>
    </section>
  );
}

/** Settings → Comments: ask before marking a comment done (lib/comments.ts CONFIRM_KEY) */
function CommentSettings() {
  const { ui, setUi } = useUi();
  const on = ui['comments.confirmResolve'] === '1';
  const gone = ui['comments.showDeleted'] !== '0';
  const look = hiddenLook(ui);
  return (
    <section className="set-group" data-sid="comments">
      <h2>Comments</h2>
      <div className="set-row" data-sid="comments-confirm">
        <div>
          <b>Ask before marking a comment done</b>
          <p className="muted">{on ? 'A small dialog asks first when you tick a comment off.' : 'Ticking a comment off marks it done at once (with Undo).'} Done comments stay in the document’s comment history.</p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Ask before marking a comment done">
          {([true, false] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={on === v} className={on === v ? 'on' : ''} onClick={() => setUi('comments.confirmResolve', v ? '1' : '0')}>
              {v ? 'Ask' : 'Don’t ask'}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="comments-hidden">
        <div>
          <b>Hidden comments</b>
          <p className="muted">
            What stays beside the text when comments are hidden: {look === '' ? 'a small box at the edge that opens while you point at it.' : look === 'marks' ? 'a number beside the line. A click opens its comments, one line at a time.' : 'nothing, until you show them again.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Hidden comments">
          {HIDDEN_LOOKS.map(([v, name]) => (
            <button key={v} role="radio" aria-checked={look === v} className={look === v ? 'on' : ''} onClick={() => setUi(HIDDEN_KEY, v)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="set-row" data-sid="comments-deleted">
        <div>
          <b>Deleted comments in the history</b>
          <p className="muted">
            {gone ? 'The comment history lists deleted comments too, each with a button that restores it.' : 'The comment history leaves deleted comments out.'} They are kept either way, so
            turning this back on shows them again.
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Deleted comments in the history">
          {([true, false] as const).map((v) => (
            <button key={String(v)} role="radio" aria-checked={gone === v} className={gone === v ? 'on' : ''} onClick={() => setUi('comments.showDeleted', v ? '1' : '0')}>
              {v ? 'Show' : 'Hide'}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}


/** Settings → Notebooks: the paper new notebooks and "+ Page" use, imported custom papers (lib/notebook.ts), and how writing behaves (components/notebook/inkPrefs.ts) */
function NotebookSettings() {
  const pp = usePapers();
  const ink = useInkPrefs();
  return (
    <section className="set-group" id="notebooks" data-sid="notebooks">
      <h2>Notebooks</h2>
      <p className="muted">
        New notebooks and “+ Page” use this paper ({paperLabel(pp.paper, pp.papers)}). Import an image or a PDF page to use as your own paper; each page can still be changed in its ⋯ menu.
      </p>
      <div className="set-papers" data-sid="nb-paper">
        <PaperPicker value={pp.paper} papers={pp.papers} busy={pp.busy} onPick={pp.setDefault} onImport={() => void pp.importOne()} onRemove={(p) => void pp.remove(p)} />
      </div>
      <h3 className="set-sub">Writing</h3>
      <div className="set-ink" data-sid="nb-writing">
        <label className="ink-slider">
          <span>
            Smoothing <b>{Math.round(ink.prefs.smoothing * 100) || 'Off'}{ink.prefs.smoothing ? ' %' : ''}</b>
          </span>
          <input type="range" min={0} max={100} defaultValue={Math.round(ink.prefs.smoothing * 100)} onPointerUp={(e) => ink.set({ smoothing: Number(e.currentTarget.value) / 100 })} onKeyUp={(e) => ink.set({ smoothing: Number(e.currentTarget.value) / 100 })} aria-label="Smoothing" />
        </label>
        <Toggle on={ink.prefs.tidy} onChange={(v) => ink.set({ tidy: v })} label="Tidy handwriting" hint="Words you write are levelled, smoothed and set on the line a moment later (⌘Z undoes it)" />
        <Toggle on={ink.prefs.holdToShape} onChange={(v) => ink.set({ holdToShape: v })} label="Hold to make a shape" hint="Keep the pen still at the end of a line, circle or box and it becomes a perfect one" />
        <Toggle on={ink.device.finger} onChange={(v) => ink.setDevice({ finger: v })} label="Draw with a finger (this device)" hint="Off: only the Apple Pencil draws; fingers scroll, pinch and tap" />
        <Toggle on={ink.prefs.taps} onChange={(v) => ink.set({ taps: v })} label="Double tap with two fingers undoes, with three fingers redoes" />
      </div>
    </section>
  );
}
