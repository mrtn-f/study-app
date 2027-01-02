/* The next part of a file for naming it (lib/claudeFiles.ts): a few pages of a PDF, a scanned page as a picture, a piece of a note. */
import type { Item } from '../types';
import { ensureFile, fileUrl } from './api';
import { SCAN_PAGES, STEPS, type NamePart } from './claudeFiles';
import { pageTexts } from './pdfText';
import { pictureOfPage } from './pdfSheets';

/** `file` = it is not in the Library yet (the slides for a new project) */
export async function readPart(item: Item, step: number, file?: File): Promise<Omit<NamePart, 'title' | 'known'> | null> {
  const { pages, chars } = STEPS[step];
  if (item.kind === 'note') {
    const all = (file ? await file.text() : (item.content ?? '')).replace(/data:[^)\s"]+/g, '');
    const from = STEPS.slice(0, step).reduce((n, s) => n + s.chars, 0);
    const text = all.slice(from, from + chars);
    return text.trim() ? { text, where: step ? 'the next part' : 'the beginning', ...(all.length <= from + chars ? { last: true } : {}) } : null;
  }
  if (item.kind !== 'pdf' || (!file && !(item.fileId && (await ensureFile(item.fileId))))) return null;
  const url = file ? URL.createObjectURL(file) : fileUrl(item.fileId!, item.mime);
  try {
    const { texts, count } = await pageTexts(url, pages[0], pages[1]);
    if (pages[0] > count) return null;
    const text = texts.join('\n\n').replace(/[ \t]{2,}/g, ' ').slice(0, chars);
    const to = Math.min(pages[1], count);
    if (text.replace(/\s/g, '').length > 15) return { text, where: `page ${pages[0]}${to > pages[0] ? ` to ${to}` : ''} of ${count}`, ...(to >= count ? { last: true } : {}) };
    // no text: one page after the other is looked at
    const no = step + 1;
    if (no > count || no > SCAN_PAGES) return null;
    return { text: '', where: `page ${no} of ${count}`, image: await pictureOfPage(url, no), ...(no >= Math.min(count, SCAN_PAGES) ? { last: true } : {}) };
  } finally {
    if (file) URL.revokeObjectURL(url);
  }
}
