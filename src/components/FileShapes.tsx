/*
 * How the Library's explorer draws things in its icon and preview views (styles/shapes.css): a folder that looks like one
 * (back with a tab, pages sticking out, front flap in the folder's colour), a sheet of paper with the file's kind on
 * it, and a document standing there as its real first page.
 */
import { useState, type CSSProperties } from 'react';
import type { Dataset, Folder, Item } from '../types';
import { inLibrary } from '../lib/spaces';
import { Icon, itemIcon } from './Icon';
import { KindWord } from './KindWord';
import { PagePreview, WhenSeen } from './PagePreview';
import '../styles/shapes.css';

/** up to three documents of a folder, its own first, then from the folders inside */
function documentsIn(d: Dataset, id: string, seen = new Set<string>()): Item[] {
  if (seen.has(id)) return [];
  seen.add(id);
  const own = d.items.filter((i) => i.folderId === id && inLibrary(i));
  if (own.length >= 3) return own.slice(0, 3);
  return [...own, ...d.folders.filter((f) => f.parentId === id).flatMap((f) => documentsIn(d, f.id, seen))].slice(0, 3);
}

/** `pages`: real first pages stick out of it, else blank paper when there is something inside */
export function FolderShape({ data, folder, pages }: { data: Dataset; folder: Folder; pages?: boolean }) {
  const docs = documentsIn(data, folder.id);
  return (
    <span className={`fd ${pages ? 'big' : ''}`} style={{ '--fc': folder.color } as CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 120 92" preserveAspectRatio="none">
        <path d="M9 0h27c3 0 5.5 1 7.5 3l4 4.2c2 2 4 2.8 7 2.8H111a9 9 0 0 1 9 9v64a9 9 0 0 1-9 9H9a9 9 0 0 1-9-9V9a9 9 0 0 1 9-9z" />
      </svg>
      {docs.length > 0 &&
        (pages ? (
          <span className={`fd-pages n${docs.length}`}>
            {docs.map((i) => (
              <WhenSeen key={i.id} className="fd-page">
                <PagePreview item={i} first />
              </WhenSeen>
            ))}
          </span>
        ) : (
          <span className="fd-slip" />
        ))}
      <span className="fd-front" />
    </span>
  );
}

/** a sheet with a folded corner; design B prints the kind on it, the others draw its icon */
export function SheetShape({ item, bold }: { item: Item; bold: boolean }) {
  return (
    <span className={`fs k-${item.kind}`} aria-hidden="true">
      {bold ? <KindWord kind={item.kind} /> : <Icon name={itemIcon(item.kind)} size={30} stroke={1.6} />}
    </span>
  );
}

/** the first page in its own shape, standing on the name below */
export function DocumentShape({ item }: { item: Item }) {
  const [ratio, setRatio] = useState(item.kind === 'notebook' && item.sheets?.[0] ? 1 / item.sheets[0].ratio : item.kind === 'image' ? 1.33 : 0.74);
  return (
    <WhenSeen className={`ds k-${item.kind} ${ratio > 1.05 ? 'wide' : ''}`} style={{ '--r': ratio } as CSSProperties}>
      <PagePreview item={item} first onRatio={setRatio} />
    </WhenSeen>
  );
}
