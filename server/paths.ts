import { homedir } from 'node:os';
import { join } from 'node:path';

/*
 * Where MyStudy keeps its data — shared by the dev/preview server (vite.config.ts) and the Claude connector
 * (mcp/server.ts):
 *   ~/Library/Application Support/MyStudy/data/study-data.json   folders, notes, decks, cards, reviews, settings
 *   ~/Library/Application Support/MyStudy/data/files/<id>        PDFs, images and other imported files
 *   ~/Library/Application Support/MyStudy/secrets.json           Claude API key (never synced, never in git)
 *   …/data/versions/<itemId>.json                               earlier versions of notes, this Mac only
 *   …/data/parts/<name>.json                                    big drawings, named by the data file (src/lib/parts.ts)
 *   …/data/daily/<date>, damaged/, conflicts/                    automatic copies (server/store.ts, server/sync.ts)
 * Override the data folder with MYSTUDY_DATA_DIR.
 *
 * MyCalendar's data file is read for "Today in MyCalendar" (and written only to tick the review habit you chose and the uni
 * tasks linked to files you reviewed):
 *   ~/Library/Application Support/MyCalendar/data/calendar-data.json   (override MYCALENDAR_DATA_FILE)
 */
export const APP_SUPPORT_DIR = join(homedir(), 'Library', 'Application Support', 'MyStudy');
export const DATA_DIR = process.env.MYSTUDY_DATA_DIR ?? join(APP_SUPPORT_DIR, 'data');
export const DATA_FILE = join(DATA_DIR, 'study-data.json');
export const FILES_DIR = join(DATA_DIR, 'files');
/** pages with a lot of handwriting (server/store.ts) */
export const PARTS_DIR = join(DATA_DIR, 'parts');
/** the version this Mac and the cloud agreed on last (server/sync.ts) */
export const BASE_FILE = join(APP_SUPPORT_DIR, 'sync-base.json');
/** a copy of the data file per day (server/store.ts) */
export const DAILY_DIR = join(DATA_DIR, 'daily');
/** earlier versions of notes, one file per note (server/versions.ts) */
export const VERSIONS_DIR = join(DATA_DIR, 'versions');
/** previews of documents (server/store.ts thumbPath) */
export const THUMBS_DIR = join(DATA_DIR, 'thumbs');
export const SECRETS_FILE = process.env.MYSTUDY_SECRETS_FILE ?? join(APP_SUPPORT_DIR, 'secrets.json');
export const CALENDAR_FILE =
  process.env.MYCALENDAR_DATA_FILE ?? join(homedir(), 'Library', 'Application Support', 'MyCalendar', 'data', 'calendar-data.json');
