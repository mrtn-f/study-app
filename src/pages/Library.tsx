/** Library: the file navigator on the left, the window manager (tabs, splits, floating windows) on the right */
import { useRef, useState } from 'react';
import { useStore } from '../store';
import { useNav } from '../nav';
import { Navigator } from '../components/Navigator';
import { WindowManager, ITEM_MIME } from '../components/WindowManager';
import { Icon, itemIcon } from '../components/Icon';
import { createNote, importLibraryFiles, isCardFile, timeAgo } from '../lib/actions';
import { itemDetail } from '../lib/derived';
import { pendingImport } from '../components/Workshop';

export function LibraryPage() {
  return (
    <div className="library">
      <Navigator />
      <div className="library-main">
        <WindowManager empty={<LibraryHome />} />
      </div>
    </div>
  );
}

function LibraryHome() {
  const { data, update } = useStore();
  const nav = useNav();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const recent = data.items
    .filter((i) => (nav.libFilter === 'note' ? i.kind === 'note' : true))
    .slice()
    .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
    .slice(0, 12);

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

  return (
    <div
      className={`lib-home ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void importFiles(Array.from(e.dataTransfer.files));
        }
      }}
    >
      <div className="lib-hero">
        <p className="eyebrow">{nav.libFilter === 'note' ? 'PAGES' : 'LIBRARY'}</p>
        <h1>{nav.libFilter === 'note' ? 'Your pages' : 'Your library'}</h1>
        <p className="muted">
          Open files from the navigator — several at once. Drag a tab to the edge of a window to place it side by side, or float it as a window in the window.
        </p>
        <div className="cv-row">
          <button className="btn primary" onClick={() => nav.openItem(createNote(update))}>
            <Icon name="plus" size={15} /> New page
          </button>
          <button className="btn" onClick={() => input.current?.click()}>
            <Icon name="upload" size={15} /> Import files
          </button>
          <button className="btn" onClick={() => nav.openTab('review', '', { where: 'right' })}>
            <Icon name="cards" size={15} /> Flashcards beside
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept=".pdf,.md,.markdown,.txt,.png,.jpg,.jpeg,.gif,.webp,.svg,.csv,.tsv,.apkg,.colpkg"
            onChange={(e) => {
              void importFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </div>
      </div>
      {recent.length > 0 && (
        <>
          <p className="eyebrow">RECENT</p>
          <div className="file-grid">
            {recent.map((i) => (
              <button
                key={i.id}
                className="file-tile"
                draggable
                onDragStart={(e) => e.dataTransfer.setData(ITEM_MIME, i.id)}
                onClick={() => nav.openItem(i.id)}
              >
                <span className={`ft-icon k-${i.kind}`}>
                  <Icon name={itemIcon(i.kind)} size={20} />
                </span>
                <b>{i.title}</b>
                <span className="muted">
                  {itemDetail(i)} · {timeAgo(i.lastOpenedAt ?? i.updatedAt)}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="drop-hint">
        <Icon name="upload" size={18} /> Drop PDFs, images, Markdown or card files anywhere here
      </div>
    </div>
  );
}
