/*
 * Flashcards → Review options: the options of "All sets", one superset or one set (lib/studyOptions.ts).
 * Open with openStudyOptions(owner): 'root', 'g:<superset id>' or a set id (⚙ on the Flashcards page, ⌘K).
 *
 * A value set here is the level's own; an empty field / dimmed choice shows what it inherits and from where. Daily
 * limits are budgets for everything below the level that sets them. "All sets" also holds how highlights appear on
 * cards (ui 'cards.hl*', HighlightSweep.tsx).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Card, CardType, Dataset, Deck, StudyOptions } from '../types';
import { useStore, useUi } from '../store';
import {
  STUDY_DEFAULTS,
  cardLabel,
  effectiveOptions,
  ownOptions,
  ownerChain,
  ownerTitle,
  resetOptions,
  resolveOption,
  sanitizeOptions,
  setOptions,
  setTodayLimits,
  todayLimits,
  type LimitKey,
  type OptionsOwner,
  type StudyKey,
} from '../lib/studyOptions';
import { GAP_MODES } from '../lib/cardFormat';
import { decksInGroup, groupPath, subtreeGroupIds } from '../lib/supersets';
import { queueFor } from '../lib/derived';
import { isNew, type Grade } from '../lib/srs';
import { newSrs } from '../lib/importers';
import { ENOUGH_ANSWERS, compareSchedules, testText } from '../lib/fsrs';
import { setAside } from '../lib/reviewEnd';
import { openSetAside } from './SetAside';
import { useHighlightPrefs } from './HighlightSweep';
import { CardView } from './CardView';
import { Icon } from './Icon';
import { toast } from './Toast';
import { audioMode } from '../lib/sounds';
import { restoreSoundsFromFile } from '../lib/ankiAudio';
import { langName, pickVoice, readable, sideWords, SPEECH_LANGS, useVoices } from '../lib/speech';
import { pickFiles } from '../lib/notebook';
import { ankiLayouts } from './AnkiLayout';
import { confirmDialog } from './Confirm';

const EVENT = 'mystudy:study-options';
let handoff: OptionsOwner = 'root';
let openTiming = false;

/** opens the review options of 'root' (All sets), 'g:<superset id>' or a set id */
export function openStudyOptions(owner: OptionsOwner = 'root', timing = false) {
  openTiming = timing;
  handoff = owner;
  window.dispatchEvent(new Event(EVENT));
}

