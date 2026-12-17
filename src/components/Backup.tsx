/*
 * Local backups: once a month the app asks for one (a card at the bottom right: Back up now · Later · Skip this
 * month). The dialog backs up to the default folder, a connected drive or any folder you type (server/backup.ts).
 * State in settings.ui: backup.last (time of the last backup), backup.since (first start, so a new user isn't asked
 * on day one), backup.snooze (asked again after this time), backup.skipped (YYYY-MM), backup.dir, backup.remind ('0' = off).
 */
import { useEffect, useState } from 'react';
import { useStore, useUi } from '../store';
import { api } from '../lib/api';
import { DAY } from '../lib/ids';
import { Icon } from './Icon';

const EVERY = 30 * DAY;
export const openBackupDialog = () => window.dispatchEvent(new Event('mystudy:backup'));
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
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!ui['backup.since']) setUi('backup.since', String(Date.now()));
    const open = () => setDialog(true);
    window.addEventListener('mystudy:backup', open);
    return () => window.removeEventListener('mystudy:backup', open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { demo } = useStore();
  const due = !demo && backupDue(ui); // no nudge while demo mode shows sample data
  return (
    <>
      {due && !dialog && (
        <div className="backup-nudge" role="dialog" aria-label="Monthly backup">
          <span className="bn-ico">
            <Icon name="download" size={18} />
          </span>
          <div>
            <b>Time for your monthly backup</b>
            <p>Copy your pages, PDFs and cards to a folder or an external drive.</p>
            <div className="bn-acts">
              <button className="btn primary small" onClick={() => setDialog(true)}>
                Back up now
              </button>
              {later ? (
                <>
                  <button className="btn ghost small" onClick={() => setUi('backup.snooze', String(Date.now() + DAY))}>
                    Tomorrow
                  </button>
                  <button className="btn ghost small" onClick={() => setUi('backup.snooze', String(Date.now() + 7 * DAY))}>
                    In a week
                  </button>
                </>
              ) : (
                <button className="btn ghost small" onClick={() => setLater(true)}>
                  Remind me later
                </button>
              )}
              <button className="btn ghost small" onClick={() => setUi('backup.skipped', month())}>
                Skip this month
              </button>
            </div>
          </div>
        </div>
      )}
      {dialog && <BackupDialog onClose={() => setDialog(false)} />}
    </>
  );
}

function BackupDialog({ onClose }: { onClose: () => void }) {
  const { ui, setUi } = useUi();
  const [info, setInfo] = useState<{ defaultDir: string; volumes: { name: string; path: string }[] } | null>(null);
  const [choice, setChoice] = useState(ui['backup.dir'] || '');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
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
              <button role="radio" aria-checked={!!isCustom} className={`bk-opt ${isCustom ? 'on' : ''}`} onClick={() => setChoice('custom')}>
                <Icon name="edit" size={18} />
                <span>
                  <b>Another folder</b>
                  <span>Type a path, e.g. /Volumes/Backup/Uni</span>
                </span>
              </button>
              {isCustom && <input autoFocus className="bk-path" value={custom || (choice !== 'custom' ? choice : '')} onChange={(e) => setCustom(e.target.value)} placeholder="/Volumes/MyDrive/MyStudy Backups" />}
              {info && !info.volumes.length && <p className="muted small">Connect an external drive and it shows up here.</p>}
            </div>
            {err && <p className="err">{err}</p>}
            <div className="modal-acts">
              <button className="btn ghost" onClick={onClose}>
                Cancel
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
