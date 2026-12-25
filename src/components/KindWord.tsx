import type { ItemKind } from '../types';
import { kindWord } from '../lib/bold';

/** design B: a file's kind as a fat word (PDF, FILE, NOTEBOOK, `inNotes` = NOTE) instead of an icon */
export const KindWord = ({ kind, inNotes }: { kind: ItemKind; inNotes?: boolean }) => <span className={`kword k-${kind}`}>{kindWord(kind, inNotes)}</span>;
