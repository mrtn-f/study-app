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

/*
 * What the tree below the menu shows. Each is on unless it was switched off ('0').
 * BAR_SLIM / BAR_OPEN: the tree at all, in the closed and in the open bar. Only for the closed bar: BAR_FILES = files and
 * notes too, BAR_PLACE = every name at the height of its row in the open bar (off = one list from the top).
 */
export const BAR_SLIM = 'bold.slimTree';
export const BAR_OPEN = 'bold.openTree';
export const BAR_FILES = 'bold.slimFiles';
export const BAR_PLACE = 'bold.slimPlace';

/** the classes those four put on the bar (.bs), see styles/bold.css */
export const barClasses = (ui: Record<string, string>): string =>
  [ui[BAR_SLIM] === '0' && 'no-slim', ui[BAR_OPEN] === '0' && 'no-open', ui[BAR_FILES] !== '0' && 'soft', ui[BAR_PLACE] === '0' && 'pack'].filter(Boolean).join(' ');

export const autoCollapse = (ui: Record<string, string>) => ui[BOLD_COLLAPSE] !== '0';

/** PDF, FILE (a Library page), NOTE (from the Notes space), NOTEBOOK, IMAGE … */
export const kindWord = (k: ItemKind, inNotes = false): string => (k !== 'note' ? k.toUpperCase() : inNotes ? 'NOTE' : 'FILE');

const three = (name: string) =>
  Array.from(name.replace(/[^\p{L}\p{N}]+/gu, ''))
    .slice(0, 3)
    .join('') || '…';

/** a folder in the slim bar: its first three letters or numbers */
export const shortName = (name: string): string => three(name).toUpperCase();
/** a file or note there: the same in small letters */
export const softName = (name: string): string => three(name).toLowerCase();
