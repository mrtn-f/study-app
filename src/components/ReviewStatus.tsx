/*
 * "To review": the chip in a document's bar, the window that links files to MyCalendar's uni tasks (openUniLink(ids),
 * mounted once in App) and the exchange with MyCalendar (<UniSync />). Rules in lib/uniLinks.ts.
 */
import { useEffect, useState } from 'react';
import type { Dataset, Item, UniTaskRef } from '../types';
import { useStore } from '../store';
import { api } from '../lib/api';
import { NATIVE } from '../native/platform';
import { linkLabel, linkTask, markForReview, markReviewed, othersOpen, pullUni, toReview, undoReviewed, unlinkTask, type UniState } from '../lib/uniLinks';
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
  if (!toReview(item)) return update((d) => markForReview(d, item.id));
  const links = (item.uniTasks ?? []).filter((l) => !l.done && !l.gone);
  update((d) => markReviewed(d, item.id));
  if (!links.length) return;
  const waiting = links.map((l) => ({ l, files: othersOpen(data, l.id, item.id) })).find((x) => x.files.length);
  const text = waiting
    ? `Reviewed. “${linkLabel(waiting.l)}” is checked off once ${waiting.files.length === 1 ? `“${waiting.files[0].title}”` : `${waiting.files.length} more files`} ${waiting.files.length === 1 ? 'is' : 'are'} reviewed too`
    : `Reviewed. ${links.length === 1 ? `“${linkLabel(links[0])}”` : `${links.length} uni tasks`} ${NATIVE ? 'will be checked off in MyCalendar when your Mac syncs' : 'checked off in MyCalendar'}`;
  toast(text, { label: 'Undo', run: () => update((d) => undoReviewed(d, item)) });
}

export function ReviewChip({ item, small }: { item: Item; small?: boolean }) {
  const { data, update } = useStore();
  const on = toReview(item);
  const task = item.uniTasks?.find((l) => !l.done && !l.gone && !l.passive);
  if (small && !on) return null;
  return (
    <button
      className={`tb-chip ${on ? 'on' : ''}`}
      title={on ? (task ? `Click when you have reviewed it: checks off “${linkLabel(task)}” in MyCalendar` : 'Click when you have reviewed it') : 'Shows in Up next on the start page'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => toggleReview(data, update, item)}
    >
      <Icon name="check" size={14} /> {on ? 'To review' : 'Mark for review'}
    </button>
  );
}

/** ticks MyCalendar's tasks for what was reviewed here and brings its uni tasks in: on start, every minute, when the
 *  window comes back and when a review is waiting. Only on the Mac; demo mode has its own sample tasks */
export function UniSync() {
  const { data, update, loaded, offline, demo } = useStore();
  const on = loaded && !offline && !demo && !NATIVE;
  const pending = data.items.flatMap((i) => (i.uniTasks ?? []).filter((l) => l.pending).map((l) => `${i.id}${l.id}${l.pending}${l.done ?? ''}`)).join();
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
