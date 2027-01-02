/*
 * Settings page map (pure): the categories in the Settings menu, the sections in each, and one entry per setting so the
 * search on the Settings page (and ⌘K "Settings: …") can find a setting by its name or a word for it. Every section and
 * row on the page carries `data-sid` = its id here, so the page can scroll to it and flash it. When a setting is added to
 * the page, add it here too (tests/settingsIndex.test.ts checks the ids are unique and every entry has a known section).
 */

export type SettingsCat = 'look' | 'notes' | 'cards' | 'shortcuts' | 'claude' | 'calendar' | 'connections' | 'data';

export interface SettingsCatDef {
  id: SettingsCat;
  label: string;
  icon: string;
  blurb: string;
}

export const SETTINGS_CATS: SettingsCatDef[] = [
  { id: 'look', label: 'Appearance', icon: 'palette', blurb: 'Design, colour theme and app logo' },
  { id: 'notes', label: 'Notes and documents', icon: 'page', blurb: 'Notes, comments, PDFs and notebooks' },
  { id: 'cards', label: 'Flashcards', icon: 'cards', blurb: 'Review options moved to the Flashcards page' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'sliders', blurb: 'Favourite actions and page keys' },
  { id: 'claude', label: 'Claude', icon: 'sparkle', blurb: 'Deck Tailor and the connector' },
  { id: 'calendar', label: 'MyCalendar', icon: 'calendar', blurb: 'Uni tasks, habits, timetable, exams and focus time' },
  { id: 'connections', label: 'Sync', icon: 'loop', blurb: 'Azure sync with your other devices' },
  { id: 'data', label: 'Data and backups', icon: 'download', blurb: 'Backups, Bin, demo mode, data folder' },
];

export interface SettingsSection {
  id: string;
  cat: SettingsCat;
  label: string;
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: 'design', cat: 'look', label: 'Design' },
  { id: 'theme', cat: 'look', label: 'Theme' },
  { id: 'app-logo', cat: 'look', label: 'App logo' },
  { id: 'notes', cat: 'notes', label: 'Notes' },
  { id: 'comments', cat: 'notes', label: 'Comments' },
  { id: 'pdfs', cat: 'notes', label: 'PDFs' },
  { id: 'notebooks', cat: 'notes', label: 'Notebooks' },
  { id: 'flashcards', cat: 'cards', label: 'Flashcards' },
  { id: 'focus', cat: 'cards', label: 'Focus timer' },
  { id: 'shortcuts', cat: 'shortcuts', label: 'Shortcuts' },
  { id: 'claude', cat: 'claude', label: 'Claude (Deck Tailor)' },
  { id: 'connector', cat: 'claude', label: 'Claude connector' },
  { id: 'sync', cat: 'connections', label: 'Sync' },
  { id: 'mycalendar', cat: 'calendar', label: 'MyCalendar' },
  { id: 'backups', cat: 'data', label: 'Backups and Bin' },
  { id: 'demo', cat: 'data', label: 'Demo mode' },
  { id: 'data', cat: 'data', label: 'Data' },
];

export interface SettingEntry {
  id: string;
  section: string;
  label: string;
  hint?: string;
  keywords?: string;
  /** only on the iPad / iPhone */
  native?: boolean;
  /** only on the iPad */
  tablet?: boolean;
  /** only on the Mac and in the browser */
  desktop?: boolean;
}

