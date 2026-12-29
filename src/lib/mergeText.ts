/*
 * Two people (or two devices, or you and Claude) changed the same text: merge the lines of both. In Markdown a paragraph
 * is one line, so changes in different paragraphs always go together.
 *   both added something at the same place → both, this side's first
 *   the same line changed at two different places → both changes
 *   the same words changed twice → the winner's line; `lost` says that the other side wrote something that is gone now
 * Pure (tests/merge.test.ts).
 */
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** for every line of `a` the line of `b` it matches, or -1 (longest common subsequence) */
export function matches(a: string[], b: string[]): number[] {
  const out = new Array<number>(a.length).fill(-1);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) out[s] = s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) out[--ea] = --eb;
  const n = ea - s;
  const m = eb - s;
  if (!n || !m || n * m > 4_000_000) return out; // rewritten from top to bottom: one big change
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[s + i] === b[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[s + i] === b[s + j]) out[s + i++] = s + j++;
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

/** the one stretch of `b` that `v` replaced */
function change(b: string, v: string) {
  let from = 0;
  while (from < b.length && from < v.length && b[from] === v[from]) from++;
  let end = 0;
  while (end < b.length - from && end < v.length - from && b[b.length - 1 - end] === v[v.length - 1 - end]) end++;
  return { from, to: b.length - end, text: v.slice(from, v.length - end) };
}

/** both changes of one line when they don't touch, else null */
function mergeLine(b: string, l: string, r: string): string | null {
  if (l === r || r === b) return l;
  if (l === b) return r;
  const [x, y] = [change(b, l), change(b, r)].sort((p, q) => p.from - q.from || p.to - q.to);
  if (x.to >= y.from) return null;
  return b.slice(0, x.from) + x.text + b.slice(x.to, y.from) + y.text + b.slice(y.to);
}

export function mergeText(base: string, local: string, remote: string, win: 'l' | 'r' = 'l'): { text: string; lost: boolean } {
  if (local === remote || remote === base) return { text: local, lost: false };
  if (local === base) return { text: remote, lost: false };
  const [B, L, R] = [base, local, remote].map((t) => (t === '' ? [] : t.split('\n')));
  const ml = matches(B, L);
  const mr = matches(B, R);
  const out: string[] = [];
  let clash = false;
  const block = (b: string[], l: string[], r: string[]) => {
    if (same(l, r) || same(r, b)) return void out.push(...l);
    if (same(l, b)) return void out.push(...r);
    if (!b.length) return void out.push(...l, ...r);
    // the same number of lines: each line on its own
    if (l.length === b.length && r.length === b.length) {
      b.forEach((x, i) => {
        const one = mergeLine(x, l[i], r[i]);
        if (one === null) clash = true;
        out.push(one ?? (win === 'l' ? l[i] : r[i]));
      });
      return;
    }
    clash = true;
    out.push(...(win === 'l' ? l : r));
  };
  let [b, l, r] = [0, 0, 0];
  for (let k = 0; k < B.length; k++) {
    if (ml[k] < l || mr[k] < r) continue;
    block(B.slice(b, k), L.slice(l, ml[k]), R.slice(r, mr[k]));
    out.push(B[k]);
    [b, l, r] = [k + 1, ml[k] + 1, mr[k] + 1];
  }
  block(B.slice(b), L.slice(l), R.slice(r));
  // words that were in the base (the winner deleted them on purpose) or are still there are not lost
  const kept = new Set([...B, ...out].map((x) => x.trim()));
  const lost = clash && (win === 'l' ? R : L).some((x) => x.trim() && !kept.has(x.trim()));
  return { text: out.join('\n'), lost };
}
