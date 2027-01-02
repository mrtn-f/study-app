/*
 * Export a whole study project as one MyStudy file (projectBundle in lib/studyFile.ts), with a switch each for comments,
 * flashcards and quizzes, and progress. Importing it (Library → Import) brings the project back. Opened with
 * openProjectExport. Mounted in App.
 */
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { NATIVE } from '../native/platform';
import { packStudyFile, projectBundle, STUDY_EXT, type ProjectExportOptions } from '../lib/studyFile';
import { exportName } from '../lib/nbExport';
import { canShareFiles, downloadBlob, fileBytes, shareBlob } from '../lib/notebookExport';
import '../styles/pdf.css';
import { Icon } from './Icon';
import { SwitchRow } from './Slides';
import { toast } from './Toast';

const EVENT = 'mystudy:project-export';
let handoff = '';
export function openProjectExport(projectId: string) {
  handoff = projectId;
  window.dispatchEvent(new Event(EVENT));
}

export function ProjectExportHost() {
  const [id, setId] = useState('');
  useEffect(() => {
    const show = () => setId(handoff);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return id ? <ProjectSheet id={id} onClose={() => setId('')} /> : null;
}

const s = (n: number, w: string, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

function ProjectSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useStore();
  const project = data.projects?.find((p) => p.id === id);
  const [opts, setOpts] = useState<ProjectExportOptions>({ comments: true, cards: true, progress: false });
  const [busy, setBusy] = useState(false);
  const bundle = useMemo(() => (project ? projectBundle(data, id, opts) : null), [data, id, project, opts]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);
  if (!project || !bundle) return null;

  const run = async (how: 'save' | 'share') => {
    setBusy(true);
    try {
      const { bytes, problems } = await packStudyFile(bundle.items, fileBytes, bundle.extras);
      const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
      const name = `${exportName(project.title)}${STUDY_EXT}`;
      if (how === 'share') {
        if (!(await shareBlob(blob, name))) return setBusy(false);
      } else {
        downloadBlob(blob, name);
        toast(`Exported “${name}”`);
      }
      if (problems.length) toast(`Exported, but ${[...new Set(problems)].join('; ')}`);
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
      setBusy(false);
    }
  };
  const row = (key: keyof ProjectExportOptions, title: string, text: string) => <SwitchRow on={opts[key]} title={title} text={text} disabled={busy} onChange={(on) => setOpts((o) => ({ ...o, [key]: on }))} />;
  const { items, extras } = bundle;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal ul-modal" role="dialog" aria-modal="true" aria-label={`Export ${project.title}`}>
        <h2>Export “{project.title}”</h2>
        <p className="muted">
          One MyStudy file with {s(items.length, 'document')}, {s(extras.decks.length, 'card set')} and {s(extras.quizSets.length, 'quiz', 'quizzes')}. Links to MyCalendar are left out, and the dates stay as they are.
        </p>
        {row('comments', 'Comments and notes in the margin', 'Your comments, pins and the questions you saved with Claude.')}
        {row('cards', 'Flashcards and quizzes', 'The card sets and quizzes that belong to this project.')}
        {row('progress', 'Progress', 'What you have read and ticked, your review dates and your quiz results.')}
        <div className="modal-acts">
          <button className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {canShareFiles() && (
            <button className={`btn ${NATIVE ? 'primary' : ''}`} disabled={busy} onClick={() => void run('share')}>
              <Icon name="upload" size={14} /> Share…
            </button>
          )}
          {!NATIVE && (
            <button className="btn primary" disabled={busy} onClick={() => void run('save')}>
              <Icon name="download" size={14} /> {busy ? 'Exporting…' : 'Export'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
