/* Writing a summary or exercises in the background, like a quiz (lib/quizJobs.ts); on iPad / iPhone it waits for the Mac. */
import type { ClaudeWish, Dataset, Item } from '../types';
import { uid } from './ids';
import { api, type ClaudeStatus } from './api';
import { allPdfTexts } from './pdfText';
import { pagePicture, pageSheets } from './pdfSheets';
import { uploadFile } from './api';
import { workingDiagrams } from './mermaid';
import { addWish, dropWish } from './wishes';
import { addMade, buildExercises, buildReview, buildSummary, madeTitle, material, picturedPlaces, placesOf, writable, type MadeKind } from './writer';
import { NATIVE } from '../native/platform';

export interface WriteRequest {
  kind: MadeKind;
  itemIds: string[];
  /** exercises: how many problems */
  count: number;
  /** '' = same language as the documents */
  language: string;
  extra: string;
  /** a note to write over */
  replace?: string;
}

export interface WriteJob {
  id: string;
  title: string;
  req: WriteRequest;
  error?: string;
}

let jobs: WriteJob[] = [];
const subs = new Set<() => void>();
const emit = (next: WriteJob[]) => {
  jobs = next;
  subs.forEach((f) => f());
};
export const writeJobs = {
  list: () => jobs,
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
  dismiss: (id: string) => emit(jobs.filter((j) => j.id !== id)),
};

const sourcesOf = (d: Dataset, ids: string[]): Item[] => ids.map((id) => d.items.find((i) => i.id === id)).filter(writable);

/** asks Claude and gives the finished note's text */
async function compose(d: Dataset, req: WriteRequest): Promise<{ content: string; foldLocks: string[]; from: string[] }> {
  const items = sourcesOf(d, req.itemIds);
  if (!items.length) throw new Error('These documents are gone.');
  const review = req.kind === 'review';
  const texts = await allPdfTexts(items);
  const places = placesOf(items, texts, undefined, review);
  if (!places.some((p) => p.text && !p.text.startsWith('(no text'))) throw new Error('There is no text to work from (a scanned PDF has none).');
  const r = await api<{ markdown?: string; error?: string }>('/api/claude/write', { method: 'POST', json: { kind: req.kind, material: material(places), count: req.count, language: req.language, extra: req.extra, ...(review ? { sheets: await pageSheets(items, places) } : {}) } });
  if (!r.markdown) throw new Error(r.error || 'Claude sent nothing.');
  if (review) {
    // the pages it wants to show, stored sharp; one that can't be made is left out
    const files = new Map<number, { id: string; ratio: number }>();
    for (const p of picturedPlaces(r.markdown, places)) {
      try {
        const id = uid('b');
        const { blob, ratio } = await pagePicture(items.find((i) => i.id === p.itemId)!, Number(p.section.slice(1)));
        await uploadFile(id, blob);
        files.set(p.n, { id, ratio });
      } catch {
        /* the review is worth more than the picture */
      }
    }
    const made = buildReview(r.markdown, places, files);
    return { ...made, content: await workingDiagrams(made.content), from: items.map((i) => i.id) };
  }
  return { ...(req.kind === 'summary' ? buildSummary(r.markdown, places) : buildExercises(r.markdown, places, req.count)), from: items.map((i) => i.id) };
}

/** `onDone(id)` = the note that was written; null = it waits for the Mac */
export async function write(data: Dataset, update: (fn: (d: Dataset) => Dataset) => void, req: WriteRequest, onDone?: (id: string | null) => void): Promise<void> {
  const job: WriteJob = { id: uid('job'), title: madeTitle(data, req.kind, sourcesOf(data, req.itemIds)), req };
  emit([...jobs, job]);
  try {
    if (NATIVE && (await api<ClaudeStatus>('/api/claude/status')).queue) {
      const { kind, itemIds, count, language, extra, replace } = req;
      update((d) => addWish(d, { id: uid('wish'), at: Date.now(), write: { kind, itemIds, title: job.title, count, language, extra, replace } }));
      writeJobs.dismiss(job.id);
      return onDone?.(null);
    }
    const made = await compose(data, req);
    let id = uid('it');
    update((d) => {
      const r = addMade(d, { id, kind: req.kind, replace: req.replace, ...made });
      id = r.id;
      return r.data;
    });
    writeJobs.dismiss(job.id);
    onDone?.(req.replace && data.items.some((i) => i.id === req.replace) ? req.replace : id);
  } catch (e) {
    emit(jobs.map((j) => (j.id === job.id ? { ...j, error: (e as Error).message } : j)));
  }
}

/** the id a waiting summary / exercises note gets */
export const writtenId = (w: ClaudeWish) => w.write?.replace ?? `made_${w.id}`;

/** the Mac writes a waiting one: gives the change that adds it and ends the waiting */
export async function writeMadeWish(data: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  const q = w.write!;
  const made = await compose(data, { count: 5, ...q });
  return (d) => {
    if (!d.wishes?.some((x) => x.id === w.id)) return d; // taken back meanwhile
    return dropWish(addMade(d, { id: `made_${w.id}`, kind: q.kind, replace: q.replace, ...made }).data, w.id);
  };
}
