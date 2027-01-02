import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Blobs, Reply } from '../azure/functions/src/data';
import { askClaude, claudeUsage, waitFor, type Ask } from '../azure/functions/src/claude';
import { apiTrouble } from '../src/lib/claudeApi';
import { claudeRoute } from '../src/lib/claudeRoutes';

/** the storage in memory */
function memory() {
  const m = new Map<string, { bytes: Buffer; etag: string }>();
  let n = 0;
  const b: Blobs = {
    props: async (k) => (m.has(k) ? { rev: 0, size: 1, etag: m.get(k)!.etag } : null),
    get: async (k) => m.get(k)?.bytes ?? null,
    put: async (k, bytes, _rev, was) => {
      if (was !== undefined && (m.get(k)?.etag ?? null) !== was) return false;
      return !!m.set(k, { bytes, etag: `e${++n}` });
    },
    del: async (k) => void m.delete(k),
  };
  return { b, m, usage: () => JSON.parse(m.get('claude/usage')!.bytes.toString()) as { spent: number; ids: string[] } };
}
const body = JSON.stringify({ system: 's', prompt: 'Why?', images: [] });
const of = (r: Reply) => JSON.parse(String(r.body));
const key = (send: Ask['send'], limit = 3): Ask => ({ send, limit });
const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;

beforeEach(() => void vi.useFakeTimers({ now: new Date('2027-01-02T10:00:00Z') }));
afterEach(() => void (vi.useRealTimers(), vi.unstubAllGlobals()));

