/*
 * Claude on the iPad / iPhone: the cloud backend asks Claude with the API key it keeps (azure/functions/src/claude.ts), reached
 * with the connection used for syncing. The key never comes to the device. Without one, offline, or when the day's limit
 * is used up, questions wait for the Mac (lib/wishes.ts).
 */
import type { ClaudeStatus } from '../lib/api';
import type { AskFn } from '../lib/claudePrompts';
import { call, syncStatus } from './sync';

interface Cloud {
  key: boolean;
  spent: number;
  limit: number;
  left: boolean;
}

const SEEN = 'mystudy.cloudClaude';
const FRESH = 60_000;
let seen: (Cloud & { at: number }) | null = null;

/** what the backend says; its last answer when it takes too long to wake up. null = nothing known */
async function cloud(): Promise<Cloud | null> {
  if (seen && Date.now() - seen.at < FRESH) return seen;
  try {
    const res = await call('/api/claude', {}, 8000);
    // a backend from before this has no such route
    seen = { ...(res.ok ? ((await res.json()) as Cloud) : { key: false, spent: 0, limit: 0, left: false }), at: Date.now() };
    localStorage.setItem(SEEN, JSON.stringify(seen));
    return seen;
  } catch {
    try {
      return JSON.parse(localStorage.getItem(SEEN) ?? 'null') as Cloud | null;
    } catch {
      return null;
    }
  }
}

export function statusOf(c: Cloud | null, sync: boolean, online: boolean): ClaudeStatus {
  if (!sync) return { available: false, hasKey: false, reason: 'Claude is reached through your sync. Connect this device in Settings → Sync.' };
  const wait = (reason: string): ClaudeStatus => ({ available: false, hasKey: !!c?.key, queue: true, reason, ...(c?.key && { spent: c.spent, limit: c.limit }) });
  if (!c?.key) return wait('Claude runs on your Mac. This waits there until MyStudy is open on it.');
  if (!online) return wait('This device is offline. This waits for your Mac.');
  if (!c.left) return wait(`Today’s limit for Claude on your server ($${c.limit}) is reached. This waits for your Mac.`);
  return { available: true, via: 'api', hasKey: true, spent: c.spent, limit: c.limit };
}

export async function claudeStatus(): Promise<ClaudeStatus> {
  const sync = syncStatus().enabled;
  return statusOf(sync && navigator.onLine ? await cloud() : seen, sync, navigator.onLine);
}

const CUT = 'The connection to your server was cut off. Try again.';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const askInCloud: AskFn = async (system, prompt, images = []) => {
  const path = `/api/claude/${crypto.randomUUID()}`;
  const body = JSON.stringify({ system, prompt, images });
  // the answer is kept on the server: leaving the app or a bad connection only means asking for it again
  let asked = false;
  let asks = 0;
  let fails = 0;
  for (const end = Date.now() + 25 * 60_000; Date.now() < end; ) {
    let res: Response;
    let r: { text?: string; error?: string };
    try {
      if (!asked && ++asks > 3) break;
      res = await call(path, asked ? {} : { method: 'POST', body }, asked ? 40_000 : 180_000, true);
      r = (await res.json()) as typeof r;
    } catch {
      // it may have arrived all the same: the same id is never asked twice
      if (++fails > 6) break;
      await sleep(1000 * fails);
      continue;
    }
    fails = 0;
    if (res.status === 200 && typeof r.text === 'string') {
      seen = null; // what was used today has changed
      return r.text;
    }
    if (res.status === 202) asked = true;
    else if (res.status === 404 && asked) asked = false; // lost on the server: once more
    else {
      seen = null;
      throw new Error(r.error ?? CUT);
    }
  }
  throw new Error(CUT);
};
