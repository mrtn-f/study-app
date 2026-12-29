/*
 * How the dataset travels between a device and the cloud, for both sync engines (server/sync.ts, src/native/sync.ts).
 * `base` = the last version both have, `rev` its number in the cloud. A backend that says `delta` in its answer to
 * /api/data/rev takes and gives only the changes since then (src/lib/patch.ts), compressed; an older one, or a device
 * without that version, gets and sends everything as before.
 */
import { applyPatch, diff, PatchMismatch, type Patch } from './patch';

export type CloudDoc = Record<string, unknown> & { rev?: number };
export interface Cloud {
  call: (path: string, init?: RequestInit) => Promise<Response>;
  /** the backend knows changes and compression */
  delta: boolean;
  /** missing where the system can't compress */
  gzip?: (text: string) => Promise<Uint8Array> | Uint8Array;
}

const noRev = (d: CloudDoc): CloudDoc => ({ ...d, rev: 0 });

/** `rev` = the cloud's new number, null = someone else was faster, 'same' = nothing to send */
export async function sendData(c: Cloud, base: CloudDoc | null | undefined, remoteRev: number, doc: CloudDoc): Promise<number | null | 'same'> {
  const known = !!base && base.rev === remoteRev;
  const patch = known ? diff(noRev(base), noRev(doc)) : undefined;
  if (patch === null) return 'same';
  const put = async (body: object) => {
    const text = JSON.stringify(body);
    if (!c.delta || !c.gzip || text.length < 1000) return c.call('/api/data', { method: 'PUT', body: text });
    return c.call('/api/data?gz=1', { method: 'PUT', body: (await c.gzip(text)) as BodyInit });
  };
  let res = c.delta && patch ? await put({ baseRev: remoteRev, patch }) : null;
  // 422: the cloud's version doesn't fit the changes
  if (!res || res.status === 422) res = await put({ baseRev: remoteRev, data: doc });
  if (res.status === 409) return null;
  if (!res.ok) throw new Error(`upload failed (${res.status})`);
  return ((await res.json()) as { rev: number }).rev;
}

/** the cloud's version; null = it has none */
export async function getData(c: Cloud, base: CloudDoc | null | undefined, remoteRev: number | undefined): Promise<CloudDoc | null> {
  const known = c.delta && !!base && !!remoteRev && base.rev === remoteRev;
  const all = async (path: string) => {
    const res = await c.call(path);
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return (await res.json()) as CloudDoc & { patches?: Patch[] };
  };
  const got = await all(known ? `/api/data?since=${remoteRev}` : '/api/data');
  if (!got || !known || !Array.isArray(got.patches)) return got;
  try {
    return { ...got.patches.reduce((d, p) => applyPatch(d, p), noRev(base)), rev: got.rev };
  } catch (e) {
    if (!(e instanceof PatchMismatch)) throw e;
    return all('/api/data');
  }
}
