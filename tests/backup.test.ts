import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// server/paths.ts reads the folders from the environment when it is first imported
const root = mkdtempSync(join(tmpdir(), 'mystudy-backup-'));
const dataDir = join(root, 'data');
const backupDir = join(root, 'backups');

type Backup = typeof import('../server/backup');
let b: Backup;

beforeAll(async () => {
  vi.stubEnv('MYSTUDY_DATA_DIR', dataDir);
  vi.stubEnv('MYSTUDY_BACKUP_DIR', backupDir);
  vi.resetModules();
  b = await import('../server/backup');
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const dataset = (title: string, fileId?: string) => ({
  items: [{ id: 'n1', kind: 'note', title, folderId: null, content: 'x', createdAt: 1, updatedAt: 1, ...(fileId ? { fileId } : {}) }],
  folders: [],
  decks: [{ id: 'd1', title: 'Set' }],
  cards: [{ id: 'c1', deckId: 'd1' }, { id: 'c2', deckId: 'd1' }],
  bin: [],
  rev: 7,
});

describe('backups: list and restore', () => {
  it('backs up, lists and restores, saving the current data first', () => {
    mkdirSync(join(dataDir, 'files'), { recursive: true });
    writeFileSync(join(dataDir, 'study-data.json'), JSON.stringify(dataset('Old', 'f1')));
    writeFileSync(join(dataDir, 'files', 'f1'), 'pdf bytes');
    const made = b.backupNow();
    expect(existsSync(join(made.path, 'study-data.json'))).toBe(true);

    // later the data changes and the file is gone
    writeFileSync(join(dataDir, 'study-data.json'), JSON.stringify({ ...dataset('New'), rev: 12 }));
    rmSync(join(dataDir, 'files', 'f1'));

    const list = b.listBackups();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ path: made.path, pages: 1, sets: 1, cards: 2, files: 1, where: 'Default folder' });

    const r = b.restoreBackup(made.path);
    const now = JSON.parse(readFileSync(join(dataDir, 'study-data.json'), 'utf8'));
    expect(now.items[0].title).toBe('Old');
    expect(now.rev).toBe(13); // newer than what the app holds, so it reloads
    expect(readFileSync(join(dataDir, 'files', 'f1'), 'utf8')).toBe('pdf bytes');
    // the data from before the restore was kept
    expect(r.safety).toContain('MyStudy Before restore');
    expect(JSON.parse(readFileSync(join(r.safety, 'study-data.json'), 'utf8')).items[0].title).toBe('New');
    expect(b.listBackups().filter((x) => x.where !== 'Automatic copy')).toHaveLength(2);
    expect(b.listBackups().filter((x) => x.where === 'Automatic copy')).toHaveLength(1);
  });

  it('finds backups in a typed folder, or the backup folder itself', () => {
    const other = join(root, 'drive', 'Uni');
    mkdirSync(join(other, 'MyStudy Backup 2026-01-01 10-00'), { recursive: true });
    writeFileSync(join(other, 'MyStudy Backup 2026-01-01 10-00', 'study-data.json'), JSON.stringify(dataset('Drive')));
    expect(b.listBackups([other]).some((e) => e.where === other)).toBe(true);
    expect(b.listBackups([join(other, 'MyStudy Backup 2026-01-01 10-00')]).some((e) => e.name === 'MyStudy Backup 2026-01-01 10-00')).toBe(true);
  });

  it('refuses a folder without a backup', () => {
    mkdirSync(join(root, 'empty'), { recursive: true });
    expect(() => b.restoreBackup(join(root, 'empty'))).toThrow(/no MyStudy backup/);
  });
});

describe('backup with progress', () => {
  it('copies the files one by one and reports the bytes', async () => {
    mkdirSync(join(dataDir, 'files'), { recursive: true });
    writeFileSync(join(dataDir, 'files', 'big'), 'x'.repeat(1000));
    const seen: { done: number; total: number }[] = [];
    const made = await b.backupSteps(join(root, 'steps'), (p) => seen.push(p));
    expect(readFileSync(join(made.path, 'files', 'big'), 'utf8')).toHaveLength(1000);
    expect(seen[0].done).toBe(0);
    expect(seen.at(-1)!.done).toBe(seen.at(-1)!.total);
    expect(seen.at(-1)!.total).toBeGreaterThanOrEqual(1000);
  });
});
