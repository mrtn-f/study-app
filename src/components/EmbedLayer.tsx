/*
 * Documents shown inside the text of a note or page (lib/embed.ts). Like the players of videos they stand in a layer over
 * the blocks, not in the editor's DOM (= the saved text): typing, undo and saving never touch them. Each is matched to
 * its block by target + order. An embedded note shows what it embeds itself as plain cards, so nothing can show itself
 * forever. A PDF, notebook or picture is just its page, like a picture in the text with its name below; the buttons show
 * while it is pointed at and scrolling turns the pages (`Bare`). A note keeps a frame with its title. `EmbedPop` is the small window that picks the document.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { importLibraryFiles } from '../lib/actions';
import { clampH, EMBED_H, EMBED_PAGE, embedName, embedOfElement, sectionOf, type Embed } from '../lib/embed';
import { linkHits, resolveWiki, type LinkPlace } from '../lib/links';
import { loadPdf } from '../lib/notebook';
import { pickFiles } from '../lib/pickFiles';
import { useOpenDoc } from './DocLinks';
import { useStore } from '../store';
import type { Dataset, Item, PageRect } from '../types';
import { inLibrary, inPages } from '../lib/spaces';
import { Md } from './CardView';
import { InkPaths } from './InkSurface';
import { Icon, itemIcon } from './Icon';
import { PagePreview, PdfPage, SheetPage } from './PagePreview';
import { ImgThumb } from '../pages/Bin';
import { toast } from './Toast';
import '../styles/embed.css';

interface Spot {
  key: string;
  el: HTMLElement;
  e: Embed;
  x: number;
  y: number;
  w: number;
  h: number;
}
const KIND: Record<string, string> = { note: 'Page', pdf: 'PDF', image: 'Picture', notebook: 'Notebook', file: 'File' };

/** `onChange`: how the block changes (null = taken out); without it the documents can only be read and opened */
export function EmbedLayer({ root, self, onChange }: { root: HTMLElement | null; self?: string; onChange?: (block: HTMLElement, next: Embed | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const { data } = useStore();
  useLayoutEffect(() => {
    const layer = host.current;
    if (!root || !layer) return;
    root.dataset.embOn = '1';
    const place = () => {
      const o = layer.getBoundingClientRect();
      const seen = new Map<string, number>();
      const next: Spot[] = [];
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('.emb-block'))) {
        const e = embedOfElement(el);
        if (!e) continue;
        const n = seen.get(e.target) ?? 0;
        seen.set(e.target, n + 1);
        const r = el.getBoundingClientRect();
        next.push({ key: `${e.target}~${n}`, el, e, x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
      }
      const sig = (s: Spot) => [s.key, s.e.title, s.e.size, Math.round(s.x), Math.round(s.y), Math.round(s.w), Math.round(s.h)].join('|');
      setSpots((was) => (was.length === next.length && was.every((s, i) => s.el === next[i].el && sig(s) === sig(next[i])) ? was : next));
    };
    let raf = 0;
    const soon = () => {
      if (!raf) raf = requestAnimationFrame(() => ((raf = 0), place()));
    };
    place();
    const mo = new MutationObserver(soon);
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    const ro = new ResizeObserver(soon);
    ro.observe(root);
    window.addEventListener('resize', soon);
    return () => {
      delete root.dataset.embOn;
      mo.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', soon);
      cancelAnimationFrame(raf);
    };
  }, [root]);
  const itemOf = (s: Spot) => {
    const to = resolveWiki(data, s.e.target, self);
    return { to, item: to ? data.items.find((i) => i.id === to.itemId) : undefined };
  };
  // gone, or a file without a preview: the block is only as high as its card
  useLayoutEffect(() => {
    for (const s of spots) {
      const { item } = itemOf(s);
      const small = !item || item.kind === 'file';
      if (s.el.classList.contains('small') !== small) s.el.classList.toggle('small', small);
    }
  });
  return (
    <div className="emb-layer" ref={host} contentEditable={false} data-find-skip data-cm-skip>
      {spots.map((s) => {
        const { to, item } = itemOf(s);
        return (
          <div key={s.key} className="emb-at" style={{ left: s.x, top: s.y, width: s.w, height: s.h, display: s.w ? undefined : 'none' }}>
            <Shown e={s.e} item={item} anchor={to?.anchor} block={s.el} onChange={onChange} />
          </div>
        );
      })}
    </div>
  );
}

function Shown({ e, item, anchor, block, onChange }: { e: Embed; item?: Item; anchor?: string; block: HTMLElement; onChange?: (block: HTMLElement, next: Embed | null) => void }) {
  const openDoc = useOpenDoc();
  const [at, setAt] = useState<{ page: number; of: number } | null>(null);
  const remove = onChange && (
    <button className="emb-i" onClick={() => onChange(block, null)} title="Take it out of this page" aria-label="Take it out of this page">
      <Icon name="x" size={14} />
    </button>
  );
  if (!item)
    return (
      <div className="emb card gone">
        <span className="emb-th">
          <Icon name="file" size={22} stroke={1.4} />
        </span>
        <span className="emb-tx">
          <b>{embedName(e)}</b>
          <small>It isn’t there anymore</small>
        </span>
        {remove}
      </div>
    );
  const open = () => openDoc(item.id, item.kind === 'pdf' && at ? `p${at.page}` : anchor);
  const canShow = item.kind !== 'file';
  const pageNo = /^p(\d+)$/.exec(anchor ?? '')?.[1];
  const size = (n: Embed['size']) => onChange?.(block, { ...e, title: item.title, size: n });
  if (e.size === 'card' || !canShow)
    return (
      <div className="emb card">
        <button className="emb-open" onClick={open} title="Open">
          <span className="emb-th">{item.kind === 'note' || item.kind === 'file' ? <Icon name={itemIcon(item.kind)} size={22} stroke={1.4} /> : <PagePreview item={item} first />}</span>
          <span className="emb-tx">
            <b>{item.title || 'Untitled'}</b>
            <small>{[item.space === 'pages' ? 'Note' : (KIND[item.kind] ?? 'File'), item.pages && `${item.pages} pages`, pageNo && `page ${pageNo}`].filter(Boolean).join(', ')}</small>
          </span>
        </button>
        {onChange && canShow && (
          <button className="emb-i" onClick={() => size(undefined)} title="Show it in the page" aria-label="Show it in the page">
            <Icon name="expand" size={14} />
          </button>
        )}
        {remove}
      </div>
    );
  const drag = (d: React.PointerEvent<HTMLButtonElement>) => {
    const from = d.clientY;
    const h0 = block.getBoundingClientRect().height;
    const b = d.currentTarget;
    b.setPointerCapture(d.pointerId);
    let h = h0;
    const move = (m: PointerEvent) => {
      h = clampH(h0 + m.clientY - from);
      block.style.setProperty('--h', `${h}px`);
    };
    const up = () => {
      b.removeEventListener('pointermove', move);
      b.removeEventListener('pointerup', up);
      b.removeEventListener('pointercancel', up);
      if (Math.abs(h - h0) > 2) size(h);
    };
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  };
  const grip = onChange && (
    <button
      className="emb-grip"
      onPointerDown={drag}
      onKeyDown={(k) => {
        if (k.key !== 'ArrowDown' && k.key !== 'ArrowUp') return;
        k.preventDefault();
        size(clampH(block.getBoundingClientRect().height + (k.key === 'ArrowDown' ? 40 : -40)));
      }}
      aria-label="Height: drag, or use the up and down keys"
      title="Drag to change the height"
    />
  );
  const toCard = onChange && (
    <button onClick={() => size('card')} title="Only a small card">
      Card
    </button>
  );
  if (item.kind !== 'note')
    return (
      <section className={`emb bare k-${item.kind}`} aria-label={item.title}>
        <div className="emb-sheet">
          <Inside item={item} anchor={anchor} onAt={setAt} whole={block} fit={e.size ? undefined : block} />
          <div className="emb-acts">
            {toCard}
            <button onClick={open}>Open</button>
            {remove}
          </div>
          {grip}
        </div>
        <p className="emb-cap">
          {item.title || 'Untitled'}
          {at && at.of > 1 && `, page ${at.page} of ${at.of}`}
        </p>
      </section>
    );
  return (
    <section className={`emb win k-${item.kind}`} aria-label={item.title}>
      <header>
        <Icon name={itemIcon(item.kind)} size={15} />
        <b>{item.title || 'Untitled'}</b>
        {at && at.of > 1 && <small>{`${at.page} of ${at.of}`}</small>}
        <i />
        {toCard}
        <button onClick={open}>Open</button>
        {remove}
      </header>
      <Inside item={item} anchor={anchor} onAt={setAt} fit={e.size ? undefined : block} />
      {grip}
    </section>
  );
}

/** the height of the name below a page */
const CAP = 30;
/** no height was chosen: the block becomes as high as its page is at full width, up to EMBED_PAGE */
const fitPage = (fit: HTMLElement, w: number, ratio: number) => w > 0 && ratio > 0 && fit.style.setProperty('--h', `${Math.round(Math.min(EMBED_PAGE, w * ratio)) + CAP}px`);

/** the document itself, in a box that scrolls. `whole`: one whole page at a time (the block it stands in); `fit`: that block takes the page's height */
export const Inside = memo(function Inside({ item, anchor, onAt, whole, fit }: { item: Item; anchor?: string; onAt: (at: { page: number; of: number } | null) => void; whole?: HTMLElement; fit?: HTMLElement }) {
  if (item.kind === 'note') return <NoteIn item={item} anchor={anchor} fit={fit} />;
  if (item.kind === 'pdf' && item.fileId) return <PdfIn item={item} from={Number(/^p(\d+)$/.exec(anchor ?? '')?.[1] ?? 1)} onAt={onAt} whole={whole} fit={fit} />;
  if (item.kind === 'notebook') return <SheetsIn item={item} onAt={onAt} whole={whole} fit={fit} />;
  if (item.kind === 'image' && item.fileId)
    return (
      <div
        className="emb-in pic"
        onLoadCapture={(l) => {
          const img = l.target as HTMLImageElement;
          if (fit && img.naturalWidth) fitPage(fit, Math.min(fit.clientWidth, img.naturalWidth), img.naturalHeight / img.naturalWidth);
        }}
      >
        <ImgThumb fileId={item.fileId} mime={item.mime} className="emb-pic" />
      </div>
    );
  return null;
});

/** `fit`: no height was chosen, so a short text makes its block lower */
function NoteIn({ item, anchor, fit }: { item: Item; anchor?: string; fit?: HTMLElement }) {
  const box = useRef<HTMLDivElement>(null);
  const openDoc = useOpenDoc();
  const { data } = useStore();
  const src = useMemo(() => {
    const md = item.content ?? '';
    return (anchor && sectionOf(md, anchor)) || md;
  }, [item.content, anchor]);
  useLayoutEffect(() => {
    const b = box.current;
    const text = b?.firstElementChild;
    if (!b || !text || !fit) return;
    const set = () => {
      const win = b.parentElement!;
      const pad = getComputedStyle(b);
      const need = text.getBoundingClientRect().height + parseFloat(pad.paddingTop) + parseFloat(pad.paddingBottom) + win.offsetHeight - b.offsetHeight;
      fit.style.setProperty('--h', `${Math.round(Math.max(110, Math.min(EMBED_H, need)))}px`);
    };
    const ro = new ResizeObserver(set);
    ro.observe(text);
    return () => ro.disconnect();
  }, [fit, src]);
  return (
    <div className="emb-in text" ref={box}>
      {src.trim() ? (
        <Md
          src={src}
          onWiki={(t) => {
            const r = resolveWiki(data, t, item.id);
            if (r) openDoc(r.itemId, r.anchor);
            else toast('The page this link leads to isn’t there anymore');
          }}
        />
      ) : (
        <p className="emb-empty">Nothing written in it yet.</p>
      )}
    </div>
  );
}

/** pages below each other; only the ones near the visible part are drawn */
function Pages({ ratios, from = 1, onAt, whole, fit, children }: { ratios: number[]; from?: number; onAt: (at: { page: number; of: number }) => void; whole?: HTMLElement; fit?: HTMLElement; children: (n: number, w: number) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [h, setH] = useState(0);
  const [near, setNear] = useState<[number, number]>([1, 0]);
  const of = ratios.length;
  const there = useRef(false);
  const look = () => {
    const b = box.current;
    if (!b) return;
    const pages = Array.from(b.children) as HTMLElement[];
    const top = b.scrollTop;
    const first = pages.findIndex((p) => p.offsetTop + p.offsetHeight > top - b.clientHeight);
    let last = first;
    while (last + 1 < pages.length && pages[last + 1].offsetTop < top + 2 * b.clientHeight) last++;
    setNear((n) => (n[0] === first + 1 && n[1] === last + 1 ? n : [first + 1, last + 1]));
    // the page in the middle of the window
    const at = pages.findIndex((p) => p.offsetTop + p.offsetHeight > top + b.clientHeight / 2);
    onAt({ page: at < 0 ? of : at + 1, of });
  };
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const set = () => {
      if (!whole) return setW(Math.min(b.clientWidth - 24, 900));
      // the page being read stays in view when the block changes its size
      const at = b.clientHeight ? Math.round(b.scrollTop / b.clientHeight) : 0;
      setW(b.clientWidth);
      setH(b.clientHeight);
      if (there.current && at) requestAnimationFrame(() => (b.scrollTop = at * b.clientHeight));
    };
    const ro = new ResizeObserver(set);
    ro.observe(b);
    set();
    return () => ro.disconnect();
  }, [whole]);
  const r1 = ratios[0];
  useLayoutEffect(() => void (fit && fitPage(fit, w, r1)), [fit, w, r1]);
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || w <= 0) return;
    if (!there.current && from > 1) b.scrollTop = ((b.children[Math.min(from, of) - 1] as HTMLElement | undefined)?.offsetTop ?? 12) - (whole ? 0 : 12);
    there.current = true;
    look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, h, of]);
  if (whole)
    return (
      <div className="emb-in pages one" ref={box} onScroll={look} tabIndex={0} aria-label="Pages: scroll to turn them">
        {ratios.map((r, i) => {
          const pw = Math.floor(Math.min(w, h / r));
          return (
            <div key={i} className="emb-turn">
              <div className="emb-page" style={{ width: pw, height: pw * r }}>
                {pw > 0 && i + 1 >= near[0] && i + 1 <= near[1] && children(i + 1, pw)}
              </div>
            </div>
          );
        })}
      </div>
    );
  return (
    <div className="emb-in pages" ref={box} onScroll={look}>
      {ratios.map((r, i) => (
        <div key={i} className="emb-page" style={{ width: Math.max(0, w), height: Math.max(0, w) * r }}>
          {w > 0 && i + 1 >= near[0] && i + 1 <= near[1] && children(i + 1, w)}
        </div>
      ))}
    </div>
  );
}

