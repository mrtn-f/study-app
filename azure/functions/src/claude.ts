/*
 * Claude for the iPad / iPhone. The Anthropic API key is a setting of this backend (`npm run azure:claude-key` on the Mac); a
 * device sends only what to ask, with the same access as for syncing. Without anything from Azure itself, like data.ts
 * (tests/cloudClaude.test.ts).
 *   GET  claude          {key, spent, limit, left}: is there a key, what was used today (US dollars, estimated from the tokens)
 *   POST claude/{id}     {system, prompt, images}: asks Claude. 200 {text} when it is ready within WAIT, else 202 {}
 *   GET  claude/{id}     waits for the answer the same way; 404 when it was lost (the device then asks again)
 * Azure cuts an HTTP request off after 230 seconds and an iPad when the app is left, so an answer isn't tied to one request: it is
 * kept in claude/<id>, until the day after tomorrow at the latest. Asking twice with one id asks Claude once.
 * The limit per day is what somebody with the connection code could spend at most; what a request may cost is set aside first.
 */
import type { AskRequest, Asked } from '../../../src/lib/claudeApi';
import type { Blobs, Reply } from './data';

const USAGE = 'claude/usage';
const WAIT = 20_000;
const BEAT = 10_000;
/** no sign of life for this long: the server it ran on is gone */
const LOST = 45_000;
const ANSWER = 0.25;

interface Usage {
  day: string;
  spent: number;
  ids: string[];
  /** yesterday's answers */
  old: string[];
}
interface Entry {
  at: number;
  done?: boolean;
  text?: string;
  error?: string;
}
export interface Ask {
  /** unset = no key */
  send?: (r: AskRequest) => Promise<Asked>;
  /** dollars a day */
  limit: number;
}

const json = (status: number, body: unknown): Reply => ({ status, body: JSON.stringify(body) });
const name = (id: string) => `claude/${id}`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

const read = async <T>(b: Blobs, n: string): Promise<T | null> => {
  const x = await b.get(n);
  return x && (JSON.parse(x.toString('utf8')) as T);
};
const write = (b: Blobs, n: string, x: unknown, was?: string | null) => b.put(n, Buffer.from(JSON.stringify(x)), 0, was);

async function usage(b: Blobs): Promise<Usage> {
  const u = await read<Usage>(b, USAGE);
  const day = today();
  return !u ? { day, spent: 0, ids: [], old: [] } : u.day === day ? u : { day, spent: 0, ids: [], old: [...u.old, ...u.ids] };
}

/** changes today's usage, also when two requests do it at once; `change` gives null = leave it */
async function count(b: Blobs, change: (u: Usage) => Usage | null): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const was = (await b.props(USAGE))?.etag ?? null;
    const before = await read<Usage>(b, USAGE);
    const next = change(await usage(b));
    if (!next) return false;
    if (await write(b, USAGE, next, was)) {
      // a new day: the answers from before yesterday go
      if (before && before.day !== next.day) await Promise.all(before.old.map((id) => b.del(name(id)).catch(() => undefined)));
      return true;
    }
    await sleep(20 + Math.random() * 80);
  }
  return false;
}

export async function claudeUsage(b: Blobs, a: Ask): Promise<Reply> {
  const { spent } = await usage(b);
  return json(200, { key: !!a.send, spent: Math.round(spent * 100) / 100, limit: a.limit, left: spent + ANSWER <= a.limit });
}

/** what is running in this process */
const running = new Map<string, Promise<void>>();

function parse(text: string): AskRequest | null {
  try {
    const { system, prompt, images = [] } = JSON.parse(text) as AskRequest;
    if (typeof system !== 'string' || typeof prompt !== 'string' || !prompt || !Array.isArray(images) || images.length > 40) return null;
    if (!images.every((i) => i && typeof i.name === 'string' && typeof i.data === 'string' && /^image\/(png|jpeg|gif|webp)$/.test(i.mime))) return null;
    return { system, prompt, images: images.map(({ name, mime, data }) => ({ name, mime, data })) };
  } catch {
    return null;
  }
}

export async function askClaude(b: Blobs, a: Ask, id: string, body: string, wait = WAIT): Promise<Reply> {
  if (!a.send) return json(501, { error: 'There is no API key on your server yet.' });
  const r = parse(body);
  if (!r) return json(400, { error: 'This can’t be sent to Claude.' });
  const was = await read<Entry>(b, name(id));
  if (was && (was.done || Date.now() - was.at < LOST)) return waitFor(b, id, wait);
  const aside = ((r.system.length + r.prompt.length) / 3 + r.images!.length * 1600) * 4e-6 + ANSWER;
  const room = await count(b, (u) => (u.spent + aside > a.limit ? null : { ...u, spent: u.spent + aside, ids: [...u.ids.filter((x) => x !== id), id] }));
  if (!room) return json(429, { error: `Today’s limit for Claude on your server ($${a.limit}) is reached. Ask again tomorrow, or in MyStudy on your Mac.` });
  // the same id from two requests at once: the second one only waits
  if (!was && !(await write(b, name(id), { at: Date.now() }, null))) {
    await count(b, (u) => ({ ...u, spent: Math.max(0, u.spent - aside) }));
    return waitFor(b, id, wait);
  }
  if (was) await write(b, name(id), { at: Date.now() });
  const send = a.send;
  const job = (async () => {
    let last: Promise<unknown> = Promise.resolve();
    const beat = setInterval(() => void (last = write(b, name(id), { at: Date.now() }).catch(() => undefined)), BEAT);
    let cost = 0;
    let out: Entry;
    try {
      const x = await send(r);
      cost = x.cost;
      out = { at: Date.now(), done: true, text: x.text };
    } catch (e) {
      out = { at: Date.now(), done: true, error: (e as Error).message };
    }
    clearInterval(beat);
    await last; // or a late sign of life would cover the answer
    await write(b, name(id), out);
    await count(b, (u) => ({ ...u, spent: Math.max(0, u.spent - aside + cost) }));
  })()
    .catch(() => undefined)
    .finally(() => running.delete(id));
  running.set(id, job);
  return waitFor(b, id, wait);
}

export async function waitFor(b: Blobs, id: string, wait = WAIT): Promise<Reply> {
  const end = Date.now() + wait;
  for (;;) {
    const here = running.get(id);
    if (here) await Promise.race([here, sleep(Math.max(0, end - Date.now()))]);
    const e = await read<Entry>(b, name(id));
    if (e?.done) return e.error !== undefined ? json(502, { error: e.error }) : json(200, { text: e.text });
    if (!e || Date.now() - e.at > LOST) return json(404, { error: 'lost' });
    if (Date.now() >= end) return json(202, {});
    if (!here) await sleep(1500);
  }
}
