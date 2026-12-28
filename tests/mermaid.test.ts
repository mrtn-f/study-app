// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { drawDiagram, htmlWithDiagrams } from '../src/lib/mermaid';
import { diagramMd, diagramSource, EXAMPLES, stripDiagrams } from '../src/lib/mermaidMd';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { renderMarkdown } from '../src/lib/markdown';
import { snippet } from '../src/lib/notes';

const src = 'flowchart LR\n  A["x < y & \'z\'"] --> B\n\n  B --> C';
const md = `Before\n\n${diagramMd(src)}\n\nAfter\n`;

describe('Mermaid diagrams', () => {
  it('round-trip through the editor with every line', () => {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md, { editable: true });
    const el = div.querySelector('mermaid-diagram')!;
    expect(el.getAttribute('contenteditable')).toBe('false');
    expect(diagramSource(el)).toBe(src);
    expect(htmlToMarkdown(div)).toBe(md);
  });
  it('stay out of previews, other code blocks stay code', () => {
    expect(stripDiagrams(md)).toBe('Before\n\n\nAfter\n');
    expect(snippet(md)).toBe('Before After');
    expect(renderMarkdown('```python\nx\n```')).not.toContain('mermaid-diagram');
  });
  it('every example can be drawn', async () => {
    for (const x of EXAMPLES) expect((await drawDiagram(x.src)).svg, x.label).toMatch(/^<svg/);
  });
  it('leave the app as drawings, a mistake as its source', async () => {
    const out = await htmlWithDiagrams(renderMarkdown(`${md}\n${diagramMd('flowchart LR\n  A -->')}\n`));
    expect(out).not.toContain('<mermaid-diagram');
    expect(out).toContain('--mermaid-background:#ffffff');
    expect(out).toContain('<pre><code>flowchart LR\n  A --&gt;</code></pre>');
  });
  it('carry no scripts or links that run something', async () => {
    const { svg } = await drawDiagram('flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B\n  click A "javascript:alert(1)"');
    expect(svg).not.toMatch(/<script|<img|javascript:|\sonerror=/i);
  });
});