export const SETTINGS: SettingEntry[] = [
  { id: 'design-pick', section: 'design', label: 'Design', hint: 'A · Rail, B · Bold or C · Ribbed Glass', keywords: 'layout rail bold launcher ribbed glass sidebar look appearance' },
  { id: 'start-page', section: 'design', label: 'Home', hint: 'Four fixed pages, or up to five of your own', keywords: 'start page home own custom widgets profiles screens layout cards due today notes timeline preview' },
  { id: 'menu-bar', tablet: true, section: 'design', label: 'Menu bar', hint: 'Top, bottom, left or right, or drag it there', keywords: 'ipad tab bar position move dock edge floating sidebar full screen' },
  { id: 'bold-collapse', section: 'design', label: 'Auto collapse the sidebar', hint: 'Design B: slim until you point at it, or always open', keywords: 'sidebar static hover minimize slim bold' },
  { id: 'bar-slim', desktop: true, section: 'design', label: 'Folders and files in the closed sidebar', hint: 'Design B: short names below the icons, or only the menu', keywords: 'sidebar slim collapsed listing tree hide letters bold preview' },
  { id: 'bar-files', desktop: true, section: 'design', label: 'Files and notes in the closed sidebar', hint: 'Design B: small grey letters between the folders', keywords: 'sidebar slim collapsed pinned notes files letters grey bold' },
  { id: 'bar-place', desktop: true, section: 'design', label: 'Names in their place in the closed sidebar', hint: 'Design B: at the height of the open sidebar, or a list from the top', keywords: 'sidebar slim collapsed position height order list folders bold' },
  { id: 'bar-open', desktop: true, section: 'design', label: 'Folders and files in the open sidebar', hint: 'Design B: the tree below the menu, or only the menu', keywords: 'sidebar expanded listing tree navigator hide bold' },
  { id: 'bold-accents', section: 'design', label: 'Colour accents', hint: 'Design B: small touches of colour for folders, collections and files', keywords: 'colour color accent subtle bold tint dots' },
  { id: 'bold-metal', section: 'design', label: 'Moving metal', hint: 'Design B: a metallic shimmer on buttons and selections', keywords: 'metallic animation liquid shimmer bold button selection effect' },
  { id: 'theme-pick', section: 'theme', label: 'Colour theme', hint: 'Eclipse, Prism, Moon Garden, Espresso, Daylight and more', keywords: 'colour color dark light mode palette look' },
  { id: 'moon-soft', section: 'theme', label: 'Moon Garden in low contrast', hint: 'The lighter wall of its first version (while Moon Garden is on)', keywords: 'moon garden contrast soft old light wall theme' },
  { id: 'pine-light', section: 'theme', label: 'Pine with light green', hint: 'Pale green buttons instead of the deep green (while Pine is on)', keywords: 'pine light green sage accent secondary colour theme' },
  { id: 'logo-pick', section: 'app-logo', label: 'App logo', hint: 'μ logos or the classic book', keywords: 'icon mu μ mew favicon brand dock home screen app icon' },
  { id: 'left-off', section: 'notes', label: 'Where you left off', hint: 'A line and bubble where you stopped reading a document', keywords: 'left off last position resume reading marker bookmark line bubble jump pdf page arrow down key' },
  { id: 'autocorrect', section: 'notes', label: 'Automatic corrections', hint: '!= becomes ≠ while you type, Esc takes it back', keywords: 'autocorrect auto correct replace symbols arrow not equal typing math' },
  { id: 'toolbox', section: 'notes', label: 'Button box', hint: 'The box for folded buttons at the top right of a document: hover or locked', keywords: 'toolbar buttons collapse expand arrow hover lock dynamic drag box top right' },
  { id: 'notes-page', section: 'notes', label: 'Notes start page', hint: 'Headlines or text, quick note open, temporary notes, rows', keywords: 'headlines preview body text pinned latest rows temporary quick note wheel home' },
  { id: 'collections-open', section: 'notes', label: 'Collections when you point at them', hint: 'Half circle or row; spread, note size and how many notes', keywords: 'collection stack hover fan half circle arc row spread size number notes sliders preview' },
  { id: 'doc-links', section: 'notes', label: 'Links to other documents', hint: 'Open them in a split window or in the same window', keywords: 'link wiki page document open split window beside tab click' },
  { id: 'line-spacing', section: 'notes', label: 'Line spacing', hint: 'Tight or roomy lines in notes', keywords: 'enter paragraph gap spacing editor text' },
  { id: 'comments-confirm', section: 'comments', label: 'Ask before marking a comment done', keywords: 'resolve confirm done tick comments' },
  { id: 'comments-hidden', section: 'comments', label: 'Hidden comments', keywords: 'collapsed look boxes icons numbers marks margin nothing hide comments' },
  { id: 'comments-deleted', section: 'comments', label: 'Deleted comments in the history', keywords: 'deleted removed restore comment history' },
  { id: 'pdf-auto', section: 'pdfs', label: 'Highlights go to the workspace', hint: 'Every highlight in a PDF also becomes a card', keywords: 'pdf auto excerpt highlight card liquidtext annotation' },
  { id: 'pdf-threads', section: 'pdfs', label: 'Lines from cards to their passage', hint: 'For the picked card, all of them, or none', keywords: 'pdf workspace thread line excerpt source link liquidtext' },
  { id: 'pdf-pinch', section: 'pdfs', label: 'Pinch to squeeze', hint: 'Two fingers above each other fold the part between them away', keywords: 'pdf fold squeeze pinch gesture touch pages together liquidtext' },
  { id: 'pdf-dock', section: 'pdfs', label: 'Tools', hint: 'In a floating bubble you can drag to an edge, or in the bar at the top', keywords: 'pdf toolbar dock floating bubble tools pen highlighter position bottom side' },
  { id: 'nb-paper', section: 'notebooks', label: 'Paper for new notebooks', hint: 'Lined, grid, dark or your own', keywords: 'notebook paper template lined grid dotted dark custom import background page' },
  { id: 'nb-writing', section: 'notebooks', label: 'Writing', hint: 'Smoothing, tidy handwriting, shapes, finger drawing', keywords: 'pencil pen ink smoothing tidy handwriting shape finger palm undo redo taps stabiliser' },
  { id: 'new-per-day', section: 'flashcards', label: 'New cards per day', hint: 'Now in Flashcards → Review options', keywords: 'review limit daily new cards srs options order per set superset' },
  { id: 'card-audio', section: 'flashcards', label: 'Audio', hint: 'Play a card’s audio automatically or manually', keywords: 'sound audio play autoplay automatic manual replay voice pronunciation listen anki' },
  { id: 'card-audio-restore', section: 'flashcards', label: 'Audio for cards imported earlier', hint: 'Give Anki cards their sounds back', keywords: 'sound audio anki restore missing imported apkg' },
  { id: 'highlights', section: 'flashcards', label: 'Highlights', hint: 'Marker or reveal, letter stretch, cursor speed', keywords: 'highlight marker reveal stretch speed shimmer cursor' },
  { id: 'favorites', section: 'shortcuts', label: 'Favourite actions', hint: '⌘1 … ⌘0, also a fixed note', keywords: 'favourite favorite star hotkey keys fixed note command' },
  { id: 'nav-keys', section: 'shortcuts', label: 'Go to a page', hint: 'Page keys like ⌥⌘S', keywords: 'keyboard shortcut letters navigation page keys' },
  { id: 'claude-status', section: 'claude', label: 'Claude status', hint: 'Claude Code login or API key', keywords: 'claude code login cli deck tailor ai' },
  { id: 'api-key', section: 'claude', label: 'Anthropic API key', keywords: 'key anthropic api secret claude' },
  { id: 'connector-desktop', section: 'connector', label: 'Connector for the Claude desktop app', keywords: 'mcp my-study claude desktop config json connector' },
  { id: 'connector-code', section: 'connector', label: 'Connector for Claude Code', keywords: 'mcp my-study claude code command connector' },
  { id: 'sync-on', section: 'sync', label: 'Sync with the cloud', hint: 'Azure storage, all your devices', keywords: 'sync azure cloud devices ipad iphone' },
  { id: 'sync-devices', section: 'sync', label: 'Other devices', hint: 'Cross-device sync with iPad, iPhone, other Macs', keywords: 'cross-device ipad iphone mac devices connect sync' },
  { id: 'sync-storage', section: 'sync', label: 'Storage on this device', hint: 'All files here, last 30 days, or all in the cloud', keywords: 'storage offline local download space cloud files recent' },
  { id: 'sync-code', section: 'sync', label: 'Connection code', hint: 'Connect the iPad or iPhone', keywords: 'ipad iphone device code connect pair' },
  { id: 'sync-url', section: 'sync', label: 'Backend address', keywords: 'azure function url address server' },
  { id: 'sync-key', section: 'sync', label: 'Access key', keywords: 'azure token key secret' },
  { id: 'reminder', native: true, section: 'flashcards', label: 'Daily reminder', hint: 'iPhone and iPad', keywords: 'notification remind time cards due widget home screen' },
  { id: 'focus-calendar', section: 'mycalendar', label: 'Focus time', hint: 'Write finished rounds to MyCalendar as appointments', keywords: 'focus timer pomodoro appointment calendar study time write' },
  { id: 'focus-sound', section: 'focus', label: 'Sound at the end of a round', keywords: 'focus timer pomodoro chime bell mute quiet' },
  { id: 'calendar-link', section: 'mycalendar', label: 'Link to MyCalendar', hint: 'Everything on or off, and the setup step by step', keywords: 'mycalendar calendar connect connection setup wizard step on off' },
  { id: 'calendar-uni', section: 'mycalendar', label: 'Uni tasks', hint: 'Check them off when a document is reviewed or a lecture worked through', keywords: 'mycalendar uni tasks tick rework lecture reviewed' },
  { id: 'calendar-habit', section: 'mycalendar', label: 'Habits', hint: 'Tick a habit when you have studied: due cards, one set, a project, anything', keywords: 'mycalendar habit counts streak studied anything every due card deck set project quiz focus read done tick' },
  { id: 'calendar-dates', section: 'mycalendar', label: 'Lectures and appointments', hint: 'Projects follow the uni timetable, today on Home', keywords: 'mycalendar courses timetable appointments today lectures exercises schedule' },
  { id: 'calendar-study', section: 'mycalendar', label: 'Study tasks', hint: 'What your projects have planned, on MyCalendar’s Today page', keywords: 'mycalendar due tasks today plan send show project' },
  { id: 'calendar-exams', section: 'mycalendar', label: 'Exams', hint: 'Taken from MyCalendar for projects and exam plans', keywords: 'mycalendar exam klausur test date' },
  { id: 'backup-remind', section: 'backups', label: 'Monthly backup reminder', keywords: 'backup nudge reminder month' },
  { id: 'backup-now', section: 'backups', label: 'Back up now', keywords: 'backup copy drive volume export' },
  { id: 'backup-restore', section: 'backups', label: 'Restore from a backup', keywords: 'restore backup recover' },
  { id: 'bin', section: 'backups', label: 'Bin', hint: 'Deleted things, kept 14 days', keywords: 'trash deleted bin restore' },
  { id: 'demo-on', section: 'demo', label: 'Demo mode', hint: 'Sample data in this window only', keywords: 'demo sample example try' },
  { id: 'demo-examples', section: 'demo', label: 'Remove the examples', keywords: 'examples welcome seed remove' },
  { id: 'data-folder', section: 'data', label: 'Where your data is saved', keywords: 'data folder file location path offline storage' },
];

