/** Library: the file navigator on the left, the window manager (tabs, splits, floating windows) on the right */
import { useState } from 'react';
import { useStore, useUi } from '../store';
import { Navigator } from '../components/Navigator';
import { WindowManager } from '../components/WindowManager';
import { Icon } from '../components/Icon';
import { useOneSidebar } from '../lib/oneSidebar';
import { BOLD_ACCENTS, BOLD_METAL } from '../lib/bold';
import { LiquidButton } from '../components/Liquid';
import { LibraryRecent } from '../components/LibraryRecent';
import { openImport } from '../components/ImportDialog';
import { NewFileMenu } from '../components/NewFileMenu';
import { FilesFloat } from '../native/FilesFloat';
import { useTablet } from '../native/TabletShell';
import { FileExplorer } from '../components/FileExplorer';

export function LibraryPage() {
  const one = useOneSidebar();
  const tablet = useTablet();
  return (
    <div className="library">
      {tablet ? <FilesFloat /> : !one && <Navigator />}
      <div className="library-main">
        <WindowManager empty={<LibraryHome />} />
      </div>
    </div>
  );
}

function LibraryHome() {
  const { data } = useStore();
  const { ui } = useUi();
  const bold = data.settings.design === 'bold';
  const [over, setOver] = useState(false);
  const [newAt, setNewAt] = useState<DOMRect | null>(null);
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
        <div>
          <h1>Library</h1>
        </div>
        <div className="lib-acts">
          {bold && ui[BOLD_METAL] === '1' ? (
            <LiquidButton key={ui[BOLD_ACCENTS] ?? ''} onClick={(e) => setNewAt(e.currentTarget.getBoundingClientRect())} title="New page, notebook or PDF">
              + New
            </LiquidButton>
          ) : (
            <button className="btn primary" onClick={(e) => setNewAt(e.currentTarget.getBoundingClientRect())} title="New page, notebook or PDF">
              <Icon name="plus" size={15} /> New
            </button>
          )}
          <button className="btn" onClick={() => openImport()} title="Import files, or drop them anywhere here">
            <Icon name="upload" size={15} /> Import
          </button>
          {newAt && <NewFileMenu at={newAt} folderId={null} onClose={() => setNewAt(null)} />}
        </div>
      </div>
      <LibraryRecent />
      <FileExplorer />
    </div>
  );
}
