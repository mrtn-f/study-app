import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { listPicked, readPicked } from '../electron/pick';

const dir = mkdtempSync(join(tmpdir(), 'pick-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('files and folders chosen together: subfolders are kept, hidden files and links left out, nothing else can be read', async () => {
  mkdirSync(join(dir, 'Uni/Week 1'), { recursive: true });
  writeFileSync(join(dir, 'loose.pdf'), 'a');
  writeFileSync(join(dir, 'Uni/plan.md'), 'b');
  writeFileSync(join(dir, 'Uni/.DS_Store'), 'x');
  writeFileSync(join(dir, 'Uni/Week 1/slides.pdf'), 'c');
  writeFileSync(join(dir, 'secret.txt'), 's');
  symlinkSync(join(dir, 'secret.txt'), join(dir, 'Uni/link.txt'));
  const got = await listPicked([join(dir, 'loose.pdf'), join(dir, 'Uni')]);
  expect(got.map((f) => [...f.path, f.name].join('/')).sort()).toEqual(['Uni/Week 1/slides.pdf', 'Uni/plan.md', 'loose.pdf']);
  expect(Buffer.from(await readPicked(join(dir, 'Uni/plan.md'))).toString()).toBe('b');
  await expect(readPicked(join(dir, 'secret.txt'))).rejects.toThrow('not chosen');
});
