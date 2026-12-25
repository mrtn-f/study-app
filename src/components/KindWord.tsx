import type { ItemKind } from '../types';
import { kindWord } from '../lib/bold';

/** design B: a file's kind as a fat word (PDF, FILE, NOTEBOOK) instead of an icon */
export const KindWord = ({ kind }: { kind: ItemKind }) => <span className={`kword k-${kind}`}>{kindWord(kind)}</span>;
