/*
 * What the Notes start page shows (lib/homePrefs.ts): the rows behind the wheel at its top right, also in
 * Settings → Notes. Per device.
 */
import { useUi } from '../../store';
import { COLL_OPEN, collOpen } from '../../lib/collectionFan';
import { NOTES_LATEST_ROWS, NOTES_PIN_ROWS, NOTES_QUICK_OPEN, NOTES_SHOW, NOTES_TEMP, notesPrefs } from '../../lib/homePrefs';

/** `inSettings`: how collections open has its own setting there, with the sliders */
export function NotesPrefsRows({ inSettings, onMore }: { inSettings?: boolean; onMore?: () => void }) {
  const { ui, setUi } = useUi();
  const p = notesPrefs(ui);
  const pick = (label: string, key: string, now: string, opts: [string, string][]) => (
    <div className="np-row">
      <span>{label}</span>
      <div className="seg-pick" role="radiogroup" aria-label={label}>
        {opts.map(([v, text]) => (
          <button key={v} role="radio" aria-checked={now === v} className={now === v ? 'on' : ''} onClick={() => setUi(key, v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
  const flip = (label: string, key: string, on: boolean) => (
    <button className="np-row" role="switch" aria-checked={on} onClick={() => setUi(key, on ? '0' : '1')}>
      <span>{label}</span>
      <span className={`switch ${on ? 'on' : ''}`} aria-hidden="true" />
    </button>
  );
  const rows: [string, string][] = [
    ['1', '1'],
    ['2', '2'],
  ];
  return (
    <div className="np">
      {pick('Show', NOTES_SHOW, p.heads ? 'heads' : 'text', [
        ['heads', 'Headlines'],
        ['text', 'With text'],
      ])}
      {flip('Keep quick note open', NOTES_QUICK_OPEN, p.quickOpen)}
      {flip('Show temporary notes', NOTES_TEMP, p.temp)}
      {pick('Pinned rows', NOTES_PIN_ROWS, String(p.pinRows), rows)}
      {pick('Latest rows', NOTES_LATEST_ROWS, String(p.latestRows), rows)}
      {!inSettings &&
        pick('Collections open as', COLL_OPEN, collOpen(ui), [
          ['circle', 'Half circle'],
          ['row', 'Row'],
        ])}
      {onMore && collOpen(ui) === 'circle' && (
        <button className="np-row" onClick={onMore}>
          <span>Adjust the half circle…</span>
        </button>
      )}
    </div>
  );
}
