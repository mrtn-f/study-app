/*
 * Study projects behind the scenes, mounted once in App: keeps them in step (lib/projects.ts `settle`: uni tasks, old
 * exams), follows the dates in MyCalendar, writes down what each day's plan had (lib/projectLeft.ts), and shows the windows that ask for a lecture's slides
 * and for the day to catch up by. The slides for a new project: ProjectWizard.tsx.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../types';
import { useStore } from '../store';
import { api, fileUrl } from '../lib/api';
import { topicOfSlide } from '../lib/lectureNames';
import { firstSlide } from '../lib/pdfText';
import { studyDay, todayKey } from '../lib/ids';
import { keepDays } from '../lib/projectLeft';
import { hold, openArrange, PROJECT_EVENTS, REFRESH_COURSES } from '../lib/projectBus';
import { bringFiles } from '../lib/projectFiles';
import { addDocs, followCourses, goalOf, looseDocs, patchProject, projectOf, sessionNames, settle, UNSORTED, withoutTopic, type CalendarCourse } from '../lib/projects';
import { makeName, typeOf } from '../lib/projectTypes';
import { NATIVE } from '../native/platform';
import { ArrangeHost } from './ArrangeFiles';
import { PlanEditor } from './PlanEditor';
import { DropZone, ProjectWizardHost } from './ProjectWizard';
import { Icon } from './Icon';
import { LeftOverHost } from './LeftOver';
import { Slides } from './Slides';
import { TemplatesHost } from './Templates';
import { toast } from './Toast';

export function ProjectHost() {
  const { data, update, loaded, offline } = useStore();
  const has = !!data.projects?.length;
  // a new day begins while the app stays open
  const [day, setDay] = useState(() => todayKey(new Date(studyDay())));
  useEffect(() => {
    const t = window.setInterval(() => setDay(todayKey(new Date(studyDay()))), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const works = loaded && !offline && has;
  useEffect(() => {
    if (!works) return;
    // a moment later, so a whole import is settled once
    const t = window.setTimeout(() => !hold.n && update((d) => keepDays(settle(d))), 250);
    return () => window.clearTimeout(t);
  }, [works, data.projects, data.items, data.folders, data.cards, data.reviews, data.uniTasks, data.wishes, data.settings, day, update]);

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
      <LeftOverHost works={works} day={day} />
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

/** documents for one lecture, or for the project: then they wait in "Not sorted" */
function Files({ id, sessionId, onClose }: { id: string; sessionId: string; onClose: () => void }) {
  const { data, update } = useStore();
  const p = projectOf(data, id);
  const s = p?.sessions.find((x) => x.id === sessionId);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    box.current?.querySelector<HTMLElement>('.sl-drop')?.focus();
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  if (!p) return null;
  const t = typeOf(p);
  const called = sessionNames(data, p);
  const name = s && called.get(s.id)!.label;
  const makes = p.make.map((m) => makeName(t, m).toLowerCase());
  const writes = p.auto && makes.length > 0 && s?.kind !== 'exercise';
  const loose = s ? looseDocs(data, p.folderId) : [];

  const bring = async (files: File[]) => {
    setBusy(true);
    try {
      await bringFiles(update, p, files, () => s?.id ?? UNSORTED);
      const what = files.length === 1 ? `“${files[0].name}” is` : `${files.length} files are`;
      if (s) toast(`${what} in ${name}${writes ? '. Claude gets to work' : ''}`);
      else toast(`${what} in “Not sorted”`, { label: 'Sort them', run: () => openArrange(p.id) });
      onClose();
    } catch (e) {
      toast(`Could not add ${files.length === 1 ? 'the file' : 'every file'}: ${(e as Error).message}`);
      setBusy(false);
    }
  };
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={box} className="modal sl-body pg-add" role="dialog" aria-modal="true" aria-label={name ? `Add documents to ${name}` : 'Add documents'} style={{ width: 'min(600px, 100%)', padding: 30, animation: 'none' }}>
        <h2 style={{ fontSize: 28 }}>{name ? (s!.kind === 'exercise' ? `The sheet for ${name}` : t.id === 'course' ? `The slides of ${name}` : `Files for ${name}`) : t.addDocs}</h2>
        <p className="sl-text">{!s ? 'They go to “Not sorted” first. From there you sort them by their names, with Claude, or drag them yourself.' : writes ? `Claude then writes the ${makes.join(', ').replace(/, ([^,]*)$/, ' and $1')} by itself.` : `They go into ${p.title}.`}</p>
        <div style={{ height: 22 }} />
        <DropZone folder title={busy ? 'Adding …' : 'Drop files or folders here'} text={busy ? '' : 'or click to choose files'} busy={busy} onFiles={(f) => void bring(f)} />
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
        <div className="modal-acts">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {s ? 'Later' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
