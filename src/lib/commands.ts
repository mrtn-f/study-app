/*
 * Everything the app can DO, as searchable actions — shown in the launcher search (design C) and the ⌘K spotlight
 * (all designs) under the "Actions" filter.
 *
 * ⚠ When you add a feature, add its actions here (title in the words a user would type, keywords for other words they
 * might use). The search picks them up automatically; `when` hides an action that doesn't apply right now.
 */
import type { Dataset, Design } from '../types';
import type { useNav } from '../nav';
import type { useWorkspace } from '../workspace';
import { createFolder, createNote, importLibraryFiles, isCardFile } from './actions';
import { DECK_COLORS } from './palette';
import { createNotebook } from './notebook';
import { queueFor } from './derived';
import { emptyBin } from './bin';
import { hasEditor, runEditorCmd } from './editorBus';
import { navKeyLabel } from './shortcuts';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import { pendingImport } from '../components/Workshop';
import { pendingSession } from '../pages/Practise';
import { openBackupDialog } from '../components/Backup';
import { openImport } from '../components/ImportDialog';
import { syncNow } from './syncClient';
import { hasExamples, removeExamples } from './seed';
import { DEMO } from '../demo';

import { HOUR } from './spaces';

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

/** opens the system file picker (must run inside a click / key handler) */
export function pickFiles(accept = ''): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (accept) input.accept = accept;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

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

const design = (id: Design, name: string): Action => ({
  id: `design-${id}`,
  title: `Switch to design ${name}`,
  icon: 'sparkle',
  keywords: 'theme look appearance design style',
  when: (c) => c.data.settings.design !== id,
  run: (c) => c.update((d) => ({ ...d, settings: { ...d.settings, design: id } })),
});

export const ACTIONS: Action[] = [
  { id: 'new-page', title: 'New page', hint: 'A blank page for notes', icon: 'page', keywords: 'create write note document', run: (c) => c.nav.openPage(createNote(c.update, { space: 'pages' })) },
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
  { id: 'import', title: 'Import files', hint: 'PDFs, images, Markdown or card files', icon: 'upload', keywords: 'upload add open', run: () => openImport() },
  { id: 'import-folder', title: 'Import a folder', hint: 'With all subfolders, or only the files directly inside', icon: 'upload', keywords: 'directory recursive upload bulk', run: () => openImport() },
  { id: 'new-temp-page', title: 'New temporary page', hint: 'Moves itself to the Bin after 24 hours', icon: 'clock', keywords: 'scratch quick throwaway expire timer', run: (c) => c.nav.openPage(createNote(c.update, { space: 'pages', expiresAt: Date.now() + 24 * HOUR })) },
  { id: 'new-library-page', title: 'New page in the Library', hint: 'Choose its folder in the Library', icon: 'page', keywords: 'create note file folder', run: (c) => c.nav.go('library') },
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
  { id: 'new-set', title: 'New flashcard set', hint: 'Write cards in the Workshop', icon: 'cards', keywords: 'create deck cards', run: (c) => c.nav.openWorkshop({ panel: 'new' }) },
  { id: 'import-cards', title: 'Import flashcards', hint: 'Card Markdown, CSV or Anki', icon: 'upload', keywords: 'anki csv apkg deck', run: (c) => c.nav.openWorkshop({ panel: 'import' }) },
  { id: 'tailor', title: 'Deck Tailor', hint: 'Upgrade a card file with Claude', icon: 'wand', keywords: 'claude ai upgrade convert improve highlights', run: (c) => c.nav.openWorkshop({ panel: 'tailor' }) },
  { id: 'guide', title: 'Card format guide', icon: 'book', keywords: 'markdown syntax help language', run: (c) => c.nav.openWorkshop({ panel: 'guide' }) },
  { id: 'go-start', title: 'Go to Start', icon: 'home', keywords: 'home dashboard', keys: navKeyLabel('start'), run: (c) => c.nav.go('start') },
  { id: 'go-library', title: 'Go to Library', icon: 'folder', keywords: 'files folders', keys: navKeyLabel('library'), run: (c) => c.nav.go('library') },
  { id: 'go-pages', title: 'Go to Pages', icon: 'page', keywords: 'notes', keys: navKeyLabel('pages'), run: (c) => c.nav.go('pages') },
  { id: 'go-cards', title: 'Go to Flashcards', icon: 'cards', keys: navKeyLabel('flashcards'), run: (c) => c.nav.go('flashcards') },
  { id: 'go-quizzes', title: 'Go to Quizzes', icon: 'quiz', keys: navKeyLabel('quizzes'), run: (c) => c.nav.go('quizzes') },
  { id: 'go-workshop', title: 'Go to Flashcard Workshop', icon: 'wand', keys: navKeyLabel('workshop'), run: (c) => c.nav.openWorkshop({ panel: 'sets' }) },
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
    id: 'highlight',
    title: 'Highlight the selection',
    hint: 'Or remove the highlight it is in',
    icon: 'marker',
    keywords: 'mark marker colour color highlight unhighlight',
    keys: '⌘E',
    when: () => hasEditor(),
    run: () => void runEditorCmd('highlight'),
  },
  { id: 'shortcuts', title: 'Keyboard shortcuts and favourites', hint: `Star actions to run them with ⌘1 … ⌘0`, icon: 'settings', keywords: 'keys hotkeys favourite favorites star shortcut', run: (c) => c.nav.go('settings') },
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
    id: 'nav-toggle',
    title: 'Show or hide the file navigator',
    icon: 'columns',
    keywords: 'sidebar collapse expand',
    run: (c) => c.setUi('nav.collapsed', c.data.settings.ui['nav.collapsed'] === '1' ? '0' : '1'),
  },
  {
    id: 'nav-mode',
    title: 'Navigator: open on hover',
    hint: 'Or switch back to opening it with the button',
    icon: 'columns',
    keywords: 'sidebar dynamic static pin hover',
    run: (c) => c.setUi('nav.mode', c.data.settings.ui['nav.mode'] === 'hover' ? 'static' : 'hover'),
  },
  {
    id: 'hl-style',
    title: 'Flashcard highlights: marker or reveal',
    hint: 'Reveal lights highlighted words one by one when a card flips',
    icon: 'cards',
    keywords: 'highlight shimmer sweep cursor stretch animation style',
    run: (c) => c.setUi('cards.hlStyle', c.data.settings.ui['cards.hlStyle'] === 'reveal' ? 'marker' : 'reveal'),
  },
  { id: 'hl-settings', title: 'Highlight style settings', hint: 'Style, letter stretch and cursor speed', icon: 'settings', keywords: 'reveal speed slider stretch', run: (c) => c.nav.go('settings') },
  { id: 'close-tabs', title: 'Close all tabs', icon: 'x', keywords: 'windows clear', when: (c) => !!c.ws.ws.root || c.ws.ws.floats.length > 0, run: (c) => c.ws.closeAll() },
  design('dusk', 'A · Dusk'),
  design('glass', 'B · Glass'),
  design('launcher', 'C · Launcher'),
];
