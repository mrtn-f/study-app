/*
 * Lists in the rich text editor, done by hand instead of execCommand('insertUnorderedList'): Chrome puts the new
 * list inside the <p> it came from ("<p><ul>…</ul></p>"), which the Markdown step then read as one line, and an
 * inserted to-do replaced the selected text.
 *
 * - `unnest(root)`: repairs what the browser left: lists / quotes / paragraphs inside a <p> are lifted out, loose
 *   text straight in the editor gets a <p>, stray <li>s get a <ul>. The caret stays where it was.
 * - `toggleList(root, range, kind)`: every line the selection touches (or the caret's line; lines kept with <br> in one
 *   paragraph, as pasted text has them, count one by one) becomes a bulleted,
 *   numbered or to-do item, keeping its text; when all of them already are that kind, they become paragraphs again.
 * - `indentItems` / `outdentItems` (Tab / ⇧Tab): sub-points; `nextBox`: Tab from one to-do box to the next.
 *   To-do items are `<li><input type="checkbox">&nbsp;text</li>`, as renderMarkdown makes them.
 */

export type ListKind = 'ul' | 'ol' | 'todo';

const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|HR|FIGURE)$/;
const isBlockEl = (n: Node): n is HTMLElement => n.nodeType === 1 && (BLOCK.test((n as HTMLElement).tagName) || (n as HTMLElement).classList.contains('math-block') || (n as HTMLElement).tagName === 'MERMAID-DIAGRAM');
const isList = (n: Node | null): boolean => !!n && n.nodeType === 1 && /^(UL|OL)$/.test((n as HTMLElement).tagName);
const boxOf = (li: Element) => li.querySelector<HTMLInputElement>(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');

/** keep the selection's nodes and offsets across moves (moved nodes stay the same nodes) */
function keepSelection<T>(root: HTMLElement, fn: () => T): T {
  const s = window.getSelection();
  const r = s?.rangeCount ? s.getRangeAt(0) : null;
  const a = r && root.contains(r.startContainer) ? { sn: r.startContainer, so: r.startOffset, en: r.endContainer, eo: r.endOffset } : null;
  const out = fn();
  if (a && s && root.contains(a.sn) && root.contains(a.en)) {
    try {
      s.setBaseAndExtent(a.sn, a.so, a.en, a.eo);
    } catch {
      /* offsets no longer fit: leave the browser's caret */
    }
  }
  return out;
}

/** lift blocks out of the <p> they ended up in; wrap loose text and stray items */
/** blocks the editor treats as one piece (gallery, line generator …): never a line of a list */
const isAtomBlock = (el: Element) => el.classList.contains('gallery') || el.classList.contains('linegen') || el.classList.contains('vid-block') || el.classList.contains('emb-block') || el.getAttribute('contenteditable') === 'false';

export function unnest(root: HTMLElement): boolean {
  let changed = false;
  const fix = () => {
    // a gallery or video that ended up inside a list item, quote or paragraph: a block of its own again, below that block
    for (const g of Array.from(root.querySelectorAll<HTMLElement>('.gallery, .vid-block, .emb-block'))) {
      if (g.parentElement === root || g.parentElement?.closest('.gallery')) continue;
      let top: HTMLElement = g;
      while (top.parentElement && top.parentElement !== root) top = top.parentElement;
      if (top === g || top.parentElement !== root) continue;
      const host = g.parentElement!;
      top.after(g);
      const blank = (el: Element) => !el.textContent?.replace(/[\u200b\u00a0\s]/g, '') && !el.querySelector('img, input, .math-atom, .gallery, .linegen, .vid-block, .emb-block, mermaid-diagram');
      if (host !== top && blank(host)) host.remove();
      if (blank(top)) top.remove();
      changed = true;
    }
    // a list straight inside a list (the browser's own indent): under the item before it
    for (const l of Array.from(root.querySelectorAll<HTMLElement>(':is(ul, ol) > :is(ul, ol)'))) {
      const up = l.previousElementSibling;
      if (up?.tagName === 'LI') up.append(l);
      else l.replaceWith(...Array.from(l.childNodes));
      changed = true;
    }
    // loose inline content straight in the editor → <p>
    let run: Node[] = [];
    const flush = (before: Node | null) => {
      if (run.some((n) => n.nodeType === 1 || (n.textContent ?? '').trim())) {
        const p = document.createElement('p');
        root.insertBefore(p, before);
        run.forEach((n) => p.append(n));
        changed = true;
      }
      run = [];
    };
    for (const n of Array.from(root.childNodes)) {
      if (isBlockEl(n)) flush(n);
      else run.push(n);
    }
    flush(null);
    for (const el of Array.from(root.children) as HTMLElement[]) {
      // a stray <li> at the top
      if (el.tagName === 'LI') {
        const prev = el.previousElementSibling;
        if (prev?.tagName === 'UL') prev.append(el);
        else {
          const ul = document.createElement('ul');
          el.before(ul);
          ul.append(el);
        }
        changed = true;
        continue;
      }
      if (el.tagName !== 'P' || !Array.from(el.childNodes).some(isBlockEl)) continue;
      // <p>text<ul>…</ul>more</p> → <p>text</p><ul>…</ul><p>more</p>
      const parts: Node[] = [];
      let inl: Node[] = [];
      const push = () => {
        if (inl.some((n) => n.nodeType === 1 || (n.textContent ?? '').trim())) {
          const p = document.createElement('p');
          inl.forEach((n) => p.append(n));
          parts.push(p);
        }
        inl = [];
      };
      for (const c of Array.from(el.childNodes)) {
        if (isBlockEl(c)) {
          push();
          parts.push(c);
        } else inl.push(c);
      }
      push();
      el.replaceWith(...parts);
      changed = true;
    }
  };
  keepSelection(root, fix);
  // a list inside a list's <p> etc. can need a second pass
  if (changed) unnest(root);
  return changed;
}

/** the lines (top-level blocks or list items) a range touches */
function linesIn(root: HTMLElement, r: Range): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const top of Array.from(root.children) as HTMLElement[]) {
    if (!r.intersectsNode(top)) continue;
    if (isList(top)) {
      for (const li of Array.from(top.children) as HTMLElement[]) if (li.tagName === 'LI' && r.intersectsNode(li)) out.push(li);
    } else if (/^(P|DIV|H[1-6])$/.test(top.tagName) && !top.classList.contains('math-block') && !isAtomBlock(top) && !top.classList.contains('ne-title-row')) out.push(top);
  }
  // a range that ends at offset 0 of the next line doesn't take that line
  if (out.length > 1 && r.endOffset === 0) {
    const last = out[out.length - 1];
    if (last.contains(r.endContainer) && !last.contains(r.startContainer)) {
      const pre = document.createRange();
      pre.selectNodeContents(last);
      pre.setEnd(r.endContainer, r.endOffset);
      if (!pre.toString()) out.pop();
    }
  }
  return out;
}

