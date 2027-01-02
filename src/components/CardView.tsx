/*
 * One flashcard, answerable: basic (reveal), multiple choice, gap text (type into the blanks) and true / false.
 * `animate` plays the highlight sweep (marker from left to right, then a shimmer) — the parent passes it only the first
 * time a card is ever shown (card.seenAt unset). The source button opens the note section that explains the answer.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Card, CardSource } from '../types';
import { renderMarkdown } from '../lib/markdown';
import { gapMatches, setGapAnswers, splitGaps, type Gap } from '../lib/cardFormat';
import { aimQuote } from '../lib/textCardDom';
import { Icon } from './Icon';
import { HiddenPicture } from './HiddenPicture';
import { useHighlightSweep } from './HighlightSweep';
import { useStore, useUi } from '../store';
import { resolveOption } from '../lib/studyOptions';
import { audioMode, cardSounds, stripSounds } from '../lib/sounds';
import { videoClick } from '../lib/videoPlayer';
import { playSounds, soundClick, stopSounds, useSoundPlaying } from '../lib/audio';
import { pickVoice, SPEAK_EVENT, speak, spoken, stopSpeaking, useSpeaking, useVoices } from '../lib/speech';
import { useRuby } from '../lib/pinyin';

export type Outcome = 'right' | 'wrong' | 'revealed';

interface Props {
  card: Card;
  animate?: boolean;
  /** quiz mode: no "show answer" for basic cards (they come in as MC) */
  onAnswered?: (o: Outcome) => void;
  onSource?: (s: CardSource) => void;
  onWiki?: (target: string) => void;
  /** start already answered (card list previews) */
  showAnswer?: boolean;
  /** starts as already answered (Review: the card an undo brought back) */
  answered?: Outcome;
  compact?: boolean;
  /** short question cards: words as large as the card allows (a review) */
  large?: boolean;
  /** top right corner of the card (the Ask Claude button) */
  corner?: ReactNode;
  /** buttons at the bottom right of the card */
  foot?: ReactNode;
  /** small line above the question instead of the kind of card */
  kicker?: string;
  /** where the explanation goes instead of inside the card (a quiz shows it below); the card then keeps its size when answered */
  aside?: HTMLElement | null;
  /** how far the card was, filled in as it goes: a card built anew with it (same object) looks as it was left */
  memory?: CardMemory;
}

export interface CardMemory {
  done?: Outcome | null;
  picked?: number[];
  hint?: boolean;
  /** what stands in the gaps */
  vals?: string[];
}

