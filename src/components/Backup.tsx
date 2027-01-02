/*
 * Local backups: once a month Home shows one line about it (BackupLine: Back up now · In a week · Skip this month), never a window
 * over the page. The dialog backs up to the default folder, a connected drive or any folder you type (server/backup.ts).
 * State in settings.ui: backup.last (time of the last backup), backup.since (first start, so a new user isn't asked
 * on day one), backup.snooze (asked again after this time), backup.skipped (YYYY-MM), backup.dir, backup.remind ('0' = off).
 * Restore (Settings → Backups → Restore…, ⌘K "Restore from a backup"): RestoreDialog lists the backups the server
 * finds (default folder, drives, the last place used, a typed folder) and restores one after asking; the current data
 * is saved as "MyStudy Before restore …" first.
 */
import { useEffect, useState } from 'react';
import { useStore, useUi } from '../store';
import { api } from '../lib/api';
import { DAY } from '../lib/ids';
import { Icon } from './Icon';
import { confirmDialog } from './Confirm';
import { NATIVE } from '../native/platform';

const EVERY = 30 * DAY;
export const openBackupDialog = () => window.dispatchEvent(new Event('mystudy:backup'));
export const openRestoreDialog = () => window.dispatchEvent(new Event('mystudy:restore'));
const month = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);

export function backupDue(ui: Record<string, string>, now = Date.now()) {
  if (ui['backup.remind'] === '0') return false;
  const last = Number(ui['backup.last'] || ui['backup.since'] || now);
  if (now - last < EVERY) return false;
  if (Number(ui['backup.snooze'] || 0) > now) return false;
  return ui['backup.skipped'] !== month(now);
}

