/*
 * "Hide parts of a picture": boxes drawn over a picture's labels, each one becomes a card (lib/hideParts.ts). Opened with
 * openHideParts from the picture menus, a Library picture, a cut-out of a PDF, a set and ⌘K; with `cardId` it edits all
 * cards of that card's picture. Mounted once in App (<HidePartsHost />).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { CardSource, PageRect } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { api, fileUrl, uploadFile, type ClaudeStatus } from '../lib/api';
import { fetchBlob } from '../lib/clipboard';
import { pictureData } from '../lib/pictureData';
import { pickFiles } from '../lib/pickFiles';
import { bigEnough, groupBoxes, moveRect, pictureGroup, rectBetween, resizeRect, savePicture, type Box, type Corner } from '../lib/hideParts';
import { uid } from '../lib/ids';
import { pathLabel } from '../lib/supersets';
import { DECK_COLORS } from '../lib/palette';
import { NATIVE } from '../native/platform';
import { DEMO } from '../demo';
import { confirmDialog } from './Confirm';
import { toast } from './Toast';
import { Icon } from './Icon';
import '../styles/hide.css';

export interface HideRequest {
  /** a picture already on screen ('file:<id>', blob:, data: or http) */
  src?: string;
  /** a stored picture */
  fileId?: string;
  /** a picture not stored yet: a cut-out, a chosen or pasted file */
  blob?: Blob;
  /** edit the picture of this card */
  cardId?: string;
  deckId?: string;
  source?: CardSource;
  /** name for a set made here */
  title?: string;
  /** the words under a box, where the picture's text is known (a PDF's text layer) */
  read?: (r: PageRect) => Promise<string>;
}

const EVENT = 'mystudy:hide-parts';
let handoff: HideRequest = {};
export function openHideParts(req: HideRequest = {}) {
  handoff = req;
  window.dispatchEvent(new Event(EVENT));
}

