/**
 * Menus for pictures in notes and pages (text pictures `img.note-img` and gallery pictures `img.g-pic`):
 *  - right-click (on the iPad: hold, src/native/longPress.ts) → a context menu: open large / edit cutout (galleries),
 *    copy, cut, Ask Claude, set free (Notes), delete. In a preview only what doesn't change the page.
 *  - a click on a text picture in an editor → a small icon bar above it (copy, cut, Ask Claude, delete).
 * Editors register what they can do with their pictures (`registerPicEditor`); `PictureMenuHost` (in App) renders both.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { openHideParts } from './HideParts';
import { ContextMenu, type MenuItem } from './FolderPicker';
import { Icon } from './Icon';
import { galleryPicAt } from './GalleryViewer';
import { toast } from './Toast';
import { ClaudeMark, openAsk } from './AskClaude';
import { CommentGlyph, picAnchor, pictureCommenter } from './Comments';
import { fetchBlob, inlineLoadedImages } from '../lib/clipboard';

export interface PicEditor {
  /** take the picture out of the page (one undo step) */
  remove: (img: HTMLImageElement) => void;
  /** gallery pictures: show large / open the cutout editor */
  open?: (img: HTMLImageElement, crop: boolean) => void;
  /** more entries for this editor (Notes: Set free) */
  extra?: (img: HTMLImageElement) => MenuItem[];
}

const editors = new Map<HTMLElement, PicEditor>();
export function registerPicEditor(root: HTMLElement, ed: PicEditor): () => void {
  editors.set(root, ed);
  return () => {
    if (editors.get(root) === ed) editors.delete(root);
  };
}
const editorOf = (img: HTMLImageElement): PicEditor | null => {
  for (const [root, ed] of editors) if (root.isConnected && root.contains(img)) return ed;
  return null;
};

export const isPicture = (el: EventTarget | null): el is HTMLImageElement =>
  el instanceof HTMLImageElement && (el.classList.contains('note-img') || el.classList.contains('g-pic'));

/** a loaded picture as PNG (for the clipboard) */
function toPng(img: HTMLImageElement): Promise<Blob | null> {
  return new Promise((res) => {
    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      c.getContext('2d')!.drawImage(img, 0, 0);
      c.toBlob((b) => res(b), 'image/png');
    } catch {
      res(null);
    }
  });
}

/** copies a picture: as an image (PNG, for Finder, Preview, Messages …) and as HTML (MyStudy pastes its own file again) */
export async function copyPicture(img: HTMLImageElement, quiet = false): Promise<boolean> {
  const fig = img.closest('figure.g-item') as HTMLElement | null;
  const clone = document.createElement('img');
  clone.setAttribute('src', img.getAttribute('src') ?? '');
  const own = fig?.dataset.src ?? img.dataset.src;
  if (own) clone.setAttribute('data-src', own);
  clone.setAttribute('alt', fig?.dataset.head ?? img.alt ?? '');
  const w = img.getAttribute('width');
  if (w && !fig) clone.setAttribute('width', w);
  const div = document.createElement('div');
  div.appendChild(clone);
  inlineLoadedImages(div);
  const html = div.innerHTML;
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('no async clipboard');
    const png = fetchBlob(img.currentSrc || img.src)
      .then((b) => (b && b.type === 'image/png' ? b : toPng(img)))
      .then((b) => b ?? new Blob([], { type: 'image/png' }));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/html': new Blob([html], { type: 'text/html' }) })]);
  } catch {
    // older WebKit: the HTML through a copy event
    let ok = false;
    const h = (e: ClipboardEvent) => {
      e.clipboardData?.setData('text/html', html);
      e.clipboardData?.setData('text/plain', clone.alt || '');
      e.preventDefault();
      ok = true;
    };
    document.addEventListener('copy', h, true);
    try {
      document.execCommand('copy');
    } finally {
      document.removeEventListener('copy', h, true);
    }
    if (!ok) {
      toast('The picture could not be copied');
      return false;
    }
  }
  if (!quiet) toast('Picture copied');
  return true;
}