export function sectionOf(id: string): SettingsSection | undefined {
  const s = SETTINGS_SECTIONS.find((x) => x.id === id);
  if (s) return s;
  const e = SETTINGS.find((x) => x.id === id);
  return e ? SETTINGS_SECTIONS.find((x) => x.id === e.section) : undefined;
}

/** the category a section or setting id belongs to (or `cat:<category>` itself) */
export function catOf(id: string): SettingsCat | undefined {
  if (id.startsWith('cat:')) return SETTINGS_CATS.find((c) => `cat:${c.id}` === id)?.id;
  return sectionOf(id)?.cat;
}

export function catLabel(id: SettingsCat): string {
  return SETTINGS_CATS.find((c) => c.id === id)?.label ?? '';
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '');

export interface SettingHit {
  entry: SettingEntry;
  section: SettingsSection;
  score: number;
}

/**
 * Settings matching a query: every word must appear in the label, hint, keywords, section or category name. Ranked by
 * where it matched (label start > label > section > the rest), then by page order.
 */
export function searchSettings(q: string): SettingHit[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: SettingHit[] = [];
  SETTINGS.forEach((entry, order) => {
    if (entry.native && (typeof document === 'undefined' || document.documentElement.dataset.native !== '1')) return;
    if (entry.desktop && typeof document !== 'undefined' && document.documentElement.dataset.native === '1') return;
    if (entry.tablet && (typeof document === 'undefined' || document.documentElement.dataset.native !== '1' || document.documentElement.dataset.device !== 'tablet')) return;
    const section = SETTINGS_SECTIONS.find((s) => s.id === entry.section);
    if (!section) return;
    const label = norm(entry.label);
    const sec = norm(section.label);
    const all = [label, norm(entry.hint ?? ''), norm(entry.keywords ?? ''), sec, norm(catLabel(section.cat))].join(' ');
    let score = 0;
    for (const w of words) {
      if (!all.includes(w)) return;
      score += label.startsWith(w) ? 8 : new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label) ? 6 : label.includes(w) ? 4 : sec.includes(w) ? 3 : 1;
    }
    out.push({ entry, section, score: score * 1000 - order });
  });
  return out.sort((a, b) => b.score - a.score);
}

/* ---- going to a setting from elsewhere (⌘K actions, links): nav.go('settings') + this target ---- */

let pending: string | null = null;
const EVT = 'mystudy:settings-target';

/** ask the Settings page to show this section / setting (it picks the category, scrolls there and flashes it) */
export function requestSettings(target: string) {
  pending = target;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EVT));
}

/** the Settings page takes the waiting target (once) */
export function takeSettingsTarget(): string | null {
  const t = pending;
  pending = null;
  return t;
}

export function onSettingsTarget(fn: () => void): () => void {
  window.addEventListener(EVT, fn);
  return () => window.removeEventListener(EVT, fn);
}