const kindOf = (li: HTMLElement): ListKind | null => (li.tagName !== 'LI' ? null : boxOf(li) ? 'todo' : li.parentElement?.tagName === 'OL' ? 'ol' : 'ul');

/** the list items, lifted out of their list as paragraphs (the list is split around them) */
function itemsToParagraphs(lis: HTMLElement[]): HTMLElement[] {
  const list = lis[0].parentElement!;
  const items = Array.from(list.children) as HTMLElement[];
  const first = items.indexOf(lis[0]);
  const last = items.indexOf(lis[lis.length - 1]);
  const before = items.slice(0, first);
  const after = items.slice(last + 1);
  const ps: Node[] = [];
  for (const li of items.slice(first, last + 1)) {
    const box = boxOf(li);
    if (box) {
      const next = box.nextSibling;
      box.remove();
      if (next?.nodeType === 3) next.textContent = (next.textContent ?? '').replace(/^[\u00a0 ]/, '');
    }
    const p = document.createElement('p');
    const nested: Node[] = [];
    for (const c of Array.from(li.childNodes)) {
      if (isList(c)) nested.push(c);
      else if (c.nodeType === 1 && (c as HTMLElement).tagName === 'P') p.append(...Array.from(c.childNodes));
      else p.append(c);
    }
    if (!p.childNodes.length || !(p.textContent ?? '').replace(/\u00a0/g, '').trim() && !p.querySelector('img, .math-atom, mermaid-diagram, br')) p.append(document.createElement('br'));
    ps.push(p, ...nested);
  }
  const tag = list.tagName.toLowerCase();
  const out: Node[] = [];
  if (before.length) {
    const l = document.createElement(tag);
    if (tag === 'ol' && list.getAttribute('start')) l.setAttribute('start', list.getAttribute('start')!);
    l.append(...before);
    out.push(l);
  }
  out.push(...ps);
  if (after.length) {
    const l = document.createElement(tag);
    l.append(...after);
    out.push(l);
  }
  list.replaceWith(...out);
  return ps.filter((n): n is HTMLElement => n.nodeType === 1 && (n as HTMLElement).tagName === 'P');
}

