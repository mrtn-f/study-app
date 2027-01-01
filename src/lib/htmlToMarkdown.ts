/*
 * The rich text editor's DOM → MyStudy Markdown (the reverse of renderMarkdown(…, {editable: true})).
 * Blocks: headings, paragraphs, lists (nested, numbered, to-dos), quotes, code blocks, math blocks, dividers,
 * tables, images, galleries, videos. Inline: **bold**, *italic*, <u>underline</u>, ~~strike~~, `code`, ==highlight== (with colour),
 * $math$, [[page links]], [links](…). Unknown wrappers (spans, fonts) keep their text.
 * Typed text is escaped where Markdown would read it as syntax ("$5 and $6" → "\$5 and \$6", a literal "\" → "\\"),
 * so switching to the Markdown view and back keeps it as plain signs (`escapeText`, `escapeLineStart`).
 */

import { embedMd, embedOfElement } from './embed';
import { diagramMd, diagramSource, isDiagram } from './mermaidMd';
import { galleryMarkdown, galleryOfElement } from './gallery';
import { lineGenMd } from './lineGen';
import { videoMd, videoOfElement } from './video';

const HL = /\bhl-(\w+)\b/;

export function inline(node: Node): string {
  let out = '';
  node.childNodes.forEach((n) => (out += inlineNode(n)));
  return out;
}

const wrap = (s: string, mark: string) => {
  // keep spaces outside the markers: "** bold **" isn't bold in Markdown
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : s;
};

/** plain text → Markdown that shows exactly this text (only signs Markdown would read as syntax are escaped) */
export function escapeText(t: string): string {
  return (
    t
      .replace(/[\\`*$<]/g, (c, i: number) => (c === '<' && !/[A-Za-z/!?]/.test(t[i + 1] ?? '') ? c : `\\${c}`))
      // _emphasis_ only at word edges (snake_case stays readable)
      .replace(/(^|[^A-Za-z0-9])_|_(?=$|[^A-Za-z0-9])/g, (m) => m.replace('_', '\\_'))
      // ==highlight==, ~~strike~~: runs of two or more
      .replace(/={2,}|~{2,}/g, (m) => m.replace(/./g, '\\$&'))
      // [[page links]], [links](…), ![images](…)
      .replace(/\[(?=\[|[^\]]*\]\()/g, '\\[')
      // entities like &nbsp; would turn into their character
      .replace(/&(?=#?\w+;)/g, '\\&')
  );
}

/** a line of text that would start a block in Markdown (# heading, - item, 1. item, > quote, | table, ---) */
export function escapeLineStart(line: string): string {
  return line.replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|-{2,}|\||(\d+)[.)](?=\s|$))/, (_m, sp: string, mark: string, num?: string) =>
    num ? `${sp}${num}\\${mark.slice(num.length)}` : `${sp}\\${mark}`,
  );
}

function inlineNode(n: Node): string {
  if (n.nodeType === 3) return escapeText((n.textContent ?? '').replace(/ /g, ' ').replace(/​/g, ''));
  if (n.nodeType !== 1) return '';
  const el = n as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (el.classList.contains('math-atom')) {
    const t = el.dataset.tex ?? '';
    if (!t.trim()) return ''; // an equation still being written
    return el.dataset.display === '1' ? `$$${t}$$` : `$${t}$`;
  }
  if (el.classList.contains('katex')) return '';
  switch (tag) {
    case 'br':
      return '\n';
    case 'strong':
    case 'b':
      return wrap(inline(el), '**');
    case 'em':
    case 'i':
      return wrap(inline(el), '*');
    case 'u':
      return inline(el).trim() ? `<u>${inline(el)}</u>` : inline(el);
    case 's':
    case 'del':
    case 'strike':
      return wrap(inline(el), '~~');
    case 'code':
      return el.textContent ? `\`${el.textContent}\`` : '';
    case 'mark': {
      const c = HL.exec(el.className)?.[1];
      const body = inline(el);
      if (!body.trim()) return body;
      return c && c !== 'yellow' ? `=={${c}}${body}==` : `==${body}==`;
    }
    case 'a': {
      if (el.classList.contains('wiki')) return `[[${el.dataset.wiki ?? el.textContent ?? ''}]]`;
      const href = el.getAttribute('href') ?? '';
      const text = inline(el);
      return href && href !== '#' ? `[${text}](${href})` : text;
    }
    case 'img': {
      const w = el.getAttribute('width');
      return `![${el.getAttribute('alt') ?? ''}${w ? `|${Math.round(Number(w))}` : ''}](${el.getAttribute('data-src') || el.getAttribute('src') || ''})`;
    }
    case 'input':
      return '';
    case 'span':
      // execCommand can leave style spans behind
      if (/font-weight:\s*(bold|[6-9]00)/.test(el.getAttribute('style') ?? '')) return wrap(inline(el), '**');
      if (/font-style:\s*italic/.test(el.getAttribute('style') ?? '')) return wrap(inline(el), '*');
      return inline(el);
    default:
      return inline(el);
  }
}

const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'table', 'figure']);
const isBlock = (n: Node) => n.nodeType === 1 && (BLOCK.has((n as HTMLElement).tagName.toLowerCase()) || (n as HTMLElement).classList.contains('math-block') || isDiagram(n as HTMLElement));