describe('Claude on the cloud backend', () => {
  it('without a key nothing is asked', async () => {
    const { b } = memory();
    expect(of(await claudeUsage(b, key(undefined)))).toMatchObject({ key: false });
    expect((await askClaude(b, key(undefined), id(1), body)).status).toBe(501);
  });

  it('answers, and counts what it cost', async () => {
    const { b, usage } = memory();
    const a = key(async () => ({ text: 'Because.', cost: 0.12 }));
    const r = await askClaude(b, a, id(1), body);
    expect([r.status, of(r)]).toEqual([200, { text: 'Because.' }]);
    expect(usage().spent).toBeCloseTo(0.12, 5);
    expect(of(await claudeUsage(b, a))).toEqual({ key: true, spent: 0.12, limit: 3, left: true });
  });

  it('a long answer is fetched later, also after the device was away, and Claude is asked only once', async () => {
    const { b } = memory();
    const send = vi.fn(() => new Promise<{ text: string; cost: number }>((ok) => setTimeout(() => ok({ text: 'Long.', cost: 1 }), 300_000)));
    const first = askClaude(b, key(send), id(1), body);
    await vi.advanceTimersByTimeAsync(21_000);
    expect((await first).status).toBe(202);
    // the request was cut off and comes again
    const again = askClaude(b, key(send), id(1), body);
    await vi.advanceTimersByTimeAsync(21_000);
    expect((await again).status).toBe(202);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(of(await waitFor(b, id(1)))).toEqual({ text: 'Long.' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('two at once with one id ask once', async () => {
    const { b, usage } = memory();
    const send = vi.fn(async () => ({ text: 'x', cost: 0.1 }));
    const two = Promise.all([askClaude(b, key(send), id(1), body), askClaude(b, key(send), id(1), body)]);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await two).map((r) => r.status)).toEqual([200, 200]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(usage().spent).toBeCloseTo(0.1, 5);
  });

  it('a server that went away: the answer is lost, and asking again works', async () => {
    const { b } = memory();
    await b.put(`claude/${id(1)}`, Buffer.from(JSON.stringify({ at: Date.now() - 60_000 })), 0);
    expect((await waitFor(b, id(1))).status).toBe(404);
    expect(of(await askClaude(b, key(async () => ({ text: 'Now.', cost: 0 })), id(1), body))).toEqual({ text: 'Now.' });
  });

  it('the day’s limit holds, also for many requests at once, and ends with the day', async () => {
    const { b, usage, m } = memory();
    const send = vi.fn(async () => (await new Promise((r) => setTimeout(r, 5000)), { text: 'x', cost: 0.2 }));
    const all = Promise.all(Array.from({ length: 30 }, (_, i) => askClaude(b, key(send, 1), `00000000-0000-0000-0000-0000000000${10 + i}`, body)));
    await vi.advanceTimersByTimeAsync(30_000);
    const got = (await all).map((r) => r.status);
    expect(send.mock.calls.length).toBeLessThanOrEqual(3);
    expect(got.filter((s) => s === 429).length).toBeGreaterThanOrEqual(27);
    expect(usage().spent).toBeLessThanOrEqual(1);
    await askClaude(b, key(async () => ({ text: 'x', cost: 2 }), 1), id(2), body);
    const r = await askClaude(b, key(send, 1), id(3), body);
    expect(r.status).toBe(429);
    expect(of(r).error).toContain('$1');
    vi.setSystemTime(new Date('2027-01-03T10:00:00Z'));
    expect((await askClaude(b, key(async () => ({ text: 'y', cost: 0 }), 1), id(4), body)).status).toBe(200);
    expect(m.has(`claude/${id(2)}`)).toBe(true); // yesterday's answers can still be fetched
    vi.setSystemTime(new Date('2027-01-04T10:00:00Z'));
    await askClaude(b, key(async () => ({ text: 'z', cost: 0 }), 1), id(5), body);
    expect(m.has(`claude/${id(2)}`)).toBe(false);
  });

  it('an error of Claude arrives as it is, and costs nothing', async () => {
    const { b, usage } = memory();
    const r = await askClaude(b, key(async () => Promise.reject(new Error('Claude declined this request.'))), id(1), body);
    expect([r.status, of(r)]).toEqual([502, { error: 'Claude declined this request.' }]);
    expect(usage().spent).toBe(0);
  });

  it('only text and pictures are passed on', async () => {
    const { b } = memory();
    const send = vi.fn(async () => ({ text: 'x', cost: 0 }));
    for (const bad of ['no', '{}', JSON.stringify({ system: 's', prompt: 'p', images: [{ name: 'a', data: 'AA', mime: 'text/html' }] })]) expect((await askClaude(b, key(send), id(1), bad)).status).toBe(400);
    await askClaude(b, key(send), id(2), JSON.stringify({ system: 's', prompt: 'p', model: 'another', max_tokens: 9 }));
    expect(send.mock.calls).toEqual([[{ system: 's', prompt: 'p', images: [] }]]);
  });
});

describe('the iPad / iPhone', () => {
  const load = async (answers: ((path: string, init: { method?: string; body?: string }) => { status: number; body: unknown })[]) => {
    vi.useRealTimers();
    vi.resetModules();
    const calls: { path: string; method: string; body?: string }[] = [];
    vi.doMock('../src/native/sync', () => ({
      syncStatus: () => ({ enabled: true }),
      call: async (path: string, init: { method?: string; body?: string } = {}) => {
        calls.push({ path, method: init.method ?? 'GET', body: init.body });
        const a = answers[Math.min(calls.length, answers.length) - 1](path, init);
        if (a.status === 0) throw new Error('offline');
        return new Response(JSON.stringify(a.body), { status: a.status });
      },
    }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
    return { calls, ...(await import('../src/native/claude')) };
  };

  it('says what Claude can do here', async () => {
    const { statusOf } = await load([]);
    const c = { key: true, spent: 0.5, limit: 3, left: true };
    expect(statusOf(c, true, true)).toEqual({ available: true, via: 'api', hasKey: true, spent: 0.5, limit: 3 });
    // no key on the server (or an older one): exactly as before
    expect(statusOf(null, true, true)).toEqual({ available: false, hasKey: false, queue: true, reason: 'Claude runs on your Mac. This waits there until MyStudy is open on it.' });
    expect(statusOf(c, true, false)).toMatchObject({ available: false, queue: true });
    expect(statusOf({ ...c, left: false }, true, true)).toMatchObject({ available: false, queue: true });
    expect(statusOf(null, false, true).queue).toBeUndefined();
  });

  it('an older backend has no key', async () => {
    const { claudeStatus } = await load([() => ({ status: 404, body: {} })]);
    vi.stubGlobal('navigator', { onLine: true });
    expect(await claudeStatus()).toMatchObject({ available: false, queue: true });
  });

  it('waits, survives a cut connection, and asks again when the server lost it', async () => {
    const { askInCloud, calls } = await load([
      () => ({ status: 0, body: {} }),
      () => ({ status: 202, body: {} }),
      () => ({ status: 404, body: { error: 'lost' } }),
      () => ({ status: 200, body: { text: 'Here.' } }),
    ]);
    const r = await claudeRoute('/api/claude/ask', { question: 'Why?', about: 'card' }, askInCloud);
    expect(r).toEqual({ status: 200, body: { answer: 'Here.' } });
    expect(calls.map((c) => c.method)).toEqual(['POST', 'POST', 'GET', 'POST']);
    expect(new Set(calls.map((c) => c.path)).size).toBe(1);
  });

  it('shows the server’s reason', async () => {
    const { askInCloud } = await load([() => ({ status: 429, body: { error: 'Today’s limit' } })]);
    await expect(askInCloud('s', 'p')).rejects.toThrow('Today’s limit');
  });
});

describe('claudeRoutes', () => {
  it('each request gives what the app expects', async () => {
    const say = (t: string) => async () => t;
    expect((await claudeRoute('/api/claude/quiz', { docs: [] }, say('```markdown\ndeck: A\n```')))?.body).toEqual({ markdown: 'deck: A\n' });
    expect((await claudeRoute('/api/claude/library/words', { question: 'x' }, say('["a","b"]')))?.body).toEqual({ words: ['a', 'b'] });
    expect((await claudeRoute('/api/claude/library', { question: ' ' }, say('')))?.status).toBe(400);
    expect((await claudeRoute('/api/claude/ask/summary', { question: 'q', answer: 'a' }, say('no')))?.status).toBe(502);
    expect((await claudeRoute('/api/claude/labels', { image: { mime: 'image/png', data: 'AA' }, boxes: [[0, 0, 1, 1]] }, say('["Aorta"]')))?.body).toEqual({ labels: ['Aorta'] });
    expect(await claudeRoute('/api/claude/nothing', {}, say(''))).toBeNull();
    let limit: number | undefined;
    await claudeRoute('/api/claude/write', { kind: 'review', material: 'x' }, async (_s, _p, _i, l) => ((limit = l), 'x'));
    expect(limit).toBe(20 * 60_000);
  });

  it('errors say what to do', () => {
    expect(apiTrouble({ status: 401 }, 'Renew it.')).toBe('Anthropic doesn’t accept the saved API key. Renew it.');
    expect(apiTrouble({ status: 529 })).toContain('overloaded');
    expect(apiTrouble({ status: 400, error: { error: { message: 'Your credit balance is too low' } } })).toContain('credit balance');
  });
});