const rect = (r: PageRect, c: string): CSSProperties => ({ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, background: c });

function PdfIn({ item, from, onAt, whole, fit }: { item: Item; from: number; onAt: (at: { page: number; of: number }) => void; whole?: HTMLElement; fit?: HTMLElement }) {
  const [ratios, setRatios] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const fileId = item.fileId!;
  useEffect(() => {
    let live = true;
    setFailed(false);
    (async () => {
      const doc = await loadPdf(fileId);
      const v = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (live) setRatios(Array.from({ length: doc.numPages }, () => v.height / v.width));
    })().catch(() => live && setFailed(true));
    return () => void (live = false);
  }, [fileId]);
  if (failed) return <p className="emb-empty">This PDF can’t be shown here right now. Open it to try again.</p>;
  if (!ratios) return <p className="emb-empty">Loading…</p>;
  return (
    <Pages ratios={ratios} from={from} onAt={onAt} whole={whole} fit={fit}>
      {(n, w) => {
        const r = ratios[n - 1];
        const ink = item.ink?.[n];
        return (
          <>
            <PdfPage fileId={fileId} page={n} w={w} onRatio={(k) => Math.abs(1 / k - r) > 0.005 && setRatios((a) => a && a.map((x, i) => (i === n - 1 ? 1 / k : x)))} />
            {item.marks?.filter((m) => m.page === n).flatMap((m) => m.rects.map((q, i) => <span key={m.id + i} className="emb-mark" style={rect(q, m.color)} />))}
            {!!ink?.length && (
              <svg className="ink-layer" viewBox={`0 0 1000 ${1000 * r}`} preserveAspectRatio="none">
                {ink.map((k, i) => (
                  <InkPaths key={i} s={k} ratio={r} />
                ))}
              </svg>
            )}
          </>
        );
      }}
    </Pages>
  );
}

