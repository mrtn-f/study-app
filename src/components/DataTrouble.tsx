/*
 * Shown instead of the app when the data file can't be read (damaged) or is gone although automatic copies exist
 * (server/store.ts, src/native/sync.ts). Nothing is written until a copy is chosen here. The damaged file itself is kept.
 */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Icon } from './Icon';

interface Copy {
  path: string;
  at: number;
  where: string;
  pages: number;
  sets: number;
  cards: number;
}
const n = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 's'}`;

export function DataTrouble({ kind, onDone }: { kind: 'damaged' | 'missing'; onDone: () => void }) {
  const [list, setList] = useState<Copy[] | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ backups: Copy[] }>('/api/backup/list')
      .then((r) => {
        setList(r.backups);
        // the newest one that holds something, rather than what a restore had just replaced
        const full = r.backups.filter((b) => b.pages + b.sets + b.cards > 0);
        setPick((full.find((b) => !/before(-| | the last )restore/i.test(b.path + b.where)) ?? full[0] ?? r.backups[0])?.path ?? '');
      })
      .catch((e: Error) => {
        setList([]);
        setErr(e.message);
      });
  }, []);
  const run = async (path: string, json?: unknown) => {
    setBusy(true);
    setErr('');
    try {
      await api(path, { method: 'POST', json: json ?? {} });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-back">
      <div className="modal backup-modal" role="alertdialog" aria-label="Your data can’t be read">
        <h2>{kind === 'damaged' ? 'Your data file is damaged' : 'Your data file is missing'}</h2>
        <p className="muted">
          {kind === 'damaged' ? 'MyStudy can’t read it and has changed nothing. The damaged file is kept.' : 'It was moved or deleted outside MyStudy. Nothing else was changed.'} Choose a copy to go on with. If sync is
          on, newer changes from the cloud are added to it.
        </p>
        <div className="bk-opts" role="radiogroup" aria-label="Copies">
          {list === null && <p className="muted small">Looking for copies…</p>}
          {list?.length === 0 && <p className="muted small">No copies were found on this device.</p>}
          {list?.map((b) => (
            <button key={b.path} role="radio" aria-checked={pick === b.path} className={`bk-opt ${pick === b.path ? 'on' : ''}`} onClick={() => setPick(b.path)}>
              <Icon name="folder" size={18} />
              <span>
                <b>{new Date(b.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</b>
                <span>
                  {b.where} · {n(b.pages, 'page')}, {n(b.sets, 'set')}, {n(b.cards, 'card')}
                </span>
              </span>
            </button>
          ))}
        </div>
        {err && <p className="err">{err}</p>}
        <div className="modal-acts">
          <button className="btn ghost" disabled={busy} onClick={() => (sure ? void run('/api/backup/start-empty') : setSure(true))}>
            {sure ? 'Really start with an empty library' : 'Start empty…'}
          </button>
          <button className="btn ghost" disabled={busy} onClick={onDone}>
            Try again
          </button>
          <button className="btn primary" disabled={busy || !pick} onClick={() => void run('/api/backup/restore', { path: pick })}>
            {busy ? 'Restoring…' : 'Restore this copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