export function HidePartsHost() {
  const [open, setOpen] = useState<{ n: number; req: HideRequest } | null>(null);
  useEffect(() => {
    const on = () => setOpen((o) => ({ n: (o?.n ?? 0) + 1, req: handoff }));
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return open ? <HideParts key={open.n} req={open.req} onClose={() => setOpen(null)} /> : null;
}

const NEW_SET = 'new';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

interface Picture {
  /** what <img> shows */
  url: string;
  /** set once stored; else `blob` is stored when the cards are saved */
  fileId?: string;
  blob?: Blob;
}

async function pictureOf(req: HideRequest): Promise<Picture | null> {
  const id = req.fileId ?? (req.src?.startsWith('file:') ? req.src.slice(5) : /\/api\/files\/([A-Za-z0-9_-]+)/.exec(req.src ?? '')?.[1]);
  if (id) return { url: fileUrl(id), fileId: id };
  const blob = req.blob ?? (req.src ? await fetchBlob(req.src) : null);
  if (blob) return { url: URL.createObjectURL(blob), blob };
  if (req.src) throw new Error('That picture could not be loaded');
  return null;
}

function HideParts({ req, onClose }: { req: HideRequest; onClose: () => void }) {
  const { data, update, demo } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  // the cards of the picture, as they were when the window opened
  const [edit] = useState(() => {
    const card = data.cards.find((c) => c.id === req.cardId);
    if (!card?.hide) return null;
    const group = pictureGroup(data.cards, card);
    return { card, group, boxes: groupBoxes(group, card) };
  });
  const [pic, setPic] = useState<Picture | null>(() => (edit ? { url: fileUrl(edit.card.hide!.fileId), fileId: edit.card.hide!.fileId } : null));
  const [loading, setLoading] = useState(!edit && !!(req.src || req.fileId || req.blob));
  const [boxes, setBoxes] = useState<Box[]>(() => edit?.boxes ?? []);
  const [only, setOnly] = useState(!!edit?.card.hide!.only);
  const [sel, setSel] = useState('');
  const [deckId, setDeckId] = useState(() => {
    const has = (id?: string) => (id && data.decks.some((d) => d.id === id) ? id : '');
    const linked = req.source?.itemId ? data.decks.find((d) => d.sourceItemId === req.source!.itemId)?.id : '';
    // else one filed in the same folder, else the one used last; never just any set
    const folder = data.items.find((i) => i.id === req.source?.itemId)?.folderId;
    const near = folder ? data.decks.find((d) => d.folderId === folder)?.id : '';
    return has(edit?.card.deckId) || has(req.deckId) || linked || near || has(ui['cards.hideSet']) || NEW_SET;
  });
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [fit, setFit] = useState<{ width: number; height: number } | null>(null);
  const [claude, setClaude] = useState(false);
  const [busy, setBusy] = useState<'' | 'read' | 'save'>('');
  const [fromText, setFromText] = useState(false);
  const dirty = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  /** boxes whose answer the person typed: reading never writes over it */
  const typed = useRef(new Set<string>(edit?.boxes.map((b) => b.id)));
  const live = useRef(boxes);
  live.current = boxes;

  useEffect(() => {
    if (edit) return;
    let off = false;
    pictureOf(req)
      .then((p) => !off && p && setPic(p))
      .catch((e) => toast((e as Error).message))
      .finally(() => !off && setLoading(false));
    return () => void (off = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => void (pic?.url.startsWith('blob:') && URL.revokeObjectURL(pic.url)), [pic]);

  // reading with Claude: only where it runs (the Mac), and not for a PDF's cut-out, whose words are already known
  useEffect(() => {
    if (req.read || NATIVE || DEMO) return;
    api<ClaudeStatus>('/api/claude/status')
      .then((s) => setClaude(s.available))
      .catch(() => undefined);
  }, [req.read]);

  // the picture as large as its place allows
  useEffect(() => {
    const el = stage.current;
    if (!el || !size) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const W = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const H = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const k = Math.min(W / size.w, H / size.h);
      if (k > 0) setFit({ width: Math.floor(size.w * k), height: Math.floor(size.h * k) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  const change = (fn: (b: Box[]) => Box[]) => {
    dirty.current = true;
    setBoxes(fn);
  };
  const choose = (blob: Blob) => {
    setPic({ url: URL.createObjectURL(blob), blob });
    setSize(null);
  };

  const read = async (id: string) => {
    const box = live.current.find((b) => b.id === id);
    if (!req.read || !box || typed.current.has(id)) return;
    const label = await req.read(box.r).catch(() => '');
    if (typed.current.has(id)) return;
    if (label) setFromText(true);
    setBoxes((all) => all.map((b) => (b.id === id ? { ...b, label } : b)));
  };

  const readAll = async () => {
    const empty = boxes.filter((b) => !b.label.trim());
    setBusy('read');
    try {
      const { labels } = await api<{ labels: string[] }>('/api/claude/labels', { method: 'POST', json: { image: await pictureData(pic!.url), boxes: empty.map((b) => b.r) } });
      const got = new Map(empty.map((b, i) => [b.id, labels[i] ?? '']));
      change((all) => all.map((b) => (got.get(b.id) && !b.label.trim() ? { ...b, label: got.get(b.id)! } : b)));
      if (labels.some(Boolean)) setFromText(true);
      else toast('No labels found in these boxes');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const remove = async (id: string) => {
    const n = live.current.findIndex((b) => b.id === id) + 1;
    const card = edit?.group.some((c) => c.hide?.ask === id);
    if (!(await confirmDialog({ title: `Delete box ${n}?`, body: card ? 'Its card and its schedule are deleted when you save.' : undefined, ok: 'Delete', danger: true }))) return;
    change((all) => all.filter((b) => b.id !== id));
    setSel('');
    root.current?.focus();
  };

  const close = async () => {
    if (dirty.current && !(await confirmDialog({ title: 'Close without saving?', body: 'The boxes you changed here are lost.', ok: 'Close', danger: true }))) return;
    onClose();
  };

  /* drawing, moving and resizing: mouse, finger and Pencil alike */
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const down = (e: RPointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    root.current?.focus();
    const t = e.target as HTMLElement;
    const corner = t.dataset.corner as Corner | undefined;
    const hit = t.closest<HTMLElement>('[data-box]')?.dataset.box;
    const start = at(e);
    const was = live.current.find((b) => b.id === hit)?.r;
    let id = hit ?? '';
    let moved = false;
    setSel(id);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const p = at(ev);
      if (!moved && Math.hypot((p[0] - start[0]) * canvas.current!.clientWidth, (p[1] - start[1]) * canvas.current!.clientHeight) < 4) return;
      moved = true;
      if (hit && was) change((all) => all.map((b) => (b.id === hit ? { ...b, r: corner ? resizeRect(was, corner, p) : moveRect(was, p[0] - start[0], p[1] - start[1]) } : b)));
      else {
        const r = rectBetween(start, p);
        if (!id) {
          if (!bigEnough(r)) return;
          id = uid('bx');
          const made = id;
          change((all) => [...all, { id: made, r, label: '' }]);
          setSel(made);
        } else {
          const cur = id;
          change((all) => all.map((b) => (b.id === cur ? { ...b, r } : b)));
        }
      }
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      // read what is under the box now, once React has it
      if (moved && id) window.setTimeout(() => void read(id));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const field = (id: string) => root.current?.querySelector<HTMLInputElement>(`input[data-label="${id}"]`);
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    // the question whether to delete or close handles its own keys
    if (document.querySelector('.confirm-back')) return;
    const inField = !!(e.target as HTMLElement).closest?.('input,select,textarea');
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (inField) return (e.target as HTMLElement).blur(), root.current?.focus();
      return void (sel ? setSel('') : close());
    }
    if (inField || e.metaKey || e.ctrlKey) return;
    // nothing behind the window reacts to keys
    e.stopPropagation();
    if (!sel) return;
    const step = e.shiftKey ? 0.02 : 0.004;
    const nudge = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') (e.preventDefault(), void remove(sel));
    else if (nudge) (e.preventDefault(), change((all) => all.map((b) => (b.id === sel ? { ...b, r: moveRect(b.r, ...nudge) } : b))), void read(sel));
    else if (e.key === 'Enter' || (e.key.length === 1 && e.key !== ' ' && !e.altKey && !(e.target as HTMLElement).closest('button'))) {
      // typing goes into the selected box's answer
      field(sel)?.focus();
      if (e.key === 'Enter') e.preventDefault();
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => keys.current(e);
    const paste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'));
      e.stopPropagation();
      if (f && !live.current.length && !edit) (e.preventDefault(), choose(f));
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('paste', paste, true);
    root.current?.focus();
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('paste', paste, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const decks = useMemo(() => data.decks.map((d) => ({ d, path: pathLabel(data, d.groupId) })).sort((a, b) => a.path.localeCompare(b.path) || a.d.title.localeCompare(b.d.title)), [data]);
  const newTitle = req.title?.trim() || 'Pictures';
  const deckTitle = deckId === NEW_SET ? newTitle : (data.decks.find((d) => d.id === deckId)?.title ?? newTitle);
  const n = boxes.length;
  const cardsWord = `${n} card${n === 1 ? '' : 's'}`;
  const fresh = edit ? boxes.filter((b) => !edit.group.some((c) => c.hide?.ask === b.id)).length : 0;
  const saveLabel = !edit ? `Add ${n ? cardsWord : 'cards'} to ${deckTitle}` : !n ? 'Delete these cards' : fresh ? `Save, ${fresh} new card${fresh === 1 ? '' : 's'}` : `Save ${cardsWord}`;

  const save = async () => {
    if (!pic || !size || (!n && !edit)) return;
    setBusy('save');
    try {
      let fileId = pic.fileId;
      if (!fileId) {
        fileId = uid('file');
        await uploadFile(fileId, pic.blob!);
      }
      const now = Date.now();
      const target = deckId === NEW_SET ? uid('d') : deckId;
      let added = 0;
      update((d) => {
        const decksNow = deckId === NEW_SET && !d.decks.some((k) => k.id === target)
          ? [...d.decks, { id: target, title: newTitle, folderId: null, color: DECK_COLORS[d.decks.length % DECK_COLORS.length], createdAt: now, updatedAt: now, sourceItemId: req.source?.itemId }]
          : d.decks.map((k) => (k.id === target ? { ...k, updatedAt: now } : k));
        // the cards as they are now: rated or edited on another device while the window was open, they keep that
        const group = d.cards.filter((c) => edit?.group.some((g) => g.id === c.id));
        const r = savePicture(d.cards, group, { fileId: fileId!, ratio: +(size.h / size.w).toFixed(4), boxes, only, deckId: target, source: edit ? edit.card.source : req.source }, () => uid('c'), now);
        added = r.added;
        return { ...d, decks: decksNow, cards: r.cards };
      });
      if (!edit) setUi('cards.hideSet', target);
      toast(edit ? 'Saved' : `Added ${added || n} card${(added || n) === 1 ? '' : 's'} to ${deckTitle}`, edit ? undefined : { label: 'Open', run: () => nav.openWorkshop({ panel: 'sets', deckId: target }) });
      onClose();
    } catch (e) {
      toast(`Couldn’t save: ${(e as Error).message}`);
      setBusy('');
    }
  };

  return createPortal(
    <div className="modal-back hp-back">
      <div ref={root} tabIndex={-1} className="modal hp-modal" role="dialog" aria-modal="true" aria-label="Hide parts of a picture" onKeyDown={(e) => e.stopPropagation()}>
        <header className="hp-head">
          <div>
            <h2>Hide parts of a picture</h2>
            <p>Draw a box over each label. Every box becomes one card.</p>
          </div>
          <button className="icon-btn hp-x" onClick={() => void close()} aria-label="Close" title="Close">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div
          ref={stage}
          className={`hp-stage ${pic ? '' : 'none'}`}
          onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
          onDrop={(e) => {
            const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('image/'));
            e.preventDefault();
            e.stopPropagation();
            if (f && !boxes.length && !edit) choose(f);
          }}
        >
          {pic ? (
            <div ref={canvas} className="hp-canvas" style={fit ?? { visibility: 'hidden' }} onPointerDown={down}>
              <img src={pic.url} alt="" draggable={false} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 600 })} />
              {boxes.map((b, i) => (
                <div key={b.id} data-box={b.id} className={`hp-box ${sel === b.id ? 'on' : ''}`} style={{ left: `${b.r[0] * 100}%`, top: `${b.r[1] * 100}%`, width: `${b.r[2] * 100}%`, height: `${b.r[3] * 100}%` }}>
                  <span>{i + 1}</span>
                  {sel === b.id && CORNERS.map((c) => <i key={c} data-corner={c} className={`hp-grip ${c}`} />)}
                </div>
              ))}
            </div>
          ) : loading ? (
            <p>Loading…</p>
          ) : (
            <div className="hp-choose">
              <button
                className="btn primary"
                onClick={() => void pickFiles('image/*').then((f) => f[0] && choose(f[0]))}
              >
                <Icon name="image" size={15} /> Choose a picture
              </button>
              <span>or paste one</span>
            </div>
          )}
        </div>
        <aside className="hp-side">
          <div className="hp-answers">
            <p className="hp-label">{fromText ? 'Answers, read from the picture' : 'Answers'}</p>
            {boxes.map((b, i) => (
              <div key={b.id} className={`hp-row ${sel === b.id ? 'on' : ''}`}>
                <b onClick={() => setSel(b.id)}>{i + 1}</b>
                <input
                  data-label={b.id}
                  value={b.label}
                  placeholder="Answer"
                  aria-label={`Answer ${i + 1}`}
                  enterKeyHint="next"
                  onFocus={() => setSel(b.id)}
                  onChange={(e) => {
                    typed.current.add(b.id);
                    const label = e.target.value;
                    change((all) => all.map((x) => (x.id === b.id ? { ...x, label } : x)));
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const next = boxes[i + 1];
                    if (next) field(next.id)?.focus();
                    else e.currentTarget.blur();
                  }}
                />
                <button className="icon-btn hp-del" onClick={() => void remove(b.id)} aria-label={`Delete box ${i + 1}`} title="Delete box">
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
            {claude && !demo && boxes.some((b) => !b.label.trim()) && (
              <button className="btn small hp-read" onClick={() => void readAll()} disabled={!!busy}>
                <Icon name="sparkle" size={13} /> {busy === 'read' ? 'Reading…' : 'Read the labels'}
              </button>
            )}
          </div>
          <div className="hp-modes" role="radiogroup" aria-label="What is hidden">
            {[
              { v: false, t: 'Hide all labels, ask one', s: 'Harder, the others don’t help you' },
              { v: true, t: 'Hide only the one asked', s: 'Easier, the others stay readable' },
            ].map((m) => (
              <button key={String(m.v)} role="radio" aria-checked={only === m.v} className={only === m.v ? 'on' : ''} onClick={() => ((dirty.current = true), setOnly(m.v))}>
                <i />
                <span>
                  {m.t}
                  <small>{m.s}</small>
                </span>
              </button>
            ))}
          </div>
          {!edit && (
            <label className="hp-set">
              Set
              <select value={deckId} onChange={(e) => setDeckId(e.target.value)}>
                {decks.map(({ d, path }) => (
                  <option key={d.id} value={d.id}>
                    {path ? `${path} › ${d.title}` : d.title}
                  </option>
                ))}
                <option value={NEW_SET}>New set “{newTitle}”</option>
              </select>
            </label>
          )}
          <button className="btn primary hp-save" onClick={() => void save()} disabled={!pic || !size || (!n && !edit) || !!busy}>
            {saveLabel}
          </button>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
