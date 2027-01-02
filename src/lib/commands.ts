/*
 * Everything the app can DO, as searchable actions — shown in the ⌘K spotlight
 * (all designs) under the "Actions" filter.
 *
 * ⚠ When you add a feature, add its actions here (title in the words a user would type, keywords for other words they
 * might use). The search picks them up automatically; `when` hides an action that doesn't apply right now.
 */
import type { Dataset, Design, ProjectWhole } from '../types';
import { openCalendarSetup } from '../components/CalendarSetup';
import { HOMES, HOME_STYLE, homeStyle, TERM_DATES, TERM_DAYS, TERM_VIEW, withHome } from './home';
import { activeProfile, MAX_PROFILES, nextProfile, pickProfile, PROFILE, profilesOf, showFixed } from './homeGrid';
import { homeBus } from './homeBus';
import { lectureProject, rolesOf } from './projects';
import { leftOver } from './projectLeft';
import { openArrange, openNames, openCatchUp, openLeftOver, openProjectFiles, openProjectWizard, openTemplates, sendWhole } from './projectBus';
import { pickProjects } from './projectFiles';
import { PLAN_VIEW, PROJECTS_TAB } from './projectBoard';
import { PROJECT_VIEW } from './projectList';
import { finishProject, reopenProject } from './projectWeek';
import { openProjectExport } from '../components/ProjectExport';
import { SOFT, THEMES, themeOf, withDesign } from './themes';
import { BAR_FILES, BAR_OPEN, BAR_PLACE, BAR_SLIM, BOLD_ACCENTS, BOLD_COLLAPSE, BOLD_METAL } from './bold';
import { CARDS_AUTO, CARDS_FOLDED, CARDS_VIEW, CARDS_WHEEL, cardsAuto, cardsView, cardsWheel, NOTES_LATEST_ROWS, NOTES_PIN_ROWS, NOTES_QUICK_OPEN, NOTES_SHOW, NOTES_TEMP, QUIZ_VIEW, quizView, RECENT_ROWS, RECENT_VIEW, recentView } from './homePrefs';
import { SIDE_HIDDEN } from './oneSidebar';
import type { useNav } from '../nav';
import { allGroups, type useWorkspace, type Group, type Node as WsNode } from '../workspace';
import { openExport } from '../components/openExport';
import { showBacklinks } from '../components/Backlinks';
import { backlinksOf } from './backlinks';
import { openUniLink, toggleReview } from '../components/ReviewStatus';
import { createFolder, importLibraryFiles, isCardFile } from './actions';
import { DECK_COLORS } from './palette';
import { addPaper, createNotebook, importPaper } from './notebook';
import { notebookCmd } from './notebookBus';
import { takesPins } from './pins';
import { revealInNavigator, setStar, showFolder } from './explorer';
import { queueFor } from './derived';
import { emptyBin } from './bin';
import { hasEditor, runEditorCmd, switchNoteView, toggleNoteWide } from './editorBus';
import { DEFAULT_LOGO, LOGOS, LOGO_KEY, logoById } from './logos';
import { MAX_FAVORITES, NOTE_FAV, favKeyLabel, navKeyLabel, noteOfFav, parseFavorites } from './shortcuts';
import { lineGenKeyLabel } from './lineGen';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import { pendingImport } from '../components/Workshop';
import { audioMode } from './sounds';
import { restoreSoundsFromFile } from './ankiAudio';
import { openCardStats } from '../pages/Flashcards';
import { pendingSelect, SELECT_EVENT } from '../components/QuizSelection';
import { openCreateQuiz, pendingCreate, pendingSession, REVIEW_SIDE } from '../pages/Practise';
import { newGroup, pickedDeckIds, PICK_KEY } from './supersets';
import { openBackupDialog, openRestoreDialog } from '../components/Backup';
import { NATIVE } from '../native/platform';
import { DOCK_KEY, dockOf, DOCKS, SIDE_KEY } from './menuBar';
import { COLL_OPEN, collOpen } from './collectionFan';
import { canPickFolder, pickFolder } from './readFolder';
import { openImport } from '../components/ImportDialog';
import { newLibraryPage } from '../components/NewFileMenu';
import { downloadAllFiles, saveSync, syncNow, syncStatus } from './syncClient';
import { hasExamples, removeExamples } from './seed';
import { DEMO } from '../demo';

import { HOUR } from './spaces';
import { newNote } from './notes';
import { openQuickNote, pickSidebarNote, pinToSidebar } from '../components/notes/QuickNote';
import { moveSidebar, sidebarIds } from './sidebarNotes';
import { openCollectionList } from '../components/notes/Collections';
import { openNoteExport } from '../components/notes/ExportDialog';
import { openVersions } from '../components/Versions';
import { openNoteImport } from '../components/notes/ImportNotes';
import { clearNoteSelection, toggleSelectMode } from '../components/notes/Selection';
import { openNotebookExport } from '../components/NotebookExport';
import { openPdfExport } from '../components/PdfExport';
import { openSetAside } from '../components/SetAside';
import { openExamDialog } from '../components/ExamDialog';
import { lectureOf } from './lectures';
import { focusRunning, startFocus, stopFocus } from '../components/FocusTimer';
import { openStudyOptions } from '../components/StudyOptions';
import { SPEAK_EVENT } from './speech';
import { openCardFromSelection } from '../components/CardFromText';
import { openCardExport } from '../components/CardExport';
import { openHideParts } from '../components/HideParts';
import { canShareFiles } from './notebookExport';

const addNote = (c: ActionCtx, patch: Parameters<typeof newNote>[0] = {}) => {
  const n = newNote(patch);
  c.update((d) => ({ ...d, items: [...d.items, n] }));
  c.nav.openPage(n.id);
};

import { foldAll, lockAll } from '../components/HeadingFolds';
import { SETTINGS_CATS, SETTINGS_SECTIONS, requestSettings } from './settingsIndex';
import { commentOnSelection } from '../components/Comments';
import { startSpotComment } from '../components/Pins';
import { askAboutSelection, askFromContext } from '../components/AskClaude';
import { askAboutPicture, commentOnPicture, copyPicture, hidePictureParts, pickedPicture } from '../components/PictureMenu';
import { openWriter } from '../components/Writer';
import { openLibraryAsk } from '../components/LibraryAsk';
import { LINKS_KEY, linksSplit } from './docLinks';
import { AUTOCORRECT_KEY, autocorrectOn } from './autocorrect';
import { BAR_DEFAULTS, TOOLBOX_MODE, TOOLBOX_OPEN, rowKey, toolboxKey, type BarKind } from './toolbox';
import { HIDDEN_KEY, HIDDEN_LOOKS, hiddenLook, RESOLVED_KEY as COMMENTS_RESOLVED, SHOW_KEY as COMMENTS_SHOW, shown as shownComments } from './comments';
import { findIsOpen, findStep, openFind } from '../components/FindBar';
import { canJumpToLeftOff, jumpToLeftOff } from '../components/LeftOff';
import { LEFT_OFF_KEY, leftOffShown } from './leftOff';
import { isMacPlatform } from './platform';
import { pickFiles } from './pickFiles';
import { pdfCmd, type PdfCommand } from './pdfBus';
const FMOD = isMacPlatform ? '⌘' : 'Ctrl+';

/** the note open in front: in Notes, or the active tab of the focused Library group */
function openNoteId(c: ActionCtx): string {
  if (c.nav.page === 'pages') return c.nav.pageId;
  if (c.nav.page !== 'library') return '';
  const { root, floats, focus } = c.ws.ws;
  const find = (n: WsNode | null): Group | null => (!n ? null : n.type === 'group' ? (n.id === focus ? n : null) : (find(n.a) ?? find(n.b)));
  const g = find(root) ?? floats.find((f) => f.group.id === focus)?.group;
  const tab = g?.tabs.find((t) => t.id === g.active);
  return tab?.kind === 'item' && c.data.items.find((i) => i.id === tab.ref)?.kind === 'note' ? tab.ref : '';
}

/** the file in the focused Library window */
/** the focused window shows a notebook */
const notebookFocused = (c: ActionCtx) => {
  const id = focusedItem(c);
  return !!id && c.data.items.find((i) => i.id === id)?.kind === 'notebook';
};

/** the focused window shows a notebook or a picture (comments on a spot) */
const pinsFocused = (c: ActionCtx) => {
  const id = focusedItem(c);
  const i = id ? c.data.items.find((x) => x.id === id) : undefined;
  return !!i && takesPins(i);
};

const pdfFocused = (c: ActionCtx) => {
  const id = focusedItem(c);
  return !!id && c.data.items.find((i) => i.id === id)?.kind === 'pdf';
};

/** the document open in front, for the focus timer */
export const openDocumentId = (c: ActionCtx): string | undefined => linkTarget(c) || undefined;

const focusedItem = (c: ActionCtx): string | undefined => {
  const { ws } = c.ws;
  const find = (n: typeof ws.root): string | undefined => {
    if (!n) return undefined;
    if (n.type === 'group') return n.id === ws.focus ? n.tabs.find((t) => t.id === n.active && t.kind === 'item')?.ref : undefined;
    return find(n.a) ?? find(n.b);
  };
  return [ws.root, ...ws.floats.map((f) => f.group)].map(find).find(Boolean);
};

/** the tab in front of the focused window, if it shows something the back arrow can close */
const fileTab = (c: ActionCtx): string | undefined => {
  const { ws } = c.ws;
  const g = allGroups(ws).find((x) => x.id === ws.focus);
  const t = g?.tabs.find((x) => x.id === g.active);
  return t && t.kind !== 'home' && t.kind !== 'files' ? t.id : undefined;
};

/** the tab in front of the focused window and where "one to the left / right" is, if it can move there */
const frontTab = (c: ActionCtx, dir: -1 | 1): { tabId: string; groupId: string; index: number } | undefined => {
  const { ws } = c.ws;
  const all: WsNode[] = [ws.root, ...ws.floats.map((f) => f.group)].filter(Boolean) as WsNode[];
  while (all.length) {
    const n = all.pop()!;
    if (n.type !== 'group') all.push(n.a, n.b);
    else if (n.id === ws.focus) {
      const i = n.tabs.findIndex((t) => t.id === n.active);
      if (i < 0 || !n.tabs[i + dir]) return undefined;
      return { tabId: n.active, groupId: n.id, index: dir < 0 ? i - 1 : i + 2 };
    }
  }
  return undefined;
};

/** the notebook to export: the one in the focused window, else the one used last */
/** the document open in front: the Notes page, or the focused Library tab */
const linkTarget = (c: ActionCtx): string => openNoteId(c) || (c.nav.page === 'library' ? (focusedItem(c) ?? '') : '');

const exportTarget = (c: ActionCtx): string | undefined => {
  const f = focusedItem(c);
  if (f && c.data.items.some((i) => i.id === f && i.kind === 'notebook')) return f;
  return c.data.items.filter((i) => i.kind === 'notebook' && !i.space).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]?.id;
};

export interface ActionCtx {
  data: Dataset;
  update: (fn: (d: Dataset) => Dataset) => void;
  nav: ReturnType<typeof useNav>;
  ws: ReturnType<typeof useWorkspace>;
  setUi: (key: string, value: string) => void;
  /** demo mode (sample data in memory only, store.tsx) */
  demo: boolean;
  setDemo: (on: boolean) => void;
}

export interface Action {
  id: string;
  title: string;
  /** one short line under the title */
  hint?: string;
  icon: string;
  keywords?: string;
  /** shortcut shown on the right */
  keys?: string;
  when?: (c: ActionCtx) => boolean;
  run: (c: ActionCtx) => void;
}

export { pickFiles };

/** ⌘K → the review on screen edits its current card (components/Review.tsx) */
export const EDIT_CARD_EVENT = 'mystudy:edit-card';
/** ⌘K → the review on screen takes its card out of rotation */
export const CARD_OFF_EVENT = 'mystudy:card-off';
/** ⌘K → the review on screen takes back the last rating */
export const UNDO_RATING_EVENT = 'mystudy:undo-rating';

/** library files go to the Library, card files to the Workshop's import */
export async function importAny(c: Pick<ActionCtx, 'update' | 'nav'>, files: File[]) {
  const cards = files.filter((f) => isCardFile(f.name));
  const lib = files.filter((f) => !isCardFile(f.name));
  if (lib.length) {
    const ids = await importLibraryFiles(c.update, lib, null);
    if (ids[0]) c.nav.openItem(ids[0]);
  }
  if (cards.length) {
    pendingImport.files = cards;
    c.nav.openWorkshop({ panel: 'import' });
  }
}

const design = (id: Design, name: string, hint: string): Action => ({
  id: `design-${id}`,
  title: `Switch to design ${name}`,
  hint,
  icon: 'sparkle',
  keywords: 'layout look appearance design style rail bold launcher ribbed glass sidebar black a b c',
  when: (c) => c.data.settings.design !== id,
  run: (c) => c.update((d) => ({ ...d, settings: withDesign(d.settings, id) })),
});

/** an option in settings.ui that is on or off; `def` = on when it was never set, `vals` = what is stored for on / off */
const uiSwitch = (id: string, title: string, hint: string, icon: string, keywords: string, key: string, def: boolean, said: [string, string], when?: Action['when'], vals: [string, string] = ['1', '0']): Action => ({
  id,
  title,
  hint: hint || undefined,
  icon,
  keywords,
  when,
  run: (c) => {
    const cur = c.data.settings.ui[key];
    const on = !(def ? cur !== vals[1] : cur === vals[0]);
    c.setUi(key, vals[on ? 0 : 1]);
    toast(said[on ? 0 : 1]);
  },
});

/** the project that is open, else the first one */
/** its page, and there the window that asks for a text over everything */
const openWhole = (c: ActionCtx, what: ProjectWhole | '') => (c.nav.openStudy('project', currentProject(c)), window.setTimeout(() => sendWhole(what), 120));
const currentProject = (c: ActionCtx) => (c.nav.page === 'project' && c.nav.studyId.split('#')[0]) || c.data.projects?.[0]?.id || '';

