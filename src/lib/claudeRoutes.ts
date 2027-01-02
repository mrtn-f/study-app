/*
 * POST /api/claude/…: the request becomes a prompt, `ask` sends it, the answer becomes what the app expects. The same on the
 * Mac (server/api.ts) and on an iPad / iPhone with an API key (src/native/api.ts).
 */
import { parseSummary } from './asks';
import { namesPrompt, parseNames, parsePlaces, placesPrompt, type NamesBody, type PlacesBody } from './claudeFiles';
import { readLabels, type LabelsRequest } from './claudeLabels';
import { libraryAnswerPrompt, libraryWordsPrompt, parseWords, type LibraryAnswerBody } from './claudeLibrary';
import { askImages, askPrompt, askSummaryPrompt, cleanMarkdown, quizImages, quizPrompt, tailorPrompt, type AskFn, type AskRequestBody, type QuizRequestBody, type TailorRequest } from './claudePrompts';
import { acrossPrompt, type AcrossBody } from './projectAcross';
import { writeImages, writePrompt, type WriteRequestBody } from './claudeWrite';

/** a whole lecture explained, or a whole project, takes longer */
const REVIEW_MS = 20 * 60_000;

/** null = not a request to Claude */
export async function claudeRoute(path: string, body: unknown, ask: AskFn): Promise<{ status: number; body: unknown } | null> {
  const ok = (b: unknown) => ({ status: 200, body: b });
  const no = (error: string, status: number) => ({ status, body: { error } });
  try {
    switch (path) {
      case '/api/claude/tailor': {
        const { system, prompt } = tailorPrompt(body as TailorRequest);
        return ok({ markdown: cleanMarkdown(await ask(system, prompt)) });
      }
      case '/api/claude/quiz': {
        const r = body as QuizRequestBody;
        const { system, prompt } = quizPrompt(r);
        return ok({ markdown: cleanMarkdown(await ask(system, prompt, quizImages(r))) });
      }
      case '/api/claude/write': {
        const r = body as WriteRequestBody;
        const { system, prompt } = writePrompt(r);
        return ok({ markdown: cleanMarkdown(await ask(system, prompt, writeImages(r), r.kind === 'review' || r.kind === 'sheet' ? REVIEW_MS : undefined)) });
      }
      case '/api/claude/across': {
        const { system, prompt } = acrossPrompt(body as AcrossBody);
        return ok({ text: await ask(system, prompt, undefined, REVIEW_MS) });
      }
      case '/api/claude/library/words':
      case '/api/claude/library': {
        const r = body as LibraryAnswerBody;
        if (!r.question?.trim()) return no('Write a question first.', 400);
        const words = path.endsWith('words');
        const { system, prompt } = words ? libraryWordsPrompt(r) : libraryAnswerPrompt(r);
        const out = await ask(system, prompt);
        return ok(words ? { words: parseWords(out) } : { answer: out.trim() });
      }
      case '/api/claude/ask': {
        const r = body as AskRequestBody;
        if (!r.question?.trim()) return no('Write a question first.', 400);
        const { system, prompt } = askPrompt(r);
        return ok({ answer: (await ask(system, prompt, askImages(r))).trim() });
      }
      case '/api/claude/ask/summary': {
        const { system, prompt } = askSummaryPrompt(body as { question: string; answer: string });
        const s = parseSummary(await ask(system, prompt));
        return s ? ok({ question: s.q, answer: s.a }) : no('Claude’s summary could not be read. Try again.', 502);
      }
      case '/api/claude/labels':
        return ok({ labels: await readLabels(body as LabelsRequest, ask) });
      case '/api/claude/names': {
        const r = body as NamesBody;
        if (!r.files?.length) return no('No files to read', 400);
        const { system, prompt, images } = namesPrompt(r);
        return ok({ names: parseNames(await ask(system, prompt, images), r.files.length) });
      }
      case '/api/claude/places': {
        const r = body as PlacesBody;
        if (!r.files?.length || !r.places?.length) return no('Nothing to sort', 400);
        const { system, prompt } = placesPrompt(r);
        return ok({ places: parsePlaces(await ask(system, prompt), r.files.length, r.places.length) });
      }
      default:
        return null;
    }
  } catch (e) {
    return no((e as Error).message, 502);
  }
}
