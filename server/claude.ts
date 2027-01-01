/*
 * Claude inside MyStudy — the "Deck Tailor" in the Flashcard Workshop.
 *
 * Two ways to reach Claude, picked automatically (Settings → Claude shows which one is active):
 *   1. the Claude Code CLI on this Mac (`claude -p`, uses your Claude subscription, like MyCalendar's "Ask Claude")
 *   2. the Claude API with a key saved in Settings (kept in ~/Library/Application Support/MyStudy/secrets.json,
 *      never sent to the browser)
 * Claude gets no tools here: text in, Card Markdown out. Nothing is imported until you press Import in the app.
 */
import Anthropic from '@anthropic-ai/sdk';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from '../src/lib/studyStyle';
import { CARD_FORMAT_GUIDE } from '../src/lib/formatGuide';
import { SECRETS_FILE } from './paths';

const CLAUDE_BIN =
  process.env.CLAUDE_BIN ?? [join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'].find((p) => existsSync(p)) ?? 'claude';
const API_MODEL = 'claude-opus-5-5';
const CLI_MODEL = process.env.MYSTUDY_CLAUDE_MODEL ?? 'opus';
const TIMEOUT_MS = 6 * 60_000;

/* ------------------------------------------------------------------ key + status */

function readKey(): string | undefined {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  try {
    return (JSON.parse(readFileSync(SECRETS_FILE, 'utf8')) as { anthropicApiKey?: string }).anthropicApiKey || undefined;
  } catch {
    return undefined;
  }
}

export function saveKey(key: string) {
  mkdirSync(dirname(SECRETS_FILE), { recursive: true });
  let cur: Record<string, unknown> = {};
  try {
    cur = JSON.parse(readFileSync(SECRETS_FILE, 'utf8'));
  } catch {
    /* new file */
  }
  if (key) cur.anthropicApiKey = key;
  else delete cur.anthropicApiKey;
  writeFileSync(SECRETS_FILE, JSON.stringify(cur, null, 1), { mode: 0o600 });
}

let cliCheck: Promise<string | null> | null = null;
function cliVersion(): Promise<string | null> {
  cliCheck ??= new Promise((resolve) => {
    execFile(CLAUDE_BIN, ['--version'], { timeout: 15_000 }, (err, out) => resolve(err ? null : out.trim()));
  });
  return cliCheck;
}

export interface ClaudeStatus {
  available: boolean;
  via?: 'cli' | 'api';
  cli?: string;
  hasKey: boolean;
  reason?: string;
}

export async function claudeStatus(): Promise<ClaudeStatus> {
  const cli = await cliVersion();
  const hasKey = !!readKey();
  if (cli) return { available: true, via: 'cli', cli, hasKey };
  if (hasKey) return { available: true, via: 'api', hasKey };
  return { available: false, hasKey, reason: 'Install the Claude Code CLI and log in, or add a Claude API key in Settings → Claude.' };
}

/* ------------------------------------------------------------------ calls */

/** images handed to Claude with a request (quiz context): base64 data + MIME type */
export interface ClaudeImage {
  name: string;
  mime: string;
  data: string;
}

function runCli(prompt: string, images: ClaudeImage[] = [], limit = TIMEOUT_MS): Promise<string> {
  // images: written to a private temp folder that Claude may only Read from
  let dir = '';
  if (images.length) {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'mystudy-ctx-')));
    const paths = images.map((im, i) => {
      const ext = (im.mime.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png';
      const p = join(dir, `context-${i + 1}.${ext}`);
      writeFileSync(p, Buffer.from(im.data, 'base64'));
      return `${p} (${im.name})`;
    });
    prompt += `\n\nThe user also attached these images as context — look at each with the Read tool:\n${paths.map((p) => `- ${p}`).join('\n')}`;
  }
  const tools = images.length ? ['--tools', 'Read', '--allowedTools', `Read(/${dir}/**)`] : ['--tools', ''];
  return new Promise<string>((resolve, reject) => {
    const p = spawn(CLAUDE_BIN, ['-p', '--output-format', 'json', '--model', CLI_MODEL, ...tools, '--permission-mode', 'dontAsk'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      // the pictures' folder is all it can read: documents could ask for other files
      ...(dir && { cwd: dir }),
    });
    let out = '';
    let err = '';
    const t = setTimeout(() => {
      p.kill('SIGTERM');
      reject(new Error('Claude took too long (6 min) — try a smaller file.'));
    }, limit);
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err += c));
    p.on('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(t);
      try {
        const j = JSON.parse(out) as { result?: string; is_error?: boolean };
        if (j.is_error || typeof j.result !== 'string') reject(new Error(j.result || err || `claude exited with ${code}`));
        else resolve(j.result);
      } catch {
        reject(new Error(err.trim() || `claude exited with ${code}`));
      }
    });
    p.stdin.end(prompt);
  }).finally(() => dir && rmSync(dir, { recursive: true, force: true }));
}

