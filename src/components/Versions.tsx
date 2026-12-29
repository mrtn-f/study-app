/*
 * Earlier versions of a note (note menu, document menu, ⌘K): the list on the left, the note as it was on the right,
 * "Show changes" = what was added and removed since. Restoring keeps the present text as a version first.
 * Open it with `openVersions(itemId)`.
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { COMMIT, useStore } from '../store';
import { useNav } from '../nav';
import type { Item } from '../types';
import { applyState, BY_LABEL, diffLines, sameState, stateOf, whenLabel, type NoteState, type Version, type VersionInfo } from '../lib/versions';
import { keepVersion, loadVersion, loadVersions } from '../lib/versionsClient';
import { renderMarkdown } from '../lib/markdown';
import { splitTitleLine } from '../lib/notes';
import { uid } from '../lib/ids';
import { canvasBottom, NoteCanvas } from './notes/NoteCanvas';
import { Icon } from './Icon';
import { toast } from './Toast';
import '../styles/versions.css';

const EVENT = 'mystudy:versions';
export const openVersions = (itemId: string) => window.dispatchEvent(new CustomEvent(EVENT, { detail: itemId }));

export function VersionsHost() {
  const [id, setId] = useState('');
  useEffect(() => {
    const go = (e: Event) => setId((e as CustomEvent<string>).detail);
    window.addEventListener(EVENT, go);
    return () => window.removeEventListener(EVENT, go);
  }, []);
  const { data } = useStore();
  const item = data.items.find((i) => i.id === id);
  return item ? <Versions key={id} item={item} onClose={() => setId('')} /> : null;
}

const none = () => {};
const text = (s: Pick<NoteState, 'title' | 'content' | 'autoTitle'>) => `${s.title}\n\n${splitTitleLine(s.content, s.title, s.autoTitle).body}`;

function Versions({ item, onClose }: { item: Item; onClose: () => void }) {
  const { update } = useStore();
  const nav = useNav();
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [version, setVersion] = useState<Version | null>(null);
  const [changes, setChanges] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // words typed in the last moment belong to "now"
    window.dispatchEvent(new Event(COMMIT));
    loadVersions(item).then(
      (l) => (setList(l), setPick(l[0]?.id ?? '')),
      (e: Error) => setError(e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!pick) return;
    let gone = false;
    loadVersion(item, pick).then(
      (v) => !gone && setVersion(v),
      (e: Error) => setError(e.message),
    );
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (e.key !== 'Escape' && !step) return;
      e.preventDefault();
      e.stopPropagation();
      if (!step) return onClose();
      const next = list?.[list.findIndex((v) => v.id === pick) + step];
      if (next) setPick(next.id);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [list, pick, onClose]);

  const html = useMemo(() => (version ? renderMarkdown(splitTitleLine(version.content, version.title, version.autoTitle).body) : ''), [version]);
  const diff = useMemo(() => (version && changes ? diffLines(text(version), text(stateOf(item))) : null), [version, changes, item]);
  const same = !!version && sameState(version, stateOf(item));
  const days = list?.map((v) => new Date(v.at).toDateString()) ?? [];

  const put = (s: Parameters<typeof applyState>[1]) => {
    // the editor hands over first, so it can't write its old text over the restored one afterwards
    window.dispatchEvent(new Event(COMMIT));
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? applyState(i, s) : i)) }));
  };
  const restore = async () => {
    if (!version) return;
    setBusy(true);
    window.dispatchEvent(new Event(COMMIT));
    let now = stateOf(item);
    update((d) => {
      const i = d.items.find((x) => x.id === item.id);
      if (i) now = stateOf(i);
      return d;
    });
    try {
      await keepVersion(item, now);
    } catch {
      setBusy(false);
      return toast('The present text could not be kept, so nothing was changed');
    }
    put(version);
    onClose();
    toast(`Restored the version from ${whenLabel(version.at, Date.now(), true)}`, { label: 'Undo', run: () => put(now) });
  };
  const openCopy = () => {
    if (!version) return;
    const at = Date.now();
    const id = uid('i');
    const copy: Item = {
      id,
      kind: 'note',
      space: item.space,
      folderId: item.folderId,
      // a date, not "Yesterday": the title stays
      title: `${version.title} (${new Date(version.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})`,
      autoTitle: false,
      content: splitTitleLine(version.content, version.title, version.autoTitle).body,
      floats: version.floats,
      sketch: version.sketch,
      createdAt: at,
      updatedAt: at,
    };
    update((d) => ({ ...d, items: [...d.items, copy] }));
    onClose();
    if (copy.space === 'pages') nav.openPage(id);
    else nav.openItem(id);
  };

  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal vs-modal" role="dialog" aria-label={`Earlier versions of ${item.title}`}>
        <div className="vs-head">
          <h2>Earlier versions</h2>
          <span className="muted vs-name">{item.title}</span>
          <button className="btn ghost small vs-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>
        {error || !list?.length ? (
          <p className="muted vs-empty">{error || (list ? 'No earlier versions yet.' : 'Loading…')}</p>
        ) : (
          <>
            <div className="vs-body">
              <div className="vs-list" role="listbox" aria-label="Versions">
                {list.map((v, n) => (
                  <button key={v.id} role="option" aria-selected={v.id === pick} className={`vs-row ${v.id === pick ? 'on' : ''}`} onClick={() => setPick(v.id)}>
                    <b>{whenLabel(v.at, Date.now(), days.indexOf(days[n]) !== days.lastIndexOf(days[n]))}</b>
                    <span>{v.words || v.title}</span>
                    <small>{[`${v.length.toLocaleString('en-GB')} characters`, BY_LABEL[v.by]].filter(Boolean).join(' · ')}</small>
                  </button>
                ))}
              </div>
              <div className="vs-view" tabIndex={0}>
                {!version ? null : diff ? (
                  <div className="vs-diff">
                    {diff.every((l) => l.type === 'same') ? (
                      <p className="muted">{same ? 'Same as now.' : 'The text is the same; pictures or the drawing differ.'}</p>
                    ) : null}
                    {diff.map((l, n) => (
                      <div key={n} className={`vs-line vs-${l.type}`}>
                        {l.parts.map((p, k) => (p.changed ? <mark key={k}>{p.text}</mark> : <span key={k}>{p.text}</span>))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="vs-page" style={{ minHeight: canvasBottom(version.floats ?? [], version.sketch ?? []) }}>
                    <h1 className="vs-title">{version.title}</h1>
                    <div className="md" onClick={(e) => (e.target as HTMLElement).closest('a') && e.preventDefault()} dangerouslySetInnerHTML={{ __html: html }} />
                    {(version.floats?.length || version.sketch?.length) && (
                      <div className="vs-canvas">
                        <NoteCanvas floats={version.floats ?? []} sketch={version.sketch ?? []} drawing={false} tool="pen" color="" onFloats={none} onSketch={none} onToText={none} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="vs-foot">
              <button role="switch" aria-checked={changes} className={`vs-switch ${changes ? 'on' : ''}`} onClick={() => setChanges(!changes)}>
                <i /> Show changes
              </button>
              {changes && (
                <span className="vs-legend muted">
                  <span className="vs-add">added since</span>
                  <span className="vs-del">removed since</span>
                </span>
              )}
              <span className="vs-gap" />
              <button className="btn ghost small" disabled={!version} onClick={openCopy}>
                Open as a new note
              </button>
              <button className="btn primary small" disabled={!version || same || busy} onClick={() => void restore()}>
                Restore this version
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
