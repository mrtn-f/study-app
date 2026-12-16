/** The Bin: deleted pages, files, folders and sets, kept BIN_DAYS days (lib/bin.ts) */
import { useStore } from '../store';
import { BIN_DAYS, daysLeft, deleteForever, emptyBin, restore } from '../lib/bin';
import { timeAgo } from '../lib/actions';
import { Icon, itemIcon } from '../components/Icon';

export function BinPage() {
  const { data, update } = useStore();
  const bin = data.bin;
  const what = (e: (typeof bin)[number]) => {
    if (e.kind === 'folder') {
      const n = e.items.length + e.decks.length;
      return `Folder · ${n} thing${n === 1 ? '' : 's'} inside`;
    }
    if (e.kind === 'deck') return `Flashcard set · ${e.cards.length} cards`;
    const i = e.items[0];
    return i?.kind === 'note' ? 'Page' : i?.kind === 'pdf' ? 'PDF' : i?.kind === 'image' ? 'Image' : 'File';
  };
  const icon = (e: (typeof bin)[number]) => (e.kind === 'folder' ? 'folder' : e.kind === 'deck' ? 'cards' : itemIcon(e.items[0]?.kind ?? 'file'));
  return (
    <div className="page bin-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">MYSTUDY</p>
          <h1>Bin</h1>
          <p className="muted">Deleted things stay here for {BIN_DAYS} days, then they are removed for good.</p>
        </div>
        {bin.length > 0 && (
          <button className="btn ghost" onClick={() => emptyBin(update)}>
            Empty the Bin
          </button>
        )}
      </header>
      <div className="page-body">
        {!bin.length ? (
          <div className="bin-empty">
            <Icon name="trash" size={34} stroke={1.4} />
            <p>The Bin is empty.</p>
          </div>
        ) : (
          <div className="bin-list">
            {bin.map((e) => {
              const left = daysLeft(e);
              return (
                <div key={e.id} className="bin-row">
                  <span className="bin-ico">
                    <Icon name={icon(e)} size={18} />
                  </span>
                  <span className="bin-text">
                    <b>{e.title}</b>
                    <span>
                      {what(e)} · deleted {timeAgo(e.deletedAt)}
                    </span>
                  </span>
                  <span className={`bin-left ${left <= 2 ? 'soon' : ''}`}>{left <= 1 ? 'Gone tomorrow' : `${left} days left`}</span>
                  <button className="btn small" onClick={() => restore(update, e.id)}>
                    Restore
                  </button>
                  <button className="btn ghost small" onClick={() => deleteForever(update, e.id)} aria-label={`Delete ${e.title} for good`}>
                    Delete now
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
