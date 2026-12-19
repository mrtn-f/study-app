/*
 * Notebook paper choices (lib/notebook.ts paper ids): light templates, the same on dark paper, and imported custom
 * papers (an image or the first page of a PDF). Used by the notebook's Paper menu, each page's ⋯ menu and
 * Settings → Notebooks. `usePapers` reads / changes the default and the custom papers in settings.notebook.
 */
import { useState } from 'react';
import type { PaperTemplate } from '../types';
import { useStore } from '../store';
import { useFileUrl } from '../lib/api';
import { demoState } from '../lib/demoData';
import { DEMO } from '../demo';
import { addPaper, defaultPaper, importPaper, paperChoices, pickFiles, removePaper, setDefaultPaper, type PaperChoice } from '../lib/notebook';
import { Icon } from './Icon';
import { toast } from './Toast';
import { confirmDialog } from './Confirm';

export function usePapers() {
  const { data, update } = useStore();
  const papers = data.settings.notebook?.papers ?? [];
  const [busy, setBusy] = useState(false);
  /** pick an image / PDF and add it as a custom paper; resolves to its paper id and the new paper */
  const importOne = async (): Promise<{ id: string; paper: PaperTemplate } | null> => {
    if (DEMO || demoState.on) {
      toast('Custom papers can’t be added in demo mode');
      return null;
    }
    const [f] = await pickFiles('image/*,.pdf,application/pdf', false);
    if (!f) return null;
    setBusy(true);
    try {
      const p = await importPaper(f);
      update((d) => addPaper(d, p));
      toast(`“${p.name}” is now a paper`);
      return { id: `custom:${p.id}`, paper: p };
    } catch (e) {
      toast(`Couldn’t use that file as paper: ${(e as Error).message}`);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: PaperTemplate) => {
    const ok = await confirmDialog({ title: `Remove the paper “${p.name}”?`, body: 'Pages already on it keep it. It is no longer offered for new pages.', ok: 'Remove', danger: true });
    if (ok) update((d) => removePaper(d, p.id));
  };
  return {
    papers,
    paper: defaultPaper(data),
    setDefault: (id: string) => update((d) => setDefaultPaper(d, id)),
    importOne,
    remove,
    busy,
  };
}

export function PaperPicker({
  value,
  onPick,
  papers,
  onImport,
  onRemove,
  busy,
}: {
  value: string;
  onPick: (paper: string) => void;
  papers: PaperTemplate[];
  onImport?: () => void;
  onRemove?: (p: PaperTemplate) => void;
  busy?: boolean;
}) {
  const c = paperChoices(papers);
  const row = (list: PaperChoice[]) =>
    list.map((p) => (
      <span key={p.id} className="pp-opt-wrap">
        <button type="button" className={`pp-opt ${value === p.id ? 'on' : ''}`} title={p.label} aria-label={`${p.label} paper`} aria-pressed={value === p.id} onClick={() => onPick(p.id)}>
          {p.custom ? <CustomMini p={p.custom} /> : <span className={`nb-paper-mini paper-${p.template} ${p.dark ? 'dark' : ''}`} />}
          <span className="pp-name">{p.label}</span>
        </button>
        {p.custom && onRemove && (
          <button type="button" className="pp-x" aria-label={`Remove the paper ${p.label}`} title="Remove this paper" onClick={() => onRemove(p.custom!)}>
            <Icon name="x" size={11} />
          </button>
        )}
      </span>
    ));
  return (
    <div className="pp">
      <p className="pp-k">Light</p>
      <div className="pp-row">{row(c.light)}</div>
      <p className="pp-k">Dark</p>
      <div className="pp-row">{row(c.dark)}</div>
      {(c.custom.length > 0 || onImport) && (
        <>
          <p className="pp-k">Your papers</p>
          <div className="pp-row">
            {row(c.custom)}
            {onImport && (
              <button type="button" className="pp-opt pp-import" onClick={onImport} disabled={busy} title="Use an image or the first page of a PDF as paper">
                <span className="nb-paper-mini pp-plus">
                  <Icon name={busy ? 'clock' : 'plus'} size={14} />
                </span>
                <span className="pp-name">{busy ? 'Adding…' : 'Import…'}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CustomMini({ p }: { p: PaperTemplate }) {
  const src = useFileUrl(p.kind === 'image' ? p.fileId : undefined);
  return (
    <span className="nb-paper-mini pp-custom">
      {src ? <img src={src} alt="" draggable={false} /> : <Icon name={p.kind === 'pdf' ? 'pdf' : 'image'} size={13} />}
    </span>
  );
}
