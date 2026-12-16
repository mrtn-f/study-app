/*
 * Settings: the design (A Dusk · B Glass · C Launcher), flashcards per day, the MyCalendar habit that gets ticked after
 * reviews, the way to Claude (Claude Code login or an API key, kept on this Mac only) and the Claude connector setup.
 */
import { useEffect, useState } from 'react';
import type { Design } from '../types';
import { useStore } from '../store';
import { api, type ClaudeStatus } from '../lib/api';
import { useCalendarToday } from '../lib/useCalendar';
import { useNav } from '../nav';
import { useUi } from '../store';
import { saveSync, syncNow, syncStatus, type SyncStatus } from '../lib/syncClient';
import { openBackupDialog } from '../components/Backup';
import { timeAgo } from '../lib/actions';
import { BIN_DAYS } from '../lib/bin';

const DESIGNS: { id: Design; name: string; letter: string; desc: string }[] = [
  { id: 'dusk', letter: 'A', name: 'Dusk', desc: 'MyCalendar’s Dusk look: violet glass, a warm glow at the horizon, a rail on the left.' },
  { id: 'glass', letter: 'B', name: 'Glass', desc: 'Dark glass with a sidebar of folders. The Library uses the slide-3 file navigator.' },
  { id: 'launcher', letter: 'C', name: 'Launcher', desc: 'Light and quiet: one question, a search field and a drifting colour blob.' },
];

