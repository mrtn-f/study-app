/** Library: the file navigator on the left, the window manager (tabs, splits, floating windows) on the right */
import { useEffect, useRef, useState } from 'react';
import { StoreStill, useStore, useUi } from '../store';
import { WorkspaceStill } from '../workspace';
import { NATIVE } from '../native/platform';
import { LIBRARY_LEFT } from '../lib/onScreen';
import { Navigator } from '../components/Navigator';
import { LibraryShown, WindowManager } from '../components/WindowManager';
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

/**
 * The Library once it has been opened: going to another page leaves its open documents laid out in the back, so coming
 * back shows them at once instead of building them again. Not in the iPhone / iPad app, where memory is short.
 */
export function LibraryKept({ shown }: { shown: boolean }) {
  const opened = useRef(shown);
  if (shown) opened.current = true;
  useEffect(() => {
    if (!shown && opened.current) window.dispatchEvent(new Event(LIBRARY_LEFT));
  }, [shown]);
  if (!shown && (NATIVE || !opened.current)) return null;
  return (
    <div className="page-kept" hidden={!shown}>
      <StoreStill still={!shown}>
        <WorkspaceStill still={!shown}>
          <LibraryShown.Provider value={shown}>
            <LibraryPage shown={shown} />
          </LibraryShown.Provider>
        </WorkspaceStill>
      </StoreStill>
    </div>
  );
}

function LibraryPage({ shown }: { shown: boolean }) {
  const one = useOneSidebar();
  const tablet = useTablet();
  return (
    <div className="library">
      {tablet ? <FilesFloat /> : !one && shown && <Navigator />}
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
