/*
 * New exam / edit an exam: its name and day (taken from an appointment in MyCalendar or typed), the Library folders it
 * covers, lectures left out, and the weekdays without studying. Opened with openExamDialog().
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Exam } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { api } from '../lib/api';
import { followCalendar, folderFor, longDay, type CalendarExam } from '../lib/examPlan';
import { todayKey, uid } from '../lib/ids';
import { lectureIds, lecturesIn } from '../lib/lectures';
import { docsInFolder } from '../lib/quizzes';
import { useFolderRows } from './FolderPicker';
import { Icon } from './Icon';
import { toast } from './Toast';

const EVENT = 'mystudy:exam';
export const openExamDialog = (id = '') => window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));

/** the exams in MyCalendar; an exam whose appointment moved moves with it (Home, exam plan and the dialog ask) */
export function useCalendarExams(): CalendarExam[] {
  const { update, demo } = useStore();
  const [list, setList] = useState<CalendarExam[]>([]);
  useEffect(() => {
    let live = true;
    api<{ exams: CalendarExam[] }>('/api/calendar/exams')
      .then(({ exams }) => {
        if (!live) return;
        setList(exams);
        if (!demo)
          update((d) => {
            const r = followCalendar(d, exams);
            if (r.moved.length) window.setTimeout(() => toast(`${r.moved[0].title} moved to ${longDay(r.moved[0].date)}, as in MyCalendar`));
            return r.data;
          });
      })
      .catch(() => undefined);
    return () => void (live = false);
  }, [update, demo]);
  return list;
}

export function ExamDialogHost() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setId((e as CustomEvent<string>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return id === null ? null : createPortal(<ExamDialog id={id} onClose={() => setId(null)} />, document.body);
}

const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

function ExamDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, update } = useStore();
  const nav = useNav();
  const old = data.exams?.find((x) => x.id === id);
  const [x, setX] = useState<Pick<Exam, 'title' | 'date' | 'eventId' | 'folderIds' | 'skip' | 'restDays'>>(() => old ?? { title: '', date: '', folderIds: [], restDays: [] });
  const set = (p: Partial<typeof x>) => setX((v) => ({ ...v, ...p }));
  const events = useCalendarExams().filter((e) => e.id === x.eventId || !data.exams?.some((o) => o.eventId === e.id));
  const rows = useFolderRows('library').filter(({ f }) => x.folderIds.includes(f.id) || docsInFolder(data, f.id).length > 0);
  const lectures = useMemo(() => lecturesIn(data, x.folderIds), [data, x.folderIds]);
  const skip = new Set(x.skip);
  const covered = (fid: string) => {
    for (let p = data.folders.find((f) => f.id === fid)?.parentId; p; p = data.folders.find((f) => f.id === p)?.parentId) if (x.folderIds.includes(p)) return true;
    return false;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  const pick = (e: CalendarExam) => {
    const f = folderFor(data, e.title);
    set({ title: e.title, date: e.date, eventId: e.id, ...(f && !x.folderIds.length ? { folderIds: [f] } : {}) });
  };
  const ready = x.title.trim() && x.date && x.folderIds.length > 0;
  const save = () => {
    if (!ready) return;
    const now = Date.now();
    const exam: Exam = { ...old, ...x, title: x.title.trim(), skip: x.skip?.length ? x.skip : undefined, id: old?.id ?? uid('x'), createdAt: old?.createdAt ?? now, updatedAt: now };
    update((d) => ({ ...d, exams: old ? d.exams!.map((e) => (e.id === exam.id ? exam : e)) : [...(d.exams ?? []), exam] }));
    onClose();
    nav.openStudy('exam', exam.id);
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal ex-modal" role="dialog" aria-modal="true" aria-label={old ? 'Edit exam' : 'New exam'} onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{old ? 'Edit exam' : 'New exam'}</h2>
        {events.length > 0 && (
          <div className="ex-events">
            <p className="fp-k">From MyCalendar</p>
            {events.slice(0, 5).map((e) => (
              <button key={e.id} type="button" className={`ex-event ${x.eventId === e.id ? 'on' : ''}`} aria-pressed={x.eventId === e.id} onClick={() => pick(e)}>
                <Icon name="calendar" size={15} />
                <b>{e.title}</b>
                <span>{longDay(e.date)}</span>
              </button>
            ))}
          </div>
        )}
        <div className="ex-two">
          <label>
            <span className="fp-k">Name</span>
            <input className="fp-title" autoFocus={!old && !events.length} value={x.title} placeholder="Linear Algebra exam" onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label>
            <span className="fp-k">Day</span>
            <input className="fp-title" type="date" min={old ? undefined : todayKey()} value={x.date} onChange={(e) => set({ date: e.target.value, eventId: undefined })} />
          </label>
        </div>
        <p className="fp-k">What it covers</p>
        <div className="ex-folders">
          {rows.map(({ f, depth }) => {
            const inside = covered(f.id);
            return (
              <label key={f.id} style={{ paddingLeft: 10 + depth * 18 }} className={inside ? 'in' : ''}>
                <input type="checkbox" checked={inside || x.folderIds.includes(f.id)} disabled={inside} onChange={(e) => set({ folderIds: e.target.checked ? [...x.folderIds, f.id] : x.folderIds.filter((i) => i !== f.id) })} />
                {f.name}
              </label>
            );
          })}
          {!rows.length && <p className="ul-none">No Library folder with documents yet.</p>}
        </div>
        {lectures.length > 0 && (
          <details className="ex-lectures">
            <summary>
              {lectures.filter((l) => !lectureIds(l).every((i) => skip.has(i))).length} of {lectures.length} {lectures.length === 1 ? 'lecture' : 'lectures'}
            </summary>
            <div className="ex-folders">
              {lectures.map((l) => {
                const ids = lectureIds(l);
                const off = ids.every((i) => skip.has(i));
                return (
                  <label key={l.id}>
                    <input type="checkbox" checked={!off} onChange={() => set({ skip: off ? (x.skip ?? []).filter((i) => !ids.includes(i)) : [...(x.skip ?? []), ...ids] })} />
                    {l.title}
                  </label>
                );
              })}
            </div>
          </details>
        )}
        <p className="fp-k">Days off</p>
        <div className="ex-week">
          {WEEK.map(([n, label]) => {
            const on = !!x.restDays?.includes(n);
            return (
              <button key={n} type="button" aria-pressed={on} className={on ? 'on' : ''} disabled={!on && (x.restDays?.length ?? 0) >= 6} onClick={() => set({ restDays: on ? x.restDays!.filter((d) => d !== n) : [...(x.restDays ?? []), n] })}>
                {label}
              </button>
            );
          })}
        </div>
        <div className="modal-acts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready}>
            {old ? 'Save' : 'Make the plan'}
          </button>
        </div>
      </form>
    </div>
  );
}
