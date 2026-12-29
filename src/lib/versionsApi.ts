/*
 * /api/versions, answered the same way by the Mac (server/api.ts), the iPad / iPhone (native/api.ts) and the browser
 * demo: GET <itemId> = the list, GET <itemId>/<versionId> = one version, POST <itemId> = keep this state (before a restore).
 */
import { infos, readState, safeVersionId, type NoteState, type Version } from './versions';

interface Where {
  list: (itemId: string) => Version[] | Promise<Version[]>;
  keep: (itemId: string, state: NoteState) => unknown;
}

export async function versionsReply(path: string, method: string | undefined, body: () => string | Promise<string>, at: Where): Promise<{ status: number; body: unknown }> {
  const [id = '', version, ...more] = path.slice('/api/versions/'.length).split('/');
  if (!safeVersionId(id) || (version !== undefined && !safeVersionId(version)) || more.length) return { status: 400, body: { error: 'bad id' } };
  if (method === 'POST') {
    const state = readState(JSON.parse(await body()));
    if (!state) return { status: 400, body: { error: 'not a note' } };
    await at.keep(id, state);
    return { status: 200, body: { ok: true } };
  }
  const list = await at.list(id);
  if (version === undefined) return { status: 200, body: { versions: infos(list) } };
  const v = list.find((x) => x.id === version);
  return v ? { status: 200, body: v } : { status: 404, body: { error: 'That version is gone.' } };
}
