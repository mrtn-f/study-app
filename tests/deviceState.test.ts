import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudCopy, sameContent, withDevice } from '../src/lib/deviceState';
import { merge3 } from '../src/lib/merge';

const doc = (ui: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  rev: 3,
  items: [{ id: 'n1', title: 'Note', updatedAt: 1 }],
  settings: { design: 'dusk', theme: 'sage', startStyle: 'sidebar', ui, newPerDay: 20, notebook: { paper: 'lined' }, ...extra },
});

describe('interface state stays on the device', () => {
  it('the cloud copy has content and progress settings, no interface state', () => {
    const c = cloudCopy(doc({ 'nav.collapsed': '1', 'pnav.open': '["f1"]', 'note.outline': '1' }));
    expect(c.settings).toEqual({ newPerDay: 20, notebook: { paper: 'lined' } });
    expect(c.items).toHaveLength(1);
  });

  it('a download keeps this device’s theme, design and ui, and drops the other device’s', () => {
    const mine = doc({ 'pnav.open': '["f1"]', 'tablet.sidebar': '1' });
    const theirs = { ...doc({ 'pnav.open': '[]', 'nav.collapsed': '1' }), items: [{ id: 'n1', title: 'Note', updatedAt: 1 }, { id: 'n2', title: 'New', updatedAt: 2 }] };
    theirs.settings.theme = 'ember';
    theirs.settings.newPerDay = 30;
    const out = withDevice(theirs, mine);
    expect(out.items).toHaveLength(2);
    expect(out.settings.theme).toBe('sage');
    expect(out.settings.newPerDay).toBe(30);
    expect(out.settings.ui).toEqual({ 'pnav.open': '["f1"]', 'tablet.sidebar': '1' });
  });

  it('a fresh device gets the content and default looks', () => {
    const out = withDevice(doc({ 'nav.collapsed': '1' }), null);
    expect(out.settings.ui).toEqual({});
    expect(out.settings.theme).toBeUndefined();
  });

  it('folding a sidebar or changing the theme is not a content change', () => {
    const a = doc({ 'nav.collapsed': '0' });
    const b = { ...doc({ 'nav.collapsed': '1' }), rev: 9 };
    b.settings.theme = 'iris';
    expect(sameContent(a, b)).toBe(true);
    expect(sameContent(a, { ...a, items: [] })).toBe(false);
  });

  it('merging both sides never mixes their interface state', () => {
    const base = doc({});
    const L = doc({ 'pnav.open': '["a"]' });
    const R = { ...doc({ 'pnav.open': '["b"]' }), items: [...base.items, { id: 'n2', title: 'There', updatedAt: 5 }] };
    const merged = withDevice(merge3(cloudCopy(base), cloudCopy(L), cloudCopy(R)), L);
    expect(merged.items.map((i) => i.id)).toEqual(['n1', 'n2']);
    expect(merged.settings.ui).toEqual({ 'pnav.open': '["a"]' });
  });
});

describe('the Mac sync engine (server/sync.ts) with a fake cloud', () => {
  it('uploads no interface state, keeps its own on download, and skips ui-only changes', async () => {
    const home = mkdtempSync(join(tmpdir(), 'mystudy-home-'));
    vi.stubEnv('HOME', home);
    vi.stubEnv('MYSTUDY_DATA_DIR', join(home, 'data'));
    vi.stubEnv('MYSTUDY_SYNC_FILE', join(home, 'sync.json'));
    mkdirSync(join(home, 'data'), { recursive: true });
    const file = join(home, 'data', 'study-data.json');
    writeFileSync(file, JSON.stringify(doc({ 'nav.collapsed': '1' })));
    writeFileSync(join(home, 'sync.json'), JSON.stringify({ url: 'https://cloud.test', token: 't', enabled: true }));
    let cloud: { rev: number; data: Record<string, unknown> | null } = { rev: 0, data: null };
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://cloud.test', '');
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/api/data/rev') return json({ rev: cloud.rev });
      if (path === '/api/data' && init.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { baseRev: number; data: Record<string, unknown> };
        if (body.baseRev !== cloud.rev) return json(cloud.data, 409);
        puts.push(body.data);
        cloud = { rev: cloud.rev + 1, data: { ...body.data, rev: cloud.rev + 1 } };
        return json({ rev: cloud.rev });
      }
      if (path === '/api/data') return cloud.data ? json(cloud.data) : new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    });
    const sync = await import('../server/sync');
    const log = () => {};
    await sync.kick(log);
    expect(puts).toHaveLength(1);
    const up = puts[0] as ReturnType<typeof doc>;
    expect(up.settings.ui).toBeUndefined();
    expect(up.settings.theme).toBeUndefined();

    // the iPhone adds a note and has its own (stale) interface state in the cloud copy
    cloud = { rev: cloud.rev + 1, data: { ...doc({ 'nav.collapsed': '0', 'pnav.open': '["x"]' }), rev: cloud.rev + 1, items: [{ id: 'n1', title: 'Note', updatedAt: 1 }, { id: 'n2', title: 'From the phone', updatedAt: 9 }] } };
    (cloud.data!.settings as Record<string, unknown>).theme = 'ember';
    await sync.kick(log);
    const local = JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof doc>;
    expect(local.items.map((i) => i.id)).toEqual(['n1', 'n2']);
    expect(local.settings.ui).toEqual({ 'nav.collapsed': '1' });
    expect(local.settings.theme).toBe('sage');

    // only the interface changes here: nothing goes up
    writeFileSync(file, JSON.stringify({ ...local, rev: local.rev + 1, settings: { ...local.settings, theme: 'iris', ui: { 'nav.collapsed': '0' } } }));
    await sync.kick(log);
    expect(puts).toHaveLength(1);

    // a real edit does
    const now = JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof doc>;
    writeFileSync(file, JSON.stringify({ ...now, rev: now.rev + 1, items: [...now.items, { id: 'n3', title: 'Mac', updatedAt: 10 }] }));
    await sync.kick(log);
    expect(puts).toHaveLength(2);
    expect((puts[1] as ReturnType<typeof doc>).settings.ui).toBeUndefined();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
