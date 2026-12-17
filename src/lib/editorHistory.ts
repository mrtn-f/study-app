/*
 * Undo / redo for the rich text editor (⌘Z, ⇧⌘Z, ⌘Y and the Edit menu).
 *
 * The browser's own undo only knows execCommand changes; lists, to-dos, inline math and other blocks are built with the
 * DOM by hand (editorLists.ts, placeInline …), so ⌘Z skipped them or undid the wrong thing. This history watches the
 * editor with a MutationObserver instead: every change, however it was made, is a step (the DOM before it and where the
 * caret was). Typing and deleting in a row are joined into one step, like the browser does.
 */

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
  obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['checked', 'data-tex', 'width', 'src', 'data-src', 'start', 'href'] });
  const flush = () => {
    if (obs.takeRecords().length) changed();
  };

  const onBefore = (e: Event) => {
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
    root.innerHTML = s.html;
    obs.takeRecords();
    const sel = window.getSelection();
    if (s.sel && sel) {
      const a = nodeAt(root, s.sel.a);
      const f = nodeAt(root, s.sel.f);
      if (a && f) {
        try {
          root.focus();
          sel.setBaseAndExtent(a, Math.min(s.sel.ao, maxOffset(a)), f, Math.min(s.sel.fo, maxOffset(f)));
        } catch {
          /* leave the caret where the browser put it */
        }
      }
    }
    cur = { html: s.html, sel: s.sel };
    lastKind = '';
    muted = false;
    onRestore();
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
