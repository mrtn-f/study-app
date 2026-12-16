/*
 * Settings: the design (A Dusk · B Glass · C Launcher), flashcards per day, the MyCalendar habit that gets ticked after
 * reviews, the way to Claude (Claude Code login or an API key, kept on this Mac only) and the Claude connector setup.
 */
import { useEffect, useState } from 'react';
import type { Design } from '../types';
import { useStore } from '../store';
import { api, type ClaudeStatus } from '../lib/api';
import { useCalendarToday } from '../lib/useCalendar';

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
