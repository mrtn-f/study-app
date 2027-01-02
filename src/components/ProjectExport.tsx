/*
 * Export a study project. Simple: one MyStudy file (projectBundle in lib/studyFile.ts) with a switch each for comments,
 * flashcards and quizzes, and progress; importing it (Library → Import) brings the project back. Advanced: every document,
 * text, card set and quiz to tick, more switches, and a .zip with PDFs, Markdown, Anki … instead (lib/projectZip.ts).
 * The choices are remembered on this device (`ui['project.export']`). Opened with openProjectExport. Mounted in App.
 */
import { useEffect, useMemo, useState } from 'react';
import { useStore, useUi } from '../store';
import type { Dataset } from '../types';
import { NATIVE } from '../native/platform';
import { packStudyFile, projectBundle, STUDY_EXT, type ProjectExportOptions } from '../lib/studyFile';
import { exportParts, packZip, ZIP_DEFAULTS, zipPlan, type PartKind, type ZipMakers, type ZipOptions } from '../lib/projectZip';
import { exportName } from '../lib/nbExport';
import { canShareFiles, downloadBlob, exportNotebook, fileBytes, shareBlob } from '../lib/notebookExport';
import '../styles/pdf.css';
import '../styles/projectSetup.css';
import { Icon } from './Icon';
import { printCss, printPage } from './notes/ExportDialog';
import { printHtml, shellPdf } from './notes/ShareMenu';
import { ankiBytes } from './CardExport';
import { Pick, SwitchRow } from './Slides';
import { toast } from './Toast';

const EVENT = 'mystudy:project-export';
let handoff = { id: '', advanced: false };
export function openProjectExport(projectId: string, advanced = false) {
  handoff = { id: projectId, advanced };
  window.dispatchEvent(new Event(EVENT));
}

