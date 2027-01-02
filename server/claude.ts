/*
 * Claude inside MyStudy on the Mac. What it is asked: src/lib/claudeRoutes.ts; the iPad / iPhone: src/native/claude.ts.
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
import { askApi, apiTrouble } from '../src/lib/claudeApi';
import type { ClaudeImage } from '../src/lib/claudePrompts';
import { SECRETS_FILE } from './paths';

const CLAUDE_BIN =
  process.env.CLAUDE_BIN ?? [join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'].find((p) => existsSync(p)) ?? 'claude';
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

export async function askClaude(system: string, prompt: string, images: ClaudeImage[] = [], limit?: number): Promise<string> {
  const st = await claudeStatus();
  if (!st.available) throw new Error(st.reason);
  if (st.via === 'cli') return runCli(`${system}\n\n${prompt}`, images, limit);
  return askApi(new Anthropic({ apiKey: readKey() }), system, prompt, images).then(
    (r) => r.text,
    (e) => {
      throw new Error(apiTrouble(e));
    },
  );
}
