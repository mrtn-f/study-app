/*
 * Creating a quiz with Claude in the background: reads the chosen notes / PDFs (PDF text via pdf.js), posts them to
 * /api/claude/quiz and adds the QuizSet when the answer arrives. Running / failed jobs show as cards on the Quizzes page.
 */
import { cardsAbout } from './studyStyle';
import { drawnCards } from './drawPicture';
import type { ClaudeWish, Dataset, Item, QuizSet } from '../types';
import { uid } from './ids';
import { api, fileUrl, uploadFile, type ClaudeStatus } from './api';
import { imageSrc } from './markdown';
import { pictureData } from './pictureData';
import { addWish, dropWish } from './wishes';
import { NATIVE } from '../native/platform';
import { commonFolder, quizFromMarkdown } from './quizzes';

/* ------------------------------------------------------------------ reading the documents */

async function pdfText(item: Item, maxChars: number): Promise<string> {
  if (!item.fileId) return '';
  return pdfSourceText({ url: fileUrl(item.fileId, item.mime) }, maxChars);
}

async function pdfSourceText(src: { url: string } | { data: ArrayBuffer }, maxChars: number): Promise<string> {
  const { pdfjs } = await import('./pdfjs');
  const doc = await pdfjs.getDocument(src).promise;
  let out = '';
  for (let p = 1; p <= doc.numPages && out.length < maxChars; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    out += `\n[page ${p}]\n` + tc.items.map((t) => ('str' in t ? t.str : '')).join(' ');
  }
  void doc.cleanup();
  return out.slice(0, maxChars);
}

export interface QuizDoc {
  title: string;
  kind: 'note' | 'pdf';
  text: string;
}