export function StudyOptionsHost() {
  const [owner, setOwner] = useState<OptionsOwner | null>(null);
  useEffect(() => {
    const on = () => setOwner(handoff);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (owner === null) return null;
  return createPortal(<StudyOptionsDialog key={owner} owner={owner} onOwner={setOwner} onClose={() => setOwner(null)} />, document.body);
}

const TYPE_LABEL: Record<CardType, string> = { basic: 'Question', mc: 'Multiple choice', gap: 'Gaps', tf: 'True / false' };

type Choice<V extends string> = { v: V; label: string };

function StudyOptionsDialog({ owner, onOwner, onClose }: { owner: OptionsOwner; onOwner: (o: OptionsOwner) => void; onClose: () => void }) {
  const { data, update } = useStore();
  const [advanced, setAdvanced] = useState(openTiming);
  const voices = useVoices();
  /** daily limits: change the usual ones or only today's */
  const [limitScope, setLimitScope] = useState<'general' | 'today'>('general');
  const exists = owner === 'root' || (owner.startsWith('g:') ? data.deckGroups.some((g) => g.id === owner.slice(2)) : data.decks.some((k) => k.id === owner));
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  useEffect(() => {
    if (!exists) onClose();
  }, [exists, onClose]);
  if (!exists) return null;

  const own = ownOptions(data, owner);
  const isRoot = owner === 'root';
  const kind = isRoot ? 'all sets' : owner.startsWith('g:') ? 'superset' : 'set';
  const set = (patch: Partial<Record<StudyKey, unknown>>) => update((d) => setOptions(d, owner, sanitizeOptions(patch)));
  const chain = ownerChain(data, owner);
  const parents = chain.slice(1);
  const scope = isRoot ? '' : owner;
  const queue = queueFor(data, scope);
  const aside = setAside(data, scope).length;
  const freshToday = queue.filter(isNew).length;

  /** where an inherited value comes from */
  const fromLabel = (key: StudyKey) => {
    const r = resolveOption(data, owner, key);
    if (r.from === owner) return '';
    return r.from ? `from ${ownerTitle(data, r.from)}` : 'default';
  };
  const reset = (key: StudyKey) =>
    own[key] !== undefined && !(isRoot && key === 'newPerDay' && own.newPerDay === STUDY_DEFAULTS.newPerDay) ? (
      <button className="so-reset" title={isRoot ? 'Back to the default' : 'Inherit again'} aria-label="Reset" onClick={() => set({ [key]: undefined })}>
        <Icon name="undo" size={13} />
      </button>
    ) : null;

  // sets / supersets below that set options themselves (only for supersets and All sets)
  const below = belowWithOptions(data, owner);

  const row = (key: StudyKey, title: string, desc: ReactNode, control: ReactNode) => (
    <div className="set-row so-row" key={key}>
      <div>
        <b>
          {title}
          {own[key] === undefined && <span className="so-from">{fromLabel(key)}</span>}
        </b>
        <p className="muted">{desc}</p>
      </div>
      <span className="so-ctl">
        {reset(key)}
        {control}
      </span>
    </div>
  );

  const num = (key: StudyKey, opts: { min: number; max: number; unit?: string; empty?: string }) => {
    const r = resolveOption(data, owner, key);
    const mine = own[key] as number | undefined;
    return (
      <span className="so-num">
        <input
          type="number"
          min={opts.min}
          max={opts.max}
          value={mine ?? ''}
          placeholder={opts.empty ?? String(r.value)}
          onChange={(e) => set({ [key]: e.target.value === '' ? undefined : Number(e.target.value) })}
          aria-label={key}
        />
        {opts.unit && <span className="muted">{opts.unit}</span>}
      </span>
    );
  };

  const seg = <V extends string>(key: StudyKey, choices: Choice<V>[]) => {
    const r = resolveOption(data, owner, key);
    const mine = own[key] !== undefined;
    return (
      <div className="seg-pick" role="radiogroup" aria-label={key}>
        {choices.map((c) => (
          <button
            key={c.v}
            role="radio"
            aria-checked={r.value === c.v}
            className={r.value === c.v ? (mine ? 'on' : 'on inh') : ''}
            onClick={() => set({ [key]: c.v })}
          >
            {c.label}
          </button>
        ))}
      </div>
    );
  };

  /** a daily budget: shown with the nearest level above that limits it (a level's own limit replaces it) */
  const limitDesc = (key: 'newPerDay' | 'reviewsPerDay', what: string) => {
    const cap = parents.find((o) => {
      if (o === 'root') return false; // All sets only caps Review all and the quick selection
      const v = ownOptions(data, o)[key];
      return typeof v === 'number' && (key === 'newPerDay' || v > 0);
    });
    const capV = cap ? (ownOptions(data, cap)[key] as number) : undefined;
    const base =
      owner === 'root'
        ? `How many ${what} Review all and the quick selection bring each day from sets without a limit of their own. A set or superset opened on its own without a limit brings all of them.`
        : `Caps this ${kind}${owner.startsWith('g:') ? ' and everything inside it together' : ''}, higher or lower than the levels above.`;
    if (isRoot) return base;
    if (!cap) return own[key] !== undefined ? base : `${base} Empty = no limit: all of them when you study it${key === 'newPerDay' ? ` (Review all still stops at All sets’ ${resolveOption(data, 'root', 'newPerDay').value})` : ''}.`;
    return own[key] !== undefined ? `${base} Replaces ${ownerTitle(data, cap)}’s ${capV} a day here.` : `${base} Empty = within ${ownerTitle(data, cap)}’s ${capV} a day.`;
  };

  // "Only today": today's own limits replace the usual ones until midnight
  const today = todayLimits(data, owner);
  /** the level's usual limit: a number, or null = none of its own / no limit */
  const usualLimit = (key: LimitKey): number | null => {
    const v = own[key] ?? (isRoot && key === 'newPerDay' ? STUDY_DEFAULTS.newPerDay : undefined);
    return typeof v === 'number' && !(key === 'reviewsPerDay' && v === 0) ? v : null;
  };
  const usualText = (key: LimitKey) => {
    const u = usualLimit(key);
    return u !== null ? `the usual ${u} a day` : isRoot ? 'no limit' : 'no own limit';
  };
  const limitRow = (key: LimitKey, title: string, what: string) => {
    if (limitScope === 'general') {
      const t = today[key];
      const note = t !== undefined ? ` Today only: ${key === 'reviewsPerDay' && t === 0 ? 'no limit' : t}.` : '';
      return row(
        key,
        title,
        limitDesc(key, what) + (key === 'reviewsPerDay' && isRoot ? ' 0 or empty = no limit.' : '') + note,
        num(key, { min: 0, max: 9999, empty: key === 'newPerDay' ? (isRoot ? String(STUDY_DEFAULTS.newPerDay) : '–') : isRoot ? 'no limit' : '–' }),
      );
    }
    const mine = today[key];
    return (
      <div className="set-row so-row" key={key}>
        <div>
          <b>
            {title}
            <span className="so-from">{mine === undefined ? 'as usual' : 'today only'}</span>
          </b>
          <p className="muted">
            Only for today{key === 'reviewsPerDay' ? ' (0 = no limit)' : ''}. From tomorrow: {usualText(key)} again. Empty = as usual.
          </p>
        </div>
        <span className="so-ctl">
          {mine !== undefined && (
            <button className="so-reset" title="Back to the usual limit" aria-label="Reset" onClick={() => update((d) => setTodayLimits(d, owner, { [key]: undefined }))}>
              <Icon name="undo" size={13} />
            </button>
          )}
          <span className="so-num">
            <input
              type="number"
              min={0}
              max={9999}
              value={mine ?? ''}
              placeholder={usualLimit(key) === null ? '–' : String(usualLimit(key))}
              onChange={(e) => update((d) => setTodayLimits(d, owner, { [key]: e.target.value === '' ? undefined : Number(e.target.value) }))}
              aria-label={`${key} today`}
            />
          </span>
        </span>
      </div>
    );
  };
  const todaySet = today.newPerDay !== undefined || today.reviewsPerDay !== undefined;

  // the languages these cards are read in, and those without a voice here
  const lang = resolveOption(data, owner, 'speakLang').value;
  const scopeDecks = isRoot ? null : new Set(owner.startsWith('g:') ? decksInGroup(data, owner.slice(2)).map((k) => k.id) : [owner]);
  const langs =
    lang !== 'auto'
      ? [lang]
      : [...new Set(data.cards.filter((c) => !scopeDecks || scopeDecks.has(c.deckId)).flatMap((c) => (['front', 'back'] as const).flatMap((s) => readable(sideWords(c, s))?.lang ?? [])))];
  const silent = resolveOption(data, owner, 'speak').value === 'off' ? [] : langs.filter((l) => !pickVoice(voices, l));

  const types = resolveOption(data, owner, 'types');
  const typesMine = own.types !== undefined;
  const typeOn = new Set(types.value);
  const toggleType = (t: CardType) => {
    const next = typeOn.has(t) ? types.value.filter((x) => x !== t) : [...types.value, t];
    if (next.length) set({ types: next });
  };

  const sched = {
    againMinutes: own.againMinutes,
    hardMinutes: own.hardMinutes,
    graduatingDays: own.graduatingDays,
    easyDays: own.easyDays,
    maxDays: own.maxDays,
    intervalPercent: own.intervalPercent,
    spread: own.spread,
    method: own.method,
    keepPercent: own.keepPercent,
  };
  const ownCount = Object.keys(own).filter((k) => !(isRoot && k === 'newPerDay')).length;
  const fsrs = resolveOption(data, owner, 'method').value === 'fsrs';
  const spread = resolveOption(data, owner, 'spread').value;
  /** a new card in this set, for the line under Timing */
  const sample = { c: { id: 'sample', deckId: 'sample', srs: newSrs() } as Card, d: { ...data, decks: [{ id: 'sample', study: effectiveOptions(data, owner) } as Deck], cards: [] } };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal so-modal" role="dialog" aria-label="Review options">
        <div className="so-head">
          <div>
            <p className="eyebrow">REVIEW OPTIONS</p>
            <h2>{ownerTitle(data, owner)}</h2>
            {!isRoot && (
              <p className="so-path muted">
                Inherits from{' '}
                {parents.map((o, i) => (
                  <span key={o}>
                    {i > 0 && ' › '}
                    <button className="so-link" onClick={() => onOwner(o)}>
                      {ownerTitle(data, o)}
                    </button>
                  </span>
                ))}
              </p>
            )}
            {isRoot && <p className="so-path muted">Every set uses these unless it or its superset sets its own.</p>}
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <p className="so-today">
          <Icon name="cards" size={14} /> Today: <b>{queue.length}</b> to study{freshToday ? ` · ${freshToday} new` : ''}
        </p>

        <div className="so-sec-row">
          <h3 className="so-sec">Daily limits</h3>
          <div className="seg-pick so-scope" role="radiogroup" aria-label="Change limits for">
            <button role="radio" aria-checked={limitScope === 'general'} className={limitScope === 'general' ? 'on' : ''} onClick={() => setLimitScope('general')}>
              General
            </button>
            <button role="radio" aria-checked={limitScope === 'today'} className={limitScope === 'today' ? 'on' : ''} onClick={() => setLimitScope('today')}>
              Only today{todaySet ? ' •' : ''}
            </button>
          </div>
        </div>
        {limitRow('newPerDay', 'New cards per day', 'never-seen cards')}
        {limitRow('reviewsPerDay', 'Reviews per day', 'due reviews')}

        <h3 className="so-sec">Order</h3>
        {row(
          'newOrder',
          'New cards',
          'In the order they were added, or shuffled (a new shuffle each day).',
          seg('newOrder', [
            { v: 'added', label: 'As added' },
            { v: 'random', label: 'Random' },
          ]),
        )}
        {row(
          'reviewOrder',
          'Reviews',
          'Oldest due first, shuffled, the hardest cards first (lowest ease), or one set after the other.',
          seg('reviewOrder', [
            { v: 'due', label: 'Due' },
            { v: 'random', label: 'Random' },
            { v: 'hardest', label: 'Hardest' },
            { v: 'set', label: 'By set' },
          ]),
        )}
        {row(
          'newMix',
          'New cards come',
          'After the reviews, before them, or spread between them.',
          seg('newMix', [
            { v: 'after', label: 'After' },
            { v: 'before', label: 'Before' },
            { v: 'mixed', label: 'Mixed' },
          ]),
        )}

        <h3 className="so-sec">Cards</h3>
        {row(
          'direction',
          'Ask question cards',
          'Show the front and ask for the back, the other way round, or either side (picked per card each day). Other card types are always asked as written.',
          seg('direction', [
            { v: 'front', label: 'Front → back' },
            { v: 'back', label: 'Back → front' },
            { v: 'both', label: 'Both' },
          ]),
        )}
        <div className="set-row so-row">
          <div>
            <b>
              Card types{!typesMine && <span className="so-from">{fromLabel('types')}</span>}
            </b>
            <p className="muted">Only these types are studied; the others wait.</p>
          </div>
          <span className="so-ctl">
            {reset('types')}
            <span className="so-chips">
              {(['basic', 'mc', 'gap', 'tf'] as CardType[]).map((t) => (
                <button key={t} className={`so-chip ${typeOn.has(t) ? 'on' : ''} ${typesMine ? '' : 'inh'}`} aria-pressed={typeOn.has(t)} onClick={() => toggleType(t)}>
                  {TYPE_LABEL[t]}
                </button>
              ))}
            </span>
          </span>
        </div>
        {row(
          'gapModes',
          'Gap texts accept',
          'These differences don’t count as mistakes. Other accepted answers are written on the card itself.',
          <span className="so-chips">
            {GAP_MODES.map((m) => {
              const modes = resolveOption(data, owner, 'gapModes').value;
              const on = modes.includes(m.id);
              return (
                <button key={m.id} className={`so-chip ${on ? 'on' : ''} ${own.gapModes ? '' : 'inh'}`} aria-pressed={on} title={m.hint} onClick={() => set({ gapModes: on ? modes.filter((x) => x !== m.id) : [...modes, m.id] })}>
                  {m.label}
                </button>
              );
            })}
          </span>,
        )}
        {row(
          'leechLapses',
          'Set aside hard cards',
          <>
            A card forgotten this many times is left out of reviews until you bring it back. 0 = never.
            {aside > 0 && (
              <button className="so-link so-aside" onClick={() => openSetAside(isRoot ? '' : owner)}>
                Show {aside === 1 ? 'the card' : `the ${aside} cards`} set aside
              </button>
            )}
          </>,
          num('leechLapses', { min: 0, max: 99, unit: 'lapses' }),
        )}

        <h3 className="so-sec">Read aloud</h3>
        {row(
          'speak',
          'Read cards aloud',
          <>
            The device’s own voices (button or S).
            {silent.length > 0 && (
              <span className="so-voice">
                No {silent.map(langName).join(' or ')} voice on this device. Get one in System Settings → Accessibility → Spoken Content.
              </span>
            )}
          </>,
          seg('speak', [
            { v: 'button', label: 'Button' },
            { v: 'front', label: 'Front' },
            { v: 'back', label: 'Back' },
            { v: 'both', label: 'Both' },
            { v: 'off', label: 'Off' },
          ]),
        )}
        {row(
          'speakLang',
          'Language',
          'Automatic goes by the writing. Choose one for a set in Latin letters.',
          <select className="so-lang" aria-label="speakLang" value={lang} onChange={(e) => set({ speakLang: e.target.value })}>
            <option value="auto">Automatic</option>
            {SPEECH_LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>,
        )}
        {row(
          'pinyin',
          'Pinyin',
          'Above Chinese characters.',
          seg('pinyin', [
            { v: 'off', label: 'Never' },
            { v: 'answer', label: 'With the answer' },
            { v: 'always', label: 'Always' },
          ]),
        )}

        <button className={`so-more ${advanced ? 'open' : ''}`} onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>
          <Icon name="chevronRight" size={14} /> Timing{Object.values(sched).some((v) => v !== undefined) ? ' · changed' : ''}
        </button>
        {advanced && (
          <div ref={(el) => { if (el && openTiming) { openTiming = false; el.scrollIntoView({ block: 'start' }); } }}>
            <MethodRow owner={owner} row={row} seg={seg('method', [
              { v: 'classic', label: 'Present' },
              { v: 'fsrs', label: 'Newer (FSRS)' },
            ])} />
            {fsrs && row('keepPercent', 'Remember', 'A card comes back when the chance that you still know it has fallen to this. Higher means more reviews.', num('keepPercent', { min: 70, max: 97, unit: '%' }))}
            {row(
              'spread',
              'Spread cards learned together',
              'Moves each card’s day by a few percent, so a set learned in one go doesn’t come back all at once.',
              <button role="switch" aria-checked={spread} aria-label="Spread cards learned together" className={`switch ${spread ? 'on' : ''}`} onClick={() => set({ spread: !spread })} />,
            )}
            {row('againMinutes', '“Again” brings a card back after', 'Minutes, within the same session.', num('againMinutes', { min: 1, max: 1440, unit: 'min' }))}
            {row('hardMinutes', '“Hard” on a new card', 'Minutes until it comes back.', num('hardMinutes', { min: 1, max: 1440, unit: 'min' }))}
            {!fsrs && row('graduatingDays', '“Good” on a new card', 'Days until it is due again.', num('graduatingDays', { min: 1, max: 365, unit: 'days' }))}
            {!fsrs && row('easyDays', '“Easy” on a new card', 'Days until it is due again.', num('easyDays', { min: 1, max: 365, unit: 'days' }))}
            {!fsrs && row('intervalPercent', 'Interval strength', 'Every interval is multiplied by this. Below 100 % you see cards more often (before an exam), above less often.', num('intervalPercent', { min: 50, max: 300, unit: '%' }))}
            {row('maxDays', 'Longest interval', 'No card waits longer than this.', num('maxDays', { min: 1, max: 36500, unit: 'days' }))}
            <p className="so-preview muted">
              A new card now: {(['Again', 'Hard', 'Good', 'Easy'] as const).map((w, i) => `${w} ${cardLabel(sample.d, sample.c, (i + 1) as Grade)}`).join(' · ')}
            </p>
          </div>
        )}

        {isRoot && (
          <>
            <h3 className="so-sec">Card look</h3>
            <HighlightSettings />
            <AudioSettings />
          </>
        )}

        <div className="modal-acts so-acts">
          {below.length > 0 && (
            <button
              className="btn ghost small"
              title={below.map((o) => ownerTitle(data, o)).join(', ')}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Use these options everywhere inside?`,
                  body: `${below.length} ${below.length === 1 ? 'set or superset' : 'sets and supersets'} inside ${isRoot ? 'your library' : `“${ownerTitle(data, owner)}”`} set${below.length === 1 ? 's' : ''} options of ${below.length === 1 ? 'its' : 'their'} own. They will inherit everything from here instead.`,
                  ok: 'Use these everywhere',
                });
                if (ok) update((d) => below.reduce((acc, o) => resetOptions(acc, o), d));
              }}
            >
              Override {below.length} inside
            </button>
          )}
          {ownCount > 0 && (
            <button className="btn ghost small" onClick={() => update((d) => resetOptions(d, owner))}>
              {isRoot ? 'Back to defaults' : `Inherit everything`}
            </button>
          )}
          <span className="so-spacer" />
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** which schedule, with the test on the user's own ratings before a switch */
function MethodRow({ owner, row, seg }: { owner: OptionsOwner; row: (k: StudyKey, t: string, d: ReactNode, c: ReactNode) => ReactNode; seg: ReactNode }) {
  const { data } = useStore();
  const test = useMemo(() => compareSchedules(data, (id) => effectiveOptions(data, id)), [data]);
  const max = Math.max(test.nowOff, test.fsrsOff, 1);
  return (
    <>
      {row('method', 'Schedule', 'The newer one (FSRS) estimates how well you know each card from all its ratings. Due dates stay; it applies from each card’s next answer, and you can switch back any time.', seg)}
      <div className="so-test" data-owner={owner}>
        {test.better !== 'few' && (
          <div className="so-off">
            {(
              [
                ['Present', test.nowOff],
                ['Newer', test.fsrsOff],
              ] as const
            ).map(([name, off]) => (
              <div key={name}>
                <span>{name}</span>
                <i style={{ width: `${Math.max(2, (off / max) * 100)}%` }} />
                <b>{off.toFixed(1)}</b>
              </div>
            ))}
            <small>How far each schedule’s expectation was from your real answers, in points of 100. Shorter is better.</small>
          </div>
        )}
        <p>{testText(test)}</p>
        {test.better === 'few' && test.answers > 0 && <progress max={ENOUGH_ANSWERS} value={test.answers} />}
      </div>
    </>
  );
}

/** sets and supersets below an owner that set options themselves */
function belowWithOptions(d: Dataset, owner: OptionsOwner): OptionsOwner[] {
  if (owner !== 'root' && !owner.startsWith('g:')) return [];
  const has = (o?: StudyOptions) => !!o && Object.keys(o).length > 0;
  if (owner === 'root') return [...d.deckGroups.filter((g) => has(g.study)).map((g) => `g:${g.id}`), ...d.decks.filter((k) => has(k.study)).map((k) => k.id)];
  const gid = owner.slice(2);
  const groups = [...subtreeGroupIds(d, gid)].filter((id) => id !== gid);
  return [
    ...d.deckGroups.filter((g) => groups.includes(g.id) && has(g.study)).map((g) => `g:${g.id}`),
    ...decksInGroup(d, gid)
      .filter((k) => has(k.study))
      .map((k) => k.id),
  ];
}

/** "Uni › Semester 3" for the line under a set's name */
export const ownerPath = (d: Dataset, owner: OptionsOwner) =>
  owner === 'root'
    ? ''
    : groupPath(d, owner.startsWith('g:') ? d.deckGroups.find((g) => g.id === owner.slice(2))?.parentId : d.decks.find((k) => k.id === owner)?.groupId)
        .map((g) => g.title)
        .join(' › ');

/* ------------------------------------------------------------------ audio */

export const audioModeText = (mode: 'auto' | 'manual') =>
  mode === 'auto'
    ? 'Play automatically: a side’s audio plays as soon as it is shown. Replay it with the button on the card or R.'
    : 'Play manually: audio plays only when you press the play button on the card (or R).';
export const AUDIO_RESTORE_TEXT =
  'Anki cards imported before MyStudy kept audio lost their sounds. Choose the same Anki file again to give them back; nothing else on the cards changes.';

/** Automatically | Manually (ui 'cards.audio', default automatically) */
export function AudioModePick() {
  const { ui, setUi } = useUi();
  const mode = audioMode(ui);
  return (
    <div className="seg-pick" role="radiogroup" aria-label="Audio">
      {(['auto', 'manual'] as const).map((m) => (
        <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setUi('cards.audio', m)}>
          {m === 'auto' ? 'Automatically' : 'Manually'}
        </button>
      ))}
    </div>
  );
}

/** choose an Anki file → sounds back on the cards imported from it before audio was kept (lib/ankiAudio.ts) */
export function AudioRestoreButton() {
  const { ui } = useUi();
  const { data, update } = useStore();
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const [f] = await pickFiles('.apkg,.colpkg', false);
    if (!f) return;
    setBusy(true);
    try {
      toast(await restoreSoundsFromFile(f, ankiLayouts(ui), data, update));
    } catch (e) {
      toast(`Could not read the file: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="btn" onClick={() => void pick()} disabled={busy}>
      <Icon name="sound" size={14} /> {busy ? 'Adding…' : 'Choose Anki file…'}
    </button>
  );
}

/** the audio rows under Card look */
export function AudioSettings() {
  const { ui } = useUi();
  return (
    <>
      <div className="set-row">
        <div>
          <b>Audio</b>
          <p className="muted">{audioModeText(audioMode(ui))}</p>
        </div>
        <AudioModePick />
      </div>
      <div className="set-row">
        <div>
          <b>Audio for cards imported earlier</b>
          <p className="muted">{AUDIO_RESTORE_TEXT}</p>
        </div>
        <AudioRestoreButton />
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ highlights (moved here from Settings) */

/** how ==highlights== appear on cards (components/HighlightSweep.tsx) */
export function HighlightSettings() {
  const { ui, setUi } = useUi();
  const { style, stretch, speed } = useHighlightPrefs();
  return (
    <>
      <div className="set-row">
        <div>
          <b>Highlights</b>
          <p className="muted">
            {style === 'marker'
              ? 'Marker: highlights are drawn in like a marker the first time you see a card.'
              : 'Reveal: highlights start hidden; an invisible cursor reads through the card and colours each highlighted word with a shimmer.'}
          </p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Highlight style">
          {(['marker', 'reveal'] as const).map((s) => (
            <button key={s} role="radio" aria-checked={style === s} className={style === s ? 'on' : ''} onClick={() => setUi('cards.hlStyle', s)}>
              {s === 'marker' ? 'Marker' : 'Reveal'}
            </button>
          ))}
        </div>
      </div>
      {style === 'reveal' && (
        <>
          <div className="set-row">
            <div>
              <b>Stretch letters</b>
              <p className="muted">The letter under the cursor is pulled up and squeezed a little, then springs back.</p>
            </div>
            <button role="switch" aria-checked={stretch} aria-label="Stretch letters" className={`switch ${stretch ? 'on' : ''}`} onClick={() => setUi('cards.hlStretch', stretch ? '0' : '1')} />
          </div>
          <div className="set-row">
            <div>
              <b>Cursor speed</b>
              <p className="muted">{speed} letters per second{ui['cards.hlSpeed'] ? '' : ' (default)'}.</p>
            </div>
            <input className="set-range" type="range" min={15} max={180} step={5} value={speed} onChange={(e) => setUi('cards.hlSpeed', e.target.value)} aria-label="Cursor speed" />
          </div>
          <div className="set-row col">
            <HighlightPreview key={`${stretch}-${speed}`} />
          </div>
        </>
      )}
    </>
  );
}

function HighlightPreview() {
  const [n, setN] = useState(0);
  const card = useMemo(
    () => ({ id: `preview-${n}`, deckId: '', type: 'basic' as const, front: 'The enzyme =={green}RuBisCO== fixes ==carbon dioxide== in the ==Calvin cycle==.', srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, createdAt: 0 }),
    [n],
  );
  return (
    <div className="hl-preview">
      <CardView card={card} />
      <button className="btn ghost small" onClick={() => setN(n + 1)}>
        Play again
      </button>
    </div>
  );
}
