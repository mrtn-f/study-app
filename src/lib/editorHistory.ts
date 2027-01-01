/*
 * Undo / redo for the rich text editor (⌘Z, ⇧⌘Z, ⌘Y and the Edit menu).
 *
 * The browser's own undo only knows execCommand changes; lists, to-dos, inline math and other blocks are built with the
 * DOM by hand (editorLists.ts, placeInline …), so ⌘Z skipped them or undid the wrong thing. This history watches the
 * editor with a MutationObserver instead: every change, however it was made, is a step (the DOM before it and where the
 * caret was). Typing and deleting in a row are joined into one step, like the browser does.
 */
import { viewH } from './viewport';

interface Snap {
  html: string;
  sel: { a: number[]; ao: number; f: number[]; fo: number } | null;
  /** a change outside the text that belongs to this step (the title set by a paste): undone / redone with it */
  undoX?: () => void;
  redoX?: () => void;
}

export interface EditorHistory {
  undo: () => boolean;
  redo: () => boolean;
  /** take the current DOM as the starting point (after the editor was filled from outside) */
  reset: () => void;
  /** the next change starts a new step (a block action right after typing) */
  cut: () => void;
  /** change something more about the step that was just made (one ⌘Z takes back both) */
  amend: (change: () => void) => void;
  /** the next change to the text is one step together with something outside it (e.g. the title): undo / redo
   *  run these as well. Dropped when no change comes within a second. */
  tagNext: (undo: () => void, redo: () => void) => void;
  stop: () => void;
}

const MAX = 300;
const JOIN_MS = 1200;

/** child-index path from root to node */
function pathOf(root: Node, node: Node): number[] | null {
  const out: number[] = [];
  let n: Node | null = node;
  while (n && n !== root) {
    const p: Node | null = n.parentNode;
    if (!p) return null;
    out.unshift(Array.prototype.indexOf.call(p.childNodes, n));
    n = p;
  }
  return n === root ? out : null;
}
function nodeAt(root: Node, path: number[]): Node | null {
  let n: Node | null = root;
  for (const i of path) {
    n = n?.childNodes[i] ?? null;
    if (!n) return null;
  }
  return n;
}
/** the deepest node that still exists along a path */
function nearestAt(root: Node, path: number[]): Node {
  let n: Node = root;
  for (const i of path) {
    const c: Node | undefined = n.childNodes[Math.min(i, n.childNodes.length - 1)];
    if (!c) break;
    n = c;
  }
  return n;
}
/**
 * Turn `root`'s blocks into `html`, touching only the blocks that differ. Replacing everything (innerHTML) made every
 * picture load again: the page was short for a moment and the pane jumped up. Returns the blocks put in; when blocks
 * were only taken out, the one now standing there.
 */
export function patchHtml(root: HTMLElement, html: string): Node[] {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const next = Array.from(tpl.content.childNodes);
  const cur = Array.from(root.childNodes);
  const key = (n: Node) => (n.nodeType === 1 ? (n as HTMLElement).outerHTML : `${n.nodeType}:${n.textContent}`);
  const a = cur.map(key);
  const b = next.map(key);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const gone = cur.slice(i, cur.length - j);
  const fresh = next.slice(i, next.length - j);
  if (!gone.length && !fresh.length) return [];
  // pictures already loaded move into the new blocks
  const old = gone.flatMap((n) => (n.nodeType === 1 ? [...((n as HTMLElement).matches('img') ? [n as HTMLImageElement] : []), ...Array.from((n as HTMLElement).querySelectorAll('img'))] : []));
  for (const n of fresh) {
    if (n.nodeType !== 1) continue;
    for (const img of Array.from((n as HTMLElement).querySelectorAll('img'))) {
      const at = old.findIndex((o) => o.outerHTML === img.outerHTML);
      if (at >= 0) img.replaceWith(...old.splice(at, 1));
    }
  }
  const before = cur[cur.length - j] ?? null;
  for (const n of fresh) root.insertBefore(n, before);
  gone.forEach((n) => n.parentNode === root && root.removeChild(n));
  if (fresh.length) return fresh;
  const there = before ?? root.lastChild;
  return there ? [there] : [];
}

