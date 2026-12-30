/*
 * "+ File" in the Library (navigator, Library start page): pick what to make — a page, a notebook, or import a PDF —
 * and it opens straight away in the chosen folder. A new page opens with its title "Untitled page" selected
 * (NoteView focusPageTitle), so typing names it.
 */
import type { Dataset } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { createNote, importLibraryFiles } from '../lib/actions';
import { createNotebook, pickFiles } from '../lib/notebook';
import { focusPageTitle } from '../views/NoteView';
import { useFolderRows, Popover } from './FolderPicker';
import { Icon } from './Icon';
import { openImport } from './ImportDialog';
import { toast } from './Toast';

type Update = (fn: (d: Dataset) => Dataset) => void;
type Nav = ReturnType<typeof useNav>;

/** a new, empty Library page in `folderId`, opened with the title ready to type */
export function newLibraryPage(update: Update, nav: Nav, folderId: string | null) {
  const id = createNote(update, { folderId, content: '' });
  focusPageTitle(id);
  nav.openItem(id);
  return id;
}
export const newLibraryNotebook = (update: Update, nav: Nav, folderId: string | null) => nav.openItem(createNotebook(update, { folderId }));
/** pick PDFs (in a click handler) and open the first one */
export async function importPdfs(update: Update, nav: Nav, folderId: string | null) {
  const files = await pickFiles('.pdf,application/pdf');
  if (!files.length) return;
  try {
    const ids = await importLibraryFiles(update, files, folderId);
    if (ids[0]) nav.openItem(ids[0]);
    if (ids.length > 1) toast(`Imported ${ids.length} PDFs`);
  } catch (e) {
    toast(`Import failed: ${(e as Error).message}`);
  }
}

export function NewFileMenu({ at, folderId, onClose, onFolder, onMade }: { at: DOMRect; folderId: string | null; onClose: () => void; /** also offers a new folder */ onFolder?: () => void; /** a file is being made */ onMade?: () => void }) {
  const { update } = useStore();
  const nav = useNav();
  const rows = useFolderRows('library');
  const where = folderId ? rows.find((r) => r.f.id === folderId)?.path : null;
  const opt = (icon: string, title: string, hint: string, run: () => void, key: string) => (
    <button
      role="menuitem"
      className="nf-opt"
      onClick={() => {
        onClose();
        run();
        if (key !== 'folder') onMade?.();
      }}
    >
      <span className={`nf-ico k-${key}`}>
        <Icon name={icon} size={18} />
      </span>
      <span>
        <b>{title}</b>
        <span className="muted">{hint}</span>
      </span>
    </button>
  );
  return (
    <Popover at={at} onClose={onClose} width={290}>
      <p className="fp-k">New{onFolder ? '' : ' file'}{where ? ` in ${where}` : ''}</p>
      <div className="nf-menu" role="menu">
        {opt('page', 'Page', 'Typed notes with headings, math and links', () => newLibraryPage(update, nav, folderId), 'note')}
        {opt('notebook', 'Notebook', 'Handwriting on paper, made for the Apple Pencil', () => newLibraryNotebook(update, nav, folderId), 'notebook')}
        {onFolder && opt('folder', 'Folder', where ? 'Inside the selected folder' : 'For files that belong together', onFolder, 'folder')}
        {opt('pdf', 'Import a PDF', 'Read, highlight and write on it', () => void importPdfs(update, nav, folderId), 'pdf')}
        {opt('upload', 'Import other files…', 'Images, Markdown, folders, card files', () => openImport({ folderId }), 'file')}
      </div>
    </Popover>
  );
}
