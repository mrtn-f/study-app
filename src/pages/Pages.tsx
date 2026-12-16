/*
 * Pages: a notes section of its own (Item.space = 'pages'), separate from the Library. Left: the navigator for pages
 * (own folders, Pinned, Temporary). Right: the Pages screen or the open page.
 *
 * - The Pages screen starts with a fresh page: click it and type, and it becomes a page at the first keystroke. Like
 *   Apple Notes nothing needs saving: every change goes into the dataset at once (and is synced).
 * - Pinned pages, the latest pages and the folders follow. Temporary pages (expiresAt) go to the Bin when their time
 *   is up; they can be made permanent or given more time. "Copy to Library" makes an independent copy.
 */
import { useMemo, useState } from 'react';
import type { Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { Navigator } from '../components/Navigator';
import { NoteView } from '../views/NoteView';
import { resolveWiki } from '../components/WindowManager';
import { RichEditor } from '../components/RichEditor';
import { Icon } from '../components/Icon';
import { FolderList, Popover } from '../components/FolderPicker';
import { toast } from '../components/Toast';
import { deleteItem, timeAgo } from '../lib/actions';
import { copyToLibrary, inPages, leftLabel, TEMP_CHOICES } from '../lib/spaces';
import { headingsOf, uid } from '../lib/ids';

const snippet = (md = '') =>
  md
    .replace(/^#\s+.*\n?/, '')
    .replace(/[#>*_=`$[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

export function PagesPage({ preview }: { preview?: boolean }) {
  const { data } = useStore();
  const nav = useNav();
  const item = nav.pageId ? data.items.find((i) => i.id === nav.pageId && inPages(i)) : undefined;
  return (
    <div className="library pages">
      <Navigator space="pages" />
      <div className="library-main">{item && !preview ? <PageEditor item={item} /> : <PagesHome preview={preview} />}</div>
    </div>
  );
}

function usePageLinks(exceptId = '') {
  const { data } = useStore();
  return useMemo(
    () =>
      data.items
        .filter((i) => i.kind === 'note' && i.id !== exceptId)
        .map((i) => ({ title: i.title, headings: headingsOf(i.content ?? '').filter((h) => h.level > 1).map((h) => h.text) })),
    [data.items, exceptId],
  );
}

/* --------------------------------------------------------------------------------------------- the open page */

function PageEditor({ item }: { item: Item }) {
  const { data } = useStore();
  const nav = useNav();
  return (
    <div className="wm-group page-pane">
      <div className="page-pane-top">
        <button className="btn ghost small" onClick={() => nav.openPage('')}>
          <Icon name="chevronLeft" size={14} /> All pages
        </button>
        <span className="muted page-saved">
          <Icon name="check" size={12} /> Saved {timeAgo(item.updatedAt)}
        </span>
      </div>
      <NoteView
        key={item.id}
        item={item}
        anchor={nav.pageAnchor?.anchor}
        nonce={nav.pageAnchor?.nonce}
        defaultMode="edit"
        onWiki={(t) => openWiki(t)}
        extra={<PageActions item={item} onDeleted={() => nav.openPage('')} />}
      />
    </div>
  );
  function openWiki(target: string) {
    const r = resolveWiki(data, target, item.id);
    if (r) nav.openItem(r.itemId, r.anchor);
  }
}

export function PageActions({ item, onDeleted }: { item: Item; onDeleted?: () => void }) {
  const { update } = useStore();
  const [menu, setMenu] = useState<{ kind: 'temp' | 'copy'; at: DOMRect } | null>(null);
  const set = (patch: Partial<Item>) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }));
  return (
    <>
      <button className={`tb-btn ${item.pinned ? 'on' : ''}`} title={item.pinned ? 'Unpin' : 'Pin to the top of Pages'} aria-label="Pin" onClick={() => set({ pinned: !item.pinned })}>
        <Icon name="pin" size={15} />
      </button>
      <button
        className={`tb-chip ${item.expiresAt ? 'on temp' : ''}`}
        title={item.expiresAt ? 'Temporary page' : 'Make it a temporary page'}
        onClick={(e) => setMenu({ kind: 'temp', at: e.currentTarget.getBoundingClientRect() })}
      >
        <Icon name="clock" size={14} /> {item.expiresAt ? `Deletes ${leftLabel(item.expiresAt)}` : 'Temporary'}
      </button>
      <button className="tb-btn" title="Copy to the Library" aria-label="Copy to the Library" onClick={(e) => setMenu({ kind: 'copy', at: e.currentTarget.getBoundingClientRect() })}>
        <Icon name="copy" size={15} />
      </button>
      <button
        className="tb-btn"
        title="Move to the Bin"
        aria-label="Delete page"
        onClick={() => {
          deleteItem(update, item.id, item.title);
          onDeleted?.();
        }}
      >
        <Icon name="trash" size={15} />
      </button>
      {menu?.kind === 'temp' && (
        <Popover at={menu.at} onClose={() => setMenu(null)} width={250}>
          <div className="ctx-menu">
            {item.expiresAt ? (
              <>
                <p className="fp-k">Goes to the Bin {leftLabel(item.expiresAt)}</p>
                <button onClick={() => (set({ expiresAt: undefined }), setMenu(null), toast('The page is permanent now'))}>
                  <Icon name="check" size={14} /> Keep it (make permanent)
                </button>
                {TEMP_CHOICES.map((c) => (
                  <button key={c.label} onClick={() => (set({ expiresAt: Math.max(item.expiresAt!, Date.now()) + c.ms }), setMenu(null))}>
                    <Icon name="plus" size={14} /> {c.label} more
                  </button>
                ))}
              </>
            ) : (
              <>
                <p className="fp-k">Move it to the Bin after</p>
                {TEMP_CHOICES.map((c) => (
                  <button key={c.label} onClick={() => (set({ expiresAt: Date.now() + c.ms }), setMenu(null))}>
                    <Icon name="clock" size={14} /> {c.label}
                  </button>
                ))}
              </>
            )}
          </div>
        </Popover>
      )}
      {menu?.kind === 'copy' && (
        <Popover at={menu.at} onClose={() => setMenu(null)}>
          <p className="fp-k">Copy to which Library folder?</p>
          <FolderList
            space="library"
            value={null}
            onPick={(f) => {
              update((d) => copyToLibrary(d, item.id, f).data);
              setMenu(null);
              toast(`A copy of “${item.title}” is in the Library`);
            }}
          />
        </Popover>
      )}
    </>
  );
}

/* --------------------------------------------------------------------------------------------- the Pages screen */

function PagesHome({ preview }: { preview?: boolean }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [folder, setFolder] = useState<string | null>(null);
  const pages = data.items.filter(inPages);
  const folders = data.folders.filter(inPages);
  const inFolder = (id: string | null): Item[] => {
    if (!id) return pages;
    const ids = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
    }
    return pages.filter((p) => p.folderId && ids.has(p.folderId));
  };
  const shown = inFolder(folder);
  const pinned = shown.filter((p) => p.pinned);
  const latest = shown
    .filter((p) => !p.pinned)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 9);
  const temp = shown.filter((p) => p.expiresAt).sort((a, b) => a.expiresAt! - b.expiresAt!);
  const topFolders = folders.filter((f) => f.parentId === folder);
  const cur = folders.find((f) => f.id === folder);

  return (
    <div className="lib-home pages-home">
      <div className="ph-head">
        <div>
          <p className="eyebrow">{cur ? 'PAGES / FOLDER' : 'PAGES'}</p>
          <h1>{cur ? cur.name : 'Pages'}</h1>
          <p className="muted">{cur ? `${shown.length} page${shown.length === 1 ? '' : 's'}` : 'Notes for anything. Everything saves by itself, as you type.'}</p>
        </div>
        {cur && (
          <button className="btn ghost small" onClick={() => setFolder(cur.parentId)}>
            <Icon name="chevronLeft" size={14} /> {cur.parentId ? folders.find((f) => f.id === cur.parentId)?.name : 'All pages'}
          </button>
        )}
      </div>

      {!preview && <FreshPage folderId={folder} />}

      {topFolders.length > 0 && (
        <>
          <p className="eyebrow">FOLDERS</p>
          <div className="ph-folders">
            {topFolders.map((f) => (
              <button key={f.id} className="ph-folder" onClick={() => setFolder(f.id)}>
                <span className="dot" style={{ background: f.color }} />
                <b>{f.name}</b>
                <span className="muted">{inFolder(f.id).length}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {pinned.length > 0 && (
        <>
          <p className="eyebrow">
            <Icon name="pin" size={12} /> PINNED
          </p>
          <div className="ph-grid">
            {pinned.map((p) => (
              <PageCard key={p.id} p={p} onOpen={() => nav.openPage(p.id)} />
            ))}
          </div>
        </>
      )}

      {temp.length > 0 && (
        <>
          <p className="eyebrow">
            <Icon name="clock" size={12} /> TEMPORARY
          </p>
          <div className="ph-temp">
            {temp.map((p) => (
              <div key={p.id} className="ph-temp-row">
                <button className="ph-temp-open" onClick={() => nav.openPage(p.id)}>
                  <b>{p.title}</b>
                  <span className="muted">goes to the Bin {leftLabel(p.expiresAt!)}</span>
                </button>
                <button className="btn ghost small" onClick={() => update((d) => ({ ...d, items: d.items.map((i) => (i.id === p.id ? { ...i, expiresAt: Math.max(i.expiresAt ?? 0, Date.now()) + 24 * 3600_000 } : i)) }))}>
                  +24 h
                </button>
                <button className="btn ghost small" onClick={() => update((d) => ({ ...d, items: d.items.map((i) => (i.id === p.id ? { ...i, expiresAt: undefined } : i)) }))}>
                  Keep
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {latest.length > 0 && (
        <>
          <p className="eyebrow">LATEST</p>
          <div className="ph-grid">
            {latest.map((p) => (
              <PageCard key={p.id} p={p} onOpen={() => nav.openPage(p.id)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function PageCard({ p, onOpen }: { p: Item; onOpen: () => void }) {
  const { data } = useStore();
  const folder = data.folders.find((f) => f.id === p.folderId);
  return (
    <button className="ph-card" onClick={onOpen}>
      <b>{p.title}</b>
      <span className="ph-snip">{snippet(p.content) || 'Empty page'}</span>
      <span className="muted ph-meta">
        {folder && (
          <>
            <span className="dot" style={{ background: folder.color }} /> {folder.name} ·{' '}
          </>
        )}
        {timeAgo(p.updatedAt)}
        {p.expiresAt && (
          <>
            {' '}
            · <Icon name="clock" size={11} /> {leftLabel(p.expiresAt)}
          </>
        )}
      </span>
    </button>
  );
}

/**
 * A blank page right on the Pages screen. It becomes a real page at the first keystroke (in the title or the text)
 * and keeps being edited here; "Open" shows it full size. Leaving and coming back gives a new blank one.
 */
function FreshPage({ folderId }: { folderId: string | null }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [id, setId] = useState('');
  const [round, setRound] = useState(0);
  const [temp, setTemp] = useState(0);
  const links = usePageLinks(id);
  const item = id ? data.items.find((i) => i.id === id) : undefined;

  const ensure = (patch: Partial<Item>) => {
    if (id && item) {
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch, updatedAt: Date.now() } : i)) }));
      return;
    }
    const now = Date.now();
    const nid = uid('i');
    const page: Item = {
      id: nid,
      kind: 'note',
      space: 'pages',
      title: 'Untitled page',
      folderId,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      content: '',
      ...(temp ? { expiresAt: now + temp } : {}),
      ...patch,
    };
    update((d) => ({ ...d, items: [...d.items, page] }));
    setId(nid);
  };
  // without a title of its own the first line of text names the page
  const titleFrom = (md: string) => md.split('\n').find((l) => l.trim())?.replace(/^[#>\-*\d.\s[\]]+/, '').replace(/[=*_`$]/g, '').trim().slice(0, 60) || 'Untitled page';
  const [ownTitle, setOwnTitle] = useState(false);

  return (
    <div className={`ph-fresh ${item ? 'live' : ''}`}>
      <div className="ph-fresh-top">
        <input
          className="ph-fresh-title"
          placeholder={item && !ownTitle ? item.title : 'New page'}
          value={item && ownTitle ? item.title : ''}
          onChange={(e) => {
            setOwnTitle(!!e.target.value);
            ensure({ title: e.target.value || 'Untitled page' });
          }}
          aria-label="Title of a new page"
        />
        <div className="ph-fresh-acts">
          {item ? (
            <>
              <span className="muted page-saved">
                <Icon name="check" size={12} /> Saved
              </span>
              <button className="btn ghost small" onClick={() => nav.openPage(item.id)}>
                Open
              </button>
              <button
                className="btn ghost small"
                onClick={() => {
                  setId('');
                  setOwnTitle(false);
                  setRound(round + 1);
                }}
              >
                <Icon name="plus" size={13} /> Another
              </button>
            </>
          ) : (
            <label className="ph-temp-pick" title="A temporary page goes to the Bin after this time">
              <Icon name="clock" size={13} />
              <select value={temp} onChange={(e) => setTemp(Number(e.target.value))} aria-label="Temporary">
                <option value={0}>Keep</option>
                {TEMP_CHOICES.map((c) => (
                  <option key={c.ms} value={c.ms}>
                    Delete after {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>
      <RichEditor
        key={round}
        value={item?.content ?? ''}
        onChange={(md) => {
          if (!md.trim() && !item) return;
          ensure(ownTitle ? { content: md } : { content: md, title: titleFrom(md) });
        }}
        pages={links}
        onWiki={(t) => {
          const r = resolveWiki(data, t, id);
          if (r) nav.openItem(r.itemId, r.anchor);
        }}
      />
    </div>
  );
}
