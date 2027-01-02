/*
 * Study projects behind the scenes, mounted once in App: keeps them in step (lib/projects.ts `settle`: new documents in a
 * project's folder, uni tasks), follows the dates in MyCalendar, and shows the windows that ask for a lecture's slides
 * and for the day to catch up by. The slides for a new project: ProjectWizard.tsx.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../types';
import { useStore } from '../store';
import { api, fileUrl } from '../lib/api';
import { topicOfSlide } from '../lib/lectureNames';
import { firstSlide } from '../lib/pdfText';
import { hold, PROJECT_EVENTS, REFRESH_COURSES } from '../lib/projectBus';
import { bringFiles } from '../lib/projectFiles';
import { addDocs, followCourses, goalOf, itemNames, looseDocs, patchProject, placeDocs, projectOf, sessionNames, inOrder, settle, withoutTopic, type CalendarCourse } from '../lib/projects';
import { makeName, typeOf } from '../lib/projectTypes';
import { NATIVE } from '../native/platform';
import { ArrangeHost } from './ArrangeFiles';
import { PlanEditor } from './PlanEditor';
import { DropZone, ProjectWizardHost } from './ProjectWizard';
import { Icon } from './Icon';
import { Slides } from './Slides';
import { TemplatesHost } from './Templates';
import { toast } from './Toast';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function ProjectHost() {
  const { data, update, loaded, offline } = useStore();
  const has = !!data.projects?.length;
  const works = loaded && !offline && has;
  useEffect(() => {
    if (!works) return;
    // a moment later, so a whole import is settled once
    const t = window.setTimeout(() => !hold.n && update((d) => settle(d)), 250);
    return () => window.clearTimeout(t);
  }, [works, data.projects, data.items, data.folders, data.cards, data.reviews, data.uniTasks, data.wishes, data.settings, update]);

  useEffect(() => {
    if (!works || NATIVE) return;
    const go = () => void api<{ courses: CalendarCourse[]; others?: CalendarCourse[] }>('/api/calendar/courses').then((r) => [...(r.courses ?? []), ...(r.others ?? [])]).then((list) => list.length && update((d) => followCourses(d, list))).catch(() => undefined);
    go();
    const t = window.setInterval(go, 10 * 60_000);
    window.addEventListener('focus', go);
    window.addEventListener(REFRESH_COURSES, go);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', go);
      window.removeEventListener(REFRESH_COURSES, go);
    };
  }, [works, update]);

  // a lecture whose file name is only a number is called by its first slide: one PDF after the other, on the Mac
  const looked = useRef(new Set<string>());
  const [, again] = useState(0);
  const blank = useMemo(() => (works && !NATIVE ? withoutTopic(data) : []), [works, data]);
  const next = blank.find((x) => !looked.current.has(x.item.id));
  useEffect(() => {
    if (!next) return;
    const { item, names } = next;
    const t = window.setTimeout(() => {
      looked.current.add(item.id);
      void firstSlide(fileUrl(item.fileId!, item.mime)).then((lines) => topicOfSlide(lines, names), () => undefined).then((heading) => (heading === undefined ? again((n) => n + 1) : update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, heading } : i)) }))));
    }, 600);
    return () => window.clearTimeout(t);
  }, [next?.item.id, update]);

  const [files, setFiles] = useState<{ id: string; sessionId: string } | null>(null);
  const [until, setUntil] = useState<string | null>(null);
  useEffect(() => {
    const f = (e: Event) => setFiles((e as CustomEvent).detail);
    const c = (e: Event) => setUntil((e as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener(PROJECT_EVENTS.FILES, f);
    window.addEventListener(PROJECT_EVENTS.CATCH, c);
    return () => {
      window.removeEventListener(PROJECT_EVENTS.FILES, f);
      window.removeEventListener(PROJECT_EVENTS.CATCH, c);
    };
  }, []);
  return (
    <>
      <ProjectWizardHost />
      <ArrangeHost />
      <TemplatesHost />
      {files && <Files key={files.id + files.sessionId} {...files} onClose={() => setFiles(null)} />}
      {until !== null && <Plan key={until} id={until} onClose={() => setUntil(null)} />}
    </>
  );
}

/** the plan of a project that exists, changed on a draft */
function Plan({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, update } = useStore();
  const now = projectOf(data, id);
  const [v, setV] = useState<Pick<Project, 'catchUp' | 'restDays'>>({ catchUp: now?.catchUp, restDays: now?.restDays });
  const view = useMemo(() => patchProject(data, id, v), [data, id, v]);
  const p = projectOf(view, id);
  if (!p) return null;
  return (
    <Slides
      wide
      label="Plan"
      slides={[{ id: 'until', title: `Plan for ${p.title}`, text: 'It is spread again by itself whenever you do more, less or something else.', body: <PlanEditor d={view} p={p} goal={goalOf(data, p)?.date} onChange={(x) => setV({ ...v, ...x })} /> }]}
      done="Save"
      onDone={() => (onClose(), update((d) => patchProject(d, id, { catchUp: v.catchUp, restDays: v.restDays?.length ? v.restDays : undefined })))}
      onClose={onClose}
    />
  );
}

