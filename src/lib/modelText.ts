/*
 * Markdown written by Claude from documents (summaries, exercises, answers about the library) before it is kept: no
 * links, pictures or HTML of its own survive (diagrams only in reviews, cleaned), whatever the documents or the model put in. Code and formulas stay. Pure.
 */
const PART = /(^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S])))|((`+)(?!`)[^\n]*?(?<!`)\4(?!`))|(\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)\$(?!\d))|(\\[\s\S])/gm;

/** bare addresses are linked by the editor whatever is escaped: an unseen word joiner keeps them plain text */
const noAuto = (s: string) => s.replace(/:\/\//g, ':\u2060//').replace(/\bwww\./gi, (w) => `${w.slice(0, 3)}\u2060.`).replace(/@(?=[\w-]+\.)/g, '\u2060@\u2060');
const text = (s: string) => noAuto(s.replace(/</g, '&lt;').replace(/[[\]]/g, '\\$&'));
/** a formula is left as it is, apart from what could still be read as HTML or a link if it isn't taken as one */
const math = (s: string) => noAuto(s.replace(/</g, '\\lt ').replace(/\[\[/g, '[\\,[').replace(/\]\(/g, ']\\,('));

/** `fn` applied to the text of `md` outside code and formulas */
export function outsideCode(md: string, fn: (text: string) => string): string {
  let out = '';
  let at = 0;
  for (const m of md.matchAll(PART)) {
    out += fn(md.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + fn(md.slice(at));
}

/** a diagram without links, clicks, settings, colours or HTML of its own (drawn with mermaid's strict mode on top) */
const diagram = (s: string) =>
  s
    .replace(/%%\{[\s\S]*?\}%%/g, '')
    .replace(/<(?!br\s*\/?>)(?=[a-z/!])/gi, '')
    .split('\n')
    .map((l) => l.replace(/(^|;)[ \t]*(?:(?:click|callback|href|style|classDef|linkStyle)\s|links?\s+\S+\s*:)[^;]*/gi, '$1'))
    .join('\n');

/** `diagrams`: ```mermaid fences stay (lecture reviews); otherwise they are left as plain code */
export function safeMarkdown(md: string, diagrams = false): string {
  let out = '';
  let at = 0;
  for (const m of md.matchAll(PART)) {
    out += text(md.slice(at, m.index));
    const [all, fence, , code, , formula] = m;
    // line generators are not for the model to make, diagrams only where they are asked for
    out += fence && diagrams && /^[ \t]*[`~]{3,}[ \t]*mermaid\b/i.test(fence) ? diagram(fence) : fence ? fence.replace(/^([ \t]*[`~]{3,})[ \t]*(?:mermaid|linegen)\b.*$/im, '$1') : code ? code : formula ? math(formula) : all;
    at = m.index + all.length;
  }
  return out + text(md.slice(at));
}

/** one line of plain words for a table, a map or a name: nothing in it can become a link, a picture or HTML ("p < 0.05" stays) */
export const inlineText = (s: string) =>
  noAuto(s.replace(/[\u0000-\u001f]+/g, ' ').replace(/\[\s*src[^\]]*\]/gi, '').replace(/<(?![\s\d=])/g, '').replace(/\[/g, '(').replace(/\]/g, ')').replace(/[`\\*]|==|~~/g, '').replace(/\|/g, '/').replace(/\$/g, '').replace(/\s+/g, ' ').trim());