export async function cutPicture(img: HTMLImageElement): Promise<void> {
  const ed = editorOf(img);
  if (!ed) return void copyPicture(img);
  if (await copyPicture(img, true)) {
    ed.remove(img);
    toast('Picture cut');
  }
}

/** the document a picture belongs to (Ask Claude saves the answer there) */
const itemOf = (img: HTMLImageElement) => {
  const el = img.closest('[data-ask-item], [data-pic-item]');
  return el?.getAttribute('data-ask-item') || el?.getAttribute('data-pic-item') || '';
};

export function askAboutPicture(img: HTMLImageElement): boolean {
  const id = itemOf(img);
  if (!id) {
    toast('Ask Claude is not available here');
    return false;
  }
  const fig = img.closest('figure.g-item') as HTMLElement | null;
  const doc = img.closest('[data-ask-item], [data-pic-item]') as HTMLElement;
  // a saved answer becomes a comment beside the picture (like answers about selected words)
  const at = picAnchor(doc, img);
  openAsk({ target: { kind: 'item', id }, anchor: img.getBoundingClientRect(), image: { src: img.currentSrc || img.src, name: fig?.dataset.head || img.alt || '' }, cm: at });
  return true;
}

/** cards from the picture's labels (components/HideParts.tsx), linked to the document it is in */
export function hidePictureParts(img: HTMLImageElement) {
  const fig = img.closest('figure.g-item') as HTMLElement | null;
  const own = fig?.dataset.src ?? img.dataset.src;
  const id = itemOf(img);
  openHideParts({ src: own?.startsWith('file:') ? own : img.currentSrc || img.src, source: id ? { itemId: id } : undefined, title: fig?.dataset.head || img.alt || '' });
}

/** a comment beside the picture, like on words (only where the document shows comments) */
export function commentOnPicture(img: HTMLImageElement): boolean {
  const f = pictureCommenter(img);
  if (!f) {
    toast('Comments show beside notes and pages that are open in the Notes section or the Library');
    return false;
  }
  f(img);
  return true;
}

export function pictureMenuItems(img: HTMLImageElement): MenuItem[] {
  const ed = editorOf(img);
  const gallery = img.classList.contains('g-pic');
  const items: MenuItem[] = [];
  if (gallery) {
    if (ed?.open) {
      items.push({ label: 'Open large', icon: 'zoomIn', run: () => ed.open!(img, false) });
      items.push({ label: 'Edit cutout', icon: 'image', run: () => ed.open!(img, true) });
    } else items.push({ label: 'Open large', icon: 'zoomIn', run: () => img.click() });
  }
  items.push({ label: 'Copy', icon: 'copy', run: () => void copyPicture(img) });
  if (ed) items.push({ label: 'Cut', icon: 'scissors', run: () => void cutPicture(img) });
  if (pictureCommenter(img)) items.push({ label: 'Comment', icon: 'comment', run: () => commentOnPicture(img) });
  items.push({ label: 'Hide parts', icon: 'cards', run: () => hidePictureParts(img) });
  if (itemOf(img)) items.push({ label: 'Ask Claude', icon: 'sparkle', run: () => askAboutPicture(img) });
  if (ed) {
    items.push(...(ed.extra?.(img) ?? []));
    items.push({ label: gallery ? 'Remove from gallery' : 'Delete', icon: 'trash', danger: true, run: () => ed.remove(img) });
  }
  return items;
}

/* ------------------------------------------------------------------ the icon row (click bar; also NoteEditor's frame) */

