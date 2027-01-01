// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { backlinksOf } from '../src/lib/backlinks';
import { clampH, embedMd, embedsAsLinks, EMBED_MAX, EMBED_MIN, parseEmbed, sectionOf } from '../src/lib/embed';
import { unnest } from '../src/lib/editorLists';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { linksByTitle, parseWiki } from '../src/lib/links';
import { renderMarkdown } from '../src/lib/markdown';
import { snippet } from '../src/lib/notes';
import type { Dataset, Item } from '../src/types';

const dom = (md: string, editable = true) => {
  const d = document.createElement('div');
  d.innerHTML = renderMarkdown(md, { editable });
  return d;
};

describe('documents inside the text', () => {
  it('reads the target, title and size', () => {
    expect(parseEmbed('id:a1#p3|Slides.pdf|520')).toEqual({ target: 'id:a1#p3', title: 'Slides.pdf', size: 520 });
    expect(parseEmbed('id:a1|Slides|card')).toEqual({ target: 'id:a1', title: 'Slides', size: 'card' });
    expect(parseEmbed('Slides#Intro')).toEqual({ target: 'Slides#Intro', title: '', size: undefined });
    expect(parseEmbed('#Intro')).toBeNull();
    expect([clampH(1), clampH(9999)]).toEqual([EMBED_MIN, EMBED_MAX]);
  });
  it('comes back from the editor as it was written', () => {
    for (const line of ['![[id:a1#p3|Slides.pdf]]', '![[id:a1|Slides|card]]', '![[id:a1|Say "a" & <b>|300]]', '![[Slides#Intro]]', '![[Slides|200]]']) {
      const md = `above\n\n${line}\n\nbelow\n`;
      expect(htmlToMarkdown(dom(md))).toBe(md);
    }
  });
  it('only alone on its line; in the middle it is a link', () => {
    expect(dom('a ![[id:a1|T]] b').querySelector('.emb-block')).toBeNull();
    expect(dom('above\n![[id:a1|T]]\nbelow').querySelectorAll('.emb-block')).toHaveLength(1);
    expect(dom('```\n![[id:a1|T]]\n```').querySelector('.emb-block')).toBeNull();
  });
  it('shows its title where nothing draws it, and nothing of it is a script', () => {
    const a = dom('![[id:a1|<img src=x onerror=1>]]', false).querySelector('a.wiki')!;
    expect(a.textContent).toBe('<img src=x onerror=1>');
    expect((a as HTMLElement).dataset.wiki).toBe('id:a1');
  });
  it('is lifted out of a list', () => {
    const d = dom('- one\n');
    d.querySelector('li')!.append(dom(embedMd({ target: 'id:a1', title: 'T' })).firstElementChild!);
    unnest(d);
    expect(d.querySelector(':scope > .emb-block')).not.toBeNull();
  });
  it('only the section that was asked for', () => {
    const md = '# A\n\nx\n\n## One\n\n1\n\n### Deep\n\n2\n\n## Two\n\n3';
    expect(sectionOf(md, 'one')).toBe('## One\n\n1\n\n### Deep\n\n2');
    expect(sectionOf(md, 'two')).toBe('## Two\n\n3');
    expect(sectionOf(md, 'gone')).toBe('');
  });
  it('previews, text exports and links know it', () => {
    const md = 'Hello\n\n![[id:a1|Slides|card]]\n';
    expect(snippet(md)).toBe('Hello Slides');
    expect(embedsAsLinks(md)).toBe('Hello\n\n[[id:a1|Slides]]\n');
    expect(parseWiki('id:a1|Slides|card').text).toBe('Slides');
    const a = { id: 'a1', kind: 'pdf', title: 'New name', folderId: null, createdAt: 1, updatedAt: 1 } as Item;
    expect(linksByTitle('![[id:a1#p3|Slides|520]] [[id:a1|see]]', [a])).toBe('![[New name#p3|Slides|520]] [[New name|see]]');
    const n = { id: 'n1', kind: 'note', title: 'Note', content: md, folderId: null, createdAt: 1, updatedAt: 1 } as Item;
    const back = backlinksOf({ items: [a, n] } as unknown as Dataset, 'a1');
    expect(back[0].places[0].text).toBe('Slides');
    expect(back[0].places[0].context).not.toContain('!');
  });
});