export async function readDocs(items: Item[], budget = 160_000): Promise<QuizDoc[]> {
  const each = Math.max(8_000, Math.floor(budget / Math.max(1, items.length)));
  const out: QuizDoc[] = [];
  for (const i of items) {
    if (i.kind === 'note') out.push({ title: i.title, kind: 'note', text: (i.content ?? '').slice(0, each) });
    else if (i.kind === 'pdf') {
      try {
        out.push({ title: i.title, kind: 'pdf', text: await pdfText(i, each) });
      } catch {
        out.push({ title: i.title, kind: 'pdf', text: '' });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ context dropped into Create quiz */

/** a file or text the user adds as context: example questions to imitate, or the material itself */
export interface QuizContext {
  id: string;
  name: string;
  kind: 'text' | 'image';
  text?: string;
  mime?: string;
  /** image: base64 without the data: prefix */
  data?: string;
  /** image: data URL for the thumbnail */
  preview?: string;
}

const MAX_IMAGE = 4.5 * 1024 * 1024;

/** reads a dropped / chosen file: images as base64, PDFs and text files as text; null = can't be used */
export async function readContextFile(file: File): Promise<QuizContext | { error: string }> {
  const id = uid('ctx');
  if (file.type.startsWith('image/')) {
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return { error: `${file.name}: use PNG, JPEG, GIF or WebP images` };
    if (file.size > MAX_IMAGE) return { error: `${file.name} is larger than 4.5 MB` };
    const url = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
    return { id, name: file.name, kind: 'image', mime: file.type, data: url.split(',')[1], preview: url };
  }
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const text = await pdfSourceText({ data: await file.arrayBuffer() }, 40_000).catch(() => '');
    return text.trim() ? { id, name: file.name, kind: 'text', text } : { error: `${file.name} has no readable text` };
  }
  if (file.type.startsWith('text/') || /\.(md|markdown|txt|csv|tsv|json|tex)$/i.test(file.name)) {
    return { id, name: file.name, kind: 'text', text: (await file.text()).slice(0, 40_000) };
  }
  return { error: `${file.name}: only images, PDFs and text files can be used as context` };
}

/* ------------------------------------------------------------------ background jobs */

export interface QuizRequest {
  itemIds: string[];
  count: number;
  /** '' = same language as the documents */
  language: string;
  extra: string;
  title?: string;
  context?: QuizContext[];
}

export interface QuizJob {
  id: string;
  title: string;
  folderId: string | null;
  /** the documents it is about */
  itemIds: string[];
  /** waiting = asked on the iPad / iPhone, the Mac writes it (lib/wishes.ts) */
  state: 'running' | 'error' | 'waiting';
  error?: string;
  startedAt: number;
}

let jobs: QuizJob[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const quizJobs = {
  list: () => jobs,
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
  dismiss(id: string) {
    jobs = jobs.filter((j) => j.id !== id);
    emit();
  },
};

/** asks Claude for a quiz on the chosen documents and adds it to the dataset when it arrives */
export async function createQuiz(
  data: Dataset,
  update: (fn: (d: Dataset) => Dataset) => void,
  req: QuizRequest,
  onDone?: (quiz: QuizSet | null) => void,
): Promise<void> {
  const items = req.itemIds.map((id) => data.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const folderId = commonFolder(data, items);
  const job: QuizJob = {
    id: uid('job'),
    title:
      req.title ||
      (items.length === 1 ? `${items[0].title.replace(/\.pdf$/i, '')} quiz` : items.length ? `Quiz on ${items.length} documents` : 'Quiz from your context'),
    folderId,
    itemIds: items.map((i) => i.id),
    state: 'running',
    startedAt: Date.now(),
  };
  jobs = [...jobs, job];
  emit();
  try {
    // iPad / iPhone: it waits for the Mac; attached pictures go along as files
    if (NATIVE && (await api<ClaudeStatus>('/api/claude/status')).queue) {
      const context: NonNullable<ClaudeWish['quiz']>['context'] = [];
      for (const c of req.context ?? []) {
        if (c.kind === 'text') context.push({ name: c.name, kind: 'text', text: c.text });
        else if (c.preview) {
          const fileId = uid('f');
          const blob = await (await fetch(c.preview)).blob();
          await uploadFile(fileId, blob);
          context.push({ name: c.name, kind: 'image', mime: c.mime, fileId });
        }
      }
      update((d) => addWish(d, { id: uid('wish'), at: Date.now(), quiz: { title: job.title, itemIds: job.itemIds, count: req.count, language: req.language, extra: req.extra, wanted: req.title, ...(context.length ? { context } : {}) } }));
      jobs = jobs.filter((j) => j.id !== job.id);
      emit();
      return onDone?.(null);
    }
    const docs = await readDocs(items);
    const context = (req.context ?? []).map(({ name, kind, text, mime, data }) => ({ name, kind, text, mime, data }));
    if (!docs.some((x) => x.text.trim()) && !context.length) throw new Error('These documents have no readable text (scanned PDFs need text to make a quiz).');
    const r = await api<{ markdown?: string; error?: string }>('/api/claude/quiz', {
      method: 'POST',
      json: { docs, context, count: req.count, language: req.language, extra: req.extra, title: req.title, cards: cardsAbout(data, job.itemIds) },
    });
    if (!r.markdown) throw new Error(r.error || 'Claude sent no quiz.');
    const markdown = await drawnCards(r.markdown);
    let made: QuizSet | undefined;
    update((d) => {
      const { quiz } = quizFromMarkdown(d, markdown, { sources: items, title: req.title, folderId, origin: 'Claude' });
      if (!quiz.questions.length) return d;
      made = quiz;
      return { ...d, quizSets: [...d.quizSets, quiz] };
    });
    if (!made) throw new Error('Claude’s answer had no questions in Card Markdown.');
    jobs = jobs.filter((j) => j.id !== job.id);
    emit();
    onDone?.(made);
  } catch (e) {
    jobs = jobs.map((j) => (j.id === job.id ? { ...j, state: 'error', error: (e as Error).message } : j));
    emit();
  }
}

/** the waiting quizzes as jobs for the Quizzes page */
export const wishJobs = (d: Dataset): QuizJob[] =>
  (d.wishes ?? []).flatMap((w) =>
    w.quiz
      ? [{ id: w.id, title: w.quiz.title, folderId: commonFolder(d, d.items.filter((i) => w.quiz!.itemIds.includes(i.id))), itemIds: w.quiz.itemIds, state: w.error ? ('error' as const) : ('waiting' as const), error: w.error, startedAt: w.at }]
      : [],
  );

/** the Mac writes a waiting quiz: gives the change that adds it and ends the waiting */
export async function writeWish(data: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  const q = w.quiz!;
  const items = q.itemIds.map((id) => data.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const docs = await readDocs(items);
  // old exams are read as models, not as material
  const like = q.exam?.like?.length ? (await readDocs(q.exam.like.flatMap((id) => data.items.find((i) => i.id === id) ?? []))).filter((x) => x.text.trim()) : [];
  const context = await Promise.all(
    (q.context ?? []).map(async (c) => (c.fileId ? { name: c.name, kind: c.kind, ...(await pictureData(imageSrc(`file:${c.fileId}`))) } : { name: c.name, kind: c.kind, text: c.text })),
  );
  if (!docs.some((x) => x.text.trim()) && !context.length) throw new Error('These documents have no readable text.');
  const r = await api<{ markdown?: string; error?: string }>('/api/claude/quiz', { method: 'POST', json: { docs, context: [...context, ...like.map((x) => ({ name: `Old exam: ${x.title}`, kind: 'text' as const, text: x.text }))], count: q.count, language: q.language, extra: q.extra, style: q.style, title: q.wanted, cards: cardsAbout(data, q.itemIds), ...(q.exam ? { exam: { minutes: q.exam.minutes, like: like.length > 0 } } : {}) } });
  if (!r.markdown) throw new Error(r.error || 'Claude sent no quiz.');
  const markdown = await drawnCards(r.markdown);
  if (!quizFromMarkdown(data, markdown, { sources: items }).quiz.questions.length) throw new Error('Claude’s answer had no questions.');
  return (d) => {
    if (!d.wishes?.some((x) => x.id === w.id)) return d; // taken back meanwhile
    const { quiz } = quizFromMarkdown(d, markdown, { sources: items, title: q.wanted, folderId: commonFolder(d, items), origin: 'Claude' });
    const made = { ...quiz, id: `quiz_${w.id}`, ...(q.exam ? { exam: { minutes: q.exam.minutes } } : {}) };
    return dropWish({ ...d, quizSets: [...d.quizSets.filter((z) => z.id !== made.id), made] }, w.id);
  };
}
