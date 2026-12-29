/*
 * The Bin: deleted files, notes, folders, flashcard decks and quizzes, kept BIN_DAYS days (lib/bin.ts).
 * - Tabs: Library (files + library folders), Notes (the notes space), Flashcard decks and Quizzes (`ui['bin.tab']`).
 * - Views: list, grid, or large grid with a preview of each document (`ui['bin.view']`). Previews: notes show their
 *   first lines, PDFs their first page, images the image, decks their first cards, folders what is inside.
 * - Restore all / Empty the Bin act on the open tab and ask first; deleting one entry for good asks too.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import type { BinEntry, Card } from '../types';
import { useStore, useUi } from '../store';
import { BIN_DAYS, daysLeft, deleteForever, restoreOf } from '../lib/bin';
import { timeAgo } from '../lib/actions';
import { previewSrc } from '../lib/api';
import { loadThumb, storeThumb } from '../lib/thumbs';
import { Icon, itemIcon } from '../components/Icon';
import { Md } from '../components/CardView';
import { cardFace } from '../lib/cardFormat';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';

export type BinTab = 'library' | 'notes' | 'decks' | 'quizzes';
export type BinView = 'list' | 'grid' | 'large';

const TABS: { id: BinTab; label: string; icon: string }[] = [
  { id: 'library', label: 'Library', icon: 'folder' },
  { id: 'notes', label: 'Notes', icon: 'page' },
  { id: 'decks', label: 'Flashcard decks', icon: 'cards' },
  { id: 'quizzes', label: 'Quizzes', icon: 'quiz' },
];
const VIEWS: { id: BinView; label: string; icon: string }[] = [
  { id: 'list', label: 'List', icon: 'menu' },
  { id: 'grid', label: 'Grid', icon: 'grid' },
  { id: 'large', label: 'Large grid with previews', icon: 'columns' },
];

/** which tab an entry belongs to */
export function binTabOf(e: BinEntry): BinTab {
  if (e.kind === 'deck') return 'decks';
  if (e.kind === 'quiz') return 'quizzes';
  const space = e.kind === 'folder' ? e.folders[0]?.space : e.items[0]?.space;
  return space === 'pages' ? 'notes' : 'library';
}

