/*
 * Mermaid diagrams in Markdown: a ```mermaid fence becomes <mermaid-diagram data-mmd="…"> (lib/mermaid.ts draws it).
 * Pure, without the mermaid library: also used by the connector and the tests.
 */
export const MERMAID = 'mermaid';

/** the element for a diagram; its source travels URI-encoded, so nothing that rewrites HTML can touch its lines */
export const mermaidHtml = (src: string, editable = false) =>
  `<mermaid-diagram data-mmd="${encodeURIComponent(src).replace(/'/g, '%27')}"${editable ? ' contenteditable="false"' : ''}></mermaid-diagram>`;

export const isDiagram = (el: Element | null | undefined): boolean => el?.tagName === 'MERMAID-DIAGRAM';

/** the source of a diagram element */
export function diagramSource(el: Element): string {
  try {
    return decodeURIComponent(el.getAttribute('data-mmd') ?? '');
  } catch {
    return '';
  }
}

export const diagramMd = (src: string) => {
  // a longer fence when the source itself holds one
  const fence = '`'.repeat(Math.max(3, ...(src.match(/`{3,}/g) ?? []).map((f) => f.length + 1)));
  return `${fence}${MERMAID}\n${src}\n${fence}`;
};

/** Markdown without its diagrams (previews in lists, titles) */
export const stripDiagrams = (md: string) => md.replace(/^(`{3,})mermaid[^\n`]*\n[\s\S]*?^\1`*[^\S\n]*(?:\n|$)/gm, '');

/** the language word of a fence that is a diagram */
export const isMermaidLang = (lang: string) => lang.trim().toLowerCase() === MERMAID;

/** what a new diagram starts with; the first one is used, the others are offered in the window */
export const EXAMPLES: { label: string; src: string }[] = [
  { label: 'Flowchart', src: 'flowchart TD\n  A[Start] --> B{Clear?}\n  B -->|yes| C[Next topic]\n  B -->|no| D[Read again]\n  D --> B' },
  { label: 'Mind map', src: 'mindmap\n  root((Topic))\n    First idea\n      Detail\n    Second idea\n    Third idea' },
  { label: 'Sequence', src: 'sequenceDiagram\n  Client->>Server: Request\n  Server-->>Client: Answer' },
  { label: 'Timeline', src: 'timeline\n  title History\n  1905 : Special relativity\n  1915 : General relativity' },
  { label: 'States', src: 'stateDiagram-v2\n  [*] --> Waiting\n  Waiting --> Running: start\n  Running --> [*]: done' },
  { label: 'Classes', src: 'classDiagram\n  Animal <|-- Dog\n  Animal : +name\n  Animal : +eat()' },
  { label: 'Pie chart', src: 'pie title Study time\n  "Reading" : 40\n  "Exercises" : 60' },
];
