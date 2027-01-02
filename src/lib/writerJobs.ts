/* Writing a summary or exercises in the background, like a quiz (lib/quizJobs.ts); on iPad / iPhone it waits for the Mac. */
import type { ClaudeWish, Dataset, Item } from '../types';
import { uid } from './ids';
import { api, type ClaudeStatus } from './api';
import { allPdfTexts } from './pdfText';
import { pagePicture, pageSheets } from './pdfSheets';
import { uploadFile } from './api';
import { workingDiagrams } from './mermaid';
import { addWish, dropWish } from './wishes';
import { growGlossary, oldSheet, overviewDocs, termsIn } from './projectAcross';
import { growOverview, linkSections, nothingNew, numbered } from './overview';
import { addGrown, addMade, buildExercises, buildReview, buildSummary, KIND_NAME, madeTitle, material, picturedPlaces, placesOf, writable, type MadeKind } from './writer';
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

/** signs of the documents an overview of a whole project is made from */
const OVERVIEW_BUDGET = 360_000;

/** asks Claude and gives the finished note's text */
async function compose(d: Dataset, req: WriteRequest, have?: string): Promise<{ content: string; foldLocks: string[]; from: string[] }> {
  const items = sourcesOf(d, req.itemIds);
  if (!items.length) throw new Error('These documents are gone.');
  const review = req.kind === 'review';
  const texts = await allPdfTexts(items);
  const places = placesOf(items, texts, req.kind === 'sheet' ? OVERVIEW_BUDGET : undefined, review);
  if (!places.some((p) => p.text && !p.text.startsWith('(no text'))) throw new Error('There is no text to work from (a scanned PDF has none).');
  // the overview goes along with its links as numbers, and they come back as the same links
  const known = req.kind === 'sheet' && have ? numbered(have) : undefined;
  const r = await api<{ markdown?: string; error?: string }>('/api/claude/write', { method: 'POST', json: { kind: req.kind, material: material(places), count: req.count, language: req.language, extra: req.extra, have: known?.text ?? have, ...(review ? { sheets: await pageSheets(items, places) } : {}) } });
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
  return { ...(req.kind === 'exercises' ? buildExercises(r.markdown, places, req.count) : buildSummary(r.markdown, [...places, ...(known?.places ?? [])])), from: items.map((i) => i.id) };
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
  const q = { ...w.write! };
  const old = q.grow ? data.items.find((i) => i.id === q.replace) : undefined;
  const project = data.projects?.find((x) => x.id === w.project?.id);
  // the overview is written from everything when it is asked for as a whole, when there is none yet and when it is still a look-up sheet
  const anew = q.kind === 'sheet' && q.grow && (q.anew || !old?.content?.trim() || oldSheet(data, project, old.content));
  if (anew && w.project?.sessionId && project) q.itemIds = overviewDocs(data, project).map((i) => i.id);
  const have = anew || !old ? undefined : q.kind === 'glossary' ? termsIn(old.content ?? '').join(', ') : q.kind === 'sheet' ? old.content : undefined;
  const made = await compose(data, { count: 5, ...q }, have);
  if (q.grow)
    return (d) => {
      if (!d.wishes?.some((x) => x.id === w.id)) return d;
      const p = d.projects?.find((x) => x.id === w.project?.id);
      const was = d.items.find((i) => i.id === q.replace)?.content ?? '';
      const content = q.kind === 'glossary' ? growGlossary(was, made.content) : nothingNew(made.content) ? was : linkSections(anew ? made.content : growOverview(was, made.content));
      // lectures that waited for their turn are in an overview made from everything
      const inIt = (x: ClaudeWish) => anew && x.id !== w.id && x.project?.id === w.project?.id && x.write?.kind === 'sheet' && !x.write.anew && x.write.itemIds.every((i) => made.from.includes(i));
      return dropWish(addGrown({ ...d, wishes: d.wishes.filter((x) => !inIt(x)) }, { id: q.replace!, kind: q.kind, from: made.from, content, title: `${KIND_NAME[q.kind]}: ${p?.title ?? q.title}`, folderId: p?.folderId }), w.id);
    };
  return (d) => {
    if (!d.wishes?.some((x) => x.id === w.id)) return d; // taken back meanwhile
    return dropWish(addMade(d, { id: `made_${w.id}`, kind: q.kind, replace: q.replace, ...(w.project && !w.project.sessionId ? { title: q.title, folderId: d.projects?.find((p) => p.id === w.project!.id)?.folderId } : {}), ...made }).data, w.id);
  };
}
