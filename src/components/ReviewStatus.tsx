/*
 * "Marked for review" and "Finished": the chip in a document's bar, the window that links files to MyCalendar's uni tasks (openUniLink(ids),
 * mounted once in App) and the exchange with MyCalendar (<UniSync />). Rules in lib/uniLinks.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dataset, Item, UniTaskRef } from '../types';
import { useStore } from '../store';
import { api } from '../lib/api';
import { todayKey } from '../lib/ids';
import { fileDue, finishFile } from '../lib/projectPlan';
import { NATIVE } from '../native/platform';
import { linkLabel, linkTask, markForReview, othersOpen, pullUni, waitingLinks, undoReviewed, unlinkTask, type UniState } from '../lib/uniLinks';
import { Icon } from './Icon';
import { toast } from './Toast';

const EVENT = 'mystudy:uni-link';
const REFRESH = 'mystudy:uni-refresh';
let handoff: string[] = [];
export function openUniLink(itemIds: string[]) {
  handoff = itemIds;
  window.dispatchEvent(new Event(EVENT));
}

type Update = (fn: (d: Dataset) => Dataset) => void;

/** marks a document reviewed (and its uni tasks done) or for review; says what happens in MyCalendar */
export function toggleReview(data: Dataset, update: Update, item: Item) {
  if (!fileDue(data, item)) return update((d) => markForReview(d, item.id));
  const links = (item.uniTasks ?? []).filter((l) => !l.done && !l.gone);
  update((d) => finishFile(d, item.id));
  if (!links.length) return;
  const waiting = links.map((l) => ({ l, files: othersOpen(data, l.id, item.id) })).find((x) => x.files.length);
  const text = waiting
    ? `Finished. “${linkLabel(waiting.l)}” is checked off once ${waiting.files.length === 1 ? `“${waiting.files[0].title}”` : `${waiting.files.length} more files`} ${waiting.files.length === 1 ? 'is' : 'are'} reviewed too`
    : `Finished. ${links.length === 1 ? `“${linkLabel(links[0])}”` : `${links.length} uni tasks`} ${NATIVE ? 'will be checked off in MyCalendar when your Mac syncs' : 'checked off in MyCalendar'}`;
  toast(text, { label: 'Undo', run: () => update((d) => unfinish(d, data, item.id)) });
}

/** fileDue, worked out again only when something it depends on has changed (typing in a note changes the dataset each time) */
export function useFileDue(item: Item | undefined): boolean {
  const { data } = useStore();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => !!item && fileDue(data, item), [item?.id, item?.reviewDue, item?.uniTasks, item?.readAt, data.projects, data.cards, data.reviews]);
}
/** a document has its button in the bar only while it is marked or due, and for the rest of the day it was finished. Otherwise
 *  "Mark for review" is in its menu, in the right-click menu and in ⌘K */
export function useReviewShown(item: Item | undefined): boolean {
  return useFileDue(item) || !!(item && doneToday(item));
}
const doneToday = (item: Item) => !!item.reviewedAt && todayKey(new Date(item.reviewedAt)) === todayKey();
/** "Finish" → "Finished". A document that its project has planned for today is marked by itself */
export function ReviewChip({ item }: { item: Item }) {
  const { data, update } = useStore();
  const on = useFileDue(item);
  const finished = !on && doneToday(item);
  // as it was before "Finished", to take that back
  const before = useRef<Dataset | null>(null);
  const task = item.uniTasks?.find((l) => !l.done && !l.gone && !l.passive);
  if (!on && !finished) return null;
  const click = () => {
    if (finished) return update((d) => (before.current ? unfinish(d, before.current, item.id) : markForReview(d, item.id)));
    if (on) before.current = data;
    toggleReview(data, update, item);
  };
  return (
    <button
      className={`tb-chip rv ${on ? 'on' : ''} ${finished ? 'fin' : ''}`}
      title={finished ? 'Click to open it again' : (task ? `Click when you are finished: checks off “${linkLabel(task)}” in MyCalendar` : 'Click when you are finished: it leaves the list of what is due')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={click}
    >
      {finished ? <Icon name="check" size={14} stroke={2.6} /> : <i className="rv-o" aria-hidden="true" />}
      <span>{finished ? 'Finished' : 'Finish'}</span>
    </button>
  );
}
/** the document and its lecture are as they were */
function unfinish(d: Dataset, before: Dataset, id: string): Dataset {
  const was = before.items.find((i) => i.id === id);
  const out = was ? undoReviewed(d, was) : d;
  const p = before.projects?.find((x) => x.sessions.some((s) => s.itemIds?.includes(id)));
  const s = p?.sessions.find((x) => x.itemIds?.includes(id));
  return {
    ...out,
    items: out.items.map((i) => (i.id === id || s?.itemIds?.includes(i.id) ? { ...i, readAt: before.items.find((y) => y.id === i.id)?.readAt } : i)),
    projects: s ? out.projects?.map((x) => (x.id === p!.id ? { ...x, sessions: x.sessions.map((y) => (y.id === s.id ? { ...y, done: s.done } : y)) } : x)) : out.projects,
  };
}

/** ticks MyCalendar's tasks for what was reviewed here and brings its uni tasks in: on start, every minute, when the
 *  window comes back and when a review is waiting. Only on the Mac; demo mode has its own sample tasks */
export function UniSync() {
  const { data, update, loaded, offline, demo } = useStore();
  const on = loaded && !offline && !demo && !NATIVE;
  const pending = waitingLinks(data);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const run = () =>
      api<{ connected: boolean; tasks: UniState[] }>('/api/calendar/uni')
        .then((r) => live && r.connected && update((d) => pullUni(d, r.tasks)))
        .catch(() => undefined);
    // a waiting review is saved first (store.tsx saves after 0.4 s), then written to MyCalendar
    const first = window.setTimeout(run, pending ? 1500 : 0);
    const every = window.setInterval(run, 60_000);
    window.addEventListener('focus', run);
    window.addEventListener(REFRESH, run);
    return () => {
      live = false;
      window.clearTimeout(first);
      window.clearInterval(every);
      window.removeEventListener('focus', run);
      window.removeEventListener(REFRESH, run);
    };
  }, [on, pending, update]);
  return null;
}

