/*
 * The lines between things: links (ink links, item.wsLinks) and the thread from a picked excerpt to its passage. One
 * SVG over the PDF and the workspace; the ends follow their card / passage while either side scrolls or zooms. An end
 * that is out of sight sticks to the edge of its side with a small arrow. A tap on a line picks it: a small bar then
 * goes to either end, names, colours or removes it.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Excerpt, LinkEnd, WsLink } from '../../types';
import { spotBox } from '../../lib/pdfDom';
import { LINK_COLORS } from '../../lib/pdfWorkspace';
import { Icon } from '../Icon';

export interface LiveLine {
  from: LinkEnd | { at: [number, number] };
  to: [number, number];
  color: string;
}
interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
  pane: DOMRect;
  side: 'pdf' | 'ws';
}
interface End {
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** out of sight: which way */
  off: '' | 'up' | 'down' | 'left' | 'right';
}
interface Line {
  id: string;
  d: string;
  color: string;
  a: End;
  b: End;
  mid: [number, number];
  thread?: boolean;
  live?: boolean;
  label?: string;
}

const PAD = 7;

export function LinkLayer({
  root,
  links,
  threads,
  docId,
  homeId,
  live,
  selected,
  canPick,
  api,
  onSelect,
  onGo,
  onPatch,
  onDelete,
  labelOf,
}: {
  /** the element holding the PDF and the workspace */
  root: RefObject<HTMLElement | null>;
  links: WsLink[];
  /** excerpts whose passage is shown with a thin line */
  threads: Excerpt[];
  /** the PDF on screen, and the one the workspace belongs to */
  docId: string;
  homeId: string;
  live: LiveLine | null;
  selected: string | null;
  canPick: boolean;
  api: RefObject<{ update: () => void } | null>;
  onSelect: (id: string | null) => void;
  onGo: (end: LinkEnd) => void;
  onPatch: (id: string, patch: Partial<WsLink>) => void;
  onDelete: (id: string) => void;
  labelOf: (end: LinkEnd) => string;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const st = useRef({ links, threads, docId, homeId, live });
  st.current = { links, threads, docId, homeId, live };

  const compute = useCallback(() => {
    const host = root.current;
    if (!host || !host.getClientRects().length) return;
    const o = host.getBoundingClientRect();
    const pdf = host.querySelector<HTMLElement>('.pdf-scroll');
    const ws = host.querySelector<HTMLElement>('.ws-scroll');
    if (!pdf) return;
    const pr = pdf.getBoundingClientRect();
    const wr = ws?.getBoundingClientRect();
    const { links, threads, docId, homeId, live } = st.current;

    const boxOf = (e: LinkEnd): Box | null => {
      if ('card' in e) {
        if (!ws || !wr) return null;
        const el = ws.querySelector<HTMLElement>(`[data-x="${e.card}"]`) ?? ws.querySelector<HTMLElement>(`[data-holds~="${e.card}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom, pane: wr, side: 'ws' };
      }
      if ((e.doc ?? homeId) !== docId) {
        // a passage of a PDF that isn't on screen: its tab
        const tab = host.querySelector<HTMLElement>(`[data-doctab="${e.doc ?? homeId}"]`);
        if (!tab) return null;
        const r = tab.getBoundingClientRect();
        const x = (r.left + r.right) / 2;
        return { l: x, t: r.bottom, r: x, b: r.bottom, pane: o, side: 'pdf' };
      }
      const s = spotBox(pdf, e.page, e.y);
      if (!s) return null;
      if (s.hidden) {
        const c = s.crease;
        const x = c.left + c.width * Math.max(0.05, Math.min(0.95, e.x));
        return { l: x, t: c.top + c.height / 2, r: x, b: c.top + c.height / 2, pane: pr, side: 'pdf' };
      }
      const g = s.page;
      const R = e.rects?.length ? e.rects : null;
      const x0 = R ? Math.min(...R.map((r) => r[0])) : e.x, x1 = R ? Math.max(...R.map((r) => r[0] + r[2])) : e.x;
      const y0 = R ? Math.min(...R.map((r) => r[1])) : e.y, y1 = R ? Math.max(...R.map((r) => r[1] + r[3])) : e.y;
      return { l: g.left + x0 * g.width, t: g.top + y0 * g.height, r: g.left + x1 * g.width, b: g.top + y1 * g.height, pane: pr, side: 'pdf' };
    };
    /** where the line meets the box on its way to (tx, ty), kept inside the pane */
    const attach = (b: Box, tx: number, ty: number, sameSide: boolean): End => {
      const cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2;
      let x: number, y: number, nx = 0, ny = 0;
      if (b.side === 'pdf' && sameSide) (x = b.r), (y = b.b), (nx = 1);
      else if (b.r - b.l < 2 || tx > b.r + 12 || tx < b.l - 12) (nx = tx >= cx ? 1 : -1), (x = nx > 0 ? b.r : b.l), (y = Math.max(b.t + Math.min(14, (b.b - b.t) / 2), Math.min(b.b - Math.min(14, (b.b - b.t) / 2), ty)));
      else (ny = ty >= cy ? 1 : -1), (y = ny > 0 ? b.b : b.t), (x = Math.max(b.l + 14, Math.min(b.r - 14, tx)));
      // beside a line of text the line leaves in the gap below it, so it doesn't strike the words through
      if (b.side === 'pdf' && nx && b.b - b.t < 60) y = b.b + 1;
      const p = b.pane;
      const off: End['off'] = y < p.top + PAD ? 'up' : y > p.bottom - PAD ? 'down' : x < p.left + PAD ? 'left' : x > p.right - PAD ? 'right' : '';
      x = Math.max(p.left + PAD, Math.min(p.right - PAD, x));
      y = Math.max(p.top + PAD, Math.min(p.bottom - PAD, y));
      return { x: x - o.left, y: y - o.top, nx, ny, off };
    };
    const curve = (a: End, b: End): { d: string; mid: [number, number] } => {
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const k = Math.max(18, Math.min(140, dist * 0.42));
      const c1 = [a.x + a.nx * k, a.y + a.ny * k], c2 = [b.x + b.nx * k, b.y + b.ny * k];
      const f = (n: number) => n.toFixed(1);
      return {
        d: `M${f(a.x)} ${f(a.y)}C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(b.x)} ${f(b.y)}`,
        mid: [(a.x + 3 * c1[0] + 3 * c2[0] + b.x) / 8, (a.y + 3 * c1[1] + 3 * c2[1] + b.y) / 8],
      };
    };
    const out: Line[] = [];
    const line = (id: string, A: Box | null, B: Box | null, color: string, extra: Partial<Line> = {}) => {
      if (!A || !B) return;
      const same = A.side === B.side;
      const a = attach(A, (B.l + B.r) / 2, (B.t + B.b) / 2, same);
      const b = attach(B, (A.l + A.r) / 2, (A.t + A.b) / 2, same);
      // both ends out of sight: nothing to see
      if (a.off && b.off && (same || extra.thread)) return;
      out.push({ id, color, a, b, ...curve(a, b), ...extra });
    };
    for (const e of threads) if (e.page && e.rects?.[0]) line(`t-${e.id}`, boxOf({ card: e.id }), boxOf({ doc: e.doc, page: e.page, x: e.rects[0][0], y: e.rects[0][1] + e.rects[0][3] / 2, rects: e.rects }), e.color, { thread: true });
    const away = (e: LinkEnd) => !('card' in e) && (e.doc ?? homeId) !== docId;
    for (const l of links) if (!(away(l.a) && away(l.b))) line(l.id, boxOf(l.a), boxOf(l.b), l.color, { label: l.label });
    if (live) {
      const [x, y] = live.to;
      const dot: Box = { l: x, t: y, r: x, b: y, pane: o, side: x > (wr?.left ?? Infinity) ? 'ws' : 'pdf' };
      const from = 'at' in live.from ? { l: live.from.at[0], t: live.from.at[1], r: live.from.at[0], b: live.from.at[1], pane: o, side: 'pdf' as const } : boxOf(live.from);
      line('live', from, dot, live.color, { live: true });
    }
    setLines((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
  }, [root]);

  const raf = useRef(0);
  const update = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      compute();
    });
  }, [compute]);
  useImperativeHandle(api, () => ({ update }), [update]);
  // after every render of the view (a card moved, a link added …) and whenever either side scrolls or changes size
  useLayoutEffect(compute);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    host.addEventListener('scroll', update, true);
    host.addEventListener('touchmove', update, { passive: true });
    host.addEventListener('transitionend', update);
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    ro.observe(host);
    host.querySelectorAll('.pdf-scroll, .pdf-pages, .ws-scroll').forEach((e) => ro.observe(e));
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      host.removeEventListener('scroll', update, true);
      host.removeEventListener('touchmove', update);
      host.removeEventListener('transitionend', update);
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, [root, update]);

  const sel = lines.find((l) => l.id === selected);
  const selLink = links.find((l) => l.id === selected);
  const W = root.current?.clientWidth ?? 800;
  const arrow = (e: End) => (e.off === 'up' ? 'M-5 3L0 -3L5 3' : e.off === 'down' ? 'M-5 -3L0 3L5 -3' : e.off === 'left' ? 'M3 -5L-3 0L3 5' : 'M-3 -5L3 0L-3 5');
  return (
    <div className={`lnk-layer ${canPick ? 'pick' : ''}`}>
      <svg aria-hidden>
        {lines.map((l) => (
          <g key={l.id} className={`lnk ${l.thread ? 'thread' : ''} ${l.live ? 'live' : ''} ${selected === l.id ? 'on' : ''}`} style={{ ['--lc' as string]: l.color } as CSSProperties}>
            {!l.thread && !l.live && <path className="hit" d={l.d} data-link={l.id} onClick={() => onSelect(selected === l.id ? null : l.id)} />}
            <path className="ln" d={l.d} />
            {[l.a, l.b].map((e, i) =>
              e.off ? (
                <g key={i} transform={`translate(${e.x} ${e.y})`} className="off" onClick={() => {
                  const k = links.find((x) => x.id === l.id);
                  if (k) onGo(i ? k.b : k.a);
                }}>
                  <circle r={8} />
                  <path d={arrow(e)} />
                </g>
              ) : (
                <circle key={i} className="end" cx={e.x} cy={e.y} r={l.thread ? 2.5 : 4} />
              ),
            )}
          </g>
        ))}
      </svg>
      {lines.map((l) => l.label && l.id !== selected && (
        <button key={l.id} className="lnk-label" style={{ left: l.mid[0], top: l.mid[1], ['--lc' as string]: l.color } as CSSProperties} onClick={() => onSelect(l.id)}>
          {l.label}
        </button>
      ))}
      {sel && selLink && (
        <div className="lnk-bar" role="dialog" aria-label="Link" style={{ left: Math.max(130, Math.min(W - 130, sel.mid[0])), top: Math.max(44, sel.mid[1]) }}>
          <div className="lnk-go">
            <button onClick={() => onGo(selLink.a)} title="Go to this end">
              <Icon name="link" size={13} /> <span>{labelOf(selLink.a)}</span>
            </button>
            <button onClick={() => onGo(selLink.b)} title="Go to this end">
              <Icon name="link" size={13} /> <span>{labelOf(selLink.b)}</span>
            </button>
          </div>
          <div className="lnk-row">
            <input
              key={selLink.id}
              defaultValue={selLink.label ?? ''}
              placeholder="Name this link"
              aria-label="Name of the link"
              onBlur={(e) => e.target.value.trim() !== (selLink.label ?? '') && onPatch(selLink.id, { label: e.target.value.trim() || undefined })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur(), onSelect(null);
              }}
            />
            {LINK_COLORS.map((c) => (
              <button key={c} className={`dot ${selLink.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => onPatch(selLink.id, { color: c })} />
            ))}
            <button className="ic" aria-label="Remove the link" title="Remove the link" onClick={() => onDelete(selLink.id)}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
