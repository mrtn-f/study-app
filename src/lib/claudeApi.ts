/*
 * One request to the Claude API with the user's own key. The client, which holds the key, comes from outside: the Mac without
 * Claude Code (server/claude.ts) and the cloud backend for the iPad / iPhone (azure/functions/src/index.ts). No device has a key.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { ClaudeImage } from './claudePrompts';

export const API_MODEL = 'claude-opus-5-5';
/** US dollars per token of that model */
const PRICE = { input: 4e-6, output: 20e-6 };

export interface AskRequest {
  system: string;
  prompt: string;
  images?: ClaudeImage[];
}
export interface Asked {
  text: string;
  /** about what it cost, in US dollars */
  cost: number;
}

export async function askApi(client: Anthropic, system: string, prompt: string, images: ClaudeImage[] = []): Promise<Asked> {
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
  return {
    text: msg.content.map((b) => (b.type === 'text' ? b.text : '')).join(''),
    cost: msg.usage.input_tokens * PRICE.input + msg.usage.output_tokens * PRICE.output,
  };
}

/** why a request to Claude got no answer at all, in words that say what to do; undefined = the server's own words stand */
export function reachTrouble(e: unknown, online: boolean): string | undefined {
  if (!online) return 'You’re offline. Connect to the internet and try again.';
  const name = (e as { name?: string } | undefined)?.name;
  if (name === 'TimeoutError') return 'Claude took too long to answer. Try again.';
  // fetch itself failed, or what came back was not from MyStudy
  if (name === 'TypeError' || name === 'SyntaxError') return 'Couldn’t reach Claude. Check your connection and try again.';
  return undefined;
}

/** an error of the API in words that say what to do */
export function apiTrouble(e: unknown, renew = 'Save a new one in Settings → Claude.'): string {
  const { status, error, message } = (e ?? {}) as { status?: number; error?: { error?: { message?: string } }; message?: string };
  if (status === 401) return `Anthropic doesn’t accept the saved API key. ${renew}`;
  if (status === 429) return 'Too many requests with your API key, or its spending limit is reached. Try again later.';
  if (status !== undefined && status >= 500) return 'Claude is overloaded right now. Try again in a few minutes.';
  // e.g. an empty balance: Anthropic's own sentence says so
  return error?.error?.message ?? message ?? 'Claude didn’t answer.';
}