export function SettingsPage() {
  const { data, update, offline } = useStore();
  const cal = useCalendarToday();
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [key, setKey] = useState('');
  const [info, setInfo] = useState<{ dataDir: string; mcp: string; node: string; mcpBuilt: boolean } | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    api<ClaudeStatus>('/api/claude/status').then(setStatus).catch(() => setStatus(null));
    api<typeof info>('/api/info').then(setInfo).catch(() => setInfo(null));
  }, []);
  const set = (patch: Partial<typeof data.settings>) => update((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  const saveKey = async (k: string) => {
    try {
      setStatus(await api<ClaudeStatus>('/api/claude/key', { method: 'POST', json: { key: k } }));
      setKey('');
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const desktopJson = info
    ? JSON.stringify({ mcpServers: { 'my-study': { command: info.node, args: [info.mcp] } } }, null, 2)
    : '';
  const codeCmd = info ? `claude mcp add --scope user my-study -- "${info.node}" "${info.mcp}"` : '';
  const copy = (t: string, what: string) => {
    void navigator.clipboard?.writeText(t);
    setCopied(what);
    window.setTimeout(() => setCopied(''), 1500);
  };

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <p className="eyebrow">MYSTUDY</p>
          <h1>Settings</h1>
        </div>
      </header>
      <div className="page-body settings-body">
        <section className="set-group">
          <h2>Design</h2>
          <p className="muted">Switch any time — your files, cards and layout stay the same.</p>
          <div className="design-picker">
            {DESIGNS.map((d) => (
              <button key={d.id} className={`design-opt ${data.settings.design === d.id ? 'on' : ''}`} onClick={() => set({ design: d.id })}>
                <span className={`design-mini mini-${d.id}`}>
                  <i />
                  <i />
                  <i />
                </span>
                <b>
                  {d.letter} · {d.name}
                </b>
                <span className="muted">{d.desc}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="set-group">
          <h2>Flashcards</h2>
          <div className="set-row">
            <div>
              <b>New cards per day</b>
              <p className="muted">How many never-seen cards join your reviews each day, over all sets.</p>
            </div>
            <input type="number" min={0} max={500} value={data.settings.newPerDay} onChange={(e) => set({ newPerDay: Math.max(0, Number(e.target.value) || 0) })} />
          </div>
        </section>

        <section className="set-group">
          <h2>MyCalendar</h2>
          <p className="muted">
            {cal === null
              ? 'Looking for MyCalendar…'
              : cal.connected
                ? 'Connected: today’s appointments show on the start page.'
                : 'MyCalendar’s data file was not found on this Mac (set MYCALENDAR_DATA_FILE if it lives elsewhere).'}
          </p>
          <div className="set-row">
            <div>
              <b>Tick a habit when today’s reviews are done</b>
              <p className="muted">After your last due card, MyStudy marks this habit as done for today in MyCalendar.</p>
            </div>
            <select value={data.settings.reviewHabitId ?? ''} onChange={(e) => set({ reviewHabitId: e.target.value })} disabled={!cal?.connected}>
              <option value="">— none —</option>
              {cal?.habits.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.emoji ? `${h.emoji} ` : ''}
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="set-group">
          <h2>Claude (Deck Tailor)</h2>
          <p className={`claude-status ${status?.available ? 'ok' : 'off'}`}>
            {status === null
              ? 'The local server is not running.'
              : status.available
                ? status.via === 'cli'
                  ? 'Ready — uses your Claude Code login on this Mac. Runs count towards your Claude plan.'
                  : 'Ready — uses your Anthropic API key (billed to your API account).'
                : `Not available: ${status.reason}`}
          </p>
          <div className="set-row">
            <div>
              <b>Anthropic API key</b>
              <p className="muted">
                Only needed without Claude Code. Stored in MyStudy’s folder on this Mac (never in the browser or the repository). Uses Claude Opus 5.5 with automatic fallback to another model if a request is declined.
              </p>
            </div>
            <div className="key-field">
              <input type="password" placeholder={status?.hasKey ? 'A key is saved' : 'sk-ant-…'} value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="btn" disabled={!key.trim()} onClick={() => void saveKey(key)}>
                Save
              </button>
              {status?.hasKey && (
                <button className="btn ghost" onClick={() => void saveKey('')}>
                  Remove
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="set-group">
          <h2>Claude connector</h2>
          <p className="muted">
            Lets Claude create a card set and import it straight into MyStudy — optionally with the lecture note the cards link to. Then say e.g. “Make flashcards from this lecture
            and import them into MyStudy”.
          </p>
          {info ? (
            <>
              {!info.mcpBuilt && <p className="err">Run “npm run build:mcp” in the MyStudy folder first.</p>}
              <div className="set-row col">
                <b>Claude desktop app</b>
                <p className="muted">Settings → Developer → Edit Config, add this under “mcpServers” and restart Claude.</p>
                <pre className="code">{desktopJson}</pre>
                <button className="btn small" onClick={() => copy(desktopJson, 'desktop')}>
                  {copied === 'desktop' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="set-row col">
                <b>Claude Code</b>
                <pre className="code">{codeCmd}</pre>
                <button className="btn small" onClick={() => copy(codeCmd, 'code')}>
                  {copied === 'code' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </>
          ) : (
            <p className="muted">Start MyStudy with “npm run dev” to see the setup.</p>
          )}
        </section>

        <SyncSettings />

        <BackupSettings />

        <section className="set-group">
          <h2>Data</h2>
          <p className="muted">
            {offline ? 'Offline: saved in this browser only.' : info ? `Saved in ${info.dataDir}` : 'Saved on this Mac.'}
          </p>
        </section>
      </div>
    </div>
  );
}

/** Settings → Sync: Azure cloud sync (server/sync.ts). Off until switched on here; the token never reaches the page. */
function SyncSettings() {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const { setUi } = useUi();
  useEffect(() => {
    const load = () =>
      syncStatus()
        .then((x) => {
          setSt(x);
          setUrl((u) => u || x.url);
        })
        .catch(() => setSt(null));
    void load();
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, []);
  const save = async (patch: Parameters<typeof saveSync>[0]) => {
    setErr('');
    try {
      const x = await saveSync(patch);
      setSt(x);
      setUi('sync.enabled', x.enabled ? '1' : '0');
      if (patch.token) setToken('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <section className="set-group">
      <h2>Sync</h2>
      <p className="muted">
        Keeps MyStudy the same on all your devices through your own Azure storage. Changes show up on the other devices within a few seconds. Set up the backend once with{' '}
        <code>npm run azure:deploy</code> (fills in the address and key below).
      </p>
      <div className="set-row">
        <div>
          <b>Sync with the cloud</b>
          <p className="muted">
            {!st
              ? 'The local server is not running.'
              : !st.configured
                ? 'Add the backend address and access key first.'
                : st.enabled
                  ? st.lastError
                    ? `Can’t reach the cloud: ${st.lastError}`
                    : st.lastSync
                      ? `On · last synced ${timeAgo(st.lastSync)} with ${st.host}`
                      : `On · connecting to ${st.host}…`
                  : 'Off'}
          </p>
        </div>
        <button
          role="switch"
          aria-checked={!!st?.enabled}
          className={`switch ${st?.enabled ? 'on' : ''}`}
          disabled={!st?.configured}
          onClick={() => void save({ enabled: !st?.enabled })}
          aria-label="Sync with the cloud"
        />
      </div>
      <div className="set-row">
        <div>
          <b>Backend address</b>
          <p className="muted">Your Azure Function, e.g. https://mystudy-sync-1a2b3c.azurewebsites.net</p>
        </div>
        <div className="key-field">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…azurewebsites.net" disabled={!st} />
          <button className="btn" disabled={!st || !url.trim() || url.trim() === st?.url} onClick={() => void save({ url })}>
            Save
          </button>
        </div>
      </div>
      <div className="set-row">
        <div>
          <b>Access key</b>
          <p className="muted">Kept in MyStudy’s folder on this Mac only.</p>
        </div>
        <div className="key-field">
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={st?.hasToken ? 'A key is saved' : 'Paste the key'} disabled={!st} />
          <button className="btn" disabled={!token.trim()} onClick={() => void save({ token: token.trim() })}>
            Save
          </button>
        </div>
      </div>
      {st?.enabled && (
        <button className="btn small" onClick={() => void syncNow().then(setSt)}>
          Sync now
        </button>
      )}
      {err && <p className="err">{err}</p>}
    </section>
  );
}

/** Settings → Backups and Bin */
function BackupSettings() {
  const { ui, setUi } = useUi();
  const nav = useNav();
  const { data } = useStore();
  const last = Number(ui['backup.last'] || 0);
  return (
    <section className="set-group">
      <h2>Backups and Bin</h2>
      <div className="set-row">
        <div>
          <b>Monthly backup reminder</b>
          <p className="muted">
            Once a month MyStudy offers to copy everything to a folder or an external drive. {last ? `Last backup ${timeAgo(last)}.` : 'No backup yet.'}
          </p>
        </div>
        <button
          role="switch"
          aria-checked={ui['backup.remind'] !== '0'}
          className={`switch ${ui['backup.remind'] !== '0' ? 'on' : ''}`}
          onClick={() => setUi('backup.remind', ui['backup.remind'] === '0' ? '1' : '0')}
          aria-label="Monthly backup reminder"
        />
      </div>
      <div className="set-row">
        <div>
          <b>Back up now</b>
          <p className="muted">{ui['backup.dir'] ? `Last place: ${ui['backup.dir']}` : 'Default: Documents → MyStudy Backups.'}</p>
        </div>
        <button className="btn" onClick={openBackupDialog}>
          Back up…
        </button>
      </div>
      <div className="set-row">
        <div>
          <b>Bin</b>
          <p className="muted">
            Deleted things are kept {BIN_DAYS} days. {data.bin.length ? `${data.bin.length} in the Bin now.` : 'The Bin is empty.'}
          </p>
        </div>
        <button className="btn" onClick={() => nav.go('bin')}>
          Open the Bin
        </button>
      </div>
    </section>
  );
}