export function BinPage() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const bin = data.bin;
  const tab = (TABS.some((t) => t.id === ui['bin.tab']) ? ui['bin.tab'] : 'library') as BinTab;
  const view = (VIEWS.some((v) => v.id === ui['bin.view']) ? ui['bin.view'] : 'list') as BinView;
  const counts = useMemo(() => {
    const c: Record<BinTab, number> = { library: 0, notes: 0, decks: 0, quizzes: 0 };
    for (const e of bin) c[binTabOf(e)]++;
    return c;
  }, [bin]);
  const shown = bin.filter((e) => binTabOf(e) === tab);
  const tabName = TABS.find((t) => t.id === tab)!.label;

  const restoreOne = (e: BinEntry) => {
    update((d) => restoreOf(d, e.id));
    toast(`“${e.title}” is back`);
  };
  const deleteOne = async (e: BinEntry) => {
    const ok = await confirmDialog({ title: `Delete “${e.title}” for good?`, body: 'This can’t be undone.', ok: 'Delete for good', danger: true });
    if (ok) deleteForever(update, e.id);
  };
  const restoreAll = async () => {
    const n = shown.length;
    const ok = await confirmDialog({
      title: `Restore ${n === 1 ? 'the one entry' : `all ${n} entries`} in ${tabName}?`,
      body: 'Everything goes back where it was (or to the top level if its folder is gone).',
      ok: 'Restore all',
    });
    if (!ok) return;
    const ids = shown.map((e) => e.id);
    update((d) => ids.reduce((acc, id) => restoreOf(acc, id), d));
    toast(`Restored ${n} ${n === 1 ? 'entry' : 'entries'}`);
  };
  const emptyTab = async () => {
    const n = shown.length;
    const ok = await confirmDialog({
      title: `Empty ${tabName} in the Bin?`,
      body: `${n === 1 ? 'The one entry' : `All ${n} entries`} in ${tabName} will be deleted for good. This can’t be undone.`,
      ok: 'Empty',
      danger: true,
    });
    if (!ok) return;
    const ids = new Set(shown.map((e) => e.id));
    update((d) => ({ ...d, bin: d.bin.filter((x) => !ids.has(x.id)) }));
  };

  return (
    <div className="page bin-page">
      <header className="page-head">
        <div>
          <h1>Bin</h1>
          <p className="muted">Deleted things stay here for {BIN_DAYS} days, then they are removed for good.</p>
        </div>
        {shown.length > 0 && (
          <div className="bin-acts">
            <button className="btn" onClick={restoreAll}>
              <Icon name="undo" size={15} /> Restore all
            </button>
            <button className="btn ghost" onClick={emptyTab}>
              <Icon name="trash" size={15} /> Empty the Bin
            </button>
          </div>
        )}
      </header>
      <div className="page-body">
        <div className="bin-bar">
          <nav className="seg-tabs" aria-label="What was deleted">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setUi('bin.tab', t.id)} aria-pressed={tab === t.id}>
                <Icon name={t.icon} size={15} /> {t.label}
                {counts[t.id] > 0 && <span className="bin-count">{counts[t.id]}</span>}
              </button>
            ))}
          </nav>
          <div className="seg bin-views" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} className={`tb-seg ${view === v.id ? 'on' : ''}`} title={v.label} aria-label={v.label} aria-pressed={view === v.id} onClick={() => setUi('bin.view', v.id)}>
                <ViewIcon v={v.id} />
              </button>
            ))}
          </div>
        </div>
        {!shown.length ? (
          <div className="bin-empty">
            <Icon name="trash" size={34} stroke={1.4} />
            <p>{bin.length ? `Nothing from ${tabName} in the Bin.` : 'The Bin is empty.'}</p>
          </div>
        ) : view === 'list' ? (
          <div className="bin-list">
            {shown.map((e) => (
              <div key={e.id} className="bin-row">
                <span className="bin-ico">
                  <Icon name={iconOf(e)} size={18} />
                </span>
                <span className="bin-text">
                  <b>{e.title}</b>
                  <span>
                    {whatOf(e)} · deleted {timeAgo(e.deletedAt)}
                  </span>
                </span>
                <Left e={e} />
                <button className="btn small" onClick={() => restoreOne(e)}>
                  Restore
                </button>
                <button className="btn ghost small" onClick={() => deleteOne(e)} aria-label={`Delete ${e.title} for good`}>
                  Delete now
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className={`bin-grid ${view}`}>
            {shown.map((e) => (
              <div key={e.id} className="bin-tile">
                {view === 'large' ? (
                  <div className="bin-thumb">
                    <Thumb e={e} />
                  </div>
                ) : (
                  <span className="bin-ico big">
                    <Icon name={iconOf(e)} size={22} />
                  </span>
                )}
                <div className="bin-tile-text">
                  <b title={e.title}>{e.title}</b>
                  <span>
                    {whatOf(e)} · {timeAgo(e.deletedAt)}
                  </span>
                  <Left e={e} />
                </div>
                <div className="bin-tile-acts">
                  <button className="btn small" onClick={() => restoreOne(e)}>
                    Restore
                  </button>
                  <button className="btn ghost small icon-only" onClick={() => deleteOne(e)} title="Delete for good" aria-label={`Delete ${e.title} for good`}>
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Left({ e }: { e: BinEntry }) {
  const left = daysLeft(e);
  return <span className={`bin-left ${left <= 2 ? 'soon' : ''}`}>{left <= 1 ? 'Gone tomorrow' : `${left} days left`}</span>;
}

const questionsOf = (e: BinEntry) => (e.quizSets ?? []).flatMap((z) => z.questions);
const whatOf = (e: BinEntry) => {
  if (e.kind === 'folder') {
    const n = e.items.length + e.decks.length;
    return `Folder · ${n} thing${n === 1 ? '' : 's'} inside`;
  }
  if (e.kind === 'deck') return `Flashcard deck · ${e.cards.length} cards`;
  if (e.kind === 'quiz') {
    const [n, r] = [questionsOf(e).length, e.quizzes?.length ?? 0];
    return `Quiz · ${n} question${n === 1 ? '' : 's'}${r ? `, ${r} result${r === 1 ? '' : 's'}` : ''}`;
  }
  const i = e.items[0];
  return i?.kind === 'note' ? (i.space === 'pages' ? 'Note' : 'Page') : i?.kind === 'pdf' ? 'PDF' : i?.kind === 'image' ? 'Image' : 'File';
};
const iconOf = (e: BinEntry) => (e.kind === 'folder' ? 'folder' : e.kind === 'deck' ? 'cards' : e.kind === 'quiz' ? 'quiz' : itemIcon(e.items[0]?.kind ?? 'file'));

/** small drawn icons for the view switch (list / grid / large grid) */
export function ViewIcon({ v }: { v: BinView }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {v === 'list' && <path {...p} d="M2.5 4h11M2.5 8h11M2.5 12h11" />}
      {v === 'grid' && (
        <g {...p}>
          <rect x="2" y="2" width="5" height="5" rx="1.2" />
          <rect x="9" y="2" width="5" height="5" rx="1.2" />
          <rect x="2" y="9" width="5" height="5" rx="1.2" />
          <rect x="9" y="9" width="5" height="5" rx="1.2" />
        </g>
      )}
      {v === 'large' && (
        <g {...p}>
          <rect x="2" y="2" width="12" height="8.5" rx="1.6" />
          <path d="M3 13.5h10" />
        </g>
      )}
    </svg>
  );
}

/** the preview inside a large tile */
function Thumb({ e }: { e: BinEntry }) {
  if (e.kind === 'deck' || e.kind === 'quiz') {
    const cards = (e.kind === 'quiz' ? questionsOf(e) : e.cards).slice(0, 3);
    return (
      <div className="bt-deck">
        {cards.length ? cards.map((c) => <Md key={c.id} inline className="bt-card" src={('hide' in c && c.hide ? cardFace(c as Card) : c.front).replace(/\{\{|\}\}/g, '').slice(0, 90)} />) : <span className="muted">{e.kind === 'quiz' ? 'No questions' : 'No cards'}</span>}
      </div>
    );
  }
  if (e.kind === 'folder') {
    return (
      <div className="bt-folder">
        {[...e.folders.slice(1).map((f) => ({ k: 'folder', t: f.name })), ...e.items.map((i) => ({ k: itemIcon(i.kind), t: i.title })), ...e.decks.map((d) => ({ k: 'cards', t: d.title }))]
          .slice(0, 5)
          .map((x, n) => (
            <span key={n}>
              <Icon name={x.k} size={12} /> {x.t}
            </span>
          ))}
        {e.items.length + e.decks.length + e.folders.length <= 1 && <span className="muted">Empty folder</span>}
      </div>
    );
  }
  const i = e.items[0];
  if (!i) return null;
  if (i.kind === 'note') return <Md className="bt-note" src={(i.content ?? '').slice(0, 600)} />;
  if (i.kind === 'image' && i.fileId) return <ImgThumb fileId={i.fileId} mime={i.mime} />;
  if (i.kind === 'pdf' && i.fileId) return <PdfThumb fileId={i.fileId} />;
  return (
    <span className="bt-file">
      <Icon name={itemIcon(i.kind)} size={30} stroke={1.4} />
    </span>
  );
}

/** the first page of a PDF, small (only once it scrolls into view). The stored preview (lib/thumbs.ts) comes first, so
 *  a PDF that lives only in the cloud still shows its page; without one it is drawn from the file and stored. */
export function PdfThumb({ fileId }: { fileId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'wait' | 'ok' | 'fail'>('wait');
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    const io = new IntersectionObserver(async ([en]) => {
      if (!en.isIntersecting || task) return;
      io.disconnect();
      try {
        const stored = await loadThumb(fileId);
        if (cancelled) return;
        if (stored) {
          setThumb(stored);
          setState('ok');
          return;
        }
        // drawn from the file: on the iPad / iPhone only when it is on the device (a preview never downloads a PDF)
        const src = previewSrc(fileId);
        if (!src) throw new Error('not here');
        const { pdfjs } = await import('../lib/pdfjs');
        if (cancelled) return;
        task = pdfjs.getDocument({ url: src });
        const doc = await task.promise;
        const page = await doc.getPage(1);
        if (cancelled) return;
        const v1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: (260 / v1.width) * Math.min(2, window.devicePixelRatio || 1) });
        el.width = vp.width;
        el.height = vp.height;
        await page.render({ canvasContext: el.getContext('2d')!, viewport: vp, canvas: el } as Parameters<typeof page.render>[0]).promise;
        if (!cancelled) {
          setState('ok');
          void storeThumb(fileId, el);
        }
      } catch {
        if (!cancelled) setState('fail');
      }
    });
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      void task?.destroy();
    };
  }, [fileId]);
  return (
    <>
      {thumb ? <img className="bt-pdf ok" src={thumb} alt="" draggable={false} /> : <canvas ref={canvas} className={`bt-pdf ${state}`} />}
      {state !== 'ok' && (
        <span className="bt-file">
          <Icon name="pdf" size={30} stroke={1.4} />
        </span>
      )}
    </>
  );
}

/** a picture as a preview: the file when it is here, else its stored preview (it may live only in the cloud) */
export function ImgThumb({ fileId, mime, className = 'bt-img' }: { fileId: string; mime?: string; className?: string }) {
  const local = previewSrc(fileId, mime);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadThumb(fileId).then((t) => live && setThumb(t));
    return () => void (live = false);
  }, [fileId]);
  const src = local || thumb;
  if (!src)
    return (
      <span className="bt-file">
        <Icon name="image" size={30} stroke={1.4} />
      </span>
    );
  return <img className={className} src={src} alt="" loading="lazy" draggable={false} onLoad={(e) => local && !thumb && void storeThumb(fileId, e.currentTarget)} />;
}