export function Md({ src, className, animate, onWiki, inline, ruby }: { src: string; className?: string; animate?: boolean; onWiki?: (t: string) => void; inline?: boolean; ruby?: (html: string) => string }) {
  const html = useMemo(() => {
    const out = renderMarkdown(src, { inline });
    return ruby ? ruby(out) : out;
  }, [src, inline, ruby]);
  const click = (e: MouseEvent) => {
    if (soundClick(e) || videoClick(e)) return;
    const a = (e.target as HTMLElement).closest('a.wiki') as HTMLAnchorElement | null;
    if (a) {
      e.preventDefault();
      onWiki?.((a.dataset.wiki ?? '').split('|')[0]);
    }
  };
  const Tag = inline ? 'span' : 'div';
  return <Tag className={`md ${animate ? 'anim' : ''} ${className ?? ''}`} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** one short line of plain words, formulas included: no lists, tables, pictures, code or paragraphs */
const isShort = (src: string) => {
  const t = stripSounds(src).trim();
  return !!t && t.length <= 110 && !/```|!\[|\$\$|<|\n|^\s*([-*+#>|]|\d+\.)\s/m.test(t);
};
const SIZES = [62, 54, 47, 41, 36, 32, 28, 25, 22];
/** gives each side of a short card the largest type that fits its half of the card (CSS: `.card-view.large`) */
function useLargeWords(root: RefObject<HTMLDivElement | null>, on: boolean, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    const fit = () => {
      for (const side of el.querySelectorAll<HTMLElement>(':scope > .cv-front, :scope > .cv-answer')) {
        const words = side.classList.contains('cv-front') ? side : (side.firstElementChild as HTMLElement);
        const room = parseFloat(getComputedStyle(side).minHeight) - 24;
        for (const px of SIZES) {
          side.style.fontSize = `${px}px`;
          const r = document.createRange();
          r.selectNodeContents(words);
          if (r.getBoundingClientRect().height / (el.getBoundingClientRect().height / el.offsetHeight || 1) <= room && words.scrollWidth <= words.clientWidth + 1) break;
        }
      }
    };
    fit();
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    let w = el.offsetWidth;
    const ro = new ResizeObserver(() => el.offsetWidth !== w && ((w = el.offsetWidth), fit()));
    ro.observe(el);
    return () => ((live = false), ro.disconnect());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ...deps]);
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const shuffle = <T,>(a: T[], seed: string) => {
  // stable per card so a re-render doesn't reorder the options
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    h = (h * 1103515245 + 12345) | 0;
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export function sourceLabel(s: CardSource) {
  const where = s.label ?? (s.page ? `page ${s.page}` : '');
  return [s.title, where].filter(Boolean).join(' › ') || 'Source';
}

export function CardView({ card, animate, onAnswered, onSource, onWiki, showAnswer, answered, compact, large, corner, kicker, foot, aside, memory }: Props) {
  const [done, setDone] = useState<Outcome | null>(memory?.done ?? (showAnswer ? 'revealed' : (answered ?? null)));
  const [picked, setPicked] = useState<number[]>(memory?.picked ?? []);
  const [hint, setHint] = useState(!!memory?.hint);
  useEffect(() => {
    if (memory) Object.assign(memory, { done, picked, hint });
  }, [memory, done, picked, hint]);
  // starts over for another card only, not when it is first built (it may come with its memory)
  const shown = useRef(`${card.id}:${showAnswer}`);
  useEffect(() => {
    if (shown.current === `${card.id}:${showAnswer}`) return;
    shown.current = `${card.id}:${showAnswer}`;
    setDone(showAnswer ? 'revealed' : (answered ?? null));
    setPicked([]);
    setHint(false);
    // `answered` only says how the card starts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, showAnswer]);

  // "Reveal" highlight style: an invisible cursor lights the highlights up as it reads through each new side
  const rootRef = useRef<HTMLDivElement>(null);
  const big = !!large && !compact && !card.hide && card.type === 'basic' && isShort(card.front) && isShort(card.back ?? '');

  // the set's read-aloud options: the device's voices and pinyin (lib/speech.ts, lib/pinyin.ts)
  const { data } = useStore();
  const [speakWhen, speakLang, pinyinWhen] = useMemo(() => (['speak', 'speakLang', 'pinyin'] as const).map((k) => resolveOption(data, card.deckId, k).value) as [string, string, string], [data, card.deckId]);
  // not for Japanese: its characters are read differently
  const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(`${card.front}${card.back ?? ''}`) || speakLang === 'ja-JP';
  const ruby = useRuby(!japanese && (pinyinWhen === 'always' || (pinyinWhen === 'answer' && !!done)));
  useLargeWords(rootRef, big, [card.front, card.back, done, ruby]);
  useHighlightSweep(rootRef, `${card.id}:${done ?? ''}`, !compact && !showAnswer);

  const finish = (o: Outcome) => {
    // the Check buttons and the hint go away once answered: the card must not shrink
    if (aside && rootRef.current) rootRef.current.style.minHeight = `${rootRef.current.offsetHeight}px`;
    setDone(o);
    onAnswered?.(o);
  };

  // audio: the side just shown plays by itself (Settings → Flashcards → Audio), the replay button / R plays it again
  const { ui } = useUi();
  const auto = audioMode(ui) === 'auto';
  const live = !compact && !showAnswer;
  const side = done && cardSounds(card, 'back').length ? 'back' : 'front';
  const sideSounds = cardSounds(card, side);
  const anySounds = cardSounds(card, 'front').length + cardSounds(card, 'back').length > 0;
  const playing = useSoundPlaying();
  const [refused, setRefused] = useState(false);
  const replay = () => {
    if (playing && sideSounds.includes(playing)) return stopSounds();
    setRefused(false);
    void playSounds(sideSounds);
  };
  useEffect(() => {
    if (!live || !auto) return;
    const list = cardSounds(card, done ? 'back' : 'front');
    if (!list.length) return;
    let off = false;
    // a moment later, so a quick flip doesn't start the question's sound just to cut it off
    const t = window.setTimeout(() => void playSounds(list).then((ok) => !ok && !off && setRefused(true)), 120);
    return () => {
      off = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, !!done, live, auto]);
  useEffect(() => () => void (live && stopSounds()), [card.id, live]);
  // the inline play buttons light up while their sound plays
  useEffect(() => {
    rootRef.current?.querySelectorAll<HTMLElement>('button.snd').forEach((b) => b.classList.toggle('playing', b.dataset.sound === playing));
  });
  useEffect(() => {
    if (!live || !anySounds) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'r') return;
      e.preventDefault();
      replay();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // spoken cards: only a side with a recognised language and a voice for it; a side with a recording keeps that
  const voices = useVoices();
  const speaking = useSpeaking();
  const say = useMemo(() => {
    if (speakWhen === 'off') return { front: null, back: null };
    const of = (s: 'front' | 'back') => {
      const p = spoken(card, s, speakLang);
      return p && pickVoice(voices, p.lang) ? p : null;
    };
    return { front: of('front'), back: of('back') };
  }, [card, speakLang, speakWhen, voices]);
  // the button reads the side just turned up, else the question
  const words = compact ? null : done ? (say.back ?? say.front) : say.front;
  const readAloud = () => (speaking ? stopSpeaking() : words && speak(words.text, words.lang));
  const auto1 = live && (done ? speakWhen === 'back' || speakWhen === 'both' : speakWhen === 'front' || speakWhen === 'both') ? (done ? say.back : say.front) : null;
  useEffect(() => {
    if (!auto1) return;
    const t = window.setTimeout(() => speak(auto1.text, auto1.lang), 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, !!done, auto1?.text, auto1?.lang]);
  // a turned or changed card, or leaving, ends what is being said
  useEffect(() => () => void (live && stopSpeaking()), [card.id, !!done, live]);
  useEffect(() => {
    if (!words) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      readAloud();
    };
    window.addEventListener('keydown', key);
    window.addEventListener(SPEAK_EVENT, readAloud);
    return () => (window.removeEventListener('keydown', key), window.removeEventListener(SPEAK_EVENT, readAloud));
  });

  const options = useMemo(() => (card.options ? shuffle(card.options.map((o, i) => ({ ...o, i })), card.id) : []), [card.id, card.options]);
  const multi = (card.options?.filter((o) => o.correct).length ?? 0) > 1;

  const checkMc = (sel: number[]) => {
    const want = new Set(card.options!.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0));
    const ok = sel.length === want.size && sel.every((i) => want.has(i));
    finish(ok ? 'right' : 'wrong');
  };

  // keyboard: Space reveals a basic card, A–D pick an MC option, T / F answer true / false
  useEffect(() => {
    if (done || compact || !onAnswered) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]') || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (card.type === 'basic' && (k === ' ' || k === 'enter')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish('revealed');
      } else if (card.type === 'tf' && (k === 't' || k === 'f')) {
        setPicked([k === 't' ? 1 : 0]);
        finish(card.truth === (k === 't') ? 'right' : 'wrong');
      } else if (card.type === 'mc' && !multi && /^[a-h]$/.test(k)) {
        const o = options[k.charCodeAt(0) - 97];
        if (o) {
          setPicked([o.i]);
          checkMc([o.i]);
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const label = { basic: 'Question', mc: multi ? 'Choose all that apply' : 'Multiple choice', gap: 'Fill the gaps', tf: 'True or false?' }[card.type];

  const sourceRow = done && card.source && (card.source.itemId || card.source.title) && (
    <button className="cv-source" onClick={() => (aimQuote(card.source!), onSource?.(card.source!))} disabled={!card.source.itemId || !onSource}>
      <Icon name="link" size={15} />
      <span>
        {card.source.itemId ? 'Show in notes' : 'Links to'}: <i>{sourceLabel(card.source)}</i>
      </span>
    </button>
  );
  // a picture card has it under the answer, in the room the button had
  const slotSource = card.type === 'basic' && !!card.hide && !card.explanation && !compact;
  const after = (
    <>
      {done && (card.type !== 'basic' || card.explanation) && (
        <div className={`cv-feedback ${done}`}>
          {card.type !== 'basic' && <b>{done === 'right' ? 'Correct!' : done === 'wrong' ? 'Not quite.' : 'Answer'}</b>}
          {card.type !== 'basic' && card.back && <Md src={card.back} animate={animate} onWiki={onWiki} ruby={ruby} />}
          {card.explanation && <Md className="cv-expl" src={card.explanation} animate={animate} onWiki={onWiki} ruby={ruby} />}
        </div>
      )}

      {!slotSource && sourceRow}
    </>
  );
  return (
    <div ref={rootRef} className={`card-view type-${card.type} ${compact ? 'compact' : ''} ${done ? `done ${done}` : ''} ${corner ? 'has-corner' : ''} ${foot ? 'has-foot' : ''} ${big ? 'large' : ''}`}>
      {corner && <div className="cv-corner">{corner}</div>}
      <div className="cv-kicker">
        <span>{kicker && card.type === 'basic' ? kicker : [kicker, label].filter(Boolean).join(' · ')}</span>
        {anySounds && !compact && (
          <button
            className={`cv-audio ${playing && sideSounds.includes(playing) ? 'playing' : ''} ${refused ? 'nudge' : ''}`}
            onClick={replay}
            disabled={!sideSounds.length}
            title={refused ? 'Tap to play the audio' : `Replay audio (R)`}
            aria-label="Replay audio"
          >
            <Icon name="sound" size={15} />
            <span>{playing && sideSounds.includes(playing) ? 'Playing' : refused ? 'Play' : 'Replay'}</span>
          </button>
        )}
        {words && (
          <button className={`cv-audio cv-speak ${speaking ? 'playing' : ''}`} onClick={readAloud} title="Read aloud (S)" aria-label="Read aloud">
            <Icon name="sound" size={15} />
            <span>{speaking ? 'Stop' : 'Read'}</span>
          </button>
        )}
        {card.hint && !done && (
          <button className="cv-hint-btn" onClick={() => setHint(true)} disabled={hint}>
            {hint ? 'Hint' : 'Show hint'}
          </button>
        )}
      </div>
      {hint && card.hint && (!done || aside) && <Md className="cv-hint" src={card.hint} />}

      {card.type === 'gap' ? (
        <GapText card={card} ruby={ruby} animate={animate} done={done} onCheck={(ok) => finish(ok ? 'right' : 'wrong')} onReveal={() => finish('revealed')} onWiki={onWiki} memory={memory} />
      ) : (
        (!!card.front || !card.hide) && <Md className="cv-front" src={card.front} animate={animate} onWiki={onWiki} ruby={ruby} />
      )}
      {card.hide && <HiddenPicture hide={card.hide} turned={!!done} small={compact} />}

      {/* a picture card keeps the button and the answer in one place, so nothing moves on turning */}
      {card.type === 'basic' && card.hide && (
        <div className="cv-hp-slot">
          <button className={`btn primary cv-reveal ${done ? 'gone' : ''}`} onClick={() => finish('revealed')} disabled={!!done}>
            Show answer <kbd>Space</kbd>
          </button>
          <div className={`cv-answer ${done ? '' : 'gone'}`}>{done && !!card.back && <Md src={card.back} animate={animate} onWiki={onWiki} ruby={ruby} />}{slotSource && sourceRow}</div>
        </div>
      )}

      {card.type === 'basic' &&
        !card.hide &&
        (done ? (
          <div className="cv-answer">
            <Md src={card.back || '_(no answer written)_'} animate={animate} onWiki={onWiki} ruby={ruby} />
          </div>
        ) : (
          <button className="btn primary cv-reveal" onClick={() => finish('revealed')}>
            Show answer <kbd>Space</kbd>
          </button>
        ))}

      {card.type === 'mc' && (
        <div className="cv-options">
          {options.map((o, n) => {
            const sel = picked.includes(o.i);
            const cls = done ? (o.correct ? 'right' : sel ? 'wrong' : 'dim') : sel ? 'sel' : '';
            return (
              <button
                key={o.i}
                className={`cv-option ${cls}`}
                disabled={!!done}
                onClick={() => {
                  if (multi) setPicked((p) => (p.includes(o.i) ? p.filter((x) => x !== o.i) : [...p, o.i]));
                  else {
                    setPicked([o.i]);
                    checkMc([o.i]);
                  }
                }}
              >
                <span className="cv-key">{multi ? (sel || (done && o.correct) ? '✓' : '') : String.fromCharCode(65 + n)}</span>
                {/* highlights in options would give the answer away: only after answering */}
                <Md inline src={stripSounds(done ? o.text : o.text.replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1'))} animate={animate && !!done} onWiki={onWiki} ruby={ruby} />
              </button>
            );
          })}
          {multi && !done && (
            <button className="btn primary" disabled={!picked.length} onClick={() => checkMc(picked)}>
              Check
            </button>
          )}
        </div>
      )}

      {card.type === 'tf' && (
        <div className="cv-tf">
          {[true, false].map((v) => {
            const sel = picked[0] === (v ? 1 : 0);
            const cls = done ? (card.truth === v ? 'right' : sel ? 'wrong' : 'dim') : '';
            return (
              <button
                key={String(v)}
                className={`cv-option ${cls}`}
                disabled={!!done}
                onClick={() => {
                  setPicked([v ? 1 : 0]);
                  finish(card.truth === v ? 'right' : 'wrong');
                }}
              >
                {v ? 'True' : 'False'}
              </button>
            );
          })}
        </div>
      )}

      {aside ? createPortal(after, aside) : after}
      {foot && <div className="cv-foot">{foot}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ gap text */

function GapText({
  card,
  animate,
  done,
  onCheck,
  onReveal,
  onWiki,
  ruby,
  memory,
}: {
  memory?: CardMemory;
  ruby?: (html: string) => string;
  card: Card;
  animate?: boolean;
  done: Outcome | null;
  onCheck: (ok: boolean) => void;
  onReveal: () => void;
  onWiki?: (t: string) => void;
}) {
  const parts = useMemo(() => splitGaps(card.front), [card.front]);
  const gaps = parts.filter((p): p is Gap => typeof p !== 'string');
  const src = useMemo(() => {
    let n = 0;
    return parts.map((p) => (typeof p === 'string' ? p : `GAPSLOT${n++}X`)).join('');
  }, [parts]);
  const html = useMemo(() => {
    const out = renderMarkdown(src).replace(/GAPSLOT(\d+)X/g, '<span class="gap-slot" data-gap="$1"></span>');
    return ruby ? ruby(out) : out;
  }, [src, ruby]);
  const ref = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  const [vals, setVals] = useState<string[]>(() => memory?.vals ?? gaps.map(() => ''));
  useEffect(() => {
    if (memory) memory.vals = vals;
  }, [memory, vals]);
  const filled = useRef(card.id);
  useEffect(() => {
    if (filled.current === card.id) return;
    filled.current = card.id;
    setVals(gaps.map(() => ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id]);
  useEffect(() => {
    if (!ref.current) return;
    setSlots(Array.from(ref.current.querySelectorAll<HTMLElement>('.gap-slot')).sort((a, b) => Number(a.dataset.gap) - Number(b.dataset.gap)));
  }, [html]);

  // what may differ (capitals, number format …) comes from the set's review options, more answers from the card itself
  const { data, update } = useStore();
  const modes = useMemo(() => resolveOption(data, card.deckId, 'gapModes').value, [data, card.deckId]);
  const [extra, setExtra] = useState<Record<number, string>>({}); // accepted just now
  useEffect(() => setExtra({}), [card.id]);
  const fits = (i: number, more = extra) => gapMatches(vals[i] ?? '', [...gaps[i].answers, ...(more[i] ? [more[i]] : [])], modes);
  const own = done === 'wrong' && data.cards.some((c) => c.id === card.id);
  const accept = (i: number) => {
    const v = vals[i].trim();
    update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, front: setGapAnswers(c.front, i, [...gaps[i].answers, v]) } : c)) }));
    const more = { ...extra, [i]: v };
    setExtra(more);
    if (gaps.every((_, j) => fits(j, more))) onCheck(true);
  };

  const check = () => onCheck(gaps.every((_, i) => fits(i)));
  const click = (e: MouseEvent) => {
    if (soundClick(e) || videoClick(e)) return;
    const a = (e.target as HTMLElement).closest('a.wiki') as HTMLAnchorElement | null;
    if (a) {
      e.preventDefault();
      onWiki?.((a.dataset.wiki ?? '').split('|')[0]);
    }
  };

  return (
    <>
      <div ref={ref} className={`md cv-front ${animate ? 'anim' : ''}`} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />
      {slots.map((el, i) => {
        const g = gaps[i];
        if (!g) return null;
        const ok = done && fits(i);
        const w = Math.max(4, ...g.answers.map((a) => a.length), (g.hint ?? '').length) + 1;
        return createPortal(
          done ? (
            <span className={`gap-done ${ok ? 'right' : 'wrong'}`}>
              {!ok && vals[i] && <s>{vals[i]}</s>}
              {ruby ? <span dangerouslySetInnerHTML={{ __html: ruby(escapeHtml(ok ? vals[i] : g.answers[0])) }} /> : <span>{ok ? vals[i] : g.answers[0]}</span>}
            </span>
          ) : (
            <input
              className="gap-input"
              style={{ width: `${w}ch` }}
              value={vals[i] ?? ''}
              placeholder={g.hint ?? ''}
              autoFocus={i === 0}
              onChange={(e) => setVals((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const next = slots[i + 1]?.querySelector('input');
                  if (next && !e.metaKey) next.focus();
                  else check();
                }
              }}
            />
          ),
          el,
          `g${i}`,
        );
      })}
      {own && gaps.some((_, i) => vals[i]?.trim() && !fits(i)) && (
        <div className="gap-accepts">
        {gaps.map(
          (_, i) =>
            vals[i]?.trim() &&
            !fits(i) && (
              <button key={i} className="gap-accept" onClick={() => accept(i)} title="Adds it to the accepted answers of this gap">
                <Icon name="check" size={13} /> Accept “{vals[i].trim()}” too
              </button>
            ),
        )}
        </div>
      )}
      {!done && (
        <div className="cv-row">
          <button className="btn primary" onClick={check}>
            Check <kbd>↵</kbd>
          </button>
          <button className="btn ghost" onClick={onReveal}>
            Show answers
          </button>
        </div>
      )}
    </>
  );
}
