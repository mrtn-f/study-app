/*
 * "Summary or exercises": Claude writes a one-page summary or practice problems from notes / PDFs (lib/writer.ts,
 * lib/writerJobs.ts). `openWriter({ kind, itemIds })` opens the window from anywhere; <WriterHost/> (mounted in App) is
 * the window and the small notes for what is being written, waits for the Mac or failed.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { useNav } from '../nav';
import { api, type ClaudeStatus } from '../lib/api';
import { docsInFolder } from '../lib/quizzes';
import { KIND_NAME, madeFor, writable, type MadeKind } from '../lib/writer';
import { write, writeJobs, type WriteRequest } from '../lib/writerJobs';
import { dropWish, failWish } from '../lib/wishes';
import { NATIVE } from '../native/platform';
import { DEMO } from '../demo';
import { LibraryPicker } from '../pages/Practise';
import { chooseDialog, confirmDialog } from './Confirm';
import { toast } from './Toast';
import { Icon } from './Icon';
import '../styles/writer.css';

export interface WriterOpen {
  kind?: MadeKind;
  itemIds?: string[];
}

let show: ((o: WriterOpen) => void) | null = null;
export const openWriter = (o: WriterOpen = {}) => show?.(o);

export function WriterHost() {
  const [open, setOpen] = useState<(WriterOpen & { n: number }) | null>(null);
  useEffect(() => {
    let n = 0;
    show = (o) => setOpen({ ...o, n: ++n });
    return () => {
      show = null;
    };
  }, []);
  const { data, update } = useStore();
  const nav = useNav();
  const go = (req: WriteRequest) =>
    void write(data, update, req, (id) => toast(id ? `“${KIND_NAME[req.kind]}” is ready` : `Your Mac writes it as soon as MyStudy is open there`, id ? { label: 'Open', run: () => nav.openItem(id) } : undefined));
  return (
    <>
      {open && <WriterDialog key={open.n} start={open} onGo={go} onClose={() => setOpen(null)} />}
      <Jobs onRetry={go} />
    </>
  );
}

function WriterDialog({ start, onGo, onClose }: { start: WriterOpen; onGo: (r: WriteRequest) => void; onClose: () => void }) {
  const { data } = useStore();
  const [kind, setKind] = useState<MadeKind>(start.kind ?? 'summary');
  const [items, setItems] = useState(() => new Set((start.itemIds ?? []).filter((id) => writable(data.items.find((i) => i.id === id)))));
  const [folders, setFolders] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [count, setCount] = useState(5);
  const [language, setLanguage] = useState('');
  const [extra, setExtra] = useState('');
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const chosen = useMemo(() => {
    const ids = new Set(items);
    for (const f of folders) for (const i of docsInFolder(data, f)) if (!i.made && writable(i)) ids.add(i.id);
    return [...ids].filter((id) => data.items.some((i) => i.id === id));
  }, [items, folders, data]);
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status')
      .then(setStatus)
      .catch(() => setStatus({ available: false, hasKey: false, reason: 'Could not reach the MyStudy server.' }));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !picking && !document.querySelector('.confirm-back') && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose, picking]);
  const toggle = (set: typeof setItems) => (id: string) =>
    set((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const create = async () => {
    const old = madeFor(data, kind, chosen);
    let replace: string | undefined;
    if (old) {
      const what = await chooseDialog({ title: `“${old.title}” exists already`, body: 'Replace writes over it; the old text goes to the Bin.', ok: 'Replace', alt: 'Keep both' });
      if (!what) return;
      if (what === 'ok') replace = old.id;
    }
    onGo({ kind, itemIds: chosen, count, language, extra, replace });
    onClose();
  };
  const can = chosen.length > 0 && (DEMO || !!status?.available || !!status?.queue);

  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal cq-modal wr-modal" role="dialog" aria-label="Summary or exercises">
        <div className="seg wr-kind" role="group" aria-label="What to write">
          {(['summary', 'exercises'] as MadeKind[]).map((k) => (
            <button key={k} className={`tb-seg ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {KIND_NAME[k]}
            </button>
          ))}
        </div>
        <div className="cq-chips">
          {[...folders].map((id) => {
            const f = data.folders.find((x) => x.id === id);
            return (
              f && (
                <span key={id} className="cq-chip">
                  <Icon name="folder" size={13} /> {f.name}
                  <button aria-label={`Remove ${f.name}`} onClick={() => toggle(setFolders)(id)}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              )
            );
          })}
          {[...items].map((id) => {
            const i = data.items.find((x) => x.id === id);
            return (
              i && (
                <span key={id} className="cq-chip">
                  <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={13} /> {i.title}
                  <button aria-label={`Remove ${i.title}`} onClick={() => toggle(setItems)(id)}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              )
            );
          })}
          <button className="btn small" onClick={() => setPicking(true)}>
            <Icon name="plus" size={13} /> Documents
          </button>
        </div>
        {kind === 'exercises' && (
          <div className="cq-count-row">
            <label>
              Problems
              <span className="seg">
                {[3, 5, 8, 12].map((n) => (
                  <button key={n} className={count === n ? 'on' : ''} onClick={() => setCount(n)}>
                    {n}
                  </button>
                ))}
              </span>
            </label>
          </div>
        )}
        <div className="cq-opts">
          <label>
            Language
            <input value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="Same as the documents" list="wr-langs" />
            <datalist id="wr-langs">
              {['English', 'German', 'Spanish', 'French', 'Italian'].map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </label>
          <label>
            Wish
            <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. only chapter 3" />
          </label>
        </div>
        {!DEMO && status && !status.available && <p className={status.queue ? 'muted small' : 'cq-warn'}>{status.reason}</p>}
        <div className="modal-acts">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!can} onClick={() => void create()}>
            <Icon name="sparkle" size={14} /> Write with Claude
          </button>
        </div>
      </div>
      {picking && <LibraryPicker start={data.items.find((i) => i.id === chosen[0])?.folderId ?? null} items={items} folders={folders} onItem={toggle(setItems)} onFolder={toggle(setFolders)} onClose={() => setPicking(false)} />}
    </div>,
    document.body,
  );
}

/** what is being written, waits for the Mac or failed */
function Jobs({ onRetry }: { onRetry: (r: WriteRequest) => void }) {
  const { data, update } = useStore();
  const jobs = useSyncExternalStore(writeJobs.subscribe, writeJobs.list);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const waiting = (data.wishes ?? []).filter((w) => w.write && !w.project && !hidden.has(w.id));
  if (!jobs.length && !waiting.length) return null;
  const remove = async (id: string, title: string) => {
    if (await confirmDialog({ title: `Remove “${title}”?`, body: 'It is not written then.', ok: 'Remove', danger: true })) update((d) => dropWish(d, id));
  };
  const card = (key: string, title: string, note: string, error: boolean, buttons: React.ReactNode) => (
    <div key={key} className={`wr-job ${error ? 'bad' : ''}`}>
      {!error && <Icon name="sparkle" size={15} className={note === 'Writing' ? 'wr-spin' : ''} />}
      <span>
        <b>{title}</b>
        <small>{note}</small>
      </span>
      {buttons}
    </div>
  );
  const x = (label: string, run: () => void) => (
    <button className="icon-btn" aria-label={label} title={label} onClick={run}>
      <Icon name="x" size={14} />
    </button>
  );
  return createPortal(
    <div className="wr-jobs" role="status">
      {jobs.map((j) =>
        card(
          j.id,
          j.title,
          j.error ?? 'Writing',
          !!j.error,
          j.error && (
            <>
              <button className="btn small" onClick={() => (writeJobs.dismiss(j.id), onRetry(j.req))}>
                Try again
              </button>
              {x('Close', () => writeJobs.dismiss(j.id))}
            </>
          ),
        ),
      )}
      {waiting.map((w) =>
        card(
          w.id,
          w.write!.title,
          w.error ?? (NATIVE ? 'Waits for your Mac' : 'Asked on another device'),
          !!w.error,
          <>
            {w.error && (
              <>
                <button className="btn small" onClick={() => update((d) => failWish(d, w.id, undefined))}>
                  Try again
                </button>
                <button className="icon-btn" aria-label="Remove" title="Remove" onClick={() => void remove(w.id, w.write!.title)}>
                  <Icon name="trash" size={14} />
                </button>
              </>
            )}
            {!w.error && x('Hide', () => setHidden((s) => new Set(s).add(w.id)))}
          </>,
        ),
      )}
    </div>,
    document.body,
  );
}