function list(el: HTMLElement, pad = ''): string[] {
  const ordered = el.tagName.toLowerCase() === 'ol';
  const lines: string[] = [];
  let n = Number(el.getAttribute('start') ?? 1);
  for (const li of Array.from(el.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]') as HTMLInputElement | null;
    const marker = ordered ? `${n++}. ` : '- ';
    const task = box ? `[${box.checked || box.hasAttribute('checked') ? 'x' : ' '}] ` : '';
    // a nested list starts under its item's text (after "- " or "12. "), else Markdown reads it as a list of its own
    const inner = pad + ' '.repeat(marker.length);
    const textParts: string[] = [];
    const nested: string[] = [];
    li.childNodes.forEach((c) => {
      if (c.nodeType === 1 && /^(ul|ol)$/i.test((c as HTMLElement).tagName)) nested.push(...list(c as HTMLElement, inner));
      else if (c.nodeType === 1 && (c as HTMLElement).tagName.toLowerCase() === 'p') textParts.push(inline(c));
      else textParts.push(inlineNode(c));
    });
    const text = escapeLineStart(textParts.join('').replace(/\n+/g, ' ').trim());
    lines.push(`${pad}${marker}${task}${text}`, ...nested);
  }
  return lines;
}

function table(el: HTMLElement): string {
  const rows = Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((td) => inline(td).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()));
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`;
  return [line(rows[0]), `| ${Array.from({ length: w }, () => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
}

/** a paragraph's text: a line break inside is a hard break; no line may start a block by accident */
const lines = (text: string) =>
  text
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .split('\n')
    .map(escapeLineStart)
    .join('  \n');

/**
 * The text of a code block as it looks: lines typed in the editor can be <br>s or <div>s inside the <pre>, which
 * textContent would run together into one line.
 */
export function codeText(el: Node): string {
  let out = '';
  const walk = (n: Node) => {
    n.childNodes.forEach((c) => {
      if (c.nodeType === 3) out += (c.textContent ?? '').replace(/\u200b/g, '');
      else if (c.nodeType === 1) {
        const t = (c as HTMLElement).tagName;
        if (t === 'BR') return void (out += '\n');
        const block = t === 'DIV' || t === 'P';
        if (block && out && !out.endsWith('\n')) out += '\n';
        walk(c);
        if (block && !out.endsWith('\n')) out += '\n';
      }
    });
  };
  walk(el);
  return out.replace(/\u00a0/g, ' ');
}

function block(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  if (el.classList.contains('gallery')) return galleryMarkdown(galleryOfElement(el));
  if (el.classList.contains('vid-block')) {
    const v = videoOfElement(el);
    return v ? videoMd(v) : '';
  }
  if (el.classList.contains('emb-block')) {
    const e = embedOfElement(el);
    return e ? embedMd(e) : '';
  }
  if (isDiagram(el)) return diagramMd(diagramSource(el));
  if (el.classList.contains('linegen')) return lineGenMd(el.dataset.kind, el.querySelector<HTMLInputElement>('input.lg-input')?.value ?? '');
  if (el.classList.contains('math-atom') || el.classList.contains('math-block')) return `$$\n${el.dataset.tex ?? ''}\n$$`;
  if (/^h[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${inline(el).replace(/\n/g, ' ').trim()}`;
  if (tag === 'ul' || tag === 'ol') return list(el).join('\n');
  if (tag === 'hr') return '---';
  if (tag === 'pre') {
    const code = el.querySelector('code');
    const lang = /language-(\S+)/.exec(code?.className ?? '')?.[1] ?? '';
    return `\`\`\`${lang}\n${codeText(code ?? el).replace(/\n$/, '')}\n\`\`\``;
  }
  if (tag === 'blockquote') {
    const inner = blocks(el);
    return inner
      .split('\n')
      .map((l) => (l ? `> ${l}` : '>'))
      .join('\n');
  }
  if (tag === 'table') return table(el);
  // the editor can leave a list or quote inside a <p> ("<p><ul>…</ul></p>"): read it as blocks, not one line
  if ((tag === 'div' || tag === 'p') && Array.from(el.childNodes).some(isBlock)) return blocks(el);
  // paragraph: a line break inside is a hard break
  return lines(inline(el));
}

/** children of a container → blocks separated by blank lines */
export function blocks(root: Node): string {
  const out: string[] = [];
  let loose = '';
  const flush = () => {
    // text straight in the editor (no <p> around it): a line break is a hard break, as in a paragraph
    if (loose.trim()) out.push(lines(loose));
    loose = '';
  };
  let prevList = '';
  root.childNodes.forEach((n) => {
    // a note's title row (lib/titleRow.ts) is the title, not text
    if (n.nodeType === 1 && (n as HTMLElement).classList.contains('ne-title-row')) return;
    if (isBlock(n)) {
      flush();
      const el = n as HTMLElement;
      const b = block(el);
      // two lists of the same kind in a row: one tight list (a blank line between them would make Markdown read
      // them as one "loose" list with paragraphs in its items)
      if (b.trim() && /^(UL|OL)$/.test(el.tagName) && prevList === el.tagName && out.length) out[out.length - 1] += `\n${b}`;
      else if (b.trim() || el.tagName === 'HR') out.push(b);
      // an empty line the user left on purpose (Enter twice): Markdown would drop it, so it is kept as &nbsp;
      else if (/^(P|DIV)$/.test(el.tagName) && !el.querySelector('img, input, .math-atom, mermaid-diagram')) out.push(EMPTY);
      prevList = b.trim() && /^(UL|OL)$/.test(el.tagName) ? el.tagName : '';
    } else {
      loose += inlineNode(n);
      if ((n.textContent ?? '').trim()) prevList = '';
    }
  });
  flush();
  return out.join('\n\n');
}

const EMPTY = '&nbsp;';

export function htmlToMarkdown(root: Node): string {
  // empty lines count between text, not after the last line
  const md = blocks(root).replace(/(?:\n\n&nbsp;)+$/, '').replace(/^&nbsp;$/, '');
  return md.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
