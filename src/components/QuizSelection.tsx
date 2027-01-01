/*
 * What can be done to quizzes on the Quizzes page beyond taking them: selecting several (⌘-click, ⇧-click for a range,
 * "Select" for fingers, dragging across the Lectures view) with a bar at the bottom, and the small windows of the
 * right-click menu and that bar: rename, move to a folder, reset results, delete. Deleting anything asks first.
 */
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { QuizSet } from '../types';
import { useStore } from '../store';
import { BIN_DAYS, moveToBin, restore } from '../lib/bin';
import { moveQuizzes, renameQuiz, resetResults } from '../lib/quizzes';
import { mixSize } from '../lib/quizPage';
import { confirmDialog } from './Confirm';
import { FolderList, Popover } from './FolderPicker';
import { Icon } from './Icon';
import { toast } from './Toast';
import '../styles/notes-batch.css';

/** ⌘K "Select quizzes" (also when the page isn't open yet) */
export const SELECT_EVENT = 'mystudy:select-quizzes';
export const pendingSelect = { v: false };

const count = (n: number) => `${n} quiz${n === 1 ? '' : 'zes'}`;
type At = { left: number; bottom: number; top?: number };

export function useQuizSelection() {
  const { data, update } = useStore();
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState(false);
  const [anchor, setAnchor] = useState('');
  const ids = sel.filter((id) => data.quizSets.some((z) => z.id === id));
  const active = mode || ids.length > 0;
  const clear = useCallback(() => (setSel([]), setMode(false), setAnchor('')), []);
  const toggle = (id: string) => {
    setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    setAnchor(id);
  };
  const add = (more: string[]) => setSel((s) => [...new Set([...s, ...more])]);

  useEffect(() => {
    const start = () => ((pendingSelect.v = false), setMode(true));
    if (pendingSelect.v) start();
    window.addEventListener(SELECT_EVENT, start);
    return () => window.removeEventListener(SELECT_EVENT, start);
  }, []);
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.fp-pop, .modal-back')) clear();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, clear]);

  /** a click on a quiz: true when it picked it (then the quiz isn't started) */
  const pick = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; currentTarget: Element; preventDefault: () => void }, id: string) => {
    if (e.shiftKey && (anchor || active)) {
      // the range in the order shown, within the part of the page that was clicked
      const order = [...new Set([...e.currentTarget.closest('.qz-top, .pl-sets, .shelf-view')!.querySelectorAll<HTMLElement>('[data-quiz]')].map((x) => x.dataset.quiz!))];
      const from = order.indexOf(anchor);
      const to = order.indexOf(id);
      add(from < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1));
    } else if (e.metaKey || e.ctrlKey || active) toggle(id);
    else return false;
    e.preventDefault();
    return true;
  };

  /* ---------------------------------------------------------------- what can be done */
  const [renaming, setRenaming] = useState<{ at: At; quiz: QuizSet } | null>(null);
  const [moving, setMoving] = useState<{ at: At; ids: string[] } | null>(null);
  const titles = (list: string[]) => (list.length === 1 ? `“${data.quizSets.find((z) => z.id === list[0])?.title}”` : count(list.length));

  const remove = async (list: string[]) => {
    const one = list.length === 1;
    const ok = await confirmDialog({ title: `Delete ${one ? 'the quiz ' : ''}${titles(list)}?`, body: `${one ? 'The quiz and its' : 'The quizzes and their'} results go to the Bin for ${BIN_DAYS} days.`, ok: 'Delete', danger: true });
    if (!ok) return;
    const said = titles(list);
    const entries = list.map((id) => moveToBin(update, 'quiz', id));
    clear();
    toast(`${said} moved to the Bin`, { label: 'Undo', run: () => entries.forEach((e) => restore(update, e)) });
  };
  const taken = (list: string[]) => data.quizzes.some((q) => q.quizId && list.includes(q.quizId));
  const reset = async (list: string[]) => {
    const ok = await confirmDialog({ title: `Reset the results of ${titles(list)}?`, body: 'Every past score and unfinished attempt is deleted. The questions stay.', ok: 'Reset', danger: true });
    if (!ok) return;
    const { removed } = resetResults(data, list);
    update((d) => resetResults(d, list).data);
    toast('Results reset', { label: 'Undo', run: () => update((d) => ({ ...d, quizzes: [...d.quizzes, ...removed.filter((r) => !d.quizzes.some((q) => q.id === r.id))] })) });
  };

  const windows = (
    <>
      {renaming && (
        <Popover at={renaming.at} onClose={() => setRenaming(null)} width={280} sheet="Rename quiz">
          <form
            className="dm-rename"
            onSubmit={(e) => {
              e.preventDefault();
              const title = new FormData(e.currentTarget).get('title') as string;
              update((d) => renameQuiz(d, renaming.quiz.id, title));
              setRenaming(null);
            }}
          >
            <p className="fp-k">Rename</p>
            <input name="title" className="fp-title" defaultValue={renaming.quiz.title} autoFocus onFocus={(e) => e.currentTarget.select()} aria-label="Quiz title" />
            <div className="qz-rename-acts">
              <button className="btn primary small">Rename ↵</button>
            </div>
          </form>
        </Popover>
      )}
      {moving && (
        <Popover at={moving.at} onClose={() => setMoving(null)} width={260} sheet="Move quizzes">
          <p className="fp-k">Move {titles(moving.ids)} to</p>
          <FolderList
            space="library"
            value={(moving.ids.length === 1 ? data.quizSets.find((z) => z.id === moving.ids[0])?.folderId : undefined) as string | null}
            noneLabel="No folder"
            onPick={(folderId) => {
              update((d) => moveQuizzes(d, moving.ids, folderId));
              toast(`Moved ${titles(moving.ids)} to ${data.folders.find((f) => f.id === folderId)?.name ?? 'no folder'}`);
              setMoving(null);
              clear();
            }}
          />
        </Popover>
      )}
    </>
  );

  return { ids, active, has: (id: string) => ids.includes(id), pick, toggle, add, clear, start: () => setMode(true), taken, remove, reset, rename: setRenaming, move: setMoving, windows };
}
export type QuizSelection = ReturnType<typeof useQuizSelection>;

