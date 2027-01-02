import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { BlobServiceClient, RestError, type BlockBlobClient } from '@azure/storage-blob';
import Anthropic from '@anthropic-ai/sdk';
import { timingSafeEqual } from 'node:crypto';
import { apiTrouble, askApi } from '../../../src/lib/claudeApi';
import { askClaude, claudeUsage, waitFor, type Ask } from './claude';
import { getData, getRev, putData, type Blobs, type Reply } from './data';
import { playerPage } from './player';

/*
 * MyStudy sync backend (Azure Functions, Node, Flex Consumption). Same data contract as the local API
 * (server/api.ts), used by the sync engine (server/sync.ts) on every device:
 *   GET  /api/health                   no auth, {ok:true}
 *   GET  /api/data/rev                 {rev, delta}  (blob metadata only — the cheap "anything new?" check)
 *   GET  /api/data[?since=rev]         the stored dataset (204 when none yet), or only the changes since a version
 *   PUT  /api/data  {baseRev, data}    409 + current dataset when the cloud copy is newer than baseRev; else rev + 1
 *                   {baseRev, patch}   only the changes; ?gz=1 = compressed. All of it: data.ts
 *   GET  /api/files/{id}               an imported file (PDF, image …), 404 when missing
 *   PUT  /api/files/{id}               upload one (body = bytes); files never change, so an existing id is kept
 *   GET  /api/player?v=…&t=…           no auth: the page around YouTube's player for the iPad / iPhone app (player.ts)
 *   GET  /api/claude, POST + GET /api/claude/{id}   Claude with the API key kept here (claude.ts)
 * Storage: container "mystudy" (connection string DATA_STORAGE): study-data.json, changes/<rev>
 * (data.ts), files/<id> and claude/<id> (answers, a day or two).
 * Auth: every route except /health and /player needs `Authorization: Bearer <MYSTUDY_TOKEN>` (app setting, ≥ 32 characters).
 */

const container = BlobServiceClient.fromConnectionString(process.env.DATA_STORAGE ?? '').getContainerClient('mystudy');
let containerReady: Promise<unknown> | undefined;
const ready = () => (containerReady ??= container.createIfNotExists());

const json = (status: number, body: unknown): HttpResponseInit => ({
  status,
  body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

function authorized(req: HttpRequest): boolean {
  const want = process.env.MYSTUDY_TOKEN ?? '';
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (want.length < 32 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const isPreconditionFailed = (e: unknown) => e instanceof RestError && (e.statusCode === 412 || e.statusCode === 409);

const missing = (e: unknown) => {
  if (e instanceof RestError && e.statusCode === 404) return null;
  throw e;
};
const blob = (name: string): BlockBlobClient => container.getBlockBlobClient(name);
const blobs: Blobs = {
  props: (name) => blob(name).getProperties().then((p) => ({ rev: Number(p.metadata?.rev ?? 0), size: p.contentLength ?? 0, etag: p.etag }), missing),
  get: (name) => blob(name).downloadToBuffer().catch(missing),
  async put(name, bytes, rev, was) {
    try {
      await blob(name).upload(bytes, bytes.length, {
        metadata: { rev: String(rev) },
        blobHTTPHeaders: { blobContentType: 'application/gzip' }, // no content encoding: the SDK would unpack it on its own,
        conditions: was === undefined ? undefined : was === null ? { ifNoneMatch: '*' } : { ifMatch: was },
      });
      return true;
    } catch (e) {
      if (isPreconditionFailed(e)) return false;
      throw e;
    }
  },
  del: async (name) => void (await blob(name).deleteIfExists()),
};
const answer = (r: Reply): HttpResponseInit => ({
  status: r.status,
  ...(r.body === undefined ? {} : { body: r.body, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(r.gzip ? { 'Content-Encoding': 'gzip' } : {}) } }),
});
const reads = (req: HttpRequest) => /\bgzip\b/.test(req.headers.get('accept-encoding') ?? '');

function guarded(handler: (req: HttpRequest) => Promise<HttpResponseInit>) {
  return async (req: HttpRequest): Promise<HttpResponseInit> => {
    if (!authorized(req)) return json(401, { error: 'unauthorized' });
    await ready();
    return handler(req);
  };
}

app.http('health', { route: 'health', methods: ['GET'], authLevel: 'anonymous', handler: async () => json(200, { ok: true }) });

app.http('player', {
  route: 'player',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: async (req) => playerPage(req.query.get('v') ?? '', req.query.get('t') ?? ''),
});

app.http('dataRev', {
  route: 'data/rev',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: guarded(async () => answer(await getRev(blobs))),
});

app.http('data', {
  route: 'data',
  methods: ['GET', 'PUT'],
  authLevel: 'anonymous',
  handler: guarded(async (req) =>
    answer(req.method === 'GET' ? await getData(blobs, Number(req.query.get('since')) || 0, reads(req)) : await putData(blobs, Buffer.from(await req.arrayBuffer()), req.query.get('gz') === '1', reads(req))),
  ),
});

app.http('files', {
  route: 'files/{id}',
  methods: ['GET', 'PUT'],
  authLevel: 'anonymous',
  handler: guarded(async (req) => {
    const id = req.params.id ?? '';
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return json(400, { error: 'bad id' });
    const blob = container.getBlockBlobClient(`files/${id}`);
    if (req.method === 'GET') {
      try {
        return { status: 200, body: await blob.downloadToBuffer(), headers: { 'Content-Type': 'application/octet-stream' } };
      } catch (e) {
        if (e instanceof RestError && e.statusCode === 404) return json(404, { error: 'not found' });
        throw e;
      }
    }
    const bytes = Buffer.from(await req.arrayBuffer());
    try {
      await blob.upload(bytes, bytes.length, { conditions: { ifNoneMatch: '*' } });
    } catch (e) {
      if (!isPreconditionFailed(e)) throw e; // already there: files never change
    }
    return json(200, { ok: true });
  }),
});

const key = process.env.CLAUDE_API_KEY?.trim();
const claude: Ask = {
  limit: Number(process.env.CLAUDE_DAILY_LIMIT) || 3,
  send: key
    ? (r) =>
        askApi(new Anthropic({ apiKey: key }), r.system, r.prompt, r.images).catch((e) => {
          throw new Error(apiTrouble(e, 'Put a new one on your server with “npm run azure:claude-key” on your Mac.'));
        })
    : undefined,
};

app.http('claudeUsage', { route: 'claude', methods: ['GET'], authLevel: 'anonymous', handler: guarded(async () => answer(await claudeUsage(blobs, claude))) });

app.http('claude', {
  route: 'claude/{id}',
  methods: ['GET', 'POST'],
  authLevel: 'anonymous',
  handler: guarded(async (req) => {
    const id = req.params.id ?? '';
    if (!/^[A-Za-z0-9-]{20,64}$/.test(id)) return json(400, { error: 'bad id' });
    return answer(req.method === 'GET' ? await waitFor(blobs, id) : await askClaude(blobs, claude, id, Buffer.from(await req.arrayBuffer()).toString('utf8')));
  }),
});