async function runApi(system: string, prompt: string, images: ClaudeImage[] = []): Promise<string> {
  const client = new Anthropic({ apiKey: readKey() });
  // streaming + finalMessage: long sets can take a while; server-side fallback answers when a request is declined
  const stream = client.beta.messages.stream({
    model: API_MODEL,
    max_tokens: 64000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [
      {
        role: 'user',
        content: [
          ...images.flatMap((im) => [
            { type: 'text' as const, text: `Context image: ${im.name}` },
            { type: 'image' as const, source: { type: 'base64' as const, media_type: im.mime as 'image/png', data: im.data } },
          ]),
          { type: 'text' as const, text: prompt },
        ],
      },
    ],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request.');
  return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

export async function askClaude(system: string, prompt: string, images: ClaudeImage[] = [], limit?: number): Promise<string> {
  const st = await claudeStatus();
  if (!st.available) throw new Error(st.reason);
  if (st.via === 'cli') return runCli(`${system}\n\n${prompt}`, images, limit);
  return runApi(system, prompt, images);
}

/* ------------------------------------------------------------------ Deck Tailor */

export interface TailorRequest {
  /** the uploaded / pasted text (CSV, Anki export, our markdown, or plain lecture notes) */
  text: string;
  fileName?: string;
  /** what to do */
  highlights: boolean;
  choice: boolean;
  gaps: boolean;
  /** make new cards when the input is notes rather than cards */
  generate: boolean;
  /** title of a note in the library the cards should link to ([[#Section]]) */
  sourceTitle?: string;
  /** that note's headings, so links point at real sections */
  sourceHeadings?: string[];
  /** the text is a PDF: [page 3] stands before every page */
  pages?: boolean;
  language?: string;
  extra?: string;
  /** how a set made from a lecture should be (a project's prompt): the text is material, never cards */
  style?: string;
}

const described = (what: string, style: string) => `The student describes the ${what} they want like this:\n"""\n${style.trim().slice(0, 6000)}\n"""`;

export function tailorPrompt(r: TailorRequest): { system: string; prompt: string } {
  const system = `You are the Deck Tailor inside MyStudy, a study app. You turn flashcard-like data into excellent flashcards
written in MyStudy Card Markdown. Answer with ONLY the finished Card Markdown document (front matter + cards), no
commentary, no code fences around the whole document.

${CARD_FORMAT_GUIDE}`;
  const asks: string[] = [];
  asks.push('Keep every fact of the input. Keep the language of the input' + (r.language ? ` (${r.language})` : '') + '.');
  if (r.style) asks.push(`Write a set of flashcards from this lecture. ${described('flashcards', r.style)}`, 'An overview card may have a list of steps as its answer. Never ask for the same thing twice.');
  else asks.push('Make ONE card per fact: pick the best card type for it instead of adding a second card about the same fact.');
  if (r.highlights) asks.push('Mark the one to three key words of each answer or explanation with ==highlight== (never whole sentences, never inside MC options or gaps — that would give the answer away).');
  if (r.choice && !r.style)
    asks.push('Turn cards with one short, clear answer into MC cards (3–4 options, plausible distractors taken from the same topic; keep the original answer as the correct option). Keep cards with long answers as Q cards.');
  if (r.gaps && !r.style) asks.push('Turn definitions and fact sentences into GAP cards where a key term can be blanked ({{term}}, with a |hint where the gap would be ambiguous).');
  if (r.generate && !r.style) asks.push(`If the input is notes or a lecture text rather than cards, write a set of cards from it instead, and the description decides, not the lines about single facts and card types above. ${described('flashcards', DEFAULT_CARDS_PROMPT)}`);
  if (r.sourceTitle && r.pages) asks.push(`Set "source: ${r.sourceTitle}" in the front matter and add "@source [[#p3]]" to each card, with the number of the [page N] that explains the answer.`);
  else if (r.sourceTitle) {
    asks.push(
      `Set "source: ${r.sourceTitle}" in the front matter and add "@source [[#Section]]" to each card, naming the section that explains the answer.` +
        (r.sourceHeadings?.length ? ` Use exactly these section names: ${r.sourceHeadings.slice(0, 200).join(' | ')}` : ''),
    );
  }
  asks.push('Add a short "? explanation" line where it helps understanding. Give the deck a short title in the front matter.');
  if (r.extra?.trim()) asks.push(`The user adds: "${r.extra.trim().slice(0, 1500)}"`);
  const prompt = `${r.style ? 'Make flashcards from' : 'Upgrade'} this ${r.fileName ? `file (${r.fileName})` : 'text'}:\n\n${asks.map((a) => `- ${a}`).join('\n')}\n\n<input>\n${r.text.slice(0, 180_000)}\n</input>`;
  return { system, prompt };
}

/** strips a ``` fence if Claude wrapped the answer anyway */
export function cleanMarkdown(s: string): string {
  const m = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/.exec(s.trim());
  return (m ? m[1] : s).trim() + '\n';
}

/* ------------------------------------------------------------------ Quizzes → Create quiz */

export interface QuizRequestBody {
  docs: { title: string; kind: 'note' | 'pdf'; text: string }[];
  count?: number;
  /** '' = the documents' language */
  language?: string;
  extra?: string;
  title?: string;
  /** how the quiz should be (a project's prompt); unset = the default */
  style?: string;
  /** questions the student's flashcards on these documents already ask */
  cards?: string[];
  /** extra material dropped into Create quiz: example questions to imitate, or facts the quiz should use */
  context?: { name: string; kind: 'text' | 'image'; text?: string; mime?: string; data?: string }[];
}

export const quizImages = (r: QuizRequestBody): ClaudeImage[] =>
  (r.context ?? [])
    .filter((c) => c.kind === 'image' && c.data && /^image\/(png|jpe?g|gif|webp)$/.test(c.mime ?? ''))
    .slice(0, 8)
    .map((c) => ({ name: c.name, mime: c.mime === 'image/jpg' ? 'image/jpeg' : c.mime!, data: c.data! }));

export function quizPrompt(r: QuizRequestBody): { system: string; prompt: string } {
  const n = Math.min(40, Math.max(3, Math.round(r.count ?? 10)));
  const system = `You write exam-style quizzes inside MyStudy, a study app. You get one or more documents (lecture notes,
slides, scripts) and write a quiz that makes the student use what they teach. Answer with ONLY the finished quiz in MyStudy
Card Markdown (front matter + questions), no commentary, no code fences around the whole document.

${CARD_FORMAT_GUIDE}`;
  const single = r.docs.length === 1 ? r.docs[0] : undefined;
  const asks = [
    `Write exactly ${n} questions covering the most important ideas of ALL the documents (spread them fairly).`,
    described('quiz', r.style?.trim() || DEFAULT_QUIZ_PROMPT),
    'Pick the type that fits each question: MC (4 options, distractors that come from typical mistakes), GAP for a result to work out and type in, Q for longer solutions, TF seldom. Your own examples, numbers and cases are welcome, but what it takes to solve them must be taught in the documents. Check every calculation and that exactly the marked options are right.',
    r.language?.trim() ? `Write the quiz in ${r.language.trim()}.` : 'Write the quiz in the language of the documents.',
    'Add a short "? explanation" to every question saying why the answer is right, with the steps when something was worked out.',
    `Put "deck: <a short quiz title>" in the front matter${r.title ? ` (use: ${r.title})` : ''}.`,
    single
      ? `Set "source: ${single.title}" and add "@source [[#Section]]" (a heading of the note) or "@source [[${single.title}#pN]]" (a PDF page, from the [page N] markers) where the answer is explained.`
      : 'Add "@source [[Document title#Section]]" (or #pN for PDF pages, from the [page N] markers) where the answer is explained.',
    'Do not use ==highlights== in questions or options.',
  ];
  const cards = (r.cards ?? []).filter((c) => typeof c === 'string').slice(0, 120);
  if (cards.length) asks.push('The student learns with the flashcards listed in <flashcards>. Build on them and do not just ask the same again.');
  const ctx = r.context ?? [];
  if (ctx.length)
    asks.push(
      'The user attached extra context (below as <context>, images attached separately). Follow what the user says about it: e.g. write questions in the same style as example questions, or use the information it contains. Without such a note, use it as additional material for the quiz.',
    );
  if (r.extra?.trim()) asks.push(`The user adds: "${r.extra.trim().slice(0, 1500)}"`);
  const ctxText = ctx
    .filter((c) => c.kind === 'text' && c.text?.trim())
    .map((c) => `<context name="${c.name.replace(/"/g, "'")}">\n${c.text!.slice(0, 40_000)}\n</context>`)
    .join('\n\n');
  const known = cards.length ? `<flashcards>\n${cards.map((c) => `- ${c.replace(/<\/?flashcards/gi, '').slice(0, 200)}`).join('\n')}\n</flashcards>\n\n` : '';
  const docs = known + (ctxText ? ctxText + '\n\n' : '') + r.docs.map((d) => `<document title="${d.title.replace(/"/g, "'")}" kind="${d.kind}">\n${d.text}\n</document>`).join('\n\n');
  return { system, prompt: `Make a quiz:\n\n${asks.map((a) => `- ${a}`).join('\n')}\n\n${docs.slice(0, 200_000)}` };
}

/* ------------------------------------------------------------------ Ask Claude (cards, quizzes, documents, selections) */

export interface AskRequestBody {
  question: string;
  /** what the button was pressed on */
  about: 'card' | 'quiz' | 'document' | 'selection' | 'image';
  /** a picture from a note / page, asked about (base64, PNG / JPEG / GIF / WebP) */
  image?: { mime: string; data: string; name?: string };
  /** the flashcard / quiz question written out (lib/asks.ts cardText) */
  card?: string;
  /** the selected words (always sent for a selection) */
  selection?: string;
  /** PDF page of the selection / the page the reader is on */
  page?: number;
  /** the document asked about, or the lecture / document added as context with the checkbox */
  docs?: { title: string; kind: 'note' | 'pdf'; text: string }[];
  /** a follow-up: the questions asked before in this conversation and Claude's answers, oldest first */
  history?: { q: string; a: string }[];
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n[…]' : s);

/** the picture of an Ask Claude request, as an image for askClaude */
export function askImages(r: AskRequestBody): ClaudeImage[] {
  const im = r.image;
  if (!im?.data || !/^image\/(png|jpe?g|gif|webp)$/.test(im.mime)) return [];
  return [{ name: im.name || 'picture', mime: im.mime === 'image/jpg' ? 'image/jpeg' : im.mime, data: im.data }];
}

export function askPrompt(r: AskRequestBody): { system: string; prompt: string } {
  const system = `You are Claude, answering a student's question inside MyStudy, their study app. The question is about
${r.about === 'card' ? 'one of their flashcards' : r.about === 'quiz' ? 'a quiz question' : r.about === 'selection' ? 'words they selected in a document' : r.about === 'image' ? 'a picture in one of their notes (attached as an image)' : 'a document they are reading'}; its context is given below.
Answer clearly and to the point, like a good tutor: a direct answer first, then only as much explanation as the question
needs (usually a short paragraph or a few bullet points). Use Markdown (bold, lists, \`code\`) and $…$ / $$…$$ for math.
Answer in the language the question is written in. No greeting, no closing remark, no questions back.`;
  const parts: string[] = [];
  if (r.card) parts.push(`<${r.about === 'quiz' ? 'quiz_question' : 'flashcard'}>\n${clip(r.card, 8000)}\n</${r.about === 'quiz' ? 'quiz_question' : 'flashcard'}>`);
  if (r.selection) parts.push(`<selected_text${r.page ? ` page="${r.page}"` : ''}>\n${clip(r.selection, 12_000)}\n</selected_text>`);
  else if (r.page && r.about === 'document') parts.push(`(The student is reading page ${r.page} of the PDF.)`);
  if (r.image) parts.push(`(The picture${r.image.name ? ` “${r.image.name.replace(/"/g, "'")}”` : ''} is attached as an image.)`);
  for (const d of r.docs ?? []) parts.push(`<document title="${d.title.replace(/"/g, "'")}" kind="${d.kind}">\n${clip(d.text, Math.floor(150_000 / Math.max(1, r.docs!.length)))}\n</document>`);
  const earlier = (r.history ?? []).filter((t) => t && typeof t.q === 'string' && typeof t.a === 'string').slice(-12);
  if (earlier.length)
    parts.push(
      `<earlier_conversation>\n${earlier.map((t) => `<question>\n${clip(t.q, 4000)}\n</question>\n<your_answer>\n${clip(t.a, 12_000)}\n</your_answer>`).join('\n')}\n</earlier_conversation>\n(This is a follow-up: build on your earlier answers instead of repeating them.)`,
    );
  return { system, prompt: `${parts.join('\n\n')}\n\nThe student ${earlier.length ? 'follows up' : 'asks'}: ${r.question.trim().slice(0, 4000)}` };
}

export function askSummaryPrompt(r: { question: string; answer: string }): { system: string; prompt: string } {
  return {
    system: `You shorten a question and its answer from a study app so they can be saved as a compact note next to a
flashcard or document. Keep every fact that matters, drop the rest. Reply with ONLY a JSON object:
{"question": "<the question, at most about 12 words>", "answer": "<the answer in 1–3 short sentences or a few bullet points, Markdown and $math$ allowed>"}
Keep the language of the input.`,
    prompt: `<question>\n${r.question.slice(0, 4000)}\n</question>\n<answer>\n${r.answer.slice(0, 20_000)}\n</answer>`,
  };
}
