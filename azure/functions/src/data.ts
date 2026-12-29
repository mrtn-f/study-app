/*
 * The dataset in the cloud, without anything from Azure itself (index.ts passes the storage in; tests/cloudData.test.ts uses
 * one in memory). Contract:
 *   rev                       {rev, delta: true}: this backend knows changes and compressed uploads
 *   get                       the whole dataset, compressed when the asker can read that; 204 when there is none
 *   get ?since=<rev>          {rev, patches: [oldest … newest]} (src/lib/patch.ts) while all of them are kept and they are
 *                             smaller than the dataset, else the whole dataset
 *   put {baseRev, data}       409 + the current dataset when the cloud's copy is newer than baseRev; else rev + 1
 *   put {baseRev, patch}      only for exactly that version: 409 {rev} otherwise, 422 when the changes don't fit
 *   put ?gz=1                 the body is compressed
 * Storage: study-data.json (compressed, rev in its metadata, writes conditional on the ETag so two devices can't overwrite
 * each other; one from before Dec 29 2026 is plain text and is read all the same) and changes/<rev> for the last KEEP saves.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { applyPatch, PatchMismatch, type Patch } from '../../../src/lib/patch';

export interface Blobs {
  props(name: string): Promise<{ rev: number; size: number; etag?: string } | null>;
  get(name: string): Promise<Buffer | null>;
  /** false = somebody else wrote it meanwhile. `was` = the etag it must still have, null = it must not exist yet */
  put(name: string, bytes: Buffer, rev: number, was?: string | null): Promise<boolean>;
  del(name: string): Promise<void>;
}
export interface Reply {
  status: number;
  body?: string | Buffer;
  gzip?: boolean;
}
type Doc = Record<string, unknown>;

export const DATA = 'study-data.json';
const change = (rev: number) => `changes/${rev}`;
export const KEEP = 200;

const packed = (b: Buffer) => b[0] === 0x1f && b[1] === 0x8b;
const text = (b: Buffer) => (packed(b) ? gunzipSync(b) : b).toString('utf8');
/** fast rather than small: a big library is written on every save */
const zip = (s: string) => gzipSync(s, { level: 1 });
const json = (status: number, body: unknown): Reply => ({ status, body: JSON.stringify(body) });

export async function getRev(b: Blobs): Promise<Reply> {
  return json(200, { rev: (await b.props(DATA))?.rev ?? 0, delta: true });
}

async function whole(b: Blobs, status: number, gzip: boolean): Promise<Reply> {
  const bytes = await b.get(DATA);
  if (!bytes) return status === 200 ? { status: 204 } : json(status, null);
  return gzip ? { status, body: packed(bytes) ? bytes : gzipSync(bytes, { level: 1 }), gzip } : { status, body: text(bytes) };
}

export async function getData(b: Blobs, since: number, gzip: boolean): Promise<Reply> {
  const p = since ? await b.props(DATA) : null;
  if (p && since <= p.rev && p.rev - since <= KEEP) {
    const all = await Promise.all(Array.from({ length: p.rev - since }, (_, i) => b.get(change(since + 1 + i))));
    if (all.every((c) => c) && all.reduce((n, c) => n + c!.length, 0) < Math.max(p.size, 4096)) {
      const body = `{"rev":${p.rev},"patches":[${all.map((c) => text(c!)).join(',')}]}`;
      return gzip ? { status: 200, body: zip(body), gzip } : { status: 200, body };
    }
  }
  return whole(b, 200, gzip);
}

export async function putData(b: Blobs, bytes: Buffer, gz: boolean, gzip: boolean): Promise<Reply> {
  let body: { baseRev?: number; data?: Doc; patch?: Patch };
  try {
    body = JSON.parse((gz ? gunzipSync(bytes) : bytes).toString('utf8'));
  } catch {
    return json(400, { error: 'invalid json' });
  }
  const patch = body?.patch && typeof body.patch === 'object' ? body.patch : undefined;
  if (!patch && (!body?.data || typeof body.data !== 'object')) return json(400, { error: 'missing data' });
  const p = await b.props(DATA);
  const now = p?.rev ?? 0;
  const newer = () => (patch ? json(409, { rev: now }) : whole(b, 409, gzip));
  let data = body.data!;
  if (patch) {
    if (!p || body.baseRev !== now) return newer();
    try {
      data = applyPatch(JSON.parse(text((await b.get(DATA))!)) as Doc, patch);
    } catch (e) {
      if (e instanceof PatchMismatch) return json(422, { error: 'the changes don’t fit' });
      throw e;
    }
  } else if (p && body.baseRev !== undefined && now > body.baseRev) return newer();
  const rev = now + 1;
  // the ETag from before the dataset was read: a save in between is noticed here
  if (!(await b.put(DATA, zip(JSON.stringify({ ...data, rev })), rev, p ? (p.etag ?? '') : null))) return newer();
  // devices that are a few versions behind get only these; a missing one just means they get everything
  await (patch ? b.put(change(rev), zip(JSON.stringify(patch)), rev) : b.del(change(rev))).catch(() => false);
  if (rev > KEEP) await b.del(change(rev - KEEP)).catch(() => undefined);
  return json(200, { rev });
}