function SheetsIn({ item, onAt, whole, fit }: { item: Item; onAt: (at: { page: number; of: number }) => void; whole?: HTMLElement; fit?: HTMLElement }) {
  const sheets = item.sheets ?? [];
  const ratios = useMemo(() => sheets.map((s) => s.ratio), [sheets]);
  if (!sheets.length) return <p className="emb-empty">No pages in it yet.</p>;
  return (
    <Pages ratios={ratios} onAt={onAt} whole={whole} fit={fit}>
      {(n, w) => <SheetPage sheet={sheets[n - 1]} w={w} />}
    </Pages>
  );
}

/** pick the document: one of the app (also a section, or "Slides 12" for page 12), or a file that is imported first */
export function EmbedPop({ at, places, self, onPick, onClose }: { at: CSSProperties; places: LinkPlace[]; self?: string; onPick: (e: Embed) => void; onClose: () => void }) {
  const { data, update } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const down = (e: Event) => !box.current?.contains(e.target as Node) && close.current();
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, []);
  const others = useMemo(() => {
    // what was opened last comes first
    const last = new Map(data.items.map((i) => [i.id, i.lastOpenedAt ?? i.updatedAt]));
    return places.filter((p) => p.id !== self).sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0));
  }, [places, self, data.items]);
  const hits = useMemo(() => (q.trim() ? linkHits(q, others, undefined, 5) : []), [q, others]);
  const pick = (h = hits[sel]) => {
    if (!h?.id) return;
    const title = data.items.find((i) => i.id === h.id)?.title ?? h.label;
    onPick({ target: `id:${h.id}${h.section ? `#${h.section}` : ''}`, title, size: h.kind === 'file' ? 'card' : undefined });
  };
  const upload = async () => {
    const files = await pickFiles();
    if (!files.length) return;
    setBusy(true);
    try {
      const me = data.items.find((i) => i.id === self);
      const [id] = await importLibraryFiles(update, files.slice(0, 1), me && me.space !== 'pages' ? me.folderId : null);
      if (id) onPick({ target: `id:${id}`, title: files[0].name.replace(/\.(md|markdown|txt|mystudy)$/i, ''), size: /\.(pdf|md|markdown|txt|mystudy|png|jpe?g|gif|webp|svg|heic|avif)$/i.test(files[0].name) ? undefined : 'card' });
    } catch {
      toast('That file couldn’t be added');
      setBusy(false);
    }
  };
  return (
    <form
      ref={box}
      className="rt-pop rt-link emb-pop"
      aria-label="Embed a document"
      style={at}
      onSubmit={(e) => (e.preventDefault(), pick())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') (e.preventDefault(), onClose());
      }}
    >
      <label>
        Embed a document
        <input
          autoFocus
          value={q}
          placeholder="Search your documents"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            setSel(Math.max(0, Math.min(hits.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))));
          }}
        />
      </label>
      {hits.length > 0 ? (
        <div className="rt-link-hits">
          {hits.map((h, n) => (
            <button type="button" key={`${h.id}#${h.section}`} className={n === sel ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
              <Icon name={itemIcon(h.kind)} size={14} />
              <span className="rt-lab">
                {h.label}
                <small>{h.sub}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        !!q.trim() && <p className="rt-hint">No document with that name.</p>
      )}
      <Browse
        data={data}
        from={data.items.find((i) => i.id === self)}
        can={new Set(others.map((p) => p.id))}
        onPick={(i) => onPick({ target: `id:${i.id}`, title: i.title, size: i.kind === 'file' ? 'card' : undefined })}
      />
      <button type="button" className="emb-up" disabled={busy} onClick={() => void upload()}>
        <Icon name="upload" size={14} />
        {busy ? 'Adding it to your Library…' : 'From this device…'}
      </button>
    </form>
  );
}

/** the files of the app, folder by folder: those of the Library or the notes in their collections. Opens where the document itself lies */
function Browse({ data, from, can, onPick }: { data: Dataset; from?: Item; can: Set<string>; onPick: (i: Item) => void }) {
  const [space, setSpace] = useState<'notes' | 'library'>(from?.space === 'pages' ? 'notes' : 'library');
  const [at, setAt] = useState<string | null>(from?.folderId ?? null);
  const mine = space === 'notes' ? inPages : inLibrary;
  const list = useRef<HTMLDivElement>(null);
  const go = (id: string | null) => {
    setAt(id);
    if (list.current) list.current.scrollTop = 0;
  };
  const here = data.folders.find((f) => f.id === at);
  const folders = data.folders.filter((f) => mine(f) && f.parentId === (here?.id ?? null)).sort((a, b) => a.name.localeCompare(b.name));
  const docs = data.items.filter((i) => can.has(i.id) && mine(i) && (i.folderId ?? null) === (here?.id ?? null)).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  const inside = (id: string) => data.folders.filter((f) => f.parentId === id).length + data.items.filter((i) => i.folderId === id && can.has(i.id)).length;
  const keep = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className="emb-br">
      <div className="emb-br-top">
        {here ? (
          <button type="button" className="emb-br-back" onMouseDown={keep} onClick={() => go(here.parentId)} aria-label={`Back from ${here.name}`}>
            <Icon name="chevronLeft" size={14} />
            <b>{here.name}</b>
          </button>
        ) : (
          <b>Or choose one</b>
        )}
        <div className="seg-pick" role="radiogroup" aria-label="Where to look">
          {(['notes', 'library'] as const).map((s) => (
            <button type="button" key={s} role="radio" aria-checked={space === s} className={space === s ? 'on' : ''} onMouseDown={keep} onClick={() => (setSpace(s), go(null))}>
              {s === 'notes' ? 'Notes' : 'Library'}
            </button>
          ))}
        </div>
      </div>
      <div className="emb-br-list" ref={list}>
        {folders.map((f) => (
          <button type="button" key={f.id} onMouseDown={keep} onClick={() => go(f.id)}>
            <i className="imp-fd" style={{ '--fc': f.color } as CSSProperties} />
            <span>{f.name}</span>
            <small>{inside(f.id) || ''}</small>
            <Icon name="chevronRight" size={13} />
          </button>
        ))}
        {docs.map((i) => (
          <button type="button" key={i.id} onMouseDown={keep} onClick={() => onPick(i)}>
            <Icon name={itemIcon(i.kind)} size={16} />
            <span>{i.title || 'Untitled'}</span>
          </button>
        ))}
        {!folders.length && !docs.length && <p className="rt-hint">Nothing here.</p>}
      </div>
    </div>
  );
}