/** the bar with what can be done to the selected quizzes */
export function QuizSelectionBar({ sel, mix }: { sel: QuizSelection; mix: (ids: string[]) => void }) {
  const { data } = useStore();
  if (!sel.active) return null;
  const n = sel.ids.length;
  return createPortal(
    <div className="ns-bar" role="toolbar" aria-label="Selected quizzes">
      <b className="ns-count">{n ? `${n} selected` : 'Pick quizzes'}</b>
      <button
        className="ns-btn"
        onClick={() => sel.add([...document.querySelectorAll<HTMLElement>('.quizzes .pl-sets [data-quiz], .quizzes .shelf-view [data-quiz]')].map((x) => x.dataset.quiz!))}
      >
        Select all
      </button>
      <span className="ns-sep" />
      <button className="ns-btn" disabled={n < 2} onClick={() => mix(sel.ids)} title={n > 1 ? `${mixSize(data, sel.ids)} questions` : 'Pick two or more'}>
        <Icon name="layers" size={14} /> Mix
      </button>
      <button className="ns-btn" disabled={!n} onClick={(e) => sel.move({ at: e.currentTarget.getBoundingClientRect(), ids: sel.ids })}>
        <Icon name="folder" size={14} /> Move…
      </button>
      <button className="ns-btn" disabled={!sel.taken(sel.ids)} onClick={() => void sel.reset(sel.ids)}>
        <Icon name="undo" size={14} /> Reset results
      </button>
      <button className="ns-btn danger" disabled={!n} onClick={() => void sel.remove(sel.ids)}>
        <Icon name="trash" size={14} /> Delete
      </button>
      <button className="ns-x" onClick={sel.clear} aria-label="Stop selecting" title="Stop selecting (Esc)">
        <Icon name="x" size={14} stroke={2.4} />
      </button>
    </div>,
    document.body,
  );
}