/** the element that scrolls the editor (its pane, else the page); `short`: also one that has nothing to scroll yet */
export function scrollPaneOf(el: HTMLElement, short = false): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && (short || p.scrollHeight > p.clientHeight)) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}
/** scroll the pane just enough to show the caret (nothing when it is in sight) */
/** the part of the pane above the keyboard */
const seen = (pane: HTMLElement) => {
  const r = pane.getBoundingClientRect();
  return { top: r.top, bottom: Math.min(r.bottom, viewH()) };
};
export function revealCaret(pane: HTMLElement) {
  const s = window.getSelection();
  if (!s?.rangeCount) return;
  const r = s.getRangeAt(0).cloneRange();
  r.collapse(false);
  let rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
  if (!rect || (!rect.height && !rect.top)) {
    const n = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement;
    if (!n) return;
    rect = n.getBoundingClientRect();
  }
  const page = pane === document.scrollingElement;
  const box = page ? { top: 0, bottom: viewH() } : seen(pane);
  const pad = 40;
  if (rect.top < box.top + pad) pane.scrollTop -= box.top + pad - rect.top;
  else if (rect.bottom > box.bottom - pad) pane.scrollTop += rect.bottom - (box.bottom - pad);
}
/**
 * After an undo: the caret when it is in what changed; else the changed part itself, unless some of it is in sight
 * (the caret remembered with a step can be anywhere, e.g. still at the top when a gallery was changed).
 */
function revealChange(pane: HTMLElement, changed: Node[]) {
  const s = window.getSelection();
  const at = s?.anchorNode ?? null;
  if (!changed.length || changed.some((n) => n.contains(at))) return revealCaret(pane);
  const box = pane === document.scrollingElement ? { top: 0, bottom: viewH() } : seen(pane);
  const els = changed.filter((n): n is HTMLElement => n.nodeType === 1);
  if (!els.length) return;
  const top = els[0].getBoundingClientRect().top;
  const bottom = els[els.length - 1].getBoundingClientRect().bottom;
  if (bottom > box.top + 10 && top < box.bottom - 10) return;
  pane.scrollTop += top < box.top ? Math.max(top, bottom - (box.bottom - box.top) / 2) - box.top - 40 : top - box.top - (box.bottom - box.top) / 2;
}
const maxOffset = (n: Node) => (n.nodeType === 3 ? (n.textContent ?? '').length : n.childNodes.length);

