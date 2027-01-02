/*
 * The "Reveal" highlight style for flashcards (Flashcards → Review options → Card look).
 *
 * Highlights start as plain text. When a side of the card appears, an invisible cursor runs through its text in
 * reading order (left to right, top to bottom) at `cards.hlSpeed` letters per second; every highlighted letter it
 * passes takes its highlight colour with a short shimmer. With "Stretch letters" (`cards.hlStretch`) the letter under
 * the cursor is pulled up a little and squeezed sideways, then springs back.
 *
 * It works on the rendered HTML: the letters of each <mark class="hl"> are wrapped in spans once (words stay
 * unbreakable), every text character before them is only counted, so the timing follows the reading position.
 */
import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { useUi } from '../store';

export type HlStyle = 'marker' | 'reveal';
export const HL_SPEED_DEFAULT = 60;

export function useHighlightPrefs() {
  const { ui } = useUi();
  return {
    style: (ui['cards.hlStyle'] === 'reveal' ? 'reveal' : 'marker') as HlStyle,
    stretch: ui['cards.hlStretch'] !== '0',
    speed: Math.min(200, Math.max(10, Number(ui['cards.hlSpeed']) || HL_SPEED_DEFAULT)),
  };
}

interface Run {
  chars: { el: HTMLElement; at: number }[];
  total: number;
}

/** wrap the letters of the highlights that haven't been prepared yet; returns them with their reading positions */
function prepare(root: HTMLElement): Run {
  const run: Run = { chars: [], total: 0 };
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.md')).filter((m) => !m.dataset.swept);
  for (const block of blocks) {
    block.dataset.swept = '1';
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
    for (const t of texts) {
      const mark = t.parentElement?.closest('mark.hl');
      const text = t.data;
      if (!mark || t.parentElement?.closest('.katex')) {
        run.total += text.replace(/\s+/g, ' ').length;
        continue;
      }
      const frag = document.createDocumentFragment();
      for (const part of text.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
          run.total += 1;
          continue;
        }
        const word = document.createElement('span');
        // not `hw`: that is a box on the Home grid (homeGrid.css)
        word.className = 'hl-w';
        for (const ch of Array.from(part)) {
          const c = document.createElement('span');
          c.className = 'hc';
          c.textContent = ch;
          word.appendChild(c);
          run.chars.push({ el: c, at: run.total++ });
        }
        frag.appendChild(word);
      }
      t.replaceWith(frag);
    }
    // math inside a highlight lights up as one piece
    for (const k of Array.from(block.querySelectorAll<HTMLElement>('mark.hl .katex'))) {
      k.classList.add('hc', 'hc-block');
      run.chars.push({ el: k, at: run.total });
      run.total += 4;
    }
  }
  run.chars.sort((a, b) => a.at - b.at);
  return run;
}

/**
 * Runs the sweep in `root` whenever `key` changes (a new card, or the answer appeared). Only for the Reveal style;
 * `play` false shows every highlight at once (card lists, reduced motion).
 */
export function useHighlightSweep(root: RefObject<HTMLElement>, key: string, play: boolean) {
  const { style, stretch, speed } = useHighlightPrefs();
  // after every render: React writes the card's class list anew (e.g. when the answer turns up) and would drop these
  useLayoutEffect(() => {
    root.current?.classList.toggle('hl-reveal', style === 'reveal');
    root.current?.classList.toggle('hl-stretch', style === 'reveal' && stretch);
  });

  useEffect(() => {
    const el = root.current;
    if (!el || style !== 'reveal') return;
    const run = prepare(el);
    if (!run.chars.length) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!play || reduced) {
      for (const c of run.chars) c.el.classList.add('lit', 'done');
      return;
    }
    let raf = 0;
    let next = 0;
    const passing = new Set<HTMLElement>();
    const t0 = performance.now() + 250; // a breath before the cursor starts
    const tick = (now: number) => {
      const cursor = ((now - t0) / 1000) * speed;
      while (next < run.chars.length && run.chars[next].at <= cursor) {
        const c = run.chars[next++].el;
        c.classList.add('lit');
        if (stretch) {
          c.classList.add('pass');
          passing.add(c);
        }
      }
      // a letter stays stretched while the cursor is within ~2 letters of it
      for (const c of passing) {
        const at = run.chars.find((x) => x.el === c)?.at ?? 0;
        if (cursor - at > 2.2) {
          c.classList.remove('pass');
          passing.delete(c);
        }
      }
      if (next < run.chars.length || passing.size) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      for (const c of run.chars) c.el.classList.add('lit');
      for (const c of passing) c.classList.remove('pass');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, style, play]);
}