export function BackupHost() {
  const { ui, setUi } = useUi();
  const [dialog, setDialog] = useState(false);
  const [restore, setRestore] = useState(false);
  useEffect(() => {
    if (!ui['backup.since']) setUi('backup.since', String(Date.now()));
    const open = () => setDialog(true);
    const openRestore = () => setRestore(true);
    window.addEventListener('mystudy:backup', open);
    window.addEventListener('mystudy:restore', openRestore);
    return () => {
      window.removeEventListener('mystudy:backup', open);
      window.removeEventListener('mystudy:restore', openRestore);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      {dialog && <BackupDialog onClose={() => setDialog(false)} />}
      {restore && <RestoreDialog onClose={() => setRestore(false)} />}
    </>
  );
}

/** the monthly reminder: a line on Home (pages/Home.tsx) */
export function BackupLine() {
  const { ui, setUi } = useUi();
  const { demo } = useStore();
  if (demo || !backupDue(ui)) return null; // no reminder while demo mode shows sample data
  return (
    <div className="backup-line" role="status">
      <Icon name="download" size={16} />
      <span>Time for your monthly backup</span>
      <button className="link" onClick={openBackupDialog}>
        Back up now
      </button>
      <button className="link quiet" onClick={() => setUi('backup.snooze', String(Date.now() + 7 * DAY))}>
        In a week
      </button>
      <button className="link quiet" onClick={() => setUi('backup.skipped', month())}>
        Skip this month
      </button>
    </div>
  );
}

function BackupDialog({ onClose }: { onClose: () => void }) {
  const { ui, setUi } = useUi();
  const [info, setInfo] = useState<{ defaultDir: string; volumes: { name: string; path: string }[] } | null>(null);
  const [choice, setChoice] = useState(ui['backup.dir'] || '');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // while it runs: ask how far it is (without an answer, e.g. on the iPad, the bar just moves)
  useEffect(() => {
    if (!busy) return setProgress(null);
    const t = window.setInterval(() => {
      api<{ done: number; total: number }>('/api/backup/progress')
        .then((p) => p.total > 0 && setProgress(p))
        .catch(() => undefined);
    }, 200);
    return () => window.clearInterval(t);
  }, [busy]);
  const percent = progress ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const [err, setErr] = useState('');
  useEffect(() => {
    api<NonNullable<typeof info>>('/api/backup')
      .then(setInfo)
      .catch(() => setErr('The local server is not running, so there is nothing to back up from here.'));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const options = info
    ? [
        { id: '', label: 'Default folder', path: info.defaultDir, icon: 'folder' },
        ...info.volumes.map((v) => ({ id: `${v.path}/MyStudy Backups`, label: v.name, path: `${v.path}/MyStudy Backups`, icon: 'download' })),
      ]
    : [];
  const isCustom = choice === 'custom' || (choice && !options.some((o) => o.id === choice));
  const dir = isCustom ? custom || (choice !== 'custom' ? choice : '') : choice;
  /** the system's folder window; without one (not a Mac) the path field stays */
  const browse = async () => {
    setErr('');
    try {
      const { path } = await api<{ path: string }>('/api/backup/pick', { method: 'POST' });
      if (path) setCustom(path);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ path: string; at: number }>('/api/backup', { method: 'POST', json: { dir } });
      setUi('backup.last', String(r.at));
      setUi('backup.dir', dir);
      setDone(r.path);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal backup-modal" role="dialog" aria-label="Back up">
        <h2>Back up MyStudy</h2>
        {done ? (
          <>
            <p className="muted">Everything was copied to</p>
            <pre className="code">{done}</pre>
            <div className="modal-acts">
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Copies your pages, PDFs, flashcards and settings into a new dated folder. Older backups stay where they are.
              {ui['backup.last'] && ` Last backup: ${new Date(Number(ui['backup.last'])).toLocaleDateString()}.`}
            </p>
            <div className="bk-opts" role="radiogroup">
              {options.map((o) => (
                <button key={o.id || 'default'} role="radio" aria-checked={choice === o.id} className={`bk-opt ${choice === o.id ? 'on' : ''}`} onClick={() => setChoice(o.id)}>
                  <Icon name={o.icon} size={18} />
                  <span>
                    <b>{o.label}</b>
                    <span>{o.path}</span>
                  </span>
                </button>
              ))}
              <button role="radio" aria-checked={!!isCustom} className={`bk-opt ${isCustom ? 'on' : ''}`} onClick={() => (setChoice('custom'), void browse())}>
                <Icon name="edit" size={18} />
                <span>
                  <b>Another folder</b>
                  <span>Choose it, or type a path</span>
                </span>
              </button>
              {isCustom && <input autoFocus className="bk-path" value={custom || (choice !== 'custom' ? choice : '')} onChange={(e) => setCustom(e.target.value)} placeholder="/Volumes/MyDrive/MyStudy Backups" />}
              {info && !info.volumes.length && <p className="muted small">Connect an external drive and it shows up here.</p>}
            </div>
            {err && <p className="err">{err}</p>}
            {busy && (
              <div className={`imp-progress bk-progress ${percent === null ? 'unknown' : ''}`} role="progressbar" aria-label="Backing up" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
                <span style={percent === null ? undefined : { width: `${percent}%` }} />
              </div>
            )}
            {busy && percent !== null && <p className="muted small">{percent} % copied</p>}
            <div className="modal-acts">
              <button className="btn ghost" onClick={onClose}>
                {busy ? 'Hide' : 'Cancel'}
              </button>
              <button className="btn primary" disabled={busy || !info || (!!isCustom && !dir)} onClick={() => void run()}>
                {busy ? 'Backing up…' : 'Back up now'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface BackupEntry {
  path: string;
  name: string;
  at: number;
  where: string;
  pages: number;
  sets: number;
  cards: number;
  files: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useEsc(onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
}

function RestoreDialog({ onClose }: { onClose: () => void }) {
  const { ui } = useUi();
  const { demo, reload } = useStore();
  const [list, setList] = useState<BackupEntry[] | null>(null);
  const [folder, setFolder] = useState('');
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ safety: string } | null>(null);
  const [err, setErr] = useState('');
  useEsc(onClose);
  const look = async (extra = folder) => {
    setErr('');
    const dirs = [ui['backup.dir'], extra].filter((x): x is string => !!x?.trim());
    const q = dirs.map((d) => `dir=${encodeURIComponent(d)}`).join('&');
    try {
      const r = await api<{ backups: BackupEntry[] }>(`/api/backup/list${q ? `?${q}` : ''}`);
      setList(r.backups);
      if (!r.backups.some((b) => b.path === pick)) setPick(r.backups[0]?.path ?? '');
    } catch {
      setList([]);
      setErr('The local server is not running, so backups can’t be read from here.');
    }
  };
  useEffect(() => {
    void look('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const chosen = list?.find((b) => b.path === pick);
  const browse = async () => {
    setErr('');
    try {
      const { path } = await api<{ path: string }>('/api/backup/pick', { method: 'POST' });
      if (!path) return;
      setFolder(path);
      await look(path);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const run = async () => {
    if (!chosen) return;
    const ok = await confirmDialog({
      title: `Restore the backup from ${new Date(chosen.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}?`,
      body: 'Your pages, flashcards and settings go back to how they were then. Your current data is saved as a backup first, so you can go back. With sync on, your other devices follow.',
      ok: 'Restore',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ safety: string }>('/api/backup/restore', { method: 'POST', json: { path: chosen.path } });
      await reload();
      setDone(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal backup-modal" role="dialog" aria-label="Restore from a backup">
        <h2>Restore from a backup</h2>
        {done ? (
          <>
            <p className="muted">The backup is back in place.{done.safety ? ' What you had before was saved to' : ''}</p>
            {done.safety && <pre className="code">{done.safety}</pre>}
            <div className="modal-acts">
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : demo ? (
          <>
            <p className="muted">Demo mode is on. Leave it first, so the backup replaces your own data and not the sample.</p>
            <div className="modal-acts">
              <button className="btn primary" onClick={onClose}>
                OK
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">Pick a backup or an automatic copy. It replaces everything in MyStudy; your current data is saved as a backup first.</p>
            <div className="bk-opts" role="radiogroup">
              {list === null && <p className="muted small">Looking for backups…</p>}
              {list?.length === 0 && !err && <p className="muted small">{NATIVE ? 'No automatic copies yet. The first one is made with your next change.' : 'No backups found in the default folder or on connected drives. Type the folder they are in below.'}</p>}
              {list?.map((b) => (
                <button key={b.path} role="radio" aria-checked={pick === b.path} className={`bk-opt ${pick === b.path ? 'on' : ''}`} onClick={() => setPick(b.path)}>
                  <Icon name="folder" size={18} />
                  <span>
                    <b>{new Date(b.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</b>
                    <span>
                      {b.where} · {plural(b.pages, 'page')}, {plural(b.sets, 'set')}, {plural(b.cards, 'card')}, {plural(b.files, 'file')}
                    </span>
                  </span>
                </button>
              ))}
              {!NATIVE && <form
                className="bk-look"
                onSubmit={(e) => {
                  e.preventDefault();
                  void look();
                }}
              >
                <input className="bk-path" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Another folder, e.g. /Volumes/Backup/Uni" />
                <button type="button" className="btn small" onClick={() => void browse()}>
                  Choose…
                </button>
                <button className="btn small" disabled={!folder.trim()}>
                  Look there
                </button>
              </form>}
            </div>
            {err && <p className="err">{err}</p>}
            <div className="modal-acts">
              <button className="btn ghost" onClick={onClose}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy || !chosen} onClick={() => void run()}>
                {busy ? 'Restoring…' : 'Restore…'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