/**
 * A paragraph whose lines are separated by <br> (pasted text keeps its lines that way) → one paragraph per line, so
 * each line can become its own list item. Only paragraphs the range touches; the nodes move, so the selection stays.
 */
export function splitBreaks(root: HTMLElement, r: Range): void {
  // moving nodes collapses a live range: remember its ends and put them back afterwards
  let start: [Node, number] = [r.startContainer, r.startOffset];
  let end: [Node, number] = [r.endContainer, r.endOffset];
  let moved = false;
  for (const p of Array.from(root.children) as HTMLElement[]) {
    if (p.tagName !== 'P' || !r.intersectsNode(p) || !Array.from(p.childNodes).some((c) => c.nodeType === 1 && (c as HTMLElement).tagName === 'BR')) continue;
    const parts: Node[][] = [[]];
    const startsAt = new Map<Node, number>();
    for (const c of Array.from(p.childNodes)) {
      if (c.nodeType === 1 && (c as HTMLElement).tagName === 'BR') {
        parts.push([]);
        startsAt.set(c, parts.length - 1);
      } else parts[parts.length - 1].push(c);
    }
    // the browser's trailing <br> (keeps an empty last line visible) is no line of its own
    if (parts.length > 1 && !parts[parts.length - 1].some((n) => n.nodeType === 1 || (n.textContent ?? '').length)) parts.pop();
    if (parts.length < 2) continue;
    // a range end given as (p, offset) points at a child of p
    const at = (pt: [Node, number]) => (pt[0] === p ? { child: p.childNodes[pt[1]] ?? null } : null);
    const sAt = at(start);
    const eAt = at(end);
    // ends given as (root, offset) after this paragraph move along by the paragraphs added
    const idx = Array.prototype.indexOf.call(root.childNodes, p);
    const shift = (pt: [Node, number]): [Node, number] => (pt[0] === root && pt[1] > idx ? [root, pt[1] + parts.length - 1] : pt);
    start = shift(start);
    end = shift(end);
    const ps = parts.map((nodes) => {
      const np = document.createElement('p');
      if (nodes.length) np.append(...nodes);
      else np.append(document.createElement('br'));
      return np;
    });
    p.replaceWith(...ps);
    moved = true;
    const place = (a: { child: Node | null }): [Node, number] => {
      if (!a.child) return [ps[ps.length - 1], ps[ps.length - 1].childNodes.length];
      const k = startsAt.get(a.child);
      if (k !== undefined) return [ps[Math.min(k, ps.length - 1)], 0];
      const par = a.child.parentNode!;
      return [par, Array.prototype.indexOf.call(par.childNodes, a.child)];
    };
    if (sAt) start = place(sAt);
    if (eAt) end = place(eAt);
  }
  if (!moved) return;
  try {
    r.setStart(start[0], Math.min(start[1], start[0].nodeType === 3 ? (start[0].textContent ?? '').length : start[0].childNodes.length));
    r.setEnd(end[0], Math.min(end[1], end[0].nodeType === 3 ? (end[0].textContent ?? '').length : end[0].childNodes.length));
  } catch {
    /* ends no longer in the editor: leave the range as it is */
  }
}