/** documents for one lecture, or for several at once: then the names decide and the list shows where each one goes */
function Files({ id, sessionId, onClose }: { id: string; sessionId: string; onClose: () => void }) {
  const { data, update } = useStore();
  const p = projectOf(data, id);
  const s = p?.sessions.find((x) => x.id === sessionId);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ f: File; to: string }[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    box.current?.querySelector<HTMLElement>('.sl-drop')?.focus();
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  if (!p) return null;
  const t = typeOf(p);
  const names = itemNames(data);
  const called = sessionNames(data, p);
  const name = s && called.get(s.id)!.label;
  const makes = p.make.map((m) => makeName(t, m).toLowerCase());
  const writes = p.auto && makes.length > 0 && s?.kind !== 'exercise';
  const loose = s ? looseDocs(data, p.folderId) : [];

  const bring = async (files: { f: File; to: string }[]) => {
    setBusy(true);
    try {
      await bringFiles(update, p, files.map((x) => x.f), (f) => files.find((x) => x.f === f)?.to ?? '');
      toast(`${files.length === 1 ? `“${files[0].f.name}” is` : `${files.length} files are`} in ${name ?? p.title}${writes ? '. Claude gets to work' : ''}`);
      onClose();
    } catch (e) {
      toast(`Could not add ${files.length === 1 ? 'the file' : 'every file'}: ${(e as Error).message}`);
      setBusy(false);
    }
  };
  const chosen = (files: File[]) => {
    if (s) return void bring(files.map((f) => ({ f, to: s.id })));
    const at = placeDocs(p, files.map((f, i) => ({ id: String(i), title: f.name })), names);
    setList([...list, ...files.map((f, i) => ({ f, to: at.get(String(i)) ?? '' }))]);
  };
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={box} className="modal sl-body pg-add" role="dialog" aria-modal="true" aria-label={name ? `Add documents to ${name}` : 'Add documents'} style={{ width: 'min(600px, 100%)', padding: 30, animation: 'none' }}>
        <h2 style={{ fontSize: 28 }}>{name ? (s!.kind === 'exercise' ? `The sheet for ${name}` : t.id === 'course' ? `The slides of ${name}` : `Files for ${name}`) : t.addDocs}</h2>
        <p className="sl-text">{writes ? `Claude then writes the ${makes.join(', ').replace(/, ([^,]*)$/, ' and $1')} by itself.` : `They go into ${p.title}.`}</p>
        <div style={{ height: 22 }} />
        <DropZone title={busy ? 'Adding …' : 'Drop files here'} text={busy ? '' : 'or click to choose them'} busy={busy} onFiles={chosen} />
        {loose.length > 0 && (
          <>
            <p className="sl-k">Already in the folder</p>
            <div className="sl-list">
              {loose.slice(0, 6).map((i) => (
                <div key={i.id} className="sl-line">
                  <Icon name={i.kind === 'pdf' ? 'pdf' : 'page'} size={18} />
                  <span className="sl-grow">
                    <b>{i.title}</b>
                  </span>
                  <button type="button" className="btn" disabled={busy} onClick={() => (update((d) => addDocs(d, id, s!.id, [i.id])), onClose())}>
                    Use this
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {list.length > 0 && (
          <div className="sl-list pg-files">
            {list.map((x, i) => (
              <div key={i} className="sl-line">
                <span className="sl-grow">
                  <b>{x.f.name}</b>
                </span>
                <select className="fp-title" style={{ width: 'auto', margin: 0 }} aria-label={`${x.f.name} belongs to`} value={x.to} onChange={(e) => setList(list.map((y) => (y === x ? { ...y, to: e.target.value } : y)))}>
                  <option value="">A new one</option>
                  {inOrder(p.sessions.filter((y) => !y.off), names).map((y) => (
                    <option key={y.id} value={y.id}>
                      {called.get(y.id)!.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="icon-btn" aria-label={`Remove ${x.f.name}`} onClick={() => setList(list.filter((y) => y !== x))}>
                  <Icon name="x" size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="modal-acts">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {s ? 'Later' : 'Cancel'}
          </button>
          {list.length > 0 && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void bring(list)}>
              Add {plural(list.length, 'file')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
