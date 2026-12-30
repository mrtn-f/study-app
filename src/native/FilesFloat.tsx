/*
 * iPad: the Library's files without a sidebar. A round button at the top left opens the file navigator as a panel that
 * floats over the left side of the document (search, one + for everything new, folders and files). Opening a file or a
 * tap beside it closes it; the document always has the whole width.
 */
import { useEffect, useState } from 'react';
import { Navigator } from '../components/Navigator';
import { Icon } from '../components/Icon';
import { REVEAL_EVENT } from '../lib/explorer';

/** opens or closes the panel (⌘K) */
export const FILES_EVENT = 'mystudy:files';

export function FilesFloat() {
  const [open, setOpen] = useState(false);
  /** still there while it goes away */
  const [there, setThere] = useState(false);
  useEffect(() => {
    if (open) return setThere(true);
    const t = window.setTimeout(() => setThere(false), 200);
    return () => window.clearTimeout(t);
  }, [open]);
  useEffect(() => {
    const flip = () => setOpen((o) => !o);
    // "Show in navigator" asks for the file to be seen, a tab that is clicked doesn't
    const show = (e: Event) => (e as CustomEvent<{ open: boolean }>).detail.open && setOpen(true);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener(FILES_EVENT, flip);
    window.addEventListener(REVEAL_EVENT, show);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener(FILES_EVENT, flip);
      window.removeEventListener(REVEAL_EVENT, show);
      window.removeEventListener('keydown', key);
    };
  }, []);
  return (
    <>
      <button className={`ff-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-label="Files" aria-expanded={open} title="Files">
        <Icon name={open ? 'x' : 'sidebar'} size={20} stroke={1.9} />
      </button>
      {(open || there) && (
        <>
          <div className={`ff-back ${open ? '' : 'out'}`} onPointerDown={(e) => (e.preventDefault(), setOpen(false))} />
          <div className={`ff-panel ${open ? '' : 'out'}`} role="dialog" aria-label="Files">
            <Navigator floating onOpened={() => setOpen(false)} />
          </div>
        </>
      )}
    </>
  );
}
