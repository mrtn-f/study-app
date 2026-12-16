/** Library: the file navigator on the left, the window manager (tabs, splits, floating windows) on the right */
import { useState } from 'react';
import { useStore } from '../store';
import { useNav } from '../nav';
import { Navigator } from '../components/Navigator';
import { WindowManager, ITEM_MIME } from '../components/WindowManager';
import { Icon, itemIcon } from '../components/Icon';
import { createNote, timeAgo } from '../lib/actions';
import { createNotebook } from '../lib/notebook';
import { itemDetail } from '../lib/derived';
import { inLibrary } from '../lib/spaces';
import { openImport } from '../components/ImportDialog';
import { NewPagePop } from '../components/FolderPicker';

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
  const [over, setOver] = useState(false);
  const [newAt, setNewAt] = useState<DOMRect | null>(null);
  const recent = data.items
    .filter(inLibrary)
    .slice()
    .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
    .slice(0, 12);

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
          openImport({ dropped: e.dataTransfer });
        }
      }}
    >
      <div className="lib-hero">
        <p className="eyebrow">LIBRARY</p>
        <h1>Your library</h1>
        <p className="muted">
          Open files from the navigator — several at once. Drag a tab to the edge of a window to place it side by side, or float it as a window in the window.
        </p>
        <div className="cv-row">
          <button className="btn primary" onClick={(e) => setNewAt(e.currentTarget.getBoundingClientRect())}>
            <Icon name="plus" size={15} /> New file
          </button>
          <button className="btn" onClick={() => nav.openItem(createNotebook(update))} title="Handwritten notes on paper, PDF pages or images (Apple Pencil)">
            <Icon name="notebook" size={15} /> New notebook
          </button>
          <button className="btn" onClick={() => openImport()}>
            <Icon name="upload" size={15} /> Import files
          </button>
          <button className="btn" onClick={() => nav.openTab('review', '', { where: 'right' })}>
            <Icon name="cards" size={15} /> Flashcards beside
          </button>
          {newAt && (
            <NewPagePop
              at={newAt}
              space="library"
              label="New file"
              folderId={null}
              onClose={() => setNewAt(null)}
              onCreate={(title, folderId) => nav.openItem(createNote(update, { title: title || undefined, folderId }))}
            />
          )}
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
