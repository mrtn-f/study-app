import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url).pathname;
const map = readFileSync(`${root}CLAUDE.md`, 'utf8');
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src', 'server', 'mcp', 'electron', 'scripts', 'ios/App/App', 'ios/App/Widget', 'azure/functions/src'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(tsx?|css|mjs|sh|swift)$/.test(f) && !f.endsWith('.d.ts') && existsSync(root + f));

describe('the map of the code (CLAUDE.md)', () => {
  it('names every source file, so whoever comes next finds it', () => {
    // `components/notebook/*` stands for everything in that folder
    const folders = [...map.matchAll(/`(?:src\/)?([\w/.-]+)\/\*`/g)].map((m) => `src/${m[1]}/`);
    const missing = files.filter((f) => {
      const name = basename(f).replace(/\.\w+$/, '');
      return !folders.some((d) => f.startsWith(d)) && !new RegExp(`(?<![\\w-])${name.replace(/[.]/g, '\\.')}(?![\\w-])`).test(map);
    });
    expect(missing).toEqual([]);
  });
  it('names no file that is gone', () => {
    const names = new Set(files.map((f) => basename(f)));
    const gone = [...map.matchAll(/`(?:[\w.-]+\/)*([\w.-]+\.(?:tsx?|css|swift))`/g)].map((m) => m[1]).filter((n) => !names.has(n) && !existsSync(`${root}tests/${n}`) && !existsSync(root + n));
    expect([...new Set(gone)]).toEqual([]);
  });
});