/** the project whose lecture the open document is part of */
const roleProject = (c: ActionCtx) => {
  const id = focusedItem(c);
  const p = id ? lectureProject(c.data, id) : undefined;
  return p && rolesOf(p, p.sessions.find((s) => s.itemIds?.includes(id!))).length ? p : undefined;
};

/** the four Home pages (lib/home.ts); 'start-cards' and 'design-glass' keep old ids so ⌘1 … ⌘0 favourites still work */
const HOME_IDS = { panels: 'start-cards', number: 'design-glass', timeline: 'home-timeline', projects: 'home-projects' } as const;
const homeActions: Action[] = HOMES.map((h) => ({
  id: HOME_IDS[h.id],
  title: `Home ${h.letter}: ${h.name}`,
  hint: h.desc,
  icon: 'home',
  keywords: 'home start page layout design cards due today notes term projects a b c d',
  when: (c) => !!activeProfile(c.data.settings.ui) || homeStyle(c.data.settings, c.data.projects) !== h.id,
  run: (c) => c.update((d) => ({ ...d, settings: showFixed(withHome(d.settings, h.id, d.projects)) })),
}));
/** own start screens (lib/homeGrid.ts); starred ones get ⌘1 … ⌘0 like any action */
const ownScreens: Action[] = [
  { id: 'screen-edit', title: 'Customize the start screen', hint: 'Add, move and resize its widgets', icon: 'edit', keywords: 'home start page widgets arrange layout modular edit own', run: (c) => (c.nav.go('start'), homeBus.ask('edit')) },
  { id: 'screen-new', title: 'New start screen', hint: `Up to ${MAX_PROFILES}, switched under Customize`, icon: 'plus', keywords: 'home profile front page widgets own another', when: (c) => profilesOf(c.data.settings.ui).length < MAX_PROFILES, run: (c) => (c.nav.go('start'), homeBus.ask('new')) },
  { id: 'screen-next', title: 'Next start screen', hint: 'The fixed page, then your own ones', icon: 'home', keywords: 'home profile switch front page', when: (c) => profilesOf(c.data.settings.ui).length > 0, run: (c) => (c.update((d) => ({ ...d, settings: nextProfile(d.settings) })), c.nav.go('start')) },
  ...Array.from({ length: MAX_PROFILES }, (_, n): Action => ({
    id: `screen-${n + 1}`,
    title: `Start screen ${n + 1}`,
    hint: 'One of your own, in the order at the top of Home',
    icon: 'home',
    keywords: 'home profile switch front page own',
    when: (c) => profilesOf(c.data.settings.ui).length > n,
    run: (c) => (c.update((d) => ({ ...d, settings: pickProfile(d.settings, profilesOf(d.settings.ui)[n]?.id ?? '') })), c.nav.go('start')),
  })),
];

/** open Settings at a category, section or setting (lib/settingsIndex.ts ids); 'search' focuses the settings search */
export function openSettings(c: Pick<ActionCtx, 'nav'>, target: string) {
  c.nav.go('settings');
  requestSettings(target);
}

/** one action per Settings category, plus the settings search */
const settingsActions: Action[] = [
  {
    id: 'settings-search',
    title: 'Search settings',
    hint: 'Find a setting by name',
    icon: 'settings',
    keywords: 'settings preferences options find search filter',
    run: (c) => openSettings(c, 'search'),
  },
  ...SETTINGS_CATS.map(
    (cat): Action => ({
      id: `settings-${cat.id}`,
      title: `Settings: ${cat.label}`,
      hint: cat.blurb,
      icon: 'settings',
      keywords: `settings preferences options ${cat.blurb.toLowerCase()} ${SETTINGS_SECTIONS.filter((s) => s.cat === cat.id)
        .map((s) => s.label.toLowerCase())
        .join(' ')}`,
      run: (c) => openSettings(c, `cat:${cat.id}`),
    }),
  ),
];

/** one action per colour theme (lib/themes.ts) */
const themeActions: Action[] = THEMES.map((t) => ({
  id: `theme-${t.id}`,
  title: `Theme: ${t.name}`,
  hint: t.blurb,
  icon: 'sparkle',
  keywords: `colour color theme palette appearance look ${t.dark === true ? 'dark' : t.dark === false ? 'light' : 'black white'}`,
  when: (c) => themeOf(c.data.settings).id !== t.id,
  run: (c) => c.update((d) => ({ ...d, settings: { ...d.settings, theme: t.id } })),
}));

const onTablet = () => document.documentElement.dataset.native === '1' && document.documentElement.dataset.device === 'tablet';
/** the iPad's floating file menu (src/native/FilesFloat.tsx), in the Library */
const showFiles = (c: ActionCtx) => {
  if (c.nav.page !== 'library') c.nav.go('library');
  window.setTimeout(() => window.dispatchEvent(new CustomEvent('mystudy:files')), c.nav.page === 'library' ? 0 : 350);
};
/** the middle of about a second of frames */
const frameRate = () =>
  new Promise<number>((done) => {
    const gaps: number[] = [];
    let last = 0;
    const next = (t: number) => {
      if (last) gaps.push(t - last);
      last = t;
      if (gaps.length < 90) requestAnimationFrame(next);
      else done(Math.round(1000 / gaps.sort((a, b) => a - b)[45]));
    };
    // after the search window has closed
    window.setTimeout(() => requestAnimationFrame(next), 400);
  });

