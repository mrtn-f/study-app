/*
 * The Notes start page takes files and pasted things anywhere: a sheet says so while files are dragged over it, and ⌘V
 * outside of a text field makes a new note from the clipboard (text, pictures, files).
 * Pictures become one new note; Markdown, text, HTML and .zip files go through the import window.
 */
import { useEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { imageFilesOf, pastedHtmlToMarkdown } from '../../lib/clipboard';
import { newNote, storeImage, titleFrom } from '../../lib/notes';
import { keepLines } from '../RichEditor';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { openNoteImport } from './ImportNotes';

const isPicture = (f: File) => f.type.startsWith('image/');

export function usePageDrop(box: RefObject<HTMLElement>, collectionId: string | null, enabled: boolean) {
  const { update } = useStore();
  const nav = useNav();
  const [area, setArea] = useState<DOMRect | null>(null);
  const timer = useRef(0);

  const add = (content: string, title = titleFrom(content)) => {
    const n = newNote({ folderId: collectionId, content, title, autoTitle: true });
    update((d) => ({ ...d, items: [...d.items, n] }));
    toast(`New note “${title}”`, { label: 'Open', run: () => nav.openPage(n.id) });
  };
  const take = async (files: File[]) => {
    const pictures = files.filter(isPicture);
    const rest = files.filter((f) => !isPicture(f));
    if (rest.length) openNoteImport({ collectionId, files: rest });
    if (!pictures.length) return;
    try {
      const refs = await Promise.all(pictures.map(storeImage));
      add(refs.map((r) => `![](${r})`).join('\n\n'), pictures.length === 1 ? 'Picture' : 'Pictures');
    } catch (e) {
      toast(`The picture couldn’t be saved: ${(e as Error).message}`);
    }
  };
  const latest = useRef({ add, take });
  latest.current = { add, take };

  useEffect(() => {
    if (!enabled) return;
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !e.clipboardData || t?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('.modal-back, .nc-back, .fp-pop, .spotlight')) return;
      const html = e.clipboardData.getData('text/html');
      const text = e.clipboardData.getData('text/plain');
      const pictures = imageFilesOf(e.clipboardData);
      const files = Array.from(e.clipboardData.files);
      if (!text.trim() && !html && !files.length && !pictures.length) return;
      e.preventDefault();
      if (html && text.trim()) {
        void pastedHtmlToMarkdown(html, storeImage, pictures)
          .catch(() => '')
          .then((md) => latest.current.add(md.trim() ? md : keepLines(text)));
      } else if (text.trim()) latest.current.add(keepLines(text));
      else void latest.current.take(files.length ? files : pictures);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [enabled]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hide = () => {
    window.clearTimeout(timer.current);
    setArea(null);
  };
  const props = {
    onDragOver: (e: DragEvent) => {
      if (!enabled || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      if (!area) setArea((box.current?.parentElement ?? box.current)?.getBoundingClientRect() ?? null);
      // dragover keeps coming while files are above the page; once it stops they have left it
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setArea(null), 400);
    },
    onDrop: (e: DragEvent) => {
      hide();
      const files = Array.from(e.dataTransfer.files);
      if (!enabled || !files.length) return;
      // pictures dropped onto the New note box go into the note being written there
      if (files.every(isPicture) && (e.target as HTMLElement).closest('.ph-fresh.open')) return;
      e.preventDefault();
      e.stopPropagation();
      void take(files);
    },
  };
  const sheet =
    area &&
    createPortal(
      <div className="np-drop" style={{ left: area.left, top: area.top, width: area.width, height: area.height }}>
        <div>
          <Icon name="download" size={40} stroke={1.8} />
          <b>Drop to add to Notes</b>
          <span>Works anywhere on the page. So does ⌘V.</span>
        </div>
      </div>,
      document.body,
    );
  return { props, sheet };
}
