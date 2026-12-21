/*
 * Cards imported from Anki before MyStudy kept audio lost their [sound:…] tags. Choosing the same Anki package again
 * gives them back: the notes are matched with the cards by their text (lib/sounds.ts `planSoundRestore`), only the
 * sounds those cards need are stored, and each side gets its sounds appended. Nothing else on the cards changes.
 */
import type { Card, Dataset } from '../types';
import type { AnkiLayouts, AnkiPackage } from './anki';
import { ankiSounds, mimeOf } from './anki';
import { planSoundRestore, withSounds } from './sounds';
import { storeImage } from './notes';

/** how many cards (of these) this package can give sounds back to */
export function restorableCount(pkg: AnkiPackage, layouts: AnkiLayouts | undefined, cards: Card[]): number {
  return planSoundRestore(ankiSounds(pkg, layouts), cards).length;
}

/** stores the sounds and returns the change for the dataset (null when no card matched) */
export async function restoreSounds(pkg: AnkiPackage, layouts: AnkiLayouts | undefined, cards: Card[]): Promise<{ count: number; apply: (d: Dataset) => Dataset } | null> {
  const plan = planSoundRestore(ankiSounds(pkg, layouts), cards);
  if (!plan.length) return null;
  const stored = new Map<string, string>();
  for (const name of new Set(plan.flatMap((p) => [...p.front, ...p.back]))) {
    const bytes = pkg.media.get(name);
    if (!bytes) continue;
    const src = await storeImage(new Blob([bytes as BlobPart], { type: mimeOf(name) }));
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    stored.set(name, src.startsWith('file:') && /^[a-z0-9]{1,5}$/.test(ext) ? `${src}.${ext}` : src);
  }
  const byId = new Map(plan.map((p) => [p.cardId, p]));
  return {
    count: plan.length,
    apply: (d) => ({
      ...d,
      cards: d.cards.map((c) => {
        const p = byId.get(c.id);
        return p ? withSounds(c, p.front, p.back, (n) => stored.get(n)) : c;
      }),
    }),
  };
}

/** the Anki package chosen by the user → sounds back on the cards it matches; a message for a toast */
export async function restoreSoundsFromFile(f: File, layouts: AnkiLayouts | undefined, data: Dataset, update: (fn: (d: Dataset) => Dataset) => void): Promise<string> {
  if (!/\.(apkg|colpkg)$/i.test(f.name)) return 'Choose an Anki package (.apkg or .colpkg).';
  const { readApkg } = await import('./apkg');
  const pkg = await readApkg(await f.arrayBuffer());
  if (!pkg.notes.length) return pkg.error ?? 'No notes in this file.';
  const r = await restoreSounds(pkg, layouts, data.cards);
  if (!r) return 'No card without audio matched a note with audio in this file.';
  update(r.apply);
  return `Audio added to ${r.count} card${r.count === 1 ? '' : 's'}.`;
}