/** make the selected lines a list of this kind, or plain paragraphs again when they already are one */
export function toggleList(root: HTMLElement, r: Range, kind: ListKind): void {
  unnest(root);
  if (toggleNested(root, r, kind)) return;
  const sel0 = window.getSelection();
  const hadSel = !!sel0?.rangeCount && root.contains(sel0.anchorNode);
  splitBreaks(root, r);
  if (hadSel && sel0 && root.contains(r.startContainer)) {
    sel0.removeAllRanges();
    sel0.addRange(r);
  }
  let lines = linesIn(root, r);
  if (!lines.length) {
    // empty editor
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    root.append(p);
    lines = [p];
  }
  const off = lines.every((l) => kindOf(l) === kind);
  const s = window.getSelection();
  const caret = { node: r.endContainer, off: r.endOffset };
  const made: HTMLElement[] = [];

  keepSelection(root, () => {
    // first lift every touched list item out of its list, as paragraphs
    const blocks: HTMLElement[] = [];
    let group: HTMLElement[] = [];
    const flushGroup = () => {
      if (group.length) blocks.push(...itemsToParagraphs(group));
      group = [];
    };
    for (const l of lines) {
      if (l.tagName === 'LI') {
        if (group.length && group[0].parentElement !== l.parentElement) flushGroup();
        group.push(l);
      } else {
        flushGroup();
        blocks.push(l);
      }
    }
    flushGroup();
    if (off) return void made.push(...blocks);
    // then wrap them in one list
    // (a new list after a block that isn't one of the lines, e.g. a gallery between them, so nothing moves past it)
    let list = document.createElement(kind === 'ol' ? 'ol' : 'ul');
    blocks[0].before(list);
    for (const b of blocks) {
      if (list.childElementCount && list.nextElementSibling !== b) {
        const next = document.createElement(list.tagName === 'OL' ? 'ol' : 'ul');
        b.before(next);
        list = next;
      }
      const li = document.createElement('li');
      const kids = Array.from(b.childNodes).filter((c) => !(c.nodeType === 1 && (c as HTMLElement).tagName === 'BR' && b.childNodes.length === 1));
      if (kind === 'todo') {
        const box = document.createElement('input');
        box.type = 'checkbox';
        li.append(box, document.createTextNode('\u00a0'));
      }
      li.append(...kids);
      if (!kids.length && kind !== 'todo') li.append(document.createElement('br'));
      list.append(li);
      made.push(li);
      b.remove();
    }
    // join a neighbouring list of the same kind
    const same = (n: Element | null): boolean => !!n && isList(n) && n.tagName === list.tagName && Array.from(n.children).every((li) => kindOf(li as HTMLElement) === kind);
    const prev = list.previousElementSibling;
    if (same(prev)) {
      prev!.append(...Array.from(list.childNodes));
      list.remove();
    }
  });

  // the caret's own node was an empty line that is gone now: put it at the end of the last new line
  const lastLine = made[made.length - 1];
  if (s && lastLine && !root.contains(caret.node)) {
    const end = document.createRange();
    end.selectNodeContents(lastLine);
    end.collapse(false);
    s.removeAllRanges();
    s.addRange(end);
  }
}

/* ---------------------------------------------------------------- Tab / ⇧Tab: sub-points */

const parentItem = (li: Element): HTMLElement | null => (li.parentElement?.parentElement?.tagName === 'LI' ? li.parentElement.parentElement : null);
/** the last list inside an item */
const subList = (li: Element): HTMLElement | null => (Array.from(li.children).filter((c) => isList(c)).pop() as HTMLElement | undefined) ?? null;

/** the items whose own line a range touches (the caret's item), without the sub-points of items that are in it too */
export function itemsIn(root: HTMLElement, r: Range): HTMLElement[] {
  const li = (n: Node) => {
    const el = (n.nodeType === 1 ? (n as Element) : n.parentElement)?.closest('li') as HTMLElement | null;
    return el && root.contains(el) ? el : null;
  };
  if (r.collapsed) return [li(r.startContainer)].filter((x): x is HTMLElement => !!x);
  const own = (el: HTMLElement) => {
    const line = document.createRange();
    line.selectNodeContents(el);
    const sub = Array.from(el.children).find((c) => isList(c));
    if (sub) line.setEndBefore(sub);
    // a range that only ends at the item's very start doesn't take it
    return r.compareBoundaryPoints(Range.END_TO_START, line) < 0 && r.compareBoundaryPoints(Range.START_TO_END, line) >= 0;
  };
  const hit = (Array.from(root.querySelectorAll('li')) as HTMLElement[]).filter(own);
  return hit.filter((el) => !hit.some((o) => o !== el && o.contains(el)));
}

/** Tab: the touched items become sub-points of the item above them (the first item of a list has none: it stays) */
export function indentItems(root: HTMLElement, r: Range): boolean {
  const items = itemsIn(root, r);
  let done = false;
  keepSelection(root, () => {
    for (const li of items) {
      const up = li.previousElementSibling;
      if (up?.tagName !== 'LI') continue;
      let sub = subList(up);
      if (!sub) {
        sub = document.createElement(li.parentElement!.tagName.toLowerCase());
        up.append(sub);
      }
      sub.append(li);
      done = true;
    }
  });
  return done;
}

