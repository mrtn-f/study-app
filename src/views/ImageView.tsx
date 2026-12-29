/*
 * A picture file of the Library (item.kind 'image'): the picture, with comments as pins on it (components/Pins.tsx), the
 * comment column beside it and the comment history.
 */
import { useState } from 'react';
import type { Item } from '../types';
import { useFileUrl } from '../lib/api';
import { DocBar } from '../components/DocButtons';
import { CommentSidebar, CommentsToggle, HistoryToggle } from '../components/Comments';
import { PinLayer, usePins } from '../components/Pins';
import { openHideParts } from '../components/HideParts';
import { Icon } from '../components/Icon';

export function ImageView({ item }: { item: Item }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const pins = usePins(item, host);
  // waits for the file on the iPad / iPhone when it lives in the cloud (storage modes)
  const src = useFileUrl(item.fileId, item.mime);
  return (
    <div className="file-view">
      <DocBar
        extra={[
          {
            id: 'hide',
            node: (
              <button className="icon-btn" onClick={() => openHideParts({ fileId: item.fileId, source: { itemId: item.id, title: item.title }, title: item.title })} aria-label="Hide parts" title="Hide parts: cards from the labels">
                <Icon name="cards" size={16} />
              </button>
            ),
          },
          { id: 'spot', node: pins.button },
          { id: 'comments', node: <CommentsToggle item={item} /> },
          ...(item.comments?.length || item.deletedComments?.length || pins.side ? [{ id: 'history', node: <HistoryToggle /> }] : []),
        ]}
      />
      <div className="pins-row">
        <div className="image-view pins-host" ref={setHost}>
          {src ? (
            <div className="pins-pic" data-pin-surface="">
              <img src={src} alt={item.title} draggable={false} />
              <PinLayer pins={pins} sheet="" />
            </div>
          ) : (
            <p className="muted">Loading from the cloud…</p>
          )}
          {pins.column}
        </div>
        {pins.side && <CommentSidebar item={item} />}
      </div>
    </div>
  );
}
