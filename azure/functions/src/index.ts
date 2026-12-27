import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { BlobServiceClient, RestError, type BlockBlobClient } from '@azure/storage-blob';
import { timingSafeEqual } from 'node:crypto';
import { playerPage } from './player';

/*
 * MyStudy sync backend (Azure Functions, Node, Flex Consumption). Same data contract as the local API
 * (server/api.ts), used by the sync engine (server/sync.ts) on every device:
 *   GET  /api/health                   no auth, {ok:true}
 *   GET  /api/data/rev                 {rev}  (blob metadata only — the cheap "anything new?" check)
 *   GET  /api/data                     the stored dataset (204 when none yet)
 *   PUT  /api/data  {baseRev, data}    409 + current dataset when the cloud copy is newer than baseRev; else rev + 1
 *   GET  /api/files/{id}               an imported file (PDF, image …), 404 when missing
 *   PUT  /api/files/{id}               upload one (body = bytes); files never change, so an existing id is kept
 *   GET  /api/player?v=…&t=…           no auth: the page around YouTube's player for the iPad / iPhone app (player.ts)
 * Storage: container "mystudy" (connection string DATA_STORAGE): study-data.json (rev in metadata, writes
 * conditional on the ETag so two devices can't overwrite each other) and files/<id>.
 * Auth: every route except /health and /player needs `Authorization: Bearer <MYSTUDY_TOKEN>` (app setting, ≥ 32 characters).
 */

const container = BlobServiceClient.fromConnectionString(process.env.DATA_STORAGE ?? '').getContainerClient('mystudy');
const dataBlob = container.getBlockBlobClient('study-data.json');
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

async function props(b: BlockBlobClient) {
  try {
    return await b.getProperties();
  } catch (e) {
    if (e instanceof RestError && e.statusCode === 404) return null;
    throw e;
  }
}
const isPreconditionFailed = (e: unknown) => e instanceof RestError && (e.statusCode === 412 || e.statusCode === 409);

async function readText(b: BlockBlobClient): Promise<string | null> {
  try {
    return (await b.downloadToBuffer()).toString('utf8');
  } catch (e) {
    if (e instanceof RestError && e.statusCode === 404) return null;
    throw e;
  }
}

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
  handler: guarded(async () => json(200, { rev: Number((await props(dataBlob))?.metadata?.rev ?? 0) })),
});

app.http('data', {
  route: 'data',
  methods: ['GET', 'PUT'],
  authLevel: 'anonymous',
  handler: guarded(async (req) => {
    if (req.method === 'GET') {
      const text = await readText(dataBlob);
      return text === null ? { status: 204 } : { status: 200, body: text, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } };
    }
    let body: { baseRev?: number; data?: Record<string, unknown> };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return json(400, { error: 'invalid json' });
    }
    if (!body?.data || typeof body.data !== 'object') return json(400, { error: 'missing data' });
    const p = await props(dataBlob);
    const currentRev = Number(p?.metadata?.rev ?? 0);
    const conflict = async () => json(409, JSON.parse((await readText(dataBlob)) ?? 'null'));
    if (p && body.baseRev !== undefined && currentRev > body.baseRev) return conflict();
    const rev = currentRev + 1;
    const text = JSON.stringify({ ...body.data, rev });
    try {
      await dataBlob.upload(text, Buffer.byteLength(text), {
        metadata: { rev: String(rev) },
        blobHTTPHeaders: { blobContentType: 'application/json' },
        conditions: p ? { ifMatch: p.etag } : { ifNoneMatch: '*' },
      });
    } catch (e) {
      if (isPreconditionFailed(e)) return conflict();
      throw e;
    }
    return json(200, { rev });
  }),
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
