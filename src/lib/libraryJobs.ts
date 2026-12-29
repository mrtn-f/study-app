/*
 * Asking the whole library: search words from Claude, the app's own search, Claude's answer from what was found. Runs in
 * the background (the window may be closed); on iPad / iPhone the question waits for the Mac (ClaudeWish.library).
 */
import type { ClaudeWish, Dataset, LibraryAsk } from '../types';
import { uid } from './ids';
import { api, type ClaudeStatus } from './api';
import { allPdfTexts } from './pdfText';
import { addWish, dropWish } from './wishes';
import { passagesText, pickPassages, readAnswer, searchTerms } from './libraryAsk';
import { NATIVE } from '../native/platform';

type Turn = { q: string; a: string };
type Update = (fn: (d: Dataset) => Dataset) => void;

export const NOTHING = 'Nothing in your library mentions this.';

export async function answerLibrary(d: Dataset, question: string, history: Turn[], step: (s: string) => void = () => {}): Promise<Pick<LibraryAsk, 'a' | 'sources'>> {
  step('Searching your library');
  const { words } = await api<{ words: string[] }>('/api/claude/library/words', { method: 'POST', json: { question, history } });
  const pdfs = d.items.filter((i) => i.kind === 'pdf' && i.fileId);
  const pdf = await allPdfTexts(d.items);
  const terms = searchTerms(question, words);
  const found = pickPassages(d, terms, { pdf });
  if (!found.length) {
    const blank = pdfs.filter((i) => !pdf.get(i.fileId!)?.some((t) => t.trim())).length;
    return { a: blank ? `${NOTHING} ${blank === 1 ? 'One PDF has' : `${blank} PDFs have`} no text to search.` : NOTHING, sources: [] };
  }
  step(`Reading ${found.length} ${found.length === 1 ? 'passage' : 'passages'}`);
  const r = await api<{ answer: string }>('/api/claude/library', { method: 'POST', json: { question, history, passages: passagesText(found) } });
  if (!r.answer?.trim()) throw new Error('Claude sent no answer.');
  return readAnswer(r.answer, found, terms);
}

export interface Running {
  id: string;
  q: string;
  step: string;
  history: Turn[];
  error?: string;
}

let running: Running[] = [];
const subs = new Set<() => void>();
const emit = (next: Running[]) => {
  running = next;
  subs.forEach((f) => f());
};
export const libraryJobs = {
  list: () => running,
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
  dismiss: (id: string) => emit(running.filter((r) => r.id !== id)),
};

/** asks; the answer is kept in `libraryAsks` under the returned id. `done` = it arrived (not for one that waits) */
export function askLibrary(data: Dataset, update: Update, question: string, history: Turn[], done?: (id: string) => void): string {
  const id = uid('la');
  const patch = (p: Partial<Running>) => emit(running.map((r) => (r.id === id ? { ...r, ...p } : r)));
  emit([...running, { id, q: question, step: 'Searching your library', history }]);
  void (async () => {
    try {
      if (NATIVE && (await api<ClaudeStatus>('/api/claude/status')).queue) {
        update((d) => addWish({ ...d, libraryAsks: [...(d.libraryAsks ?? []), { id, q: question, a: '', at: Date.now(), sources: [] }] }, { id: uid('wish'), at: Date.now(), library: { question, saveAs: id, ...(history.length ? { history } : {}) } }));
        return libraryJobs.dismiss(id);
      }
      const r = await answerLibrary(data, question, history, (step) => patch({ step }));
      update((d) => ({ ...d, libraryAsks: [...(d.libraryAsks ?? []), { id, q: question, at: Date.now(), ...r }] }));
      libraryJobs.dismiss(id);
      done?.(id);
    } catch (e) {
      patch({ error: (e as Error).message });
    }
  })();
  return id;
}

/** the Mac answers a waiting question */
export async function answerLibraryWish(data: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  const { question, saveAs, history } = w.library!;
  if (!data.libraryAsks?.some((x) => x.id === saveAs)) return (d) => dropWish(d, w.id);
  const r = await answerLibrary(data, question, history ?? []);
  return (d) => {
    if (!d.wishes?.some((x) => x.id === w.id)) return d;
    return dropWish({ ...d, libraryAsks: d.libraryAsks?.map((x) => (x.id === saveAs ? { ...x, ...r } : x)) }, w.id);
  };
}

export const removeLibraryAsk = (d: Dataset, id: string): Dataset => ({ ...d, libraryAsks: d.libraryAsks?.filter((x) => x.id !== id), wishes: d.wishes?.filter((w) => w.library?.saveAs !== id) });
