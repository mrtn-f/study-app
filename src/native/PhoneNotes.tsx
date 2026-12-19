/*
 * The iPhone's Notes screen (Pages.tsx shows it instead of the navigator + Notes screen when usePhone()). Built for
 * one thumb, on the Mac Notes screen's ideas:
 *   large "Notes" title with New note (compose) and ⋯ (import, select, new collection) at the top right
 *   a search field that filters every note as you type
 *   collections as a row of coloured chips (tap = the collection, with the same view inside it)
 *   Pinned as a row of cards, Temporary with the time left
 *   all other notes as an inset list grouped like Apple Notes (Today, Yesterday, Previous 7 days …)
 * One tap opens a note (no hover states on the way), holding a row or card opens its note menu (native/longPress.ts).
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Folder, Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { Icon } from '../components/Icon';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { createNote, timeAgo } from '../lib/actions';
import { leftLabel } from '../lib/spaces';
import { byDate, isCollection, isEmptyNote, isNote, notesIn, snippet } from '../lib/notes';
import { focusTitle } from '../components/notes/NoteEditor';
import { useNoteMenu } from '../components/notes/NoteMenu';
import { COLLECTION_EVENT } from '../components/notes/Collections';
import { openNoteImport } from '../components/notes/ImportNotes';
import { clearNoteSelection, pickNote, SelectMark, toggleSelectMode, useNoteSelection } from '../components/notes/Selection';
import { CollectionHead, NewCollection } from '../pages/Pages';

const SS = 'mystudy/collection';
const listed = (i: Item) => isNote(i) && !(i.draft && isEmptyNote(i));

export function PhoneNotes() {
  const { data, update } = useStore();
  const nav = useNav();
  const sel = useNoteSelection();
  const nm = useNoteMenu((id) => nav.openPage(id));
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [making, setMaking] = useState(false);
  const [coll, setCollState] = useState<string | null>(() => sessionStorage.getItem(SS) || null);
  const setColl = (id: string | null) => {
    sessionStorage.setItem(SS, id ?? '');
    setCollState(id);
    document.querySelector('.pn')?.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const go = (e: Event) => setColl((e as CustomEvent<string>).detail || null);
    window.addEventListener(COLLECTION_EVENT, go);
    return () => window.removeEventListener(COLLECTION_EVENT, go);
  }, []);

  const colls = data.folders.filter(isCollection);
  const cur = colls.find((f) => f.id === coll);
  useEffect(() => {
    if (coll && !cur) setColl(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coll, cur]);
  const all = data.items.filter(listed);
  const shown = (cur ? notesIn(data, cur.id).filter(listed) : all).slice().sort((a, b) => b.updatedAt - a.updatedAt);
  const query = q.trim().toLowerCase();
  const hits = query ? all.filter((n) => n.title.toLowerCase().includes(query) || n.content?.toLowerCase().includes(query)).sort((a, b) => b.updatedAt - a.updatedAt) : [];
  const pinned = shown.filter((n) => n.pinned);
  const temp = shown.filter((n) => n.expiresAt && !n.pinned).sort((a, b) => a.expiresAt! - b.expiresAt!);
  const rest = shown.filter((n) => !n.pinned && !n.expiresAt);
  const groups = useMemo(() => byDate(rest), [rest]);
  const subColls = colls.filter((f) => f.parentId === (cur?.id ?? null)).sort((a, b) => a.name.localeCompare(b.name));
  const order = [...pinned, ...temp, ...rest].map((n) => n.id);

  const open = (e: React.MouseEvent, id: string) => {
    if (pickNote(e, id, order)) return;
    nav.openPage(id);
  };
  const compose = () => {
    const id = createNote(update, { space: 'pages', folderId: cur?.id ?? null });
    focusTitle(id);
    nav.openPage(id);
  };
  const more = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({
      x: Math.max(8, r.right - 260),
      y: r.bottom + 6,
      items: [
        { label: 'Import notes…', icon: 'upload', run: () => openNoteImport({ collectionId: cur?.id ?? null }) },
        { label: sel.active ? 'Done selecting' : 'Select notes', icon: 'check', run: () => (sel.active ? clearNoteSelection() : toggleSelectMode(order)) },
        { label: cur ? 'New collection inside' : 'New collection', icon: 'folderPlus', run: () => setMaking(true) },
      ],
    });
  };

  const row = (n: Item) => {
    const c = !cur && colls.find((f) => f.id === n.folderId);
    const snip = snippet(n.content, n.title, 90, n.autoTitle);
    return (
      <li key={n.id}>
        <button className={`pn-row ${sel.has(n.id) ? 'ns-on' : ''}`} onClick={(e) => open(e, n.id)} onContextMenu={(e) => nm.menuFor(e, n)}>
          {sel.active && <SelectMark on={sel.has(n.id)} />}
          <span className="pn-row-main">
            <b>{n.title}</b>
            <span className="pn-row-sub">
              <span className="pn-when">{n.expiresAt ? `Bin ${leftLabel(n.expiresAt)}` : timeAgo(n.updatedAt)}</span>
              {snip || 'No more text'}
            </span>
            {c && (
              <span className="pn-row-coll">
                <span className="dot" style={{ background: c.color }} /> {c.name}
              </span>
            )}
          </span>
          {n.pinned && <Icon name="pin" size={14} className="pn-pin" />}
          {n.expiresAt && <Icon name="clock" size={14} className="pn-pin temp" />}
        </button>
      </li>
    );
  };

  return (
    <div className={`pn ${sel.active ? 'ns-picking' : ''}`}>
      {cur ? (
        <CollectionHead c={cur} count={shown.length} onBack={() => setColl(cur.parentId)} />
      ) : (
        <header className="pn-head">
          <div>
            <h1>Notes</h1>
            <p className="muted">
              {all.length} note{all.length === 1 ? '' : 's'}
              {colls.length ? ` · ${colls.length} collection${colls.length === 1 ? '' : 's'}` : ''}
            </p>
          </div>
        </header>
      )}
      <div className="pn-tools">
        <label className="pn-search">
          <Icon name="search" size={17} stroke={2.2} />
          <input type="search" placeholder={cur ? `Search all notes` : 'Search'} value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" aria-label="Search notes" />
          {q && (
            <button className="pn-clear" onClick={() => setQ('')} aria-label="Clear the search">
              <Icon name="x" size={14} stroke={2.6} />
            </button>
          )}
        </label>
        <button className="pn-round" onClick={more} aria-label="More: import, select, new collection">
          <Icon name="more" size={20} stroke={2.6} />
        </button>
        <button className="pn-round pn-new" onClick={compose} aria-label={cur ? `New note in ${cur.name}` : 'New note'}>
          <Icon name="edit" size={20} stroke={2.1} />
        </button>
      </div>

      {query ? (
        <section>
          <h2 className="pn-k">
            {hits.length} result{hits.length === 1 ? '' : 's'}
          </h2>
          {hits.length ? <ul className="pn-list">{hits.map(row)}</ul> : <p className="muted pn-none">No note contains “{q.trim()}”.</p>}
        </section>
      ) : (
        <>
          {(subColls.length > 0 || making) && (
            <section>
              <h2 className="pn-k">{cur ? 'Inside' : 'Collections'}</h2>
              <div className="pn-chips">
                {subColls.map((c) => (
                  <Chip key={c.id} c={c} count={notesIn(data, c.id).filter(listed).length} onOpen={() => setColl(c.id)} />
                ))}
              </div>
              {making && (
                <div className="pn-make">
                  <NewCollection parentId={cur?.id ?? null} startOpen onDone={() => setMaking(false)} />
                </div>
              )}
            </section>
          )}
          {pinned.length > 0 && (
            <section>
              <h2 className="pn-k">
                <Icon name="pin" size={12} /> Pinned
              </h2>
              <div className="pn-cards">
                {pinned.map((n) => (
                  <button key={n.id} className={`pn-card ${sel.has(n.id) ? 'ns-on' : ''}`} onClick={(e) => open(e, n.id)} onContextMenu={(e) => nm.menuFor(e, n)}>
                    {sel.active && <SelectMark on={sel.has(n.id)} />}
                    <b>{n.title}</b>
                    <span>{snippet(n.content, n.title, 120, n.autoTitle) || 'No more text'}</span>
                    <small className="muted">{timeAgo(n.updatedAt)}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
          {temp.length > 0 && (
            <section>
              <h2 className="pn-k">
                <Icon name="clock" size={12} /> Temporary
              </h2>
              <ul className="pn-list">{temp.map(row)}</ul>
            </section>
          )}
          {groups.map((g) => (
            <section key={g.label}>
              <h2 className="pn-k">{g.label}</h2>
              <ul className="pn-list">{g.notes.map(row)}</ul>
            </section>
          ))}
          {shown.length === 0 && (
            <div className="pn-empty">
              <Icon name="page" size={34} stroke={1.6} />
              <p>{cur ? `No notes in ${cur.name} yet.` : 'No notes yet.'}</p>
              <button className="btn primary" onClick={compose}>
                <Icon name="plus" size={16} /> New note
              </button>
            </div>
          )}
        </>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {nm.node}
    </div>
  );
}

function Chip({ c, count, onOpen }: { c: Folder; count: number; onOpen: () => void }) {
  return (
    <button className="pn-chip" style={{ '--cc': c.color } as CSSProperties} onClick={onOpen} aria-label={`${c.name}, ${count} note${count === 1 ? '' : 's'}`}>
      <span className="dot" />
      <b>{c.name}</b>
      <span className="muted">{count}</span>
    </button>
  );
}