/** ⇧Tab: the touched items go one level up, behind the item they were under; at the top level they become plain text */
export function outdentItems(root: HTMLElement, r: Range): boolean {
  const items = itemsIn(root, r);
  if (!items.length) return false;
  keepSelection(root, () => {
    // neighbours move together
    const groups: HTMLElement[][] = [];
    for (const li of items) {
      const g = groups[groups.length - 1];
      if (g && g[g.length - 1].nextElementSibling === li) g.push(li);
      else groups.push([li]);
    }
    for (const g of groups) {
      const host = parentItem(g[0]);
      if (!host) {
        if (g[0].parentElement?.parentElement === root) itemsToParagraphs(g);
        continue;
      }
      const list = g[0].parentElement!;
      const last = g[g.length - 1];
      // the points after them stay below: they become sub-points of the last one
      const rest: Element[] = [];
      for (let n = last.nextElementSibling; n; n = n.nextElementSibling) rest.push(n);
      if (rest.length) {
        let sub = subList(last);
        if (!sub) {
          sub = document.createElement(list.tagName.toLowerCase());
          last.append(sub);
        }
        sub.append(...rest);
      }
      host.after(...g);
      if (!list.children.length) list.remove();
    }
  });
  return true;
}

/** the list kind of sub-points, changed in place (toggleList works on whole top-level lines); false: not in sub-points */
function toggleNested(root: HTMLElement, r: Range, kind: ListKind): boolean {
  const items = itemsIn(root, r);
  if (!items.length || !items.every(parentItem)) return false;
  if (items.every((li) => kindOf(li) === kind)) return outdentItems(root, r);
  keepSelection(root, () => {
    const tag = kind === 'ol' ? 'OL' : 'UL';
    for (const li of items) {
      const box = boxOf(li);
      if (box && kind !== 'todo') {
        const next = box.nextSibling;
        box.remove();
        if (next?.nodeType === 3) (next as Text).data = (next as Text).data.replace(/^[\u00a0 ]/, '');
        if (!li.firstChild || isList(li.firstChild)) li.prepend(document.createElement('br'));
      } else if (!box && kind === 'todo') {
        if (li.firstChild?.nodeName === 'BR') li.firstChild.remove();
        const b = document.createElement('input');
        b.type = 'checkbox';
        li.prepend(b, document.createTextNode('\u00a0'));
      }
      const list = li.parentElement!;
      if (list.tagName !== tag) {
        const l = document.createElement(tag.toLowerCase());
        l.append(...Array.from(list.childNodes));
        list.replaceWith(l);
      }
    }
  });
  return true;
}

/** the to-do box after (or before) one, round to the first; hidden ones (folded sections) are left out */
export function nextBox(root: HTMLElement, box: HTMLInputElement, back = false, shown: (b: HTMLElement) => boolean = (b) => !!b.offsetParent): HTMLInputElement | null {
  const all = Array.from(root.querySelectorAll<HTMLInputElement>('li input[type=checkbox]')).filter((b) => b === box || shown(b));
  const i = all.indexOf(box);
  return i < 0 || all.length < 2 ? null : all[(i + (back ? -1 : 1) + all.length) % all.length];
}

/**
 * Enter at the end of highlighted words: the new line starts plain (the browser carries the highlight over). A highlight
 * split in its middle stays on both halves.
 */
export function plainAfterMark(root: HTMLElement | null) {
  const s = window.getSelection();
  const n = s?.anchorNode;
  const mark = (n instanceof Element ? n : n?.parentElement)?.closest('mark');
  if (!s || !n || !mark || !root?.contains(mark)) return;
  const after = document.createRange();
  after.selectNodeContents(mark);
  after.setStart(n, s.anchorOffset);
  if (after.toString().replace(/[\u200b\u00a0]/g, '') || after.cloneContents().querySelector('img, .math-atom')) return;
  const r = document.createRange();
  if (!mark.textContent?.replace(/\u200b/g, '') && !mark.querySelector('img, .math-atom')) {
    // the whole new line: only its place to write stays
    const br = document.createElement('br');
    mark.replaceWith(br);
    r.setStartBefore(br);
  } else {
    // ⇧Enter: the break goes behind the highlight
    const brs = Array.from(mark.querySelectorAll('br')).filter((b) => {
      const rest = document.createRange();
      rest.selectNodeContents(mark);
      rest.setStartAfter(b);
      return !rest.toString().replace(/\u200b/g, '');
    });
    if (!brs.length) return;
    brs.forEach((b) => b.remove());
    // the last <br> of a block only holds the line open; words after the highlight do that themselves
    const tail = document.createRange();
    const box = mark.parentElement!;
    tail.selectNodeContents(box);
    tail.setStartAfter(mark);
    const words = !!tail.toString().replace(/\u200b/g, '');
    const br = document.createElement('br');
    mark.after(br);
    if (!words) br.after(document.createElement('br'));
    r.setStartAfter(br);
  }
  r.collapse(true);
  s.removeAllRanges();
  s.addRange(r);
}