export const ACTIONS: Action[] = [
  { id: 'review-edit-card', title: 'Edit the card in review', hint: 'While a flashcard review is open', icon: 'edit', keywords: 'flashcard edit current card fix typo', run: () => void window.dispatchEvent(new CustomEvent(EDIT_CARD_EVENT)) },
  { id: 'review-card-off', title: 'Take the card out of rotation', hint: 'While a flashcard review is open: it stays in its set and is not asked again', icon: 'eye', keywords: 'suspend deactivate skip forever flashcard exclude', keys: '⇧@', run: () => void window.dispatchEvent(new CustomEvent(CARD_OFF_EVENT)) },
  { id: 'card-read-aloud', title: 'Read the card aloud', hint: 'While a card with a recognised language is open (S)', icon: 'sound', keywords: 'speak voice pronounce listen chinese spanish text to speech audio', run: () => void window.dispatchEvent(new Event(SPEAK_EVENT)) },
  { id: 'read-aloud-options', title: 'Read aloud and pinyin: options', hint: 'Which sides are spoken, the language, pinyin above Chinese', icon: 'sound', keywords: 'speak voice language pinyin chinese spanish review options', run: () => openStudyOptions('root') },
  { id: 'review-undo', title: 'Take back the last rating', hint: 'While a flashcard review is open: the card comes back as it was', icon: 'undo', keywords: 'undo wrong rating again hard good easy flashcard mistake', keys: '⌘Z', run: () => void window.dispatchEvent(new CustomEvent(UNDO_RATING_EVENT)) },
  {
    id: 'hide-parts',
    title: 'Hide parts of a picture',
    hint: 'Cards from the labels: the picture you clicked or have open, else choose one',
    icon: 'cards',
    keywords: 'image occlusion diagram label boxes cover flashcard picture card',
    run: (c) => {
      const img = pickedPicture();
      if (img) return hidePictureParts(img);
      const open = c.nav.page === 'library' ? c.data.items.find((i) => i.id === focusedItem(c) && i.kind === 'image') : undefined;
      openHideParts(open ? { fileId: open.fileId, source: { itemId: open.id, title: open.title }, title: open.title } : {});
    },
  },
  { id: 'new-page', title: 'New note', hint: 'Opens in Notes', icon: 'page', keywords: 'create write page document', run: (c) => addNote(c) },
  { id: 'sidebar-add', title: 'Add a note to the sidebar', hint: 'Search any note to keep in the ⌘N sidebar (numbered, switch with a click)', icon: 'pin', keywords: 'sidebar side window quick note pin add keep switch numbered', run: () => pickSidebarNote() },
  {
    id: 'sidebar-move-up',
    title: 'Move this note up on the sidebar',
    hint: 'One number up on the ⌘N sidebar (or drag its number there)',
    icon: 'pin',
    keywords: 'sidebar order reorder number earlier drag quick note',
    when: (c) => sidebarIds(c.data).indexOf(openNoteId(c)) > 0,
    run: (c) => {
      const id = openNoteId(c)!;
      c.update((d) => moveSidebar(d, id, sidebarIds(d).indexOf(id) - 1));
    },
  },
  {
    id: 'sidebar-move-down',
    title: 'Move this note down on the sidebar',
    hint: 'One number down on the ⌘N sidebar (or drag its number there)',
    icon: 'pin',
    keywords: 'sidebar order reorder number later drag quick note',
    when: (c) => {
      const l = sidebarIds(c.data);
      const at = l.indexOf(openNoteId(c));
      return at >= 0 && at < l.length - 1;
    },
    run: (c) => {
      const id = openNoteId(c)!;
      c.update((d) => moveSidebar(d, id, sidebarIds(d).indexOf(id) + 1));
    },
  },
  { id: 'sidebar-pin-this', title: 'Pin this note to the sidebar', hint: 'The note you have open joins the ⌘N sidebar', icon: 'pin', keywords: 'sidebar side window quick note pin add keep', when: (c) => !!openNoteId(c), run: (c) => pinToSidebar(openNoteId(c)) },
  { id: 'quick-note', title: 'Quick note', hint: 'A note in a window on the right; once you write in it, it joins the ⌘N sidebar (✓ = done, keeps it in Notes). With sidebar notes ⌘N toggles the sidebar; without, on Start and Notes it opens the New note box', icon: 'page', keywords: 'new note page side window scratch jot', keys: '⌘N', run: () => openQuickNote() },
  {
    id: 'new-collection',
    title: 'New collection',
    hint: 'A coloured stack of notes on the Notes screen',
    icon: 'folder',
    keywords: 'notes folder group stack',
    run: (c) => {
      c.update((d) => ({ ...d, folders: [...d.folders, { id: `f${Date.now().toString(36)}`, name: 'New collection', parentId: null, color: DECK_COLORS[d.folders.length % DECK_COLORS.length], createdAt: Date.now(), space: 'pages' }] }));
      c.nav.go('pages');
    },
  },
  ...(['pinned', 'latest', 'collections', 'collection'] as const).map(
    (k): Action => ({
      id: `notes-shelf-${k}`,
      title:
        k === 'collection'
          ? 'Notes of a collection: scroll inside two rows'
          : `${k === 'pinned' ? 'Pinned' : k === 'latest' ? 'Latest' : 'Collections'} in Notes: show all in two rows`,
      hint: 'Same as swiping the knob beside the heading; run it again to go back',
      icon: 'columns',
      keywords: 'notes expand more scroll rows shelf knob swipe all',
      run: (c) => {
        const key = `notes.shelf.${k}`;
        c.setUi(key, c.data.settings.ui[key] === '1' ? '' : '1');
        c.nav.openPage('');
      },
    }),
  ),
  {
    id: 'notes-reorder-pinned',
    title: 'Reorder pinned notes',
    hint: 'Drag them in the sidebar’s Pinned section or on the Notes screen (the order is shared; notes stay in their collections)',
    icon: 'pin',
    keywords: 'pin pinned order sort arrange drag move up down',
    when: (c) => c.data.items.some((i) => i.space === 'pages' && i.pinned),
    run: (c) => c.nav.openPage(''),
  },
  {
    id: 'autocorrect',
    title: 'Automatic corrections while typing',
    hint: 'On / off: != turns into ≠, -> into →, <= into ≤ … in notes and documents; Esc right after takes one back (Settings → Notes)',
    icon: 'edit',
    keywords: 'autocorrect auto correct replace symbols arrows not equal math typing esc setting',
    run: (c) => {
      const on = autocorrectOn(c.data.settings.ui);
      c.setUi(AUTOCORRECT_KEY, on ? '0' : '1');
      toast(on ? 'Automatic corrections are off' : 'Automatic corrections are on');
    },
  },
  {
    id: 'doc-links',
    title: 'Links open in a split window / the same window',
    hint: 'What a click on a link to another document does (Settings → Notes)',
    icon: 'link',
    keywords: 'link wiki document page open beside split window tab setting',
    run: (c) => {
      const split = linksSplit(c.data.settings.ui);
      c.setUi(LINKS_KEY, split ? 'here' : 'split');
      toast(split ? 'Links open in the same window' : 'Links open in a split window');
    },
  },
  {
    id: 'toolbox-open',
    title: 'Open / close the button box',
    hint: 'The tinted box at the top right of a document: drag buttons into it to fold them away, or out again',
    icon: 'chevronLeft',
    keywords: 'button box toolbar collapse expand fold hide buttons arrow drag customise top right',
    run: (c) => {
      // hovering has no open / closed of its own: this keeps it open
      const hover = c.data.settings.ui[TOOLBOX_MODE] === 'hover';
      if (hover) c.setUi(TOOLBOX_MODE, 'lock');
      c.setUi(TOOLBOX_OPEN, !hover && c.data.settings.ui[TOOLBOX_OPEN] === '1' ? '0' : '1');
    },
  },
  {
    id: 'toolbox-mode',
    title: 'Button box: open on hover / stay locked',
    hint: 'Hover: opens while you point at it. Locked: stays open or closed until you click the arrow (Settings → Notes)',
    icon: 'lock',
    keywords: 'button box toolbar hover dynamic lock mode collapse expand setting',
    run: (c) => {
      const hover = c.data.settings.ui[TOOLBOX_MODE] === 'hover';
      c.setUi(TOOLBOX_MODE, hover ? 'lock' : 'hover');
      toast(hover ? 'The button box stays open or closed until you click its arrow' : 'The button box opens while you point at it');
    },
  },
  {
    id: 'toolbox-reset',
    title: 'Put the document buttons back',
    hint: 'The usual buttons in the usual order at the top right of notes, pages, PDFs and notebooks',
    icon: 'undo',
    keywords: 'button box toolbar reset default order arrange restore',
    run: (c) => {
      for (const k of Object.keys(BAR_DEFAULTS) as BarKind[]) (c.setUi(toolboxKey(k), ''), c.setUi(rowKey(k), ''));
      toast('The document buttons are back in their usual places');
    },
  },
  { id: 'fold-all', title: 'Fold all sections', hint: 'Collapse every heading of the open note or page (or click the arrow beside a heading)', icon: 'chevronDown', keywords: 'collapse headings outline hide sections', run: () => foldAll(true) },
  { id: 'unfold-all', title: 'Unfold all sections', hint: 'Show every section of the open note or page again', icon: 'chevronDown', keywords: 'expand headings outline show sections', run: () => foldAll(false) },
  { id: 'lock-folds', title: 'Lock folded sections', hint: 'Keep the folded sections of the open note or page folded every time it opens (or click the padlock beside one)', icon: 'lock', keywords: 'lock padlock keep collapsed folded sections headings remember', run: () => lockAll(true) },
  { id: 'unlock-folds', title: 'Unlock all sections', hint: 'The open note or page opens with every section shown again', icon: 'lock', keywords: 'unlock padlock collapsed folded sections headings forget', run: () => lockAll(false) },
  {
    id: 'notes-collection-window',
    title: 'Show all notes of a collection',
    hint: 'In a window; clicking a collection in the Notes sidebar opens its own view',
    icon: 'folder',
    keywords: 'collection notes list previews window open',
    when: (c) => c.data.folders.some((f) => f.space === 'pages'),
    run: (c) => {
      const f = c.data.folders.find((x) => x.space === 'pages');
      if (f) openCollectionList(f.id);
    },
  },
  {
    id: 'notes-export',
    title: 'Export notes',
    hint: 'The open note, or every note: Markdown, PDF or text (several notes as a .zip)',
    icon: 'download',
    keywords: 'export download save pdf markdown md txt text zip backup notes print',
    when: (c) => c.data.items.some((i) => i.space === 'pages'),
    run: (c) => {
      const open = c.nav.page === 'pages' && c.nav.pageId ? c.nav.pageId : '';
      const ids = open ? [open] : c.data.items.filter((i) => i.space === 'pages' && !i.draft).sort((a, b) => b.updatedAt - a.updatedAt).map((i) => i.id);
      openNoteExport(ids, open ? document.querySelector<HTMLElement>('.ne-page') : null);
    },
  },
  { id: 'notes-import', title: 'Import notes', hint: 'Markdown, text or HTML files (or a .zip) become notes', icon: 'upload', keywords: 'import notes markdown md txt html zip obsidian bear files add', run: () => openNoteImport() },
  {
    id: 'notes-select',
    title: 'Select several notes',
    hint: 'Then move, pin, export or delete them together (or ⌘-click / ⇧-click notes)',
    icon: 'check',
    keywords: 'multi select multiple many bulk batch notes delete move export',
    when: (c) => c.data.items.some((i) => i.space === 'pages'),
    run: (c) => {
      c.nav.go('pages');
      clearNoteSelection();
      window.setTimeout(() => toggleSelectMode(Array.from(document.querySelectorAll<HTMLElement>('.nav-tree [data-nid]')).map((el) => el.dataset.nid!)), 60);
    },
  },
  { id: 'note-share', title: 'Share a note', hint: 'Open a note, then the share button: send, copy, export, move to the Library', icon: 'upload', keywords: 'send export pdf markdown whatsapp mail copy move library', run: (c) => c.nav.go('pages') },
  { id: 'note-draw', title: 'Draw on a note', hint: 'Insert → Drawing in any note', icon: 'pen', keywords: 'sketch pen pencil marker ink', run: (c) => c.nav.go('pages') },
  { id: 'note-image', title: 'Add a picture to a note', hint: 'Paste, drop, or Insert → Picture / Free picture', icon: 'image', keywords: 'image photo insert float', run: (c) => c.nav.go('pages') },
  {
    id: 'new-folder',
    title: 'New folder',
    icon: 'folder',
    keywords: 'create directory',
    run: (c) => {
      createFolder(c.update, 'New folder', null, DECK_COLORS[c.data.folders.length % DECK_COLORS.length]);
      c.nav.go('library');
    },
  },
  {
    id: 'new-notebook',
    title: 'New notebook',
    hint: 'Handwriting on paper, PDF pages or images — made for the Apple Pencil',
    icon: 'notebook',
    keywords: 'handwriting pencil draw sketch paper goodnotes ink lined grid',
    run: (c) => c.nav.openItem(createNotebook(c.update)),
  },
  ...(
    [
      ['pen', 'Pen', 'pen', 'write draw ink pencil fountain ballpoint brush fineliner', 'P'],
      ['marker', 'Highlighter', 'marker', 'highlight marker', 'M'],
      ['eraser', 'Eraser', 'eraser', 'erase rubber delete strokes segments', 'E'],
      ['shape', 'Shapes', 'shapes', 'shape line arrow rectangle circle ellipse triangle perfect', 'S'],
      ['lasso', 'Lasso', 'lasso', 'select move resize rotate copy cut paste recolour recolor selection', 'L'],
      ['laser', 'Laser pointer', 'laser', 'present presentation pointer laser glow', 'K'],
      ['hand', 'Hand', 'hand', 'scroll pan move', 'H'],
      ['text', 'Text box', 'text', 'type typing text box', 'T'],
    ] as const
  ).map(
    ([tool, label, icon, kw, key]): Action => ({
      id: `nb-tool-${tool}`,
      title: `Notebook: ${label}`,
      hint: `Pick the ${label.toLowerCase()} in the notebook (${key})`,
      icon,
      keywords: `notebook goodnotes tool ${kw}`,
      keys: key,
      when: (c) => notebookFocused(c),
      run: () => notebookCmd({ cmd: 'tool', tool }),
    }),
  ),
  // the open PDF (views/PdfView.tsx)
  ...(
    [
      ['select', 'Read and select text', 'hand', 'V', 'hand select scroll'],
      ['marker', 'Highlighter', 'marker', 'M', 'highlight mark text yellow colour color'],
      ['pen', 'Pen', 'pen', 'P', 'draw write ink handwriting'],
      ['eraser', 'Eraser', 'eraser', 'E', 'erase remove ink'],
      ['area', 'Cut out a figure', 'scissors', 'X', 'scissors area picture figure screenshot excerpt snapshot crop'],
      ['link', 'Link two things', 'link', 'L', 'link connect line ink link reference passage card'],
      ['fold', 'Fold a part away', 'squeeze', '', 'squeeze pinch fold collapse pages together compare'],
    ] as const
  ).map(
    ([tool, label, icon, key, kw]): Action => ({
      id: `pdf-tool-${tool}`,
      title: `PDF: ${label}`,
      hint: tool === 'fold' ? 'Drag over pages or lines to hide them, so distant places stand together' : `In the open PDF (${key})`,
      icon,
      keywords: `pdf annotate annotation liquidtext tool ${kw}`,
      ...(key ? { keys: key } : {}),
      when: (c) => pdfFocused(c),
      run: () => pdfCmd({ cmd: 'tool', tool }),
    }),
  ),
  ...(
    [
      ['pdf-workspace', 'PDF: show or hide the workspace', 'The canvas beside the PDF with excerpts, notes and links', 'columns', 'workspace canvas excerpts mind map side', { cmd: 'workspace' }],
      ['pdf-annotations', 'PDF: show only my annotations', 'Folds everything without a highlight, comment, ink, excerpt or link away', 'squeeze', 'squeeze collapse highlights summary filter', { cmd: 'annotations' }],
      ['pdf-unfold', 'PDF: show the whole document again', 'Opens every fold', 'undo', 'unfold expand squeeze', { cmd: 'unfold' }],
      ['pdf-add-note', 'PDF workspace: new note', 'A card with your own words', 'text', 'card write note workspace', { cmd: 'add', what: 'note' }],
      ['pdf-add-file', 'PDF workspace: add a picture, audio or video', 'From your files or photos', 'image', 'media image photo audio video file workspace', { cmd: 'add', what: 'file' }],
      ['pdf-record', 'PDF workspace: record a voice note', 'Kept as a card you can play', 'mic', 'record audio voice microphone memo workspace', { cmd: 'add', what: 'record' }],
      ['pdf-add-web', 'PDF workspace: add a web link or YouTube video', 'Videos play on the card', 'link', 'url website youtube video link workspace', { cmd: 'add', what: 'web' }],
      ['pdf-add-item', 'PDF workspace: link to a document', 'A card that opens a note, notebook or file', 'page', 'library note document link workspace', { cmd: 'add', what: 'item' }],
      ['pdf-paste', 'PDF workspace: paste', 'Pictures, words, web addresses or copied cards', 'copy', 'paste clipboard insert image text workspace', { cmd: 'add', what: 'paste' }],
      ['pdf-copy-cards', 'PDF workspace: copy the picked cards', 'Paste them here, on another PDF’s workspace or in another app (⌘C)', 'copy', 'copy cut duplicate clipboard cards workspace', { cmd: 'copy' }],
      ['pdf-add-doc', 'PDF: read another PDF alongside', 'Several PDFs share one workspace, links can run between them', 'pdf', 'multi document compare second tabs workspace', { cmd: 'addDoc' }],
      ['pdf-dark', 'Dark PDF pages', 'On or off for this PDF: dark paper, light text, pictures as they are', 'moon', 'dark mode night invert pages paper black theme eyes', { cmd: 'dark' }],
      ['pdf-dock', 'PDF: tools in a floating bubble or in the top bar', 'The bubble can be dragged to the bottom or a side', 'pen', 'toolbar dock floating bubble tools quick access position', { cmd: 'dock' }],
      ['pdf-draw-cut', 'PDF: cut out by drawing around a figure', 'The line becomes a rectangle', 'cutLoop', 'scissors lasso loop circle rectangle freehand cutout area picture', { cmd: 'tool', tool: 'area', cut: 'draw' }],
      ['pdf-tour', 'PDF: take the guided tour', 'Small things to try, step by step', 'help', 'tutorial guide intro onboarding learn how help', { cmd: 'tour' }],
      ['pdf-help', 'PDF: show what I can do here', 'The main features as short clips', 'help', 'help features gif clips slideshow question how tutorial', { cmd: 'help' }],
      ['pdf-to-note', 'PDF: turn the workspace into a note', 'Groups, excerpts with page numbers and links as Markdown in the Library', 'edit', 'export markdown outline workspace summary', { cmd: 'toNote' }],
    ] as [string, string, string, string, string, PdfCommand][]
  ).map(([id, title, hint, icon, kw, cmd]): Action => ({ id, title, hint, icon, keywords: `pdf annotate liquidtext ${kw}`, when: (c) => pdfFocused(c), run: () => pdfCmd(cmd) })),
  {
    id: 'pdf-export',
    title: 'PDF: export with the workspace',
    hint: 'As a PDF (cards beside each page, between pages or at the end), web page, images, Markdown or MyStudy file',
    icon: 'download',
    keywords: 'pdf export save share workspace cards links a3 a4 html web page png markdown mystudy file backup copy print',
    when: (c) => pdfFocused(c),
    run: (c) => openPdfExport(focusedItem(c)!),
  },
  {
    id: 'doc-backlinks',
    title: 'Show what links here',
    hint: 'The notes, pages and PDFs that link to the open document',
    icon: 'layers',
    keywords: 'backlinks linked from links to this page references mentions who links incoming',
    when: (c) => !!linkTarget(c),
    run: (c) => {
      const id = linkTarget(c);
      if (backlinksOf(c.data, id).length) showBacklinks(id);
      else toast('Nothing links here yet');
    },
  },
  {
    id: 'note-versions',
    title: 'Earlier versions of this note',
    hint: 'How the open note looked before: see the changes, restore one or open it as a new note',
    icon: 'undo',
    keywords: 'history version restore revert undo yesterday last week older previous changes claude',
    when: (c) => !!openNoteId(c),
    run: (c) => openVersions(openNoteId(c)),
  },
  {
    id: 'doc-export',
    title: 'Export this document…',
    hint: 'Every format of the open document and its settings: Markdown, PDF, text, images, the original, with cards and quizzes',
    icon: 'download',
    keywords: 'export save download markdown pdf copy text word print share bundle original comments',
    when: (c) => !!focusedItem(c),
    run: (c) => openExport(c.data.items.find((x) => x.id === focusedItem(c))!),
  },
  {
    id: 'doc-bundle',
    title: 'Export as a bundle with cards and quizzes',
    hint: 'This document and the sets and quizzes made from it, in one file that keeps their links',
    icon: 'layers',
    keywords: 'export bundle share save document flashcards quiz together mystudy linked package',
    when: (c) => !!focusedItem(c),
    run: (c) => openExport(c.data.items.find((x) => x.id === focusedItem(c))!, { bundle: true }),
  },
  {
    id: 'doc-uni-task',
    title: 'Link this document to a uni task',
    hint: 'To review while the task is active in MyCalendar; reviewing it checks the task off',
    icon: 'calendar',
    keywords: 'mycalendar calendar uni task link connect lecture review check off todo',
    when: (c) => !!focusedItem(c),
    run: (c) => openUniLink([focusedItem(c)!]),
  },
  {
    id: 'doc-review',
    title: 'Mark for review / as reviewed',
    hint: 'Reviewing a document checks off its uni task in MyCalendar',
    icon: 'check',
    keywords: 'review reviewed mark done up next uni task check off',
    when: (c) => !!focusedItem(c),
    run: (c) => {
      const i = c.data.items.find((x) => x.id === focusedItem(c));
      if (i) toggleReview(c.data, c.update, i);
    },
  },
  {
    id: 'import-mystudy',
    title: 'Import a MyStudy file',
    hint: 'A document or bundle exported as .mystudy comes back with its workspace, cards, quizzes and links',
    icon: 'layers',
    keywords: 'import open mystudy file restore document workspace pdf',
    run: (c) => void pickFiles('.mystudy').then((f) => importAny(c, f)).catch((e: Error) => toast(`Import failed: ${e.message}`)),
  },
  {
    id: 'pdf-export-annotated',
    title: 'PDF: download with my annotations',
    hint: 'A copy with your ink, highlights and comments that other PDF apps show',
    icon: 'download',
    keywords: 'pdf export save share annotated highlights comments ink',
    when: (c) => pdfFocused(c),
    run: (c) => {
      const i = c.data.items.find((x) => x.id === focusedItem(c));
      if (i) void import('../components/DocMenu').then((m) => m.downloadAnnotatedPdf(i));
    },
  },
  {
    id: 'nb-colors',
    title: 'Notebook colours',
    hint: 'All quick colours, your own colours, add or remove them',
    icon: 'palette',
    keywords: 'notebook colour color palette custom picker hex pen highlighter',
    when: (c) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'colors' }),
  },
  {
    id: 'nb-pen-options',
    title: 'Pen tips and smoothing',
    hint: 'Fountain, ballpoint, fineliner, brush, pencil; smoothing; tidy handwriting',
    icon: 'sliders',
    keywords: 'notebook pen type tip stabiliser stabilizer streamline smoothing beautify tidy straighten handwriting finger pencil only',
    when: (c) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'penOptions' }),
  },
  ...(
    [
      ['dot', 'Laser pointer: dot', 'Only the tip glows'],
      ['trail', 'Laser pointer: trail', 'A short tail follows the tip'],
      ['stay', 'Laser pointer: lines stay', 'What you point stays, fades 1 s after you lift'],
    ] as const
  ).map(([mode, title, hint]) => ({
    id: `nb-laser-${mode}`,
    title,
    hint,
    icon: 'laser',
    keywords: 'notebook laser pointer present presentation dot trail stay fade mode',
    when: (c: Parameters<typeof notebookFocused>[0]) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'laserMode', mode }),
  })),
  {
    id: 'nb-eraser-mode',
    title: 'Switch eraser: whole strokes / segments',
    hint: 'Segments removes only the small pieces you rub over',
    icon: 'eraser',
    keywords: 'notebook eraser partial precise segment stroke mode',
    when: (c) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'eraserMode' }),
  },
  {
    id: 'nb-tidy-page',
    title: 'Tidy handwriting on this page',
    hint: 'Level words, smooth them and set them on the lines',
    icon: 'wand',
    keywords: 'notebook beautify straighten neat handwriting clean up align',
    when: (c) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'tidyPage' }),
  },
  {
    id: 'nb-paste',
    title: 'Paste into the notebook',
    hint: 'What the lasso copied, on this page',
    icon: 'paste',
    keywords: 'notebook paste lasso clipboard',
    when: (c) => notebookFocused(c),
    run: () => notebookCmd({ cmd: 'paste' }),
  },
  { id: 'nb-zoom-in', title: 'Notebook: zoom in', icon: 'zoomIn', keywords: 'notebook zoom bigger magnify', when: (c) => notebookFocused(c), run: () => notebookCmd({ cmd: 'zoom', to: 'in' }) },
  { id: 'nb-zoom-out', title: 'Notebook: zoom out', icon: 'zoomOut', keywords: 'notebook zoom smaller', when: (c) => notebookFocused(c), run: () => notebookCmd({ cmd: 'zoom', to: 'out' }) },
  { id: 'nb-zoom-reset', title: 'Notebook: actual size (100 %)', icon: 'zoomIn', keywords: 'notebook zoom reset fit 100', when: (c) => notebookFocused(c), run: () => notebookCmd({ cmd: 'zoom', to: 'reset' }) },
  {
    id: 'nb-writing-settings',
    title: 'Notebook writing settings',
    hint: 'Smoothing, tidy handwriting, finger drawing, two-finger undo',
    icon: 'settings',
    keywords: 'notebook pencil only finger draw palm stabiliser tidy settings',
    run: (c) => {
      openSettings(c, 'nb-writing');
    },
  },
  {
    id: 'notebook-export-pdf',
    title: 'Export notebook as PDF',
    hint: 'The open notebook (or the last one you used) as a sharp PDF: all pages or a range, with or without paper',
    icon: 'pdf',
    keywords: 'export save download pdf notebook handwriting pages print goodnotes',
    when: (c) => !!exportTarget(c),
    run: (c) => openNotebookExport(exportTarget(c)!, { format: 'pdf' }),
  },
  {
    id: 'notebook-export-images',
    title: 'Export notebook as images',
    hint: 'Every page as a PNG or JPEG, in a zip',
    icon: 'image',
    keywords: 'export save download png jpeg jpg pictures zip notebook pages photos',
    when: (c) => !!exportTarget(c),
    run: (c) => openNotebookExport(exportTarget(c)!, { format: 'images' }),
  },
  {
    id: 'notebook-share',
    title: 'Share notebook',
    hint: 'Send it as a PDF or images through the share sheet (Files, AirDrop, Mail …)',
    icon: 'upload',
    keywords: 'share send airdrop mail files icloud notebook pdf',
    when: (c) => !!exportTarget(c) && canShareFiles(),
    run: (c) => openNotebookExport(exportTarget(c)!),
  },
  {
    id: 'library-files',
    title: 'Browse Library files',
    hint: 'The file explorer on the Library page: rename, copy, move, delete, new folders',
    icon: 'folder',
    keywords: 'finder explorer files folders browse rename copy move duplicate paste organise organize manage',
    run: (c) => {
      c.nav.go('library');
      window.setTimeout(() => document.querySelector<HTMLElement>('.fx-body')?.focus(), 120);
    },
  },
  {
    id: 'library-home',
    title: 'Library start page',
    hint: 'Recent files and the file explorer; your open tabs stay',
    icon: 'home',
    keywords: 'home start overview library tabs',
    run: (c) => {
      c.nav.go('library');
      c.ws.showHome();
    },
  },
  {
    id: 'library-back',
    title: 'Back to the Library start page',
    hint: 'Closes the file in the current tab; the back arrow left of the tabs does the same',
    icon: 'arrowLeft',
    keywords: 'back close file leave start home tab',
    when: (c) => c.nav.page === 'library' && !!fileTab(c),
    run: (c) => c.ws.back(fileTab(c)!),
  },
  {
    id: 'tabs-show',
    title: 'Show open tabs',
    hint: 'On the iPhone: every open file in one list, to switch or close (or tap the name at the top)',
    icon: 'layers',
    keywords: 'tabs open files switch list menu close',
    when: (c) => c.nav.page === 'library' && !!document.querySelector('.wm-pick:not(:disabled)'),
    run: () => void window.setTimeout(() => document.querySelector<HTMLElement>('.wm-pick')?.click(), 150),
  },
  ...([-1, 1] as const).map((dir): Action => ({
    id: dir < 0 ? 'tab-move-left' : 'tab-move-right',
    title: dir < 0 ? 'Move tab left' : 'Move tab right',
    hint: 'Reorders the tabs of the focused Library window (or drag a tab along the tab bar)',
    icon: dir < 0 ? 'chevronLeft' : 'chevronRight',
    keywords: 'reorder sort tabs order',
    when: (c) => c.nav.page === 'library' && !!frontTab(c, dir),
    run: (c) => {
      const t = frontTab(c, dir);
      if (t) c.ws.placeTab(t.tabId, t.groupId, t.index);
    },
  })),
  {
    id: 'library-new-tab',
    title: 'New tab in the Library',
    hint: 'Opens the start page in a new tab; what you open there takes its place',
    icon: 'plus',
    keywords: 'tab window start',
    run: (c) => {
      c.nav.go('library');
      c.ws.newTab();
    },
  },
  {
    id: 'library-favourite',
    title: 'Favourite this file',
    hint: 'Adds or removes the star of the file in the focused window; favourites top the file explorer',
    icon: 'star',
    keywords: 'star favorite pin unstar favourites',
    when: (c) => !!focusedItem(c),
    run: (c) => {
      const item = c.data.items.find((i) => i.id === focusedItem(c));
      if (!item) return;
      c.update((d) => setStar(d, 'item', item.id, !item.starred));
      toast(item.starred ? `“${item.title}” is no longer a favourite` : `“${item.title}” is a favourite`);
    },
  },
  {
    id: 'notebook-paper',
    title: 'Notebook paper',
    hint: 'Default paper for new notebooks and pages: light, dark or your own',
    icon: 'notebook',
    keywords: 'template dark paper lined grid dotted cornell custom import default page background',
    run: (c) => {
      openSettings(c, 'nb-paper');
    },
  },
  {
    id: 'notebook-paper-import',
    title: 'Import a notebook paper',
    hint: 'Use an image or a PDF page as paper for notebook pages',
    icon: 'upload',
    keywords: 'custom template paper background notebook',
    run: (c) => {
      void pickFiles('image/*,.pdf,application/pdf').then(async ([f]) => {
        if (!f) return;
        if (c.demo) return toast('Custom papers can’t be added in demo mode');
        const p = await importPaper(f);
        c.update((d) => addPaper(d, p));
        toast(`“${p.name}” is now a paper — pick it in a notebook's Paper menu`);
      });
    },
  },
  {
    id: 'library-show-file',
    title: 'Show this file in the navigator',
    hint: 'Folds open the folders of the file in the focused window',
    icon: 'folder',
    keywords: 'reveal locate find where folder tab',
    when: (c) => !!focusedItem(c),
    run: (c) => {
      const id = focusedItem(c);
      if (id) revealInNavigator(id, true);
    },
  },
  { id: 'import', title: 'Import files', hint: 'PDFs, images, Markdown or card files', icon: 'upload', keywords: 'upload add open', run: () => openImport() },
  { id: 'import-folder', title: 'Import a folder', hint: 'With all subfolders, or only the files directly inside', icon: 'upload', keywords: 'directory recursive upload bulk', run: () => (canPickFolder() ? void pickFolder().then((staged) => staged.length && openImport({ staged })) : openImport()) },
  { id: 'new-temp-page', title: 'New temporary note', hint: 'Moves itself to the Bin after 24 hours', icon: 'clock', keywords: 'scratch quick throwaway expire timer page', run: (c) => addNote(c, { expiresAt: Date.now() + 24 * HOUR }) },
  { id: 'new-library-page', title: 'New page in the Library', hint: 'Opens right away; type its name', icon: 'page', keywords: 'create note file folder document', run: (c) => void newLibraryPage(c.update, c.nav, null) },
  { id: 'import-pdf', title: 'Import a PDF', icon: 'pdf', keywords: 'slides script upload', run: (c) => void pickFiles('.pdf').then((f) => importAny(c, f)) },
  {
    id: 'review',
    title: 'Review due flashcards',
    icon: 'cards',
    keywords: 'study practise learn start session',
    when: (c) => queueFor(c.data, '').length > 0,
    run: (c) => {
      pendingSession.v = { kind: 'review', deckId: '' };
      c.nav.go('flashcards');
    },
  },
  { id: 'quiz', title: 'Start a quiz', icon: 'quiz', keywords: 'test exam', run: (c) => c.nav.go('quizzes') },
  {
    id: 'quiz-view',
    title: 'Quizzes: wheel or lectures',
    hint: 'Switches the Quizzes page between the folder wheel and the lecture shelf',
    icon: 'layers',
    keywords: 'quiz view wheel shelf lectures mix switch layout',
    run: (c) => {
      c.update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [QUIZ_VIEW]: quizView(d.settings.ui) === 'wheel' ? 'shelf' : 'wheel' } } }));
      c.nav.go('quizzes');
    },
  },
  {
    id: 'select-quizzes',
    title: 'Select quizzes',
    hint: 'Pick several to mix, move, reset or delete them (also ⌘-click / ⇧-click)',
    icon: 'check',
    keywords: 'quiz multi select several rename move delete reset bulk',
    run: (c) => {
      pendingSelect.v = true;
      c.nav.go('quizzes');
      window.dispatchEvent(new Event(SELECT_EVENT));
    },
  },
  {
    id: 'create-quiz',
    title: 'Create a quiz',
    hint: 'Claude writes one from documents or a folder',
    icon: 'sparkle',
    keywords: 'quiz claude ai generate test exam questions lecture folder',
    run: (c) => {
      pendingCreate.v = true;
      c.nav.go('quizzes');
      openCreateQuiz();
    },
  },
  { id: 'new-project', title: 'New study project', hint: 'A course, research, a language, a book, a talk, with what Claude writes for it', icon: 'plus', keywords: 'course uni school semester term lectures slides create project study research thesis papers language book talk seminar type kind', run: () => openProjectWizard() },
  { id: 'project-import', title: 'Import a project', hint: 'From a .mystudy file, with its documents, cards, quizzes and dates', icon: 'download', keywords: 'open restore mystudy file bring in shared course project', run: (c) => void pickProjects(c.update, c.nav) },
  { id: 'project-prompts', title: 'What Claude writes for a project', hint: 'Its texts, and the prompt of each: default or your own', icon: 'sparkle', keywords: 'prompt style description claude review flashcards quiz default project', when: (c) => !!c.data.projects?.length, run: (c) => openProjectWizard(currentProject(c), 'make') },
  { id: 'project-files', title: 'Add files to a project', hint: 'Files or a whole folder with its subfolders; they wait in “Not sorted”', icon: 'upload', keywords: 'papers lecture slides exercise sheet upload material project course folder import directory', when: (c) => !!c.data.projects?.length, run: (c) => openProjectFiles(currentProject(c)) },
  { id: 'project-catch', title: 'Plan a project', hint: 'Catch up until a day: an order, or your own timeline', icon: 'calendar', keywords: 'catch up behind schedule plan date deadline project order timeline simple advanced', when: (c) => !!c.data.projects?.length, run: (c) => openCatchUp(currentProject(c)) },
  { id: 'project-left', title: 'Unfinished tasks: on top of today, or spread over the plan', hint: 'What the last day left open in your projects', icon: 'calendar', keywords: 'left over missed yesterday postpone reschedule readjust distribute tasks plan projects', when: (c) => leftOver(c.data).length > 0, run: () => openLeftOver() },
  { id: 'project-dates', title: 'Dates of a project', hint: 'Import appointments from a calendar file or MyCalendar, move, cancel or delete them', icon: 'calendar', keywords: 'appointments ics calendar import manage edit dates lectures every second week reschedule', when: (c) => !!c.data.projects?.length, run: (c) => openProjectWizard(currentProject(c), 'dates') },
  { id: 'project-arrange', title: 'Manage a project', hint: 'Which file belongs where, and a timeline to move, cancel or delete appointments', icon: 'columns', keywords: 'arrange files timeline appointments cancel delete reschedule import sort move divide section lecture appointment theme rename number files project', when: (c) => !!c.data.projects?.length, run: (c) => openArrange(currentProject(c)) },
  { id: 'project-sort', title: 'Sort a project’s files by their names', hint: 'Shows where each one goes before anything moves', icon: 'columns', keywords: 'auto sort unsorted files lecture number topic arrange manage project', when: (c) => !!c.data.projects?.length, run: (c) => openArrange(currentProject(c), true) },
  { id: 'project-role', title: 'Use this document as script, review, summary or exercises', hint: 'Your own one takes the place of what Claude would write', icon: 'book', keywords: 'own document category role lecture review summary exercises script assign project use as', when: (c) => !!roleProject(c), run: (c) => openArrange(roleProject(c)!.id, false, focusedItem(c)!) },
  { id: 'project-ai-names', title: 'Name a project’s files with Claude', hint: 'It reads their beginning, and more only where that isn’t enough', icon: 'sparkle', keywords: 'ai naming rename files title content read automatic project', when: (c) => !!c.data.projects?.length, run: (c) => openArrange(currentProject(c), 'names') },
  { id: 'project-ai-sort', title: 'Sort a project’s files with Claude', hint: 'It matches their names with the appointments, you look at it first', icon: 'sparkle', keywords: 'ai sorting mapping assign files lecture appointment arrange automatic project', when: (c) => !!c.data.projects?.length, run: (c) => openArrange(currentProject(c), 'places') },
  { id: 'project-templates', title: 'Project templates', hint: 'Edit, make or delete them, or start a project from one', icon: 'copy', keywords: 'template own kind type setup reuse project edit', run: () => openTemplates() },
  { id: 'project-template', title: 'Save a project template', hint: 'A project’s texts, prompts and rules, for the next one', icon: 'copy', keywords: 'template own kind type save setup reuse project', when: (c) => !!c.data.projects?.length, run: (c) => openTemplates(currentProject(c)) },
  { id: 'projects-plan', title: 'Plan of all projects', hint: 'Today, the next days and everything until the last exam, as a picture', icon: 'calendar', keywords: 'due today week schedule overview skyline term timeline calendar projects tab', when: (c) => !!c.data.projects?.length, run: (c) => (c.setUi(PROJECTS_TAB, 'plan'), c.nav.go('projects')) },
  { id: 'projects-view', title: 'Plan of all projects: all together / each project', hint: 'Everything on top of each other, or one line per project', icon: 'layers', keywords: 'graph view toggle switch lanes lines skyline timeline term', when: (c) => !!c.data.projects?.length, run: (c) => (c.setUi(PLAN_VIEW, c.data.settings.ui[PLAN_VIEW] === 'each' ? '' : 'each'), c.setUi(PROJECTS_TAB, 'plan'), c.nav.go('projects')) },
  { id: 'project-view', title: 'Project: list / path', hint: 'Its lectures in a list with one open beside it, or as a path', icon: 'layers', keywords: 'graph view toggle switch lectures path map project', when: (c) => !!c.data.projects?.length, run: (c) => (c.setUi(PROJECT_VIEW, c.data.settings.ui[PROJECT_VIEW] === 'graph' ? '' : 'graph'), c.nav.openStudy('project', currentProject(c))) },
  { id: 'project-names', title: 'Names of a project’s lectures', hint: 'Number, topic or both, each topic, and names for the files', icon: 'text', keywords: 'rename title topic number lecture subtext file names naming project', when: (c) => !!c.data.projects?.length, run: (c) => openNames(currentProject(c)) },
  { id: 'project-compare', title: 'Compare the documents of a project', hint: 'One table over all papers, with where they agree and where not', icon: 'columns', keywords: 'papers table research comparison project', when: (c) => !!c.data.projects?.length, run: (c) => c.nav.openStudy('project', `${currentProject(c)}#compare`) },
  { id: 'project-overview', title: 'Project overview', hint: 'The goals of a project, question by question down to the formula, beside the text', icon: 'outline', keywords: 'look-up sheet cheat sheet tree goals checklist formula decision map guide lookup project', when: (c) => !!c.data.projects?.length, run: (c) => c.nav.openStudy('project', `${currentProject(c)}#sheet`) },
  { id: 'project-map', title: 'Topic map of a project', hint: 'The topics of all its documents and how they are linked', icon: 'mix', keywords: 'mind map overview topics links project', when: (c) => !!c.data.projects?.length, run: (c) => c.nav.openStudy('project', `${currentProject(c)}#map`) },
  { id: 'project-mock', title: 'New practice exam for a project', hint: 'Against the clock, in the style of old exams', icon: 'clock', keywords: 'mock test timed points old exam project', when: (c) => !!c.data.projects?.length, run: (c) => openWhole(c, 'mock') },
  { id: 'project-whole', title: 'Glossary or another text over a whole project', hint: 'On its page, under “Across everything”', icon: 'text', keywords: 'glossary outline speaker notes open questions summary project', when: (c) => !!c.data.projects?.length, run: (c) => openWhole(c, '') },
  { id: 'project-folder', title: 'Show a project’s folder in the Library', icon: 'folder', keywords: 'open folder files library project', when: (c) => !!c.data.projects?.length, run: (c) => { const p = c.data.projects!.find((x) => x.id === currentProject(c)); if (p) showFolder(c, p.folderId); } },
  { id: 'project-export', title: 'Export a project', hint: 'Everything in one file, you choose what goes along', icon: 'download', keywords: 'share send mystudy bundle comments flashcards progress project', when: (c) => !!c.data.projects?.length, run: (c) => openProjectExport(currentProject(c)) },
  { id: 'project-export-advanced', title: 'Export a project: choose what and which format', hint: 'Pick documents, comments, questions to Claude; MyStudy file or a zip with PDF, Markdown, Anki', icon: 'download', keywords: 'advanced zip pdf markdown anki csv custom export project files', when: (c) => !!c.data.projects?.length, run: (c) => openProjectExport(currentProject(c), true) },
  { id: 'project-done-rules', title: 'When something in a project is done', hint: 'Slides, review, cards, quiz, exercise, and tasks with their days', icon: 'check', keywords: 'complete requirement rule due task finished project', when: (c) => !!c.data.projects?.length, run: (c) => openProjectWizard(currentProject(c), 'done') },
  { id: 'project-finish', title: 'Finish a project, or open it again', hint: 'It leaves the plan, a few of its cards still come up', icon: 'check', keywords: 'complete archive put away end reopen project', when: (c) => !!c.data.projects?.length, run: (c) => { const id = currentProject(c); const on = !c.data.projects!.find((x) => x.id === id)?.finished; c.update((d) => (on ? finishProject(d, id) : reopenProject(d, id))); } },
  { id: 'project-week', title: 'Plan for today and the week', hint: 'What your projects have scheduled, day by day', icon: 'calendar', keywords: 'schedule week today list projects plan', when: (c) => !!c.data.projects?.length, run: (c) => (c.setUi(PROFILE, ''), c.setUi(HOME_STYLE, 'projects'), c.setUi(TERM_DAYS, 'week'), c.nav.go('start')) },
  { id: 'home-term-dates', title: 'Your term: exams as days left / dates', hint: 'Turns over all exams on the lines of your projects', icon: 'calendar', keywords: 'home term exam countdown days left date flip', when: (c) => !!c.data.projects?.length, run: (c) => (c.setUi(TERM_DATES, c.data.settings.ui[TERM_DATES] ? '' : '*'), c.nav.go('start')) },
  { id: 'home-term-view', title: 'Your term: Time / Sessions', hint: 'Lectures by their days, or lined up by their numbers', icon: 'columns', keywords: 'home term time sessions dots projects toggle', when: (c) => !!c.data.projects?.length, run: (c) => c.setUi(TERM_VIEW, c.data.settings.ui[TERM_VIEW] === 'sessions' ? 'time' : 'sessions') },
  { id: 'new-exam', title: 'Plan an exam', hint: 'Its day, what it covers, and a portion for every day until then', icon: 'calendar', keywords: 'exam plan klausur prüfung test midterm final prepare schedule study days', run: () => openExamDialog() },
  {
    id: 'exam-plan',
    title: 'Open the exam plan',
    hint: 'How far each lecture is, and what to do today',
    icon: 'calendar',
    keywords: 'exam klausur prüfung today portion ready lectures',
    when: (c) => !!c.data.exams?.length,
    run: (c) => c.nav.openStudy('exam', ''),
  },
  {
    id: 'lecture-page',
    title: 'Lecture page of this document',
    hint: 'Slides, notes, cards, quiz and summary in one place, and what is still open',
    icon: 'layers',
    keywords: 'lecture overview slides notes cards quiz summary open course read mark',
    when: (c) => !!lectureOf(c.data, focusedItem(c) ?? ''),
    run: (c) => c.nav.openStudy('lecture', focusedItem(c)!),
  },
  {
    id: 'new-superset',
    title: 'New flashcard superset',
    hint: 'Group sets: Languages › Spanish, Uni › Semester › Course',
    icon: 'folderPlus',
    keywords: 'group collection nest deck folder course semester language',
    run: (c) => {
      const g = newGroup(c.data, 'New superset', null);
      c.update((d) => ({ ...d, deckGroups: [...d.deckGroups, g] }));
      c.setUi('cards.group', g.id);
      c.nav.go('flashcards');
    },
  },
  { id: 'cards-aside', title: 'Cards set aside and out of rotation', hint: 'Forgotten so often that they are left out of reviews: edit them or bring them back', icon: 'cards', keywords: 'out of rotation deactivated put back leech slipping missed forgotten hard suspended bring back flashcards', run: () => openSetAside() },
  {
    id: 'schedule-test',
    title: 'Compare the review schedules',
    hint: 'The present one and the newer one (FSRS), tested on your own ratings',
    icon: 'sliders',
    keywords: 'fsrs algorithm spaced repetition memory switch newer anki intervals timing spread due dates retention',
    run: () => openStudyOptions('root', true),
  },
  {
    id: 'review-options',
    title: 'Flashcard review options',
    hint: 'New cards per day, order, card types, timing — for all sets',
    icon: 'sliders',
    keywords: 'settings general default limit no limit 10 new cards per day limit reviews order random shuffle reverse direction back front types leech interval steps anki deck options fsrs spread',
    run: (c) => {
      c.nav.go('flashcards');
      openStudyOptions('root');
    },
  },
  {
    id: 'superset-options',
    title: 'Review options of this superset',
    hint: 'Its own limits, order and timing for every set inside',
    icon: 'sliders',
    keywords: 'settings new cards per day limit superset group deck options',
    when: (c) => c.nav.page === 'flashcards' && c.data.deckGroups.some((g) => g.id === c.data.settings.ui['cards.group']),
    run: (c) => openStudyOptions(`g:${c.data.settings.ui['cards.group']}`),
  },
  {
    id: 'review-selected',
    title: 'Review the selected sets',
    hint: 'The sets quick-selected on the Flashcards page',
    icon: 'cards',
    keywords: 'selection picked review all study',
    when: (c) => pickedDeckIds(c.data).length > 0 && queueFor(c.data, 'sel').length > 0,
    run: (c) => {
      pendingSession.v = { kind: 'review', deckId: 'sel' };
      c.nav.go('flashcards');
    },
  },
  {
    id: 'review-side',
    title: 'Hide or show the column beside the card',
    hint: 'The lecture, or the next cards, while reviewing',
    icon: 'sidebar',
    keywords: 'review side window panel collapse fold lecture notes source',
    when: (c) => c.nav.page === 'flashcards' || c.nav.page === 'quizzes',
    run: (c) => c.setUi(REVIEW_SIDE, c.data.settings.ui[REVIEW_SIDE] === '0' ? '1' : '0'),
  },
  {
    id: 'card-stats',
    title: 'Flashcard stats',
    hint: 'What you remember, activity, what is coming up',
    icon: 'chart',
    keywords: 'statistics performance progress streak retention heatmap forecast chart hardest cards',
    run: (c) => {
      c.nav.go('flashcards');
      openCardStats();
    },
  },
  {
    id: 'cards-view',
    title: 'Cards: piles or list',
    hint: 'Switch how the Cards page shows your sets',
    icon: 'cards',
    keywords: 'flashcards sets view layout rows grid',
    run: (c) => {
      c.setUi(CARDS_VIEW, cardsView(c.data.settings) === 'list' ? 'piles' : 'list');
      c.nav.go('flashcards');
    },
  },
  {
    id: 'cards-side',
    title: 'Cards: show or fold the inactive sets',
    hint: 'The section below the sets you study',
    icon: 'eye',
    keywords: 'flashcards sets archive old hidden show',
    run: (c) => {
      c.setUi(CARDS_FOLDED, c.data.settings.ui[CARDS_FOLDED] === '1' ? '' : '1');
      c.nav.go('flashcards');
    },
  },
  {
    id: 'cards-wheel',
    title: 'Cards: show or hide the folder wheel',
    hint: 'Point at a superset and what is inside fans out',
    icon: 'layers',
    keywords: 'flashcards supersets folders tree navigation explorer',
    run: (c) => {
      c.setUi(CARDS_WHEEL, cardsWheel(c.data.settings.ui) ? '0' : '1');
      c.nav.go('flashcards');
    },
  },
  {
    id: 'cards-auto-folders',
    title: 'Cards: smart filter on or off',
    hint: 'On: folders in the wheel are grouped. Off: every folder from the top level down',
    icon: 'layers',
    keywords: 'flashcards supersets sorting wheel automatic folders smart filter grouping',
    run: (c) => {
      c.setUi(CARDS_AUTO, cardsAuto(c.data.settings.ui) ? '0' : '1');
      c.nav.go('flashcards');
    },
  },
  {
    id: 'all-sets',
    title: 'Show all flashcard sets',
    hint: 'Every superset laid open',
    icon: 'layers',
    keywords: 'flashcards supersets folders overview piles back',
    run: (c) => {
      c.setUi('cards.group', '');
      c.nav.go('flashcards');
    },
  },
  {
    id: 'clear-selection',
    title: 'Clear the flashcard selection',
    hint: '“Review all” studies every active set again',
    icon: 'x',
    keywords: 'selection picked reset',
    when: (c) => pickedDeckIds(c.data).length > 0,
    run: (c) => c.setUi(PICK_KEY, '[]'),
  },
  { id: 'new-set', title: 'New flashcard set', hint: 'Card by card, or as text', icon: 'cards', keywords: 'create deck cards workshop write', keys: navKeyLabel('workshop'), run: (c) => c.nav.openWorkshop({ panel: 'new' }) },
  { id: 'import-cards', title: 'Import flashcards', hint: 'Card Markdown, CSV or Anki (.apkg)', icon: 'upload', keywords: 'anki csv apkg colpkg deck package layout front back', run: (c) => c.nav.openWorkshop({ panel: 'import' }) },
  { id: 'export-cards', title: 'Export flashcards', hint: 'Anki .apkg, Card Markdown or CSV', icon: 'download', keywords: 'anki apkg csv markdown deck sets download save', run: () => openCardExport() },
  { id: 'tailor', title: 'Deck Tailor', hint: 'Upgrade a card file with Claude', icon: 'wand', keywords: 'claude ai upgrade convert improve highlights workshop', run: (c) => c.nav.openWorkshop({ panel: 'tailor' }) },
  { id: 'guide', title: 'Card format guide', icon: 'book', keywords: 'markdown syntax help language', run: (c) => c.nav.openWorkshop({ panel: 'guide' }) },
  { id: 'go-back', title: 'Back to the screen before', hint: 'Such as from a project to all projects', icon: 'chevronLeft', keywords: 'previous return last page leave project', run: (c) => void (c.nav.back() || c.nav.go('start')) },
  { id: 'go-start', title: 'Go to Start', icon: 'home', keywords: 'home dashboard', keys: navKeyLabel('start'), run: (c) => c.nav.go('start') },
  { id: 'go-projects', title: 'Go to Projects', hint: 'All of them, with how far each is', icon: 'layers', keywords: 'study projects courses all list overview', keys: navKeyLabel('projects'), run: (c) => c.nav.go('projects') },
  { id: 'go-library', title: 'Go to Library', icon: 'folder', keywords: 'files folders', keys: navKeyLabel('library'), run: (c) => c.nav.go('library') },
  { id: 'go-pages', title: 'Go to Notes', icon: 'page', keywords: 'pages collections', keys: navKeyLabel('pages'), run: (c) => c.nav.go('pages') },
  { id: 'focus-start', title: 'Start focus timer', hint: '25 minutes on one lecture', icon: 'clock', keywords: 'pomodoro study time session concentrate clock countdown', run: () => startFocus() },
  { id: 'focus-stop', title: 'Stop focus timer', icon: 'clock', keywords: 'pomodoro end quit timer', when: () => focusRunning(), run: () => stopFocus() },
  { id: 'habit-counts', title: 'MyCalendar: habits', hint: 'Which habits are ticked when you have studied, and for what', icon: 'check', keywords: 'habit tick streak quiz focus read reviews project deck counts', run: () => openCalendarSetup('habits') },
  { id: 'calendar-setup', title: 'Set up MyCalendar', hint: 'Uni tasks, habits, timetable, exams and focus time, step by step', icon: 'calendar', keywords: 'mycalendar link connect connection wizard on off', run: () => openCalendarSetup() },
  { id: 'go-cards', title: 'Go to Flashcards', icon: 'cards', keys: navKeyLabel('flashcards'), run: (c) => c.nav.go('flashcards') },
  { id: 'go-quizzes', title: 'Go to Quizzes', icon: 'quiz', keys: navKeyLabel('quizzes'), run: (c) => c.nav.go('quizzes') },
  { id: 'go-settings', title: 'Open Settings', icon: 'settings', keywords: 'preferences options', keys: navKeyLabel('settings'), run: (c) => c.nav.go('settings') },
  { id: 'go-bin', title: 'Open the Bin', hint: 'Restore deleted things', icon: 'trash', keywords: 'trash deleted restore recycle', keys: navKeyLabel('bin'), run: (c) => c.nav.go('bin') },
  {
    id: 'empty-bin',
    title: 'Empty the Bin',
    icon: 'trash',
    keywords: 'trash delete forever',
    when: (c) => c.data.bin.length > 0,
    run: (c) =>
      void confirmDialog({ title: 'Empty the whole Bin?', body: `All ${c.data.bin.length} entries are deleted for good. This can’t be undone.`, ok: 'Empty', danger: true }).then(
        (ok) => ok && emptyBin(c.update),
      ),
  },
  {
    id: 'find',
    title: 'Find in this file',
    hint: 'Search the open note, page or PDF: match case, whole word, regex, in selection, every match highlighted',
    icon: 'search',
    keywords: 'find search text word ctrl f command f in page document pdf highlight occurrences matches',
    keys: `${FMOD}F`,
    run: () => openFind(false),
  },
  {
    id: 'find-replace',
    title: 'Find and replace',
    hint: 'Replace one match or all of them in the note or page you are editing ($1 for regex groups)',
    icon: 'search',
    keywords: 'replace substitute rename change all occurrences find text regex',
    keys: isMacPlatform ? '⇧⌘H' : 'Ctrl+Shift+H',
    run: () => openFind(true),
  },
  { id: 'find-next', title: 'Find next', hint: 'The next match of the last search', icon: 'chevronDown', keywords: 'find again next match search', keys: `${FMOD}G`, run: () => findStep(1) },
  {
    id: 'find-prev',
    title: 'Find previous',
    hint: 'The previous match of the last search',
    icon: 'chevronDown',
    keywords: 'find again previous match search back',
    keys: isMacPlatform ? '⇧⌘G' : 'Ctrl+Shift+G',
    when: () => findIsOpen(),
    run: () => findStep(-1),
  },
  {
    id: 'math-inline',
    title: 'Insert inline math',
    hint: 'A formula inside the line you are writing (or type $x^2$)',
    icon: 'edit',
    keywords: 'formula equation latex tex katex math inline maths',
    keys: '⌘⇧M',
    run: () => {
      if (!runEditorCmd('math-inline')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'math-block',
    title: 'Insert math block',
    hint: 'A formula on its own line',
    icon: 'edit',
    keywords: 'formula equation latex tex katex display block maths',
    run: () => {
      if (!runEditorCmd('math-block')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'mermaid',
    title: 'Insert a diagram',
    hint: 'A flowchart, mind map, timeline … written in Mermaid (or type /diagram)',
    icon: 'edit',
    keywords: 'mermaid diagram flowchart flow chart mind map mindmap sequence timeline state class er gantt pie graph drawing block',
    run: () => {
      if (!runEditorCmd('mermaid')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'link',
    title: 'Add a link',
    hint: `To a web address, a page, a section or a file, with a text of your own (${isMacPlatform ? '⇧⌘K' : 'Ctrl+Shift+K'})`,
    icon: 'link',
    keywords: 'link hyperlink url web address website page note file reference rename text insert',
    run: () => {
      if (!runEditorCmd('link')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'video',
    title: 'Insert a video',
    hint: 'A YouTube or Vimeo link, or a short clip of your own (or paste the link on an empty line)',
    icon: 'play',
    keywords: 'video youtube vimeo movie film clip lecture recording embed player link insert block',
    run: () => {
      if (!runEditorCmd('video')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'embed',
    title: 'Embed a document',
    hint: 'Show a PDF, note, notebook or picture inside the open page, as a window or a small card',
    icon: 'file',
    keywords: 'embed document pdf file insert inside note notebook picture window card show attach',
    run: () => {
      if (!runEditorCmd('embed')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'video-time',
    title: 'Add a timestamp of the video',
    hint: `A link to the moment the video is at, in the text (${isMacPlatform ? '⌥⌘T' : 'Ctrl+Alt+T'})`,
    icon: 'clock',
    keywords: 'video timestamp time moment mark jump youtube vimeo clip note lecture',
    when: () => !!document.querySelector('.vid-block'),
    run: () => {
      if (!runEditorCmd('video-time')) toast('Click into the page with the video first, then run it again');
    },
  },
  {
    id: 'gallery',
    title: 'Insert a gallery',
    hint: 'A grid of pictures with headers and captions (or type /gallery)',
    icon: 'image',
    keywords: 'gallery pictures images photos grid album insert block',
    run: () => {
      if (!runEditorCmd('gallery')) toast('Click into a page you are editing first, then run it again');
    },
  },
  {
    id: 'gallery-view',
    title: 'Show the gallery pictures large',
    hint: 'Or click a gallery picture; ← / → walk through them',
    icon: 'image',
    keywords: 'gallery picture image photo large full size view lightbox zoom open',
    run: () => {
      const img = document.querySelector<HTMLImageElement>('.gallery img.g-pic');
      if (img) img.click();
      else toast('Open a page with a gallery first');
    },
  },
  {
    id: 'gallery-scroll',
    title: 'Gallery: scroll inside (two rows high)',
    hint: 'Switches it on / off for the gallery clicked last (or the first one), also the Scroll switch on the gallery',
    icon: 'image',
    keywords: 'gallery scroll scrollable two rows height limit compact',
    run: () => {
      const btn = document.querySelector<HTMLElement>('.gallery.g-edit.g-picked .g-scroll-t') ?? document.querySelector<HTMLElement>('.gallery.g-edit .g-scroll-t');
      if (btn) btn.click();
      else toast('Edit a page with a gallery first');
    },
  },
  {
    id: 'gallery-crop',
    title: "Adjust a gallery picture's cutout",
    hint: 'Or double-click a gallery picture: move the dashed frame, zoom to take in more or less',
    icon: 'image',
    keywords: 'gallery picture crop cutout frame preview tile focus zoom position adjust',
    run: () => {
      const img = document.querySelector<HTMLImageElement>('.gallery.g-edit img.g-pic');
      if (img) img.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      else toast('Edit a page with a gallery first');
    },
  },
  {
    id: 'highlight',
    title: 'Highlight the selection',
    hint: 'Or remove the highlight it is in',
    icon: 'marker',
    keywords: 'mark marker colour color highlight unhighlight',
    keys: '⌘E',
    when: () => hasEditor(),
    run: () => void runEditorCmd('highlight'),
  },
  {
    id: 'move-to-section',
    title: 'Move selection to a section',
    hint: 'Moves the selected text to the end of another heading’s section (or the arrow button in the selection menu)',
    icon: 'layers',
    keywords: 'move cut paste heading section reorder selection text',
    when: () => hasEditor(),
    run: () => {
      if (!runEditorCmd('move-section')) toast('Select some text in a note first, then run it again');
    },
  },
  {
    id: 'ask-library',
    title: 'Ask your library',
    hint: 'A question across all documents and cards, answered with its sources',
    icon: 'sparkle',
    keywords: 'claude question search everything frag bibliothek',
    run: () => openLibraryAsk(),
  },
  ...(['summary', 'exercises'] as const).map(
    (kind): Action => ({
      id: `write-${kind}`,
      title: kind === 'summary' ? 'Write a summary with Claude' : 'Write exercises with Claude',
      hint: kind === 'summary' ? 'One page, with links to the sources' : 'Practice problems with hidden solutions',
      icon: 'sparkle',
      keywords: kind === 'summary' ? 'summarise summarize zusammenfassung overview recap' : 'practice problems solutions übungen aufgaben train',
      run: (c) => openWriter({ kind, itemIds: [linkTarget(c)].filter(Boolean) }),
    }),
  ),
  {
    id: 'ask-claude',
    title: 'Ask Claude about this',
    hint: 'A question about the flashcard, quiz question, note, page or PDF on screen (or the words selected in it)',
    icon: 'sparkle',
    keywords: 'ask claude ai question explain help tutor card flashcard quiz document note pdf why how',
    run: () => {
      if (!askFromContext()) toast('Open a flashcard, quiz, note, page or PDF first, then run it again');
    },
  },
  {
    id: 'ask-claude-picture',
    title: 'Ask Claude about this picture',
    hint: 'The picture you clicked last in a note or page goes along as an image',
    icon: 'sparkle',
    keywords: 'ask claude ai picture image photo gallery explain what is this',
    run: () => {
      const img = pickedPicture();
      if (!img) toast('Click a picture in a note or page first (or right-click it), then run it again');
      else askAboutPicture(img);
    },
  },
  {
    id: 'comment-picture',
    title: 'Comment on this picture',
    hint: 'A comment beside the picture you clicked last in a note or page',
    icon: 'comment',
    keywords: 'comment note remark picture image photo gallery',
    run: () => {
      const img = pickedPicture();
      if (!img) toast('Click a picture in a note or page first (or right-click it), then run it again');
      else commentOnPicture(img);
    },
  },
  {
    id: 'copy-picture',
    title: 'Copy the picture',
    hint: 'The picture you clicked last, as an image other apps take too',
    icon: 'copy',
    keywords: 'copy picture image photo clipboard gallery',
    run: () => {
      const img = pickedPicture();
      if (!img) toast('Click a picture in a note or page first, then run it again');
      else void copyPicture(img);
    },
  },
  {
    id: 'ask-claude-selection',
    title: 'Ask Claude about the selection',
    hint: 'The selected words go along; the whole document only if you tick it',
    icon: 'sparkle',
    keywords: 'ask claude ai question explain selected words text marked highlight',
    run: () => {
      if (!askAboutSelection()) toast('Select some words in a note, page or PDF first, then run it again');
    },
  },
  {
    id: 'card-from-selection',
    title: 'Card from the selected text',
    hint: 'A flashcard from the words selected in a note or PDF, linked to that place',
    icon: 'cards',
    keywords: 'flashcard new card selection selected words sentence gap cloze question',
    run: () => {
      if (!openCardFromSelection()) toast('Select some words in a note or PDF first, then run it again');
    },
  },
  {
    id: 'comment-add',
    title: 'Comment on the selection',
    hint: 'A comment block beside the selected words of a note, page or PDF',
    icon: 'comment',
    keys: '⇧⌘C',
    keywords: 'comment annotate remark margin note feedback add new',
    run: () => {
      if (!commentOnSelection()) toast('Select some words in a note, page or PDF first, then run it again');
    },
  },
  {
    id: 'comment-spot',
    title: 'Add a comment on a spot',
    hint: 'A numbered pin on a page of the open notebook or on the open picture: click the spot, then write',
    icon: 'comment',
    keys: '⇧⌘C',
    keywords: 'comment pin spot place mark annotate notebook handwriting picture image photo remark',
    when: (c) => pinsFocused(c),
    run: () => startSpotComment(),
  },
  {
    id: 'left-off-jump',
    title: 'Jump to where you left off',
    hint: 'The highlighted line where you stopped reading this document last time (also ↓ right after opening it)',
    icon: 'clock',
    keywords: 'left off last position resume continue reading where was i bookmark marker back spot',
    when: () => canJumpToLeftOff(),
    run: () => void jumpToLeftOff(),
  },
  {
    id: 'left-off-toggle',
    title: 'Show / hide where you left off',
    hint: 'The line and bubble where you stopped reading (it is remembered either way; Settings → Notes)',
    icon: 'clock',
    keywords: 'left off marker line bubble last position reading hide show toggle setting',
    run: (c) => {
      const on = leftOffShown(c.data.settings.ui);
      c.setUi(LEFT_OFF_KEY, on ? '0' : '1');
      toast(on ? 'Left-off marker hidden' : 'Left-off marker shown');
    },
  },
  {
    id: 'comments-toggle',
    title: 'Show / hide comments',
    hint: 'The comments beside notes, pages, PDFs, notebooks and pictures (the speech bubble in the top bar); in a split view only in the window you used last',
    icon: 'comment',
    keywords: 'comments margin annotations hide show toggle on off',
    run: (c) => {
      const on = shownComments(c.data.settings.ui);
      c.setUi(COMMENTS_SHOW, on ? '0' : '1');
      toast(on ? 'Comments hidden' : 'Comments shown');
    },
  },
  {
    id: 'collections-open',
    title: 'Collections: open as a half circle or a row',
    hint: 'How the notes of a collection fan out when you point at it',
    icon: 'folder',
    keywords: 'collection stack hover fan half circle arc row notes setting',
    run: (c) => {
      const next = collOpen(c.data.settings.ui) === 'circle' ? 'row' : 'circle';
      c.setUi(COLL_OPEN, next);
      toast(next === 'circle' ? 'Collections open as a half circle' : 'Collections open as a row');
    },
  },
  {
    id: 'comments-hidden-look',
    title: 'Hidden comments: boxes, numbers or nothing',
    hint: 'What stays beside the text while comments are hidden; each run takes the next one',
    icon: 'comment',
    keywords: 'comments collapsed hidden look small boxes icons numbers marks margin nothing setting',
    run: (c) => {
      const n = HIDDEN_LOOKS.findIndex(([v]) => v === hiddenLook(c.data.settings.ui));
      const [v, name] = HIDDEN_LOOKS[(n + 1) % HIDDEN_LOOKS.length];
      c.setUi(HIDDEN_KEY, v);
      toast(`Hidden comments: ${name.toLowerCase()}`);
    },
  },
  {
    id: 'comments-deleted',
    title: 'Deleted comments in the comment history',
    hint: 'Show or hide them there (they are kept either way; Settings → Comments)',
    icon: 'comment',
    keywords: 'comments deleted removed restore undelete history bin setting',
    run: (c) => {
      const on = c.data.settings.ui['comments.showDeleted'] !== '0';
      c.setUi('comments.showDeleted', on ? '0' : '1');
      toast(on ? 'Deleted comments are hidden in the history (still kept)' : 'The comment history shows deleted comments again');
    },
  },
  {
    id: 'comments-confirm',
    title: 'Ask before marking a comment done',
    hint: 'Switch the confirmation on or off (Settings → Comments)',
    icon: 'comment',
    keywords: 'comments confirm resolve done check tick dialog ask setting',
    run: (c) => {
      const on = c.data.settings.ui['comments.confirmResolve'] === '1';
      c.setUi('comments.confirmResolve', on ? '0' : '1');
      toast(on ? 'Comments are marked done without asking' : 'Marking a comment done now asks first');
    },
  },
  {
    id: 'comments-history',
    title: 'Comment history',
    hint: 'A sidebar with every comment of the open note, page, PDF, notebook or picture, done ones included, with times (the clock beside the speech bubble)',
    icon: 'comment',
    keywords: 'comments history log done resolved timeline past sidebar restore',
    run: (c) => c.setUi('comments.side', c.data.settings.ui['comments.side'] === '1' ? '0' : '1'),
  },
  {
    id: 'comments-export',
    title: 'Export with comments',
    hint: 'The open note or page as Markdown, PDF or text with its comments (turn on “Comments” in the export window)',
    icon: 'download',
    keywords: 'comments export download markdown pdf print annotations',
    when: (c) => !!openNoteId(c),
    run: (c) => openNoteExport([openNoteId(c)], null),
  },
  {
    id: 'comments-resolved',
    title: 'Show resolved comments',
    hint: 'Bring resolved comments back beside the text (greyed), or hide them again',
    icon: 'comment',
    keywords: 'comments resolved done reopen history',
    run: (c) => {
      const on = c.data.settings.ui[COMMENTS_RESOLVED] === '1';
      c.setUi(COMMENTS_RESOLVED, on ? '0' : '1');
      if (!on) c.setUi(COMMENTS_SHOW, '1');
    },
  },
  {
    id: 'note-wide',
    title: 'Full width page',
    hint: 'Use the whole width for all notes and pages instead of the centred column (switch it back the same way)',
    icon: 'columns',
    keywords: 'wide width layout margins padding column stretch full',
    when: () => hasEditor(),
    run: () => {
      if (!toggleNoteWide()) toast('Click into a note or page first, then run it again');
    },
  },
  {
    id: 'note-width',
    title: 'Text width…',
    hint: 'How wide the text of all notes and pages is on this device: a slider, full width, or back to the default',
    icon: 'columns',
    keywords: 'text width slider margins padding narrow wide column default reset',
    when: () => hasEditor(),
    run: () => {
      // once the search box is gone, so its closing click doesn't close the menu again
      window.setTimeout(() => toggleNoteWide('menu') || toast('Click into a note or page first, then run it again'), 60);
    },
  },
  {
    id: 'note-split',
    title: 'Split view: Markdown and preview',
    hint: 'Switch the open Library page between Edit and Split (its Markdown with a preview beside it)',
    icon: 'columns',
    keywords: 'split edit markdown source preview side by side view mode',
    run: () => {
      if (!switchNoteView('split')) toast('Open a page from the Library first');
    },
  },
  {
    id: 'note-preview',
    title: 'Close or show the preview in Split',
    hint: 'Only the Markdown of the open Library page, or the preview beside it again',
    icon: 'columns',
    keywords: 'preview close hide show split markdown only source rendered',
    run: () => {
      if (!switchNoteView('preview')) toast('Open a page from the Library first');
    },
  },
  {
    id: 'outline-pin',
    title: 'Keep "On this page" open',
    hint: 'Library pages show their headings as bars on the right that open on hover; this keeps the heading list open instead (run it again for the bars)',
    icon: 'outline',
    keywords: 'on this page outline headings table of contents toc minimap bars sections pin sidebar',
    run: (c) => c.setUi('note.outlinePin', c.data.settings.ui['note.outlinePin'] === '1' ? '0' : '1'),
  },
  {
    id: 'linegen',
    title: 'Insert a quick line',
    hint: `Type a line, ↵ adds it to the list or text above; ${lineGenKeyLabel(0)} … jumps to it`,
    icon: 'edit',
    keywords: 'line generator append add lines list bullet todo to-do numbered quick entry input slash drag move grip',
    run: () => {
      if (!runEditorCmd('linegen')) toast('Click into a page or note you are editing first, then run it again');
    },
  },
  {
    id: 'linegen-jump',
    title: 'Jump to a quick line',
    hint: `The first one in the page you are editing (${lineGenKeyLabel(0)} … ${lineGenKeyLabel(8)} pick one)`,
    icon: 'edit',
    keywords: 'line generator go focus shortcut quick menu',
    when: () => !!document.querySelector('.rt .linegen'),
    run: () => {
      if (!runEditorCmd('linegen-jump')) toast('Click into a page or note you are editing first, then run it again');
    },
  },
  {
    id: 'fixed-note-shortcut',
    title: 'Open a fixed note with a shortcut',
    hint: 'Settings → Shortcuts → “Open a fixed note…”, then pick the note',
    icon: 'settings',
    keywords: 'fixed note shortcut hotkey key favourite favorite pin note open quick',
    run: (c) => {
      openSettings(c, 'favorites');
    },
  },
  {
    id: 'fixed-note-this',
    title: 'Put this note on a shortcut',
    hint: `The next free key of ${favKeyLabel(0)} … ${favKeyLabel(9)} opens the note you have open`,
    icon: 'page',
    keywords: 'fixed note shortcut hotkey key favourite favorite pin open quick',
    when: (c) => !!openNoteId(c),
    run: (c) => {
      const id = openNoteId(c);
      const favs = parseFavorites(c.data.settings.ui['cmd.favorites']);
      const title = c.data.items.find((i) => i.id === id)?.title || 'This note';
      const at = favs.findIndex((f) => noteOfFav(f) === id);
      if (at >= 0) return toast(`${favKeyLabel(at)} already opens “${title}”`);
      // an unpicked "Open a fixed note" row takes it first
      const free = favs.indexOf(NOTE_FAV);
      if (free < 0 && favs.length >= MAX_FAVORITES) return toast(`All ${MAX_FAVORITES} shortcuts are taken. Free one in Settings → Shortcuts.`);
      const next = free >= 0 ? favs.map((f, i) => (i === free ? NOTE_FAV + id : f)) : [...favs, NOTE_FAV + id];
      c.setUi('cmd.favorites', JSON.stringify(next));
      toast(`${favKeyLabel(free >= 0 ? free : next.length - 1)} now opens “${title}”`);
    },
  },
  { id: 'shortcuts', title: 'Keyboard shortcuts and favourites', hint: `Star actions to run them with ⌘1 … ⌘0`, icon: 'settings', keywords: 'keys hotkeys favourite favorites star shortcut', run: (c) => openSettings(c, 'shortcuts') },
  {
    id: 'bin-view',
    title: 'Bin: switch list or grid view',
    hint: 'List, grid, or large grid with previews',
    icon: 'trash',
    keywords: 'trash grid thumbnails preview view layout',
    run: (c) => {
      const order = ['list', 'grid', 'large'];
      const cur = order.indexOf(c.data.settings.ui['bin.view'] || 'list');
      c.setUi('bin.view', order[(cur + 1) % 3]);
      c.nav.go('bin');
    },
  },
  {
    id: 'demo-on',
    title: 'Start demo mode',
    hint: 'Try MyStudy with sample data; nothing is saved',
    icon: 'wand',
    keywords: 'sample example preview try fake data test',
    when: (c) => !DEMO && !c.demo,
    run: (c) => c.setDemo(true),
  },
  { id: 'demo-off', title: 'Leave demo mode', hint: 'Back to your own data', icon: 'home', keywords: 'my data real exit stop sample', when: (c) => c.demo, run: (c) => c.setDemo(false) },
  { id: 'demo-reset', title: 'Reset the demo', hint: 'Fresh sample data', icon: 'undo', keywords: 'demo sample start over', when: (c) => c.demo, run: (c) => c.setDemo(true) },
  {
    id: 'remove-examples',
    title: 'Remove the example pages and set',
    hint: 'Moves the first-start examples to the Bin',
    icon: 'trash',
    keywords: 'sample demo eigenvalues welcome clean delete',
    when: (c) => !c.demo && hasExamples(c.data),
    run: async (c) => {
      if (!(await confirmDialog({ title: 'Remove the examples?', body: 'The welcome page, the eigenvalue lecture note and the example set go to the Bin. Everything else stays.', ok: 'Move to Bin' }))) return;
      c.update(removeExamples);
      toast('Examples moved to the Bin', { label: 'Open the Bin', run: () => c.nav.go('bin') });
    },
  },
  {
    id: 'restore-backup',
    title: 'Restore from a backup',
    hint: 'Put a backup’s data back in place',
    icon: 'undo',
    keywords: 'backup restore recover undo old copy drive bring back',
    run: () => openRestoreDialog(),
  },
  { id: 'backup', title: 'Back up now', hint: 'Copy everything to a folder or drive', icon: 'download', keywords: 'backup export save drive copy', run: () => openBackupDialog() },
  {
    id: 'sync',
    title: 'Sync now',
    icon: 'undo',
    keywords: 'cloud azure upload',
    when: (c) => c.data.settings.ui['sync.enabled'] === '1',
    run: () => void syncNow(),
  },
  {
    id: 'sync-storage',
    title: 'Cloud storage and other devices',
    hint: 'All files here, last 30 days, or all in the cloud · cross-device sync',
    icon: 'settings',
    keywords: 'sync cloud azure storage offline local download space devices ipad iphone cross-device connect',
    run: (c) => {
      openSettings(c, 'sync-storage');
    },
  },
  {
    id: 'sync-download-all',
    title: 'Download every file now',
    hint: 'Fetch the files that are only in the cloud',
    icon: 'download',
    keywords: 'sync cloud offline complete download all files local',
    when: (c) => c.data.settings.ui['sync.enabled'] === '1',
    run: () =>
      void downloadAllFiles()
        .then((r) => toast(r.queued ? `Downloading ${r.queued} file${r.queued === 1 ? '' : 's'}…` : 'Every file is already here'))
        .catch((e: Error) => toast(e.message)),
  },
  {
    id: 'sync-cross-device',
    title: 'Cross-device sync on / off',
    hint: 'Let your iPad, iPhone and other devices sync with this Mac',
    icon: 'undo',
    keywords: 'sync cloud devices ipad iphone allow share unify cross',
    when: (c) => !NATIVE && c.data.settings.ui['sync.enabled'] === '1',
    run: () =>
      void syncStatus()
        .then((st) => saveSync({ crossDevice: !st.crossDevice }))
        .then((st) => toast(st.crossDevice ? 'Cross-device sync is on' : 'Cross-device sync is off: other devices pause'))
        .catch((e: Error) => toast(e.message)),
  },
  {
    id: 'nav-toggle',
    title: 'Show or hide the file navigator',
    icon: 'columns',
    keywords: 'sidebar collapse expand files menu floating',
    // the iPad has a floating menu of files instead of a column
    run: (c) => (onTablet() ? showFiles(c) : c.setUi('nav.collapsed', c.data.settings.ui['nav.collapsed'] === '1' ? '0' : '1')),
  },
  {
    id: 'frame-rate',
    title: 'iPad: how often the screen is drawn',
    hint: 'Counts the pictures per second: 120 is as smooth as an iPad Pro gets, others do 60',
    icon: 'info',
    keywords: 'fps hz hertz frame rate refresh smooth 120 60 promotion speed',
    when: () => NATIVE,
    run: () => void frameRate().then((n) => toast(`${n} pictures per second`)),
  },
  {
    id: 'tablet-sidebar',
    title: 'iPad: switch between tab bar and sidebar',
    hint: 'The sections as a floating bar, or as a sidebar on the left',
    icon: 'sidebar',
    keywords: 'ipad tab bar tabs sidebar navigation sections layout',
    when: () => document.documentElement.dataset.native === '1' && document.documentElement.dataset.device === 'tablet',
    run: (c) => c.setUi('tablet.sidebar', c.data.settings.ui['tablet.sidebar'] === '1' ? '0' : '1'),
  },
  ...DOCKS.map((d): Action => ({
    id: `menu-bar-${d.id}`,
    title: `iPad: menu bar at the ${d.label.toLowerCase()}`,
    hint: 'Or drag the bar there',
    icon: 'dock',
    keywords: 'ipad menu tab bar move position dock edge top bottom left right side',
    when: (c) => document.documentElement.dataset.native === '1' && document.documentElement.dataset.device === 'tablet' && (dockOf(c.data.settings.ui) !== d.id || c.data.settings.ui[SIDE_KEY] === '1'),
    run: (c) => (c.setUi(SIDE_KEY, '0'), c.setUi(DOCK_KEY, d.id)),
  })),
  {
    id: 'nav-mode',
    title: 'Sidebar: auto minimize',
    hint: 'Opens when you point at it; run again to keep it open',
    icon: 'columns',
    keywords: 'navigator sidebar dynamic static pin hover open on hover minimise minimize',
    run: (c) => c.setUi('nav.mode', c.data.settings.ui['nav.mode'] === 'hover' ? 'static' : 'hover'),
  },
  {
    id: 'line-spacing',
    title: 'Line spacing in notes: tight or roomy',
    hint: 'Tight puts lines made with Enter as close as pasted lines; run again to switch',
    icon: 'settings',
    keywords: 'paragraph gap spacing lines enter line height compact dense notes pages editor',
    run: (c) => c.setUi('notes.lineSpacing', c.data.settings.ui['notes.lineSpacing'] === 'roomy' ? 'tight' : 'roomy'),
  },
  {
    id: 'code-lang',
    title: 'Code block language',
    hint: 'Pick the language of the code block you are in (syntax colours); also the label top right of every code block',
    icon: 'text',
    keywords: 'code block syntax highlighting language python javascript bash colour color',
    when: () => hasEditor(),
    run: () => void runEditorCmd('code-lang'),
  },
  {
    id: 'undo-note',
    title: 'Undo in the note',
    hint: 'Also undoes lists, to-dos, math and other blocks',
    icon: 'undo',
    keys: '⌘Z',
    keywords: 'undo revert back editor bullet list',
    when: () => hasEditor(),
    run: () => runEditorCmd('undo'),
  },
  {
    id: 'redo-note',
    title: 'Redo in the note',
    icon: 'undo',
    keys: '⇧⌘Z',
    keywords: 'redo again editor',
    when: () => hasEditor(),
    run: () => runEditorCmd('redo'),
  },
  {
    id: 'hl-style',
    title: 'Flashcard highlights: marker or reveal',
    hint: 'Reveal lights highlighted words one by one when a card flips',
    icon: 'cards',
    keywords: 'highlight shimmer sweep cursor stretch animation style',
    run: (c) => c.setUi('cards.hlStyle', c.data.settings.ui['cards.hlStyle'] === 'reveal' ? 'marker' : 'reveal'),
  },
  {
    id: 'card-audio-mode',
    title: 'Flashcard audio: play automatically or manually',
    hint: 'Automatically plays a side’s audio when it is shown',
    icon: 'sound',
    keywords: 'sound audio autoplay automatic manual replay voice pronunciation listen',
    run: (c) => {
      const next = audioMode(c.data.settings.ui) === 'auto' ? 'manual' : 'auto';
      c.setUi('cards.audio', next);
      toast(next === 'auto' ? 'Card audio plays automatically.' : 'Card audio plays only with the play button.');
    },
  },
  {
    id: 'card-audio-restore',
    title: 'Add audio to Anki cards imported earlier',
    hint: 'Choose the Anki file again; matching cards get their sounds back',
    icon: 'sound',
    keywords: 'sound audio anki restore missing imported apkg flashcards',
    run: (c) => {
      void pickFiles('.apkg,.colpkg').then(async ([f]) => {
        if (!f) return;
        try {
          const { ankiLayouts } = await import('../components/AnkiLayout');
          toast(await restoreSoundsFromFile(f, ankiLayouts(c.data.settings.ui), c.data, c.update));
        } catch (e) {
          toast(`Could not read the file: ${(e as Error).message}`);
        }
      });
    },
  },
  { id: 'card-audio-settings', title: 'Flashcard audio settings', hint: 'Settings → Flashcards → Audio', icon: 'settings', keywords: 'sound audio autoplay settings', run: (c) => openSettings(c, 'card-audio') },
  { id: 'connector-setup', title: 'Set up the Claude connector', hint: 'Let Claude make sets and quizzes, organise notes and the Bin', icon: 'settings', keywords: 'claude mcp my-study connector integration desktop code', run: (c) => openSettings(c, 'connector') },
  {
    id: 'hl-settings',
    title: 'Highlight style settings',
    hint: 'Flashcards → Review options → Card look',
    icon: 'settings',
    keywords: 'reveal speed slider stretch flashcards',
    run: (c) => {
      c.nav.go('flashcards');
      openStudyOptions('root');
    },
  },
  { id: 'close-tabs', title: 'Close all tabs', icon: 'x', keywords: 'windows clear', when: (c) => !!c.ws.ws.root || c.ws.ws.floats.length > 0, run: (c) => c.ws.closeAll() },
  design('dusk', 'A · Rail', 'A rail on the left and a rounded page'),
  design('bold', 'B · Bold', 'Edge to edge, fat type, one sidebar that can collapse by itself'),
  design('ribbed', 'C · Ribbed Glass', 'One sidebar for pages, files, notes and card sets, on black'),
  {
    id: 'toggle-sidebar',
    title: 'Hide or show the sidebar',
    hint: 'Design C: gives the page the whole window',
    icon: 'sidebar',
    keywords: 'sidebar navigation files collapse wide full focus',
    when: (c) => c.data.settings.design === 'ribbed' && !NATIVE,
    run: (c) => c.update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [SIDE_HIDDEN]: d.settings.ui[SIDE_HIDDEN] === '1' ? '0' : '1' } } })),
  },
  uiSwitch('bold-collapse', 'Auto collapse the sidebar on or off', 'Design B: slim until you point at it, or always open', 'sidebar', 'sidebar static hover minimize slim files', BOLD_COLLAPSE, true, ['The sidebar collapses by itself', 'The sidebar stays open'], (c) => c.data.settings.design === 'bold' && !NATIVE),
  uiSwitch('bar-slim', 'Folders and files in the closed sidebar on or off', 'Design B: their short names below the icons', 'folder', 'sidebar slim collapsed listing tree hide show letters', BAR_SLIM, true, ['The closed sidebar shows your folders', 'The closed sidebar shows only the menu'], (c) => c.data.settings.design === 'bold' && !NATIVE),
  uiSwitch('bar-files', 'Files and notes in the closed sidebar on or off', 'Design B: small grey letters between the folders', 'page', 'sidebar slim collapsed files notes pinned letters grey short names', BAR_FILES, true, ['Files and notes show in the closed sidebar', 'Only folders show in the closed sidebar'], (c) => c.data.settings.design === 'bold' && !NATIVE),
  uiSwitch('bar-place', 'Closed sidebar: names in place or as a list', 'Design B: at the height they have in the open sidebar, or from the top', 'list', 'sidebar slim collapsed position height order top folders', BAR_PLACE, true, ['Names stand where they are in the open sidebar', 'Names are a list from the top'], (c) => c.data.settings.design === 'bold' && !NATIVE),
  uiSwitch('bar-open', 'Folders and files in the open sidebar on or off', 'Design B: the tree below the menu', 'sidebar', 'sidebar expanded listing tree navigator hide show', BAR_OPEN, true, ['The open sidebar shows your folders and files', 'The open sidebar shows only the menu'], (c) => c.data.settings.design === 'bold' && !NATIVE),
  uiSwitch('bold-accents', 'Colour accents on or off', 'Design B: small touches of colour', 'sparkle', 'colour color accent subtle tint design b', BOLD_ACCENTS, false, ['Colour accents on', 'Colour accents off'], (c) => c.data.settings.design === 'bold'),
  uiSwitch('bold-metal', 'Moving metal on or off', 'Design B: a metallic shimmer on buttons and selections', 'sparkle', 'metallic animation liquid shimmer effect design b', BOLD_METAL, false, ['Moving metal on', 'Moving metal off'], (c) => c.data.settings.design === 'bold'),
  uiSwitch('notes-heads', 'Notes page: headlines only, or with text', 'What the boxes on the Notes page show', 'page', 'headlines preview body text big notes start page', NOTES_SHOW, false, ['Notes show their headlines', 'Notes show their text'], undefined, ['heads', 'text']),
  uiSwitch('notes-quick-open', 'Notes page: keep the quick note open', 'Or let it fold when you leave it', 'page', 'new note box expand permanent notes start page', NOTES_QUICK_OPEN, false, ['The quick note stays open', 'The quick note folds again']),
  uiSwitch('notes-show-temp', 'Notes page: show or hide temporary notes', 'They still go to the Bin on time', 'clock', 'temporary section notes start page', NOTES_TEMP, true, ['Temporary notes are shown', 'Temporary notes are hidden']),
  uiSwitch('notes-pin-rows', 'Notes page: one or two rows of pinned notes', '', 'pin', 'pinned rows notes start page', NOTES_PIN_ROWS, false, ['Two rows of pinned notes', 'One row of pinned notes'], undefined, ['2', '1']),
  uiSwitch('notes-latest-rows', 'Notes page: one or two rows of latest notes', '', 'page', 'latest rows notes start page', NOTES_LATEST_ROWS, true, ['Two rows of latest notes', 'One row of latest notes'], undefined, ['2', '1']),
  uiSwitch('lib-recent-rows', 'Library: recent files in one or two rows', 'One row scrolls sideways', 'folder', 'recent rows library start page', RECENT_ROWS, true, ['Recent files in two rows', 'Recent files in one row'], undefined, ['two', 'one']),
  {
    id: 'lib-recent-view',
    title: 'Library: recent files as cards, list or first pages',
    hint: 'Steps through the three',
    icon: 'folder',
    keywords: 'recent view preview list cards library start page',
    run: (c) => {
      const order = ['cards', 'list', 'pages'] as const;
      const next = order[(order.indexOf(recentView(c.data.settings.ui)) + 1) % 3];
      c.setUi(RECENT_VIEW, next);
      toast(next === 'pages' ? 'Recent files show their first page' : `Recent files as ${next === 'list' ? 'a list' : 'cards'}`);
    },
  },
  ...homeActions,
  ...ownScreens,
  {
    id: 'theme-next',
    title: 'Next colour theme',
    hint: 'Steps through the themes',
    icon: 'sparkle',
    keywords: 'colour color theme cycle switch palette appearance',
    run: (c) => {
      const i = THEMES.findIndex((t) => t.id === themeOf(c.data.settings).id);
      const t = THEMES[(i + 1) % THEMES.length];
      c.update((d) => ({ ...d, settings: { ...d.settings, theme: t.id } }));
      toast(`Theme: ${t.name}`);
    },
  },
  ...themeActions,
  uiSwitch('moon-soft', 'Moon Garden in low contrast on or off', 'The lighter wall of its first version', 'sparkle', 'theme moon garden contrast soft light wall', SOFT.moonglass.key, false, ['Moon Garden in low contrast', 'Moon Garden with readable contrast'], (c) => themeOf(c.data.settings).id === 'moonglass'),
  uiSwitch('pine-light', 'Pine with light green on or off', 'Pale green buttons instead of the deep green', 'sparkle', 'theme pine light green sage accent', SOFT.pine.key, false, ['Pine with light green', 'Pine with deep green'], (c) => themeOf(c.data.settings).id === 'pine'),
  ...settingsActions,
  {
    id: 'app-logo',
    title: 'Change the app logo',
    hint: 'Pick a μ logo or the classic one in Settings',
    icon: 'settings',
    keywords: 'logo icon brand mu μ mew mewstudy favicon look appearance',
    run: (c) => {
      openSettings(c, 'app-logo');
    },
  },
  {
    id: 'app-logo-next',
    title: 'Try the next app logo',
    hint: 'Steps through the logos one by one',
    icon: 'settings',
    keywords: 'logo icon brand mu μ mew mewstudy cycle next',
    run: (c) => {
      const cur = LOGOS.indexOf(logoById(c.data.settings.ui[LOGO_KEY] || DEFAULT_LOGO));
      const next = LOGOS[(cur + 1) % LOGOS.length];
      c.setUi(LOGO_KEY, next.id);
      toast(`Logo: ${next.name}`);
    },
  },
];
