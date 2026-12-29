/* pinyin above Chinese characters: rendered card HTML gets <ruby>; pinyin-pro (MIT) is loaded when first needed */
import { useEffect, useState } from 'react';

type Pinyin = typeof import('pinyin-pro').pinyin;
let fn: Pinyin | null = null;
let loading: Promise<Pinyin> | null = null;
const load = () => (loading ??= import('pinyin-pro').then((m) => (fn = m.pinyin)));

const HAN = /\p{Script=Han}/u;
/** wraps every Chinese character of the HTML's words in <ruby> (not in code or formulas); polyphones by their context */
export function rubyHtml(html: string, pinyin: Pinyin): string {
  if (!HAN.test(html)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = doc.createTreeWalker(doc.body, 4 /* text */);
  const texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  for (const t of texts) {
    if (!HAN.test(t.data) || t.parentElement?.closest('code,pre,.katex,ruby,.gap-slot')) continue;
    const out = doc.createDocumentFragment();
    for (const c of pinyin(t.data, { type: 'all' })) {
      if (!c.isZh) {
        out.append(c.origin);
        continue;
      }
      const ruby = doc.createElement('ruby');
      const rt = doc.createElement('rt');
      rt.textContent = c.pinyin;
      ruby.append(c.origin, rt);
      out.append(ruby);
    }
    t.replaceWith(out);
  }
  return doc.body.innerHTML;
}

/** the HTML → HTML function once it is wanted and loaded, else undefined */
export function useRuby(on: boolean): ((html: string) => string) | undefined {
  const [ready, setReady] = useState<{ f: (html: string) => string } | null>(() => (fn ? { f: (h) => rubyHtml(h, fn!) } : null));
  useEffect(() => {
    if (on && !ready) void load().then((p) => setReady({ f: (h) => rubyHtml(h, p) }));
  }, [on, ready]);
  return on ? ready?.f : undefined;
}