export function ProjectExportHost() {
  const [open, setOpen] = useState<typeof handoff | null>(null);
  useEffect(() => {
    const show = () => setOpen(handoff);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return open?.id ? <ProjectSheet key={open.id} id={open.id} start={open.advanced} onClose={() => setOpen(null)} /> : null;
}

const s = (n: number, w: string, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** what the app itself makes for the zip */
function makers(d: Dataset): ZipMakers {
  const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  return {
    file: fileBytes,
    notes: async (i) => bytes((await (await import('../lib/documentExport')).annotatedPdf(i)).blob),
    workspace: async (i) => (await (await import('../lib/documentExport')).buildPdf(i, d.items, { format: 'pdf', layout: 'beside', lines: true, annotations: true, others: false })).bytes,
    notebook: async (i) => bytes((await exportNotebook(i, { format: 'pdf' })).blob),
    images: async (i) => bytes((await exportNotebook(i, { format: 'png' })).blob),
    page: async (i, comments) => shellPdf()!(await printHtml(printPage([i], true, comments), i.title, false, printCss({}))),
    apkg: (deckId) => ankiBytes(d, [deckId]),
  };
}

interface Saved {
  advanced?: boolean;
  zip?: boolean;
  opts?: Partial<ProjectExportOptions>;
  files?: Partial<ZipOptions>;
}
const readSaved = (raw: string): Saved => {
  try {
    return (JSON.parse(raw) as Saved) ?? {};
  } catch {
    return {};
  }
};
const SIMPLE: ProjectExportOptions = { comments: true, cards: true, progress: false };
const ICONS: Record<PartKind, string> = { pdf: 'pdf', page: 'page', text: 'sparkle', notebook: 'notebook', image: 'image', file: 'file', cards: 'cards', quiz: 'quiz', compare: 'columns', map: 'layers' };

function ProjectSheet({ id, start, onClose }: { id: string; start: boolean; onClose: () => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const project = data.projects?.find((p) => p.id === id);
  const [saved] = useState(() => readSaved(ui['project.export'] ?? '{}'));
  const [advanced, setAdvanced] = useState(start || !!saved.advanced);
  const [zip, setZip] = useState(!!saved.zip);
  const [opts, setOpts] = useState<ProjectExportOptions>({ ...SIMPLE, ...saved.opts, without: [] });
  const canPage = !!shellPdf();
  const [files, setFiles] = useState<ZipOptions>(() => {
    const z = { ...ZIP_DEFAULTS, ...saved.files };
    return z.notes === 'pdf' && !canPage ? { ...z, notes: 'md' } : z;
  });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const groups = useMemo(() => exportParts(data, id), [data, id]);
  // the simple view knows only its three switches
  const used = useMemo<ProjectExportOptions>(() => (advanced ? opts : { comments: opts.comments, cards: opts.cards, progress: opts.progress }), [advanced, opts]);
  const asZip = advanced && zip;
  const bundle = useMemo(() => (project ? projectBundle(data, id, used) : null), [data, id, project, used]);
  const plan = useMemo(() => (project && asZip ? zipPlan(data, id, used, files) : []), [data, id, project, used, files, asZip]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);
  if (!project || !bundle) return null;

  const run = async (how: 'save' | 'share') => {
    setBusy('Exporting…');
    try {
      const { without: _w, ...rest } = opts;
      setUi('project.export', JSON.stringify({ advanced, zip, opts: rest, files } satisfies Saved));
      const { bytes, problems } = asZip
        ? await packZip(plan, makers(data), (n, all) => setBusy(n < all ? `File ${n + 1} of ${all}` : 'Packing…'))
        : await packStudyFile(bundle.items, fileBytes, bundle.extras);
      const blob = new Blob([bytes as BlobPart], { type: asZip ? 'application/zip' : 'application/octet-stream' });
      const name = `${exportName(project.title)}${asZip ? '.zip' : STUDY_EXT}`;
      if (how === 'share') {
        if (!(await shareBlob(blob, name))) return setBusy('');
      } else {
        downloadBlob(blob, name);
        toast(`Exported “${name}”`);
      }
      if (problems.length) toast(`Exported, but ${[...new Set(problems)].join('; ')}`);
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
      setBusy('');
    }
  };
  const set = (patch: Partial<ProjectExportOptions>) => setOpts((o) => ({ ...o, ...patch }));
  const off = new Set(opts.without);
  const shown = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => opts.cards || (r.kind !== 'cards' && r.kind !== 'quiz')) })).filter((g) => g.rows.length);
  const all = shown.flatMap((g) => g.rows.map((r) => r.id));
  const left = all.filter((x) => off.has(x)).length;
  const tick = (ids: string[], on: boolean) => set({ without: on ? [...off].filter((x) => !ids.includes(x)) : [...new Set([...off, ...ids])] });
  const { items, extras } = bundle;
  const what = `${s(items.length, 'document')}, ${s(extras.decks.length, 'card set')} and ${s(extras.quizSets.length, 'quiz', 'quizzes')}`;
  const empty = asZip ? !plan.length : advanced && all.length > 0 && left === all.length;
  const choose = <K extends keyof ZipOptions>(key: K, label: string, list: [ZipOptions[K], string, boolean?][]) => (
    <label className="px-pick">
      <span>{label}</span>
      <select value={String(files[key])} disabled={!!busy} onChange={(e) => setFiles((f) => ({ ...f, [key]: e.target.value as ZipOptions[K] }))}>
        {list.map(([v, name, no]) => (
          <option key={String(v)} value={String(v)} disabled={no}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  const has = (...k: PartKind[]) => shown.some((g) => g.rows.some((r) => k.includes(r.kind) && !off.has(r.id)));

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className={`modal sl-body sw px ${advanced ? 'px-adv' : ''}`} role="dialog" aria-modal="true" aria-label={`Export ${project.title}`}>
        <div className="px-head">
          <h2>Export “{project.title}”</h2>
          <div className="seg-pick" role="radiogroup" aria-label="Kind of export">
            {[false, true].map((x) => (
              <button key={String(x)} type="button" role="radio" aria-checked={advanced === x} className={advanced === x ? 'on' : ''} disabled={!!busy} onClick={() => setAdvanced(x)}>
                {x ? 'Advanced' : 'Simple'}
              </button>
            ))}
          </div>
        </div>
        {!advanced ? (
          <>
            <p className="sl-text">One MyStudy file with {what}. Import it in MyStudy and the project is back. Links to MyCalendar are left out.</p>
            <div className="px-rows">
              <SwitchRow on={opts.comments} title="Comments and notes in the margin" text="Your comments, pins and the questions you saved with Claude." disabled={!!busy} onChange={(on) => set({ comments: on, asks: on })} />
              <SwitchRow on={opts.cards} title="Flashcards and quizzes" text="The card sets and quizzes that belong to this project." disabled={!!busy} onChange={(on) => set({ cards: on })} />
              <SwitchRow on={opts.progress} title="Progress" text="What you have read and ticked, your review dates and your quiz results." disabled={!!busy} onChange={(on) => set({ progress: on })} />
            </div>
          </>
        ) : (
          <>
            <div className="px-formats" role="radiogroup" aria-label="Format">
              <Pick on={!zip} icon="layers" title="MyStudy project" text="One file to import again, here or on another device." disabled={!!busy} onClick={() => setZip(false)} />
              <Pick on={zip} icon="folder" title="Zip with files" text="PDF, Markdown, Anki. Opens without MyStudy." disabled={!!busy} onClick={() => setZip(true)} />
            </div>
            <div className="px-cols">
              <section aria-label="Contents">
                <h3>
                  Contents
                  <button type="button" className="px-all" disabled={!!busy} onClick={() => tick(all, left > 0)}>
                    {left ? 'Select all' : 'Select none'}
                  </button>
                </h3>
                <div className="px-tree">
                  {shown.map((g) => {
                    const ids = g.rows.map((r) => r.id);
                    const n = ids.filter((x) => !off.has(x)).length;
                    const on = open.has(g.id);
                    return (
                      <div key={g.id}>
                        <div className="px-g">
                          <input type="checkbox" aria-label={g.title} checked={n === ids.length} ref={(el) => void (el && (el.indeterminate = n > 0 && n < ids.length))} disabled={!!busy} onChange={() => tick(ids, n < ids.length)} />
                          <button type="button" aria-expanded={on} onClick={() => setOpen((o) => (on ? new Set([...o].filter((x) => x !== g.id)) : new Set([...o, g.id])))}>
                            <b>{g.title}</b>
                            <em>{n < ids.length ? `${n} of ${ids.length}` : ids.length}</em>
                            <Icon name={on ? 'chevronDown' : 'chevronRight'} size={14} />
                          </button>
                        </div>
                        {on &&
                          g.rows.map((r) => (
                            <label key={r.id} className="px-r">
                              <input type="checkbox" checked={!off.has(r.id)} disabled={!!busy} onChange={(e) => tick([r.id], e.target.checked)} />
                              <Icon name={ICONS[r.kind]} size={15} />
                              <span>{r.title}</span>
                              {r.n !== undefined && <em>{s(r.n, r.kind === 'quiz' ? 'question' : 'card')}</em>}
                            </label>
                          ))}
                      </div>
                    );
                  })}
                  {!shown.length && <p className="sl-hint">This project has no files yet.</p>}
                </div>
              </section>
              <section aria-label="Details">
                {zip && (
                  <>
                    <h3>Files</h3>
                    <div className="px-picks">
                      {has('page', 'text', 'compare', 'map') && choose('notes', 'Pages and texts', [['md', 'Markdown'], ['pdf', canPage ? 'PDF' : 'PDF (only in the Mac app)', !canPage], ['txt', 'Plain text']])}
                      {has('pdf') && choose('pdfs', 'PDFs', [['original', 'As imported'], ['notes', 'With your markings'], ['workspace', 'With the workspace beside the pages']])}
                      {has('notebook') && choose('notebooks', 'Notebooks', [['pdf', 'PDF'], ['images', 'Pictures of the pages']])}
                      {has('cards') && choose('cards', 'Flashcards', [['md', 'Markdown'], ['apkg', 'Anki'], ['csv', 'CSV, for spreadsheets']])}
                      {choose('folders', 'Folders', [['parts', 'One for each part'], ['kinds', 'One for each kind of file'], ['library', 'As in the Library']])}
                    </div>
                  </>
                )}
                <h3>What goes along</h3>
                <div className="px-rows">
                  <SwitchRow on={opts.comments} title="Comments" disabled={!!busy} onChange={(on) => set({ asks: opts.asks ?? opts.comments, comments: on })} />
                  <SwitchRow on={opts.asks ?? opts.comments} title="Questions to Claude" disabled={!!busy} onChange={(on) => set({ asks: on })} />
                  <SwitchRow on={opts.marks !== false} title="Markings and workspace of PDFs" disabled={!!busy} onChange={(on) => set({ marks: on })} />
                  <SwitchRow on={opts.cards} title="Flashcards and quizzes" disabled={!!busy} onChange={(on) => set({ cards: on })} />
                  {zip && <SwitchRow on={files.overview} title="Overview page" text="All parts with links to their files." disabled={!!busy} onChange={(on) => setFiles((f) => ({ ...f, overview: on }))} />}
                  {(!zip || files.overview) && (
                    <>
                      <SwitchRow on={opts.dates !== false} title={zip ? 'Dates and exams' : 'Dates, exams and plan'} disabled={!!busy} onChange={(on) => set({ dates: on })} />
                      <SwitchRow on={opts.progress} title="Progress" text={zip ? 'What is done, and your points.' : 'What is done, review dates and quiz results.'} disabled={!!busy} onChange={(on) => set({ progress: on })} />
                    </>
                  )}
                  {!zip && <SwitchRow on={opts.prompts !== false} title="Your prompts" text="And what you told Claude about the project." disabled={!!busy} onChange={(on) => set({ prompts: on })} />}
                </div>
              </section>
            </div>
          </>
        )}
        <div className="sw-acts">
          <span className="px-sum" role="status">{busy || (asZip ? s(plan.length, 'file') : advanced ? what : '')}</span>
          <button className="btn ghost" onClick={onClose} disabled={!!busy}>
            Cancel
          </button>
          {canShareFiles() && (
            <button className={`btn ${NATIVE ? 'primary' : ''}`} disabled={!!busy || empty} onClick={() => void run('share')}>
              <Icon name="upload" size={14} /> Share…
            </button>
          )}
          {!NATIVE && (
            <button className="btn primary" disabled={!!busy || empty} onClick={() => void run('save')}>
              <Icon name="download" size={14} /> {asZip ? 'Export zip' : 'Export'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
