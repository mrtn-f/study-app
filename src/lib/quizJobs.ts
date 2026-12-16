/*
 * Creating a quiz with Claude in the background: reads the chosen notes / PDFs (PDF text via pdf.js), posts them to
 * /api/claude/quiz and adds the QuizSet when the answer arrives. Running / failed jobs show as cards on the Quizzes page.
 */
import type { Dataset, Item, QuizSet } from '../types';
import { uid } from './ids';
import { api, fileUrl } from './api';
import { commonFolder, quizFromMarkdown } from './quizzes';

/* ------------------------------------------------------------------ reading the documents */

async function pdfText(item: Item, maxChars: number): Promise<string> {
  if (!item.fileId) return '';
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc ||= worker;
  const doc = await pdfjs.getDocument({ url: fileUrl(item.fileId, item.mime) }).promise;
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

/* ------------------------------------------------------------------ background jobs */

export interface QuizRequest {
  itemIds: string[];
  count: number;
  /** '' = same language as the documents */
  language: string;
  extra: string;
  title?: string;
}

export interface QuizJob {
  id: string;
  title: string;
  folderId: string | null;
  state: 'running' | 'error';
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
  onDone?: (quiz: QuizSet) => void,
): Promise<void> {
  const items = req.itemIds.map((id) => data.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const folderId = commonFolder(data, items);
  const job: QuizJob = {
    id: uid('job'),
    title: req.title || (items.length === 1 ? `${items[0].title.replace(/\.pdf$/i, '')} quiz` : `Quiz on ${items.length} documents`),
    folderId,
    state: 'running',
    startedAt: Date.now(),
  };
  jobs = [...jobs, job];
  emit();
  try {
    const docs = await readDocs(items);
    if (!docs.some((x) => x.text.trim())) throw new Error('These documents have no readable text (scanned PDFs need text to make a quiz).');
    const r = await api<{ markdown?: string; error?: string }>('/api/claude/quiz', {
      method: 'POST',
      json: { docs, count: req.count, language: req.language, extra: req.extra, title: req.title },
    });
    if (!r.markdown) throw new Error(r.error || 'Claude sent no quiz.');
    let made: QuizSet | undefined;
    update((d) => {
      const { quiz } = quizFromMarkdown(d, r.markdown!, { sources: items, title: req.title, folderId, origin: 'Claude' });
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