export function PicButtons({ img, onDone, extra }: { img: HTMLImageElement; onDone?: () => void; extra?: React.ReactNode }) {
  const ed = editorOf(img);
  const keep = (e: React.MouseEvent | React.PointerEvent) => e.preventDefault();
  const act = (f: () => void) => () => {
    f();
    onDone?.();
  };
  return (
    <>
      <button onMouseDown={keep} onClick={act(() => void copyPicture(img))} title="Copy" aria-label="Copy picture" className="pic-ib">
        <Icon name="copy" size={15} />
      </button>
      {ed && (
        <button onMouseDown={keep} onClick={act(() => void cutPicture(img))} title="Cut" aria-label="Cut picture" className="pic-ib">
          <Icon name="scissors" size={15} />
        </button>
      )}
      {pictureCommenter(img) && (
        <button onMouseDown={keep} onClick={act(() => commentOnPicture(img))} title="Comment on this picture" aria-label="Comment on this picture" className="pic-ib">
          <CommentGlyph size={15} />
        </button>
      )}
      {itemOf(img) && (
        <button onMouseDown={keep} onClick={act(() => askAboutPicture(img))} title="Ask Claude about this picture" aria-label="Ask Claude about this picture" className="pic-ib pic-ask">
          <ClaudeMark size={15} />
        </button>
      )}
      {extra}
      {ed && (
        <button onMouseDown={keep} onClick={act(() => ed.remove(img))} title="Delete" aria-label="Delete picture" className="pic-ib">
          <Icon name="trash" size={15} />
        </button>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ host */

let setBar: ((img: HTMLImageElement | null) => void) | null = null;
/** the picture clicked / right-clicked last (⌘K picture actions act on it) */
let last: { img: HTMLImageElement; at: number } | null = null;
const remember = (img: HTMLImageElement) => void (last = { img, at: Date.now() });
export const pickedPicture = (): HTMLImageElement | null => (last?.img.isConnected && Date.now() - last.at < 5 * 60_000 ? last.img : null);
/** the small icon bar above a text picture (a click on it in an editor) */
export const showPictureBar = (img: HTMLImageElement | null) => {
  if (img) remember(img);
  setBar?.(img);
};

export function PictureMenuHost() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [bar, setBarImg] = useState<HTMLImageElement | null>(null);
  const closeBar = useCallback(() => setBarImg(null), []);
  useEffect(() => {
    setBar = setBarImg;
    const ctx = (e: MouseEvent) => {
      const img = galleryPicAt(e.target as Element) ?? e.target;
      if (e.defaultPrevented || !isPicture(img)) return;
      e.preventDefault();
      remember(img);
      setBarImg(null);
      setMenu({ x: e.clientX, y: e.clientY, items: pictureMenuItems(img) });
    };
    document.addEventListener('contextmenu', ctx);
    return () => {
      setBar = null;
      document.removeEventListener('contextmenu', ctx);
    };
  }, []);
  return (
    <>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {bar && <PicBar img={bar} close={closeBar} />}
    </>
  );
}

function PicBar({ img, close }: { img: HTMLImageElement; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    let raf = 0;
    const place = () => {
      raf = 0;
      if (!img.isConnected) return close();
      const r = img.getBoundingClientRect();
      const w = ref.current?.offsetWidth ?? 160;
      const h = ref.current?.offsetHeight ?? 34;
      const top = r.top - h - 8 > 8 ? r.top - h - 8 : Math.min(window.innerHeight - h - 8, r.bottom + 8);
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const later = () => {
      if (!raf) raf = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', later, true);
    window.addEventListener('resize', later);
    const ro = new ResizeObserver(later);
    ro.observe(img);
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || t === img) return;
      close();
    };
    const key = (e: KeyboardEvent) => {
      if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c')) return;
      close();
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', later, true);
      window.removeEventListener('resize', later);
      ro.disconnect();
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [img, close]);
  return createPortal(
    <div ref={ref} className="pic-bar" role="toolbar" aria-label="Picture" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
      <PicButtons img={img} onDone={close} />
    </div>,
    document.body,
  );
}