export function UniLinkHost() {
  const [ids, setIds] = useState<string[] | null>(null);
  useEffect(() => {
    const show = () => {
      setIds(handoff);
      window.dispatchEvent(new Event(REFRESH));
    };
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return ids?.length ? <UniLinkDialog ids={ids} onClose={() => setIds(null)} /> : null;
}

const day = (iso?: string) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '');

function UniLinkDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { data, update } = useStore();
  const [q, setQ] = useState('');
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const files = data.items.filter((i) => ids.includes(i.id));
  if (!files.length) return null;
  const tasks = data.uniTasks ?? [];
  const known = new Set(tasks.map((t) => t.id));
  // links to tasks that are done or gone stay visible, so they can be taken off
  const old = [...new Map(files.flatMap((i) => i.uniTasks ?? []).filter((l) => !known.has(l.id)).map((l) => [l.id, l])).values()];
  const linked = (id: string) => files.every((i) => i.uniTasks?.some((l) => l.id === id));
  const needle = q.trim().toLowerCase();
  const shown = [...tasks, ...old].filter((t) => !needle || `${t.title} ${t.course ?? ''} ${t.kind ?? ''}`.toLowerCase().includes(needle));
  const courses = [...new Set(shown.map((t) => t.course ?? ''))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b));
  const row = (t: UniTaskRef & { done?: number; gone?: boolean }) => {
    const on = linked(t.id);
    return (
      <label key={t.id} className="ul-row">
        <input type="checkbox" checked={on} onChange={() => update((d) => (on ? unlinkTask(d, ids, t.id) : linkTask(d, ids, t)))} />
        <b>{t.title}</b>
        <span>{t.gone ? 'no longer in MyCalendar' : !known.has(t.id) ? 'done' : [t.kind, t.due ? `due ${day(t.due)}` : day(t.date), t.passive ? 'passive' : ''].filter(Boolean).join(' · ')}</span>
      </label>
    );
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ul-modal" role="dialog" aria-modal="true" aria-label="Link to a uni task">
        <h2>Link {files.length === 1 ? `“${files[0].title}”` : `${files.length} files`} to a uni task</h2>
        <p className="muted">
          {files.length === 1 ? 'It is' : 'They are'} to review while the task is active in MyCalendar. Reviewing {files.length === 1 ? 'it' : 'all of them'} checks the task off.
        </p>
        {tasks.length > 7 && <input className="fp-title" autoFocus placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />}
        {shown.length ? (
          <div className="ul-list">
            {courses.map((c) => (
              <section key={c}>
                <p className="fp-k">{c || 'Other tasks'}</p>
                {shown.filter((t) => (t.course ?? '') === c).map(row)}
              </section>
            ))}
          </div>
        ) : (
          <p className="ul-none">{needle ? 'No task matches.' : `No open uni tasks. They come from MyCalendar’s Uni page${NATIVE ? ' and reach this device through your Mac' : ''}.`}</p>
        )}
        <div className="modal-acts">
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
