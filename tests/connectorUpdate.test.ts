import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

/* Claude keeps the connector process for days: a new bundle has to be used without restarting Claude */
describe('connector: picks up a new version while running', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mystudy-mcp-'));
  const script = join(dir, 'study-mcp.mjs');
  let proc: ChildProcess;
  let nextId = 0;
  const waiting = new Map<number, (m: any) => void>();
  const notes: string[] = [];
  const call = (method: string, params: object = {}) =>
    new Promise<any>((done) => {
      const id = ++nextId;
      waiting.set(id, done);
      proc.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const marker = async () => (await call('tools/list')).result.tools.find((t: any) => t.name === 'study_overview').description as string;
  const settled = () => new Promise((r) => setTimeout(r, 1200));

  beforeAll(async () => {
    execFileSync('npm', ['run', 'build:mcp'], { stdio: 'ignore' });
    copyFileSync('mcp/study-mcp.mjs', script);
    copyFileSync('mcp/sql-wasm.wasm', join(dir, 'sql-wasm.wasm'));
    proc = spawn(process.execPath, [script], { env: { ...process.env, MYSTUDY_DATA_DIR: join(dir, 'data') }, stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: proc.stdout! }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.method) notes.push(m.method);
      else waiting.get(m.id)?.(m);
    });
    await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    proc.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }, 60000);
  afterAll(() => {
    proc?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers from the new bundle, and survives a broken one', async () => {
    const before = await marker();
    const good = readFileSync(script, 'utf8');
    const changed = good.split(before.slice(0, 20)).join('NEW VERSION');
    expect(changed).not.toBe(good);
    writeFileSync(script, changed);
    await settled();
    expect(await marker()).toMatch(/^NEW VERSION/);
    expect(notes).toContain('notifications/tools/list_changed');

    writeFileSync(script, 'this is not a connector');
    await settled();
    expect(await marker()).toMatch(/^NEW VERSION/);

    const r = await call('tools/call', { name: 'notes_import_markdown', arguments: { title: 'L5', markdown: 'x', folder: 'Uni / Masters / 3.Semester / Lecture Reviews' } });
    expect(r.result.content[0].text).toContain('in Uni / Masters / 3.Semester / Lecture Reviews');
    const d = JSON.parse(readFileSync(join(dir, 'data', 'study-data.json'), 'utf8'));
    expect(JSON.stringify(d)).toContain('"3.Semester"');
    expect(JSON.stringify(d)).not.toContain('"Uni / Masters');
  }, 60000);
});
