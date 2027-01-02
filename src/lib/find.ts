/*
 * Find in the open file (⌘F, components/FindBar.tsx). The pure parts live here:
 *
 * - `findMatches(text, query, opts)`: every match of a plain / whole-word / regular-expression query, with or without
 *   matching case. Returns the error of a broken regular expression instead of throwing.
 * - `expandReplacement`: "$1", "$<name>", "$&", "$$" in a regex replacement (plain queries replace literally).
 * - `collectText(root)`: the visible text of a DOM subtree as one string (blocks and <br> become "\n", so a match never
 *   runs from one paragraph into the next) + a map back to the text nodes, and `rangeOf` to turn a match into a Range.
 *
 * Views with text that isn't all in the DOM (a PDF only renders the text layer of pages near the screen) register a
 * `FindProvider` for their element (`registerFindProvider`): it searches everything and scrolls a match's page in.
 */
import { onScreen } from './onScreen';

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}
export interface Match {
  start: number;
  end: number;
  /** the regex match, for "$1" in a replacement */
  groups?: RegExpExecArray;
}
export interface FindResult {
  matches: Match[];
  error?: string;
}

/** stops a runaway search ("a" in a long book) from freezing the window */
export const MAX_MATCHES = 5000;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** the RegExp for a query, or an error message */
export function queryRegExp(query: string, o: FindOptions): RegExp | string {
  if (!query) return 'empty';
  let src = o.regex ? query : escapeRe(query);
  // whole word: no letter / digit / _ right before or after (unicode aware, so "Übung" counts as a word)
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(src, `gu${o.caseSensitive ? '' : 'i'}`);
  } catch (e) {
    return (e as Error).message.replace(/^Invalid regular expression: /, '');
  }
}

export function findMatches(text: string, query: string, o: FindOptions): FindResult {
  const re = queryRegExp(query, o);
  if (typeof re === 'string') return re === 'empty' ? { matches: [] } : { matches: [], error: re };
  const out: Match[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < MAX_MATCHES) {
    if (m[0].length === 0) {
      // "^" or "\b" alone: nothing to show, step past it
      re.lastIndex = m.index + 1;
      continue;
    }
    out.push({ start: m.index, end: m.index + m[0].length, groups: o.regex ? m : undefined });
  }
  return { matches: out };
}

/** the text a match is replaced with: literal, or with $&, $1 … $99, $<name>, $$ for regex queries */
export function expandReplacement(rep: string, m: Match): string {
  const g = m.groups;
  if (!g) return rep;
  return rep.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/g, (all, k: string, name?: string) => {
    if (k === '$') return '$';
    if (k === '&') return g[0];
    if (k === '`' || k === "'") return all;
    if (name !== undefined) return g.groups?.[name] ?? '';
    const n = Number(k);
    if (n > 0 && n < g.length) return g[n] ?? '';
    // "$12" with only one group: "$1" + "2"
    if (k.length === 2 && Number(k[0]) > 0 && Number(k[0]) < g.length) return (g[Number(k[0])] ?? '') + k[1];
    return all;
  });
}

/** the next match index from a position (wrapping) */
export function nearestMatch(matches: Match[], pos: number): number {
  if (!matches.length) return -1;
  const i = matches.findIndex((m) => m.end > pos);
  return i < 0 ? 0 : i;
}

// ---------- DOM ----------

const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TR', 'TD', 'TH', 'TABLE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'FIGCAPTION', 'HR', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'ASIDE', 'NAV', 'FORM', 'LABEL', 'BUTTON']);
/** never searched: hidden MathML copies of KaTeX, code, the find bar, controls */
const SKIP = 'script, style, noscript, template, textarea, input, select, svg, button, [role="toolbar"], [role="tablist"], [role="menu"], .katex-mathml, .g-bar, .lg-grip, [data-find-skip]';
/** left out: controls, toolbars, things hidden from screen readers (but KaTeX's visible half is aria-hidden) */
const skipped = (c: Element) => c.matches(SKIP) || (c.getAttribute('aria-hidden') === 'true' && !c.classList.contains('katex-html'));

export interface TextMap {
  text: string;
  /** text nodes in order with where they start in `text` */
  nodes: { node: Text; start: number }[];
}

const hidden = (el: Element, cache: Map<Element, boolean>): boolean => {
  const c = cache.get(el);
  if (c !== undefined) return c;
  let h: boolean;
  const e = el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
  if (typeof e.checkVisibility === 'function') h = !e.checkVisibility({ visibilityProperty: true });
  else h = !!(e.hidden || (typeof getComputedStyle === 'function' && getComputedStyle(e).display === 'none'));
  cache.set(el, h);
  return h;
};

/** the visible text below `root`; `visibleOnly: false` skips the visibility test (tests, jsdom) */
export function collectText(root: Element, visibleOnly = true): TextMap {
  let text = '';
  const nodes: TextMap['nodes'] = [];
  const cache = new Map<Element, boolean>();
  const brk = () => {
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const walk = (el: Element) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        const t = (n as Text).data;
        if (!t) continue;
        nodes.push({ node: n as Text, start: text.length });
        text += t;
      } else if (n.nodeType === 1) {
        const c = n as Element;
        if (c.tagName === 'BR') {
          text += '\n';
          continue;
        }
        if (skipped(c)) continue;
        if (visibleOnly && hidden(c, cache)) continue;
        const block = BLOCK.has(c.tagName) || c.classList.contains('textLayer');
        if (block) brk();
        walk(c);
        if (block) brk();
      }
    }
  };
  walk(root);
  return { text, nodes };
}

/** the text node + offset for a position in the collected text */
function pointAt(map: TextMap, pos: number, end: boolean): [Text, number] | null {
  const { nodes } = map;
  if (!nodes.length) return null;
  let lo = 0;
  let hi = nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (nodes[mid].start < pos || (!end && nodes[mid].start === pos)) lo = mid;
    else hi = mid - 1;
  }
  const n = nodes[lo];
  return [n.node, Math.max(0, Math.min(n.node.data.length, pos - n.start))];
}

export function rangeOf(map: TextMap, m: { start: number; end: number }): Range | null {
  const a = pointAt(map, m.start, false);
  const b = pointAt(map, m.end, true);
  if (!a || !b) return null;
  const r = document.createRange();
  try {
    r.setStart(a[0], a[1]);
    r.setEnd(b[0], b[1]);
  } catch {
    return null;
  }
  return r;
}

/** a position in a textarea's value → its line (for scrolling a match into view) */
export const lineOf = (s: string, pos: number) => s.slice(0, pos).split('\n').length - 1;

// ---------- providers (PDF) ----------

export interface ProviderMatch {
  /** 1-based page */
  page: number;
  /** n-th match on that page */
  k: number;
}
export interface FindProvider {
  /** all matches in the whole file */
  search: (query: string, o: FindOptions) => Promise<FindResult & { hits: ProviderMatch[] }>;
  /** the element of a page, once it is in the DOM */
  pageEl: (page: number) => HTMLElement | null;
  /** scroll a page into view so it renders */
  reveal: (page: number) => void;
}

const providers = new Map<HTMLElement, FindProvider>();
export function registerFindProvider(el: HTMLElement, p: FindProvider) {
  providers.set(el, p);
  return () => {
    if (providers.get(el) === p) providers.delete(el);
  };
}
/** the provider of an element inside `root` (or root itself) */
export function providerIn(root: Element): { el: HTMLElement; p: FindProvider } | null {
  for (const [el, p] of providers) if ((root === el || root.contains(el)) && onScreen(el)) return { el, p };
  return null;
}