export function createHistory(root: HTMLElement, onRestore: () => void): EditorHistory {
  const selOf = (): Snap['sel'] => {
    const s = window.getSelection();
    if (!s?.rangeCount || !s.anchorNode || !s.focusNode || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return null;
    const a = pathOf(root, s.anchorNode);
    const f = pathOf(root, s.focusNode);
    return a && f ? { a, ao: s.anchorOffset, f, fo: s.focusOffset } : null;
  };
  const snap = (): Snap => ({ html: root.innerHTML, sel: selOf() });

  let cur = snap();
  const undoStack: Snap[] = [];
  const redoStack: Snap[] = [];
  let kind = '';
  let lastKind = '';
  let lastAt = 0;
  let muted = false;
  let tag: { undo: () => void; redo: () => void; at: number } | null = null;

  const typing = (t: string) => (/^insert(Text|CompositionText|ReplacementText)$/.test(t) ? 'type' : /^delete(Content|Word|SoftLine|HardLine)/.test(t) ? 'delete' : '');

  const changed = () => {
    if (muted) return;
    const html = root.innerHTML;
    if (html === cur.html) return;
    const now = Date.now();
    const k = typing(kind);
    const tagged = tag && now - tag.at < 1000 ? tag : null;
    tag = null;
    const join = !tagged && !!k && k === lastKind && now - lastAt < JOIN_MS && undoStack.length > 0;
    if (!join) {
      undoStack.push(tagged ? { ...cur, undoX: tagged.undo, redoX: tagged.redo } : cur);
      if (undoStack.length > MAX) undoStack.shift();
    }
    redoStack.length = 0;
    cur = { html, sel: selOf() };
    lastKind = k;
    lastAt = now;
    kind = '';
  };

  const obs = new MutationObserver(changed);
  // checked / data-tex / width: a ticked to-do, an edited formula, a resized picture; class changes (folded headings,
  // the formula being edited) are left out on purpose
  obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['checked', 'data-tex', 'data-mmd', 'width', 'src', 'data-src', 'start', 'href'] });
  const flush = () => {
    if (obs.takeRecords().length) changed();
  };

  const amend = (change: () => void) => {
    flush();
    change();
    obs.takeRecords();
    cur = snap();
  };

  const onBefore = (e: Event) => {
    // fields inside the page (line generator, gallery captions) keep their own undo
    if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement | null)?.tagName ?? '')) return;
    const t = (e as InputEvent).inputType ?? '';
    if (t === 'historyUndo' || t === 'historyRedo') {
      e.preventDefault();
      if (t === 'historyUndo') undo();
      else redo();
      return;
    }
    flush();
    kind = t;
    // a space or a new line ends a typing step (undo goes back word by word, as in the browser)
    if (t === 'insertText' && /\s/.test((e as InputEvent).data ?? '')) lastKind = '';
    if (t === 'insertParagraph' || t === 'insertLineBreak') lastKind = '';
  };
  const onSel = () => {
    if (muted) return;
    const s = window.getSelection();
    if (!s?.anchorNode || !root.contains(s.anchorNode)) return;
    flush();
    // the caret moved without a change: the next typing is a new step, and undo comes back here
    const now = selOf();
    if (JSON.stringify(now) !== JSON.stringify(cur.sel)) {
      cur.sel = now;
      lastKind = '';
    }
  };
  root.addEventListener('beforeinput', onBefore);
  document.addEventListener('selectionchange', onSel);

  const apply = (s: Snap) => {
    muted = true;
    // the page stays where it is (replacing the DOM and focusing the editor could jump it to the top): only when the
    // restored caret is out of sight does it scroll, as little as needed
    const pane = scrollPaneOf(root);
    const top = pane?.scrollTop ?? 0;
    const changed = patchHtml(root, s.html);
    obs.takeRecords();
    const sel = window.getSelection();
    if (s.sel && sel) {
      // a caret in a node that isn't there any more (an undone list item …): the nearest node on its path that is
      const a = nodeAt(root, s.sel.a) ?? nearestAt(root, s.sel.a);
      const f = nodeAt(root, s.sel.f) ?? nearestAt(root, s.sel.f);
      const exact = !!nodeAt(root, s.sel.a) && !!nodeAt(root, s.sel.f);
      try {
        root.focus({ preventScroll: true });
        if (exact) sel.setBaseAndExtent(a, Math.min(s.sel.ao, maxOffset(a)), f, Math.min(s.sel.fo, maxOffset(f)));
        else sel.collapse(a, maxOffset(a));
      } catch {
        /* leave the caret where the browser put it */
      }
    }
    cur = { html: s.html, sel: s.sel };
    lastKind = '';
    muted = false;
    onRestore();
    if (pane) {
      pane.scrollTop = top;
      try {
        revealChange(pane, changed);
      } catch {
        /* no layout (tests) */
      }
    }
  };

  function undo(): boolean {
    flush();
    const prev = undoStack.pop();
    if (!prev) return false;
    redoStack.push({ html: root.innerHTML, sel: selOf(), undoX: prev.undoX, redoX: prev.redoX });
    apply(prev);
    prev.undoX?.();
    return true;
  }
  function redo(): boolean {
    flush();
    const next = redoStack.pop();
    if (!next) return false;
    undoStack.push({ html: root.innerHTML, sel: selOf(), undoX: next.undoX, redoX: next.redoX });
    apply(next);
    next.redoX?.();
    return true;
  }

  return {
    amend,
    undo,
    redo,
    reset: () => {
      obs.takeRecords();
      cur = snap();
      lastKind = '';
    },
    tagNext: (undo, redo) => {
      flush();
      tag = { undo, redo, at: Date.now() };
    },
    cut: () => {
      flush();
      lastKind = '';
    },
    stop: () => {
      obs.disconnect();
      root.removeEventListener('beforeinput', onBefore);
      document.removeEventListener('selectionchange', onSel);
    },
  };
}

/**
 * Where the caret is, before `patchHtml` replaces blocks because someone else changed the text (store.tsx merges both).
 * Returns the way back: into the same block (found by its text, else its place) at the same letter. Undefined when the
 * caret isn't in the editor; does nothing when its block wasn't replaced.
 */
export function caretPlace(root: HTMLElement): (() => void) | undefined {
  const sel = window.getSelection();
  const node = sel?.anchorNode;
  if (!sel || !node || node === root || !root.contains(node)) return;
  let block: Node = node;
  while (block.parentNode && block.parentNode !== root) block = block.parentNode;
  const at = Array.from(root.childNodes).indexOf(block as ChildNode);
  const text = block.textContent ?? '';
  const before = document.createRange();
  before.setStart(block, 0);
  before.setEnd(node, sel.anchorOffset);
  const letters = before.toString().length;
  return () => {
    if (root.contains(node)) return;
    const now = Array.from(root.childNodes);
    const same = now.map((n, i) => [i, n.textContent] as const).filter(([, t]) => t === text);
    const i = same.length ? same.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a))[0] : Math.min(at, now.length - 1);
    const target = now[i];
    if (!target) return;
    const r = document.createRange();
    r.selectNodeContents(target);
    r.collapse(false);
    let left = letters;
    const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const len = n.textContent!.length;
      if (left <= len) {
        r.setStart(n, left);
        r.collapse(true);
        break;
      }
      left -= len;
    }
    sel.removeAllRanges();
    sel.addRange(r);
  };
}
