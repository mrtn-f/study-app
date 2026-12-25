/*
 * Automatic corrections while typing in the Text editor and in Notes (components/RichEditor.tsx): "a != " → "a ≠ ".
 * Only right after a space or at the start of a line, so code-like words ("x!=y") stay as typed. Esc puts back what was
 * typed. Off with Settings → Notes → "Automatic corrections" (`ui['notes.autocorrect']` = '0'). Pure.
 */
export const AUTOCORRECT_KEY = 'notes.autocorrect';
export const autocorrectOn = (ui: Record<string, string>) => ui[AUTOCORRECT_KEY] !== '0';

/** [what stands before the caret, the sign, what Esc brings back if that isn't the first] */
const RULES: [string, string, string?][] = [
  ['!=', '≠'],
  ['<=', '≤'],
  ['>=', '≥'],
  ['~=', '≈'],
  ['+-', '±'],
  ['->', '→'],
  ['=>', '⇒'],
  ['<->', '↔'],
  // "<=" has become "≤" by the time the ">" is typed
  ['≤>', '⇔', '<=>'],
];
/** only once a space follows: "x <-5" is a comparison */
const WITH_SPACE: [string, string][] = [['<-', '←']];

export interface Correction {
  /** characters that are replaced, and how many after them stay (the space that set it off) */
  len: number;
  tail: number;
  to: string;
  typed: string;
}

/** the correction for the text of a line up to the caret, if its last characters just became one */
export function correctionFor(before: string): Correction | null {
  const line = before.replace(/\u00a0/g, ' ');
  const hit = (text: string, rules: [string, string, string?][], tail: number): Correction | null => {
    for (const [from, to, typed] of rules) {
      if (!text.endsWith(from)) continue;
      const prev = text.slice(0, text.length - from.length);
      if (prev === '' || /[\s\u200b]$/.test(prev)) return { len: from.length, tail, to, typed: typed ?? from };
    }
    return null;
  };
  return line.endsWith(' ') ? hit(line.slice(0, -1), WITH_SPACE, 1) : hit(line, RULES, 0);
}
