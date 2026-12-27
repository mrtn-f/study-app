/* Entry of the connector bundle. Claude starts the connector once and keeps that process for days, so after an update it
   would go on running the old code. This process therefore stays thin: it passes messages on to a child running the actual
   server (server.ts, same bundle) and replaces that child when the bundle on disk has changed. */
import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { createInterface } from 'node:readline';

type Msg = { id?: string | number; method?: string; params?: unknown };
type Server = { proc: ChildProcess; version: number };

const CHILD = 'MYSTUDY_MCP_CHILD';
const SETTLE = 1000; // a bundle younger than this may still be being written
const START_TIMEOUT = 15000;
const CHECK_EVERY = 5000;
const RESTART_ID = 'my-study-restart';

function launch(script: string) {
  let server: Server | null = null;
  let init: Msg | null = null; // the client's initialize, repeated for every new child
  let ready = false; // the client finished its handshake
  let failed = 0; // version of a bundle that didn't start; not tried again
  let closing = false;
  const pending = new Set<string | number>();

  const version = () => {
    try {
      return statSync(script).mtimeMs;
    } catch {
      return 0; // being replaced right now
    }
  };
  const parse = (line: string): Msg => {
    try {
      return JSON.parse(line) as Msg;
    } catch {
      return {};
    }
  };
  const toClient = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const send = (s: Server, m: object) => s.proc.stdin!.write(`${JSON.stringify(m)}\n`);

  function start(): Server {
    const v = version();
    const proc = spawn(process.execPath, [...process.execArgv, script, ...process.argv.slice(2)], { env: { ...process.env, [CHILD]: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
    const s: Server = { proc, version: v };
    proc.stdin!.on('error', () => {}); // it ended; 'exit' deals with that
    proc.on('error', () => gone(s, 1));
    proc.on('exit', (code) => gone(s, code ?? 1));
    return s;
  }

  /** from now on this child answers the client */
  function use(s: Server) {
    server = s;
    createInterface({ input: s.proc.stdout! }).on('line', (line) => {
      const m = parse(line);
      if (m.id !== undefined && !m.method) pending.delete(m.id);
      process.stdout.write(`${line}\n`);
    });
  }

  function gone(s: Server, code: number) {
    if (server !== s) return;
    server = null;
    if (closing) process.exit(code);
    for (const id of pending) toClient({ jsonrpc: '2.0', id, error: { code: -32603, message: 'The MyStudy connector stopped while working on this. Check whether the change was made before trying again.' } });
    pending.clear();
  }

  /** a child that has done the handshake again; null when it doesn't start */
  function restarted(): Promise<Server | null> {
    return new Promise((done) => {
      const s = start();
      const lines = createInterface({ input: s.proc.stdout! });
      const end = (ok: boolean) => {
        clearTimeout(timer);
        lines.close();
        if (!ok) {
          failed = s.version;
          s.proc.kill();
        }
        done(ok ? s : null);
      };
      const timer = setTimeout(() => end(false), START_TIMEOUT);
      s.proc.once('error', () => end(false));
      s.proc.once('exit', () => end(false));
      lines.on('line', (line) => {
        const m = parse(line) as Msg & { result?: unknown };
        if (m.id !== RESTART_ID) return;
        if (m.result) send(s, { jsonrpc: '2.0', method: 'notifications/initialized' });
        end(!!m.result);
      });
      send(s, { ...init, id: RESTART_ID });
    });
  }

  /** the newest version, unless something is still being worked on */
  async function refresh() {
    if (!ready || closing) return;
    const v = version();
    const changed = !!server && v !== server.version && v !== failed && v > 0 && Date.now() - v > SETTLE;
    if (server && (!changed || pending.size)) return;
    const next = await restarted();
    if (!next) return;
    const old = server;
    use(next);
    next.proc.stdout!.resume();
    old?.proc.stdin!.end();
    if (changed) toClient({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  }

  async function fromClient(line: string) {
    const m = parse(line);
    await refresh();
    if (m.method === 'initialize') init = m;
    if (m.method === 'notifications/initialized') ready = true;
    if (!server) {
      if (m.id !== undefined && m.method) toClient({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'The MyStudy connector could not be started again. Restart Claude.' } });
      return;
    }
    if (m.id !== undefined && m.method) pending.add(m.id);
    server.proc.stdin!.write(`${line}\n`);
  }

  // one after the other, so nothing overtakes a restart
  let queue = Promise.resolve();
  use(start());
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      queue = queue.then(() => fromClient(line));
    })
    .on('close', () => {
      queue = queue.then(() => {
        closing = true;
        if (!server) process.exit(0);
        server.proc.stdin!.end();
      });
    });
  setInterval(() => {
    queue = queue.then(refresh);
  }, CHECK_EVERY).unref();
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      server?.proc.kill();
      process.exit(0);
    });
}

if (process.env[CHILD]) await import('./server');
else launch(process.argv[1]);
