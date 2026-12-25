/*
 * Design B · Bold: its options (settings.ui, this device) and the fat words that stand for a file's kind there.
 */
import type { ItemKind } from '../types';

/** the sidebar collapses to a slim bar and opens while pointed at ('0' = it stays open) */
export const BOLD_COLLAPSE = 'bold.collapse';
/** '1' = small colour accents: folder and collection dots, collection stacks, the words for a file's kind */
export const BOLD_ACCENTS = 'bold.accents';
/** '1' = slowly moving metal on the main buttons and on what is selected */
export const BOLD_METAL = 'bold.metal';

export const autoCollapse = (ui: Record<string, string>) => ui[BOLD_COLLAPSE] !== '0';

/** PDF, FILE (a Library page), NOTE (from the Notes space), NOTEBOOK, IMAGE … */
export const kindWord = (k: ItemKind, inNotes = false): string => (k !== 'note' ? k.toUpperCase() : inNotes ? 'NOTE' : 'FILE');

/** a folder in the slim bar: its first three letters or numbers */
export const shortName = (name: string): string =>
  Array.from(name.replace(/[^\p{L}\p{N}]+/gu, ''))
    .slice(0, 3)
    .join('')
    .toUpperCase() || '…';
