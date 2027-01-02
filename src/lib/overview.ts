/*
 * The project overview (`ProjectWhole` 'sheet'): one note whose headings are a tree. Goals on top, below them the questions to
 * check (a heading that ends with "?"), the answers, and at the ends what comes out of it. The page beside the text
 * (components/ProjectOverview.tsx) draws the tree from these headings, so changing the text changes the tree. Claude works a new
 * lecture into it by sending only the sections that are new or different. Pure (tests/overview.test.ts).
 */
import type { Place } from './writer';
import { headingsOf } from './ids';
import { mathToText } from './texText';

/* ------------------------------------------------------------------ the tree */

export interface OvNode {
  slug: string;
  /** plain words, without the answer in front */
  title: string;
  /** "Yes", "No", "One sink": the answer to the question above, when the heading starts with one */
  answer?: string;
  /** goal = on top, question = something to check, end = nothing below it */
  kind: 'goal' | 'question' | 'step' | 'end';
  children: OvNode[];
}

const plain = (t: string) => mathToText(t).replace(/==(?:\{\w+\})?|\*\*|__|`/g, '').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\s+/g, ' ').trim();
const isQuestion = (t: string) => /[?？]$/.test(t);

export function overviewTree(md: string): OvNode[] {
  const top: OvNode[] = [];
  const open: { level: number; node: OvNode }[] = [];
  for (const h of headingsOf(md)) {
    const text = plain(h.text);
    while (open.length && open[open.length - 1].level >= h.level) open.pop();
    const up = open[open.length - 1]?.node;
    // "Yes: every sink is aperiodic" below a question: the answer stands out, the rest says what it means
    const m = up?.kind === 'question' ? /^([^:?]{1,44}):\s+(\S.*)$/.exec(text) : null;
    const node: OvNode = { slug: h.slug, title: m ? m[2] : text, ...(m ? { answer: m[1] } : {}), kind: !up ? 'goal' : isQuestion(text) ? 'question' : 'end', children: [] };
    if (up) {
      if (up.kind === 'end') up.kind = 'step';
      up.children.push(node);
    } else top.push(node);
    open.push({ level: h.level, node });
  }
  return top;
}

/** the way from the top down to a section, itself included */
export function pathTo(tree: OvNode[], slug: string): OvNode[] {
  for (const n of tree) {
    if (n.slug === slug) return [n];
    const below = pathTo(n.children, slug);
    if (below.length) return [n, ...below];
  }
  return [];
}

/* ------------------------------------------------------------------ growing */

/** from here on the numbers stand for links the overview has already */
const OLD_FROM = 5001;
const LINK = /(?<!!)\[\[([^\]\n]+)\]\]/g;

/** the overview for Claude: its links as [src 5001] …, and the places that turn them back into exactly these links */
export function numbered(md: string): { text: string; places: Place[] } {
  const places: Place[] = [];
  const text = md.replace(LINK, (link, inner: string) => {
    // a link to another section of it is a name in quotes for Claude (linkSections)
    if (inner.startsWith('#')) return `"${inner.split('|')[1] ?? inner.slice(1)}"`;
    const old = places.find((p) => p.link === link);
    if (old) return `[src ${old.n}]`;
    const [target, label = ''] = inner.split('|');
    const p: Place = { n: OLD_FROM + places.length, itemId: target, doc: target, section: '', label, text: '', link };
    places.push(p);
    return `[src ${p.n}]`;
  });
  return { text, places };
}

interface Section {
  level: number;
  title: string;
  body: string;
  children: Section[];
}
function sections(md: string): { lead: string; top: Section[] } {
  const lines = md.split('\n');
  const heads = headingsOf(md);
  const root: Section = { level: 0, title: '', body: '', children: [] };
  const open = [root];
  heads.forEach((h, i) => {
    const s: Section = { level: h.level, title: h.text, body: lines.slice(h.line + 1, heads[i + 1]?.line ?? lines.length).join('\n').trim(), children: [] };
    while (open[open.length - 1].level >= h.level) open.pop();
    open[open.length - 1].children.push(s);
    open.push(s);
  });
  return { lead: lines.slice(0, heads[0]?.line ?? lines.length).join('\n').trim(), top: root.children };
}
const key = (t: string) => plain(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** the only section with this name, wherever it is (Claude left out the headings above it) */
function only(list: Section[], k: string): Section | undefined {
  const hits: Section[] = [];
  const look = (l: Section[]) => l.forEach((s) => (key(s.title) === k && hits.push(s), look(s.children)));
  look(list);
  return hits.length === 1 ? hits[0] : undefined;
}

/** puts Claude's sections into the overview: one with a text takes the place of the old one, a heading alone only shows the way,
 *  a new one comes after the one it stands behind in the answer. Nothing is taken out */
export function growOverview(was: string, add: string): string {
  const old = sections(was);
  const put = (into: Section[], from: Section[], level: number, top: boolean) => {
    let after = -1;
    for (const s of from) {
      const k = key(s.title);
      const at = into.findIndex((x) => key(x.title) === k);
      const hit = at >= 0 ? into[at] : top ? only(old.top, k) : undefined;
      if (at >= 0) after = at;
      if (hit) {
        if (s.body) hit.body = s.body;
        put(hit.children, s.children, Math.min(6, hit.level + 1), false);
        continue;
      }
      const fresh: Section = { ...s, level, children: [] };
      put(fresh.children, s.children, Math.min(6, level + 1), false);
      // the first one in an answer that names nothing known goes to the end
      after = after < 0 ? into.length : after + 1;
      into.splice(after, 0, fresh);
    }
  };
  put(old.top, sections(add).top, 2, true);
  const out: string[] = old.lead ? [old.lead] : [];
  const write = (l: Section[]) => l.forEach((s) => (out.push(`${'#'.repeat(s.level)} ${s.title}`, ...(s.body ? [s.body] : [])), write(s.children)));
  write(old.top);
  return out.join('\n\n') + '\n';
}

/** Claude's answer when a lecture adds nothing */
export const nothingNew = (t: string) => /^\s*(?:[-*]\s*)?nothing new\.?\s*$/i.test(t);

/** names of sections in "quotes" become links to them. A name that several have needs the goal in front: "Which value?", "Yes" */
export function linkSections(md: string): string {
  const tree = overviewTree(md);
  const all: { node: OvNode; names: string[] }[] = [];
  const look = (l: OvNode[]) => l.forEach((n) => (all.push({ node: n, names: [n.answer ? `${n.answer}: ${n.title}` : n.title, n.title, n.answer ?? ''].map(key) }), look(n.children)));
  look(tree);
  let fence = false;
  return md.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence || /^#{1,6}\s/.test(line)) return line;
    let before: OvNode | undefined;
    return line.replace(/(\[\[[^\]]*\]\])|["“„]([^"“”„[\]|$]{2,90})["”“]/g, (m, link: string | undefined, name: string) => {
      if (link) return m;
      const k = key(name);
      const hits = all.filter((x) => k && x.names.includes(k)).map((x) => x.node);
      const to = hits.find((n) => tree.includes(n)) ?? (before && hits.find((n) => pathTo([before!], n.slug).length)) ?? (hits.length === 1 ? hits[0] : undefined);
      if (!to) return m;
      before = to;
      return `[[#${to.slug}|${name}]]`;
    });
  }).join('\n');
}
