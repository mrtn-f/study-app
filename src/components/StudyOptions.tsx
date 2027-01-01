/*
 * Flashcards → Review options: the options of "All sets", one superset or one set (lib/studyOptions.ts).
 * Open with openStudyOptions(owner): 'root', 'g:<superset id>' or a set id (⚙ on the Flashcards page, ⌘K).
 *
 * A value set here is the level's own; an empty field / dimmed choice shows what it inherits and from where. Daily
 * limits are budgets for everything below the level that sets them. "All sets" also holds how highlights appear on
 * cards (ui 'cards.hl*', HighlightSweep.tsx).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { TypedHints } from './TypedHints';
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
  dropDefaults,
  dropUsualToday,
  generalLimit,
  isNoLimit,
  limitFor,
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
import { LimitField, MenuField, NumField, limitText } from './LimitField';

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
  // a value equal to what the level would have anyway is not kept, so choosing the default again removes the ↺
  const set = (patch: Partial<Record<StudyKey, unknown>>) => update((d) => setOptions(d, owner, dropDefaults(d, owner, sanitizeOptions(patch))));
  const setToday = (patch: Partial<Record<LimitKey, number | undefined>>) => update((d) => setTodayLimits(d, owner, dropUsualToday(d, owner, patch)));
  const [modal, setModal] = useState<HTMLDivElement | null>(null);
  const chain = ownerChain(data, owner);
  const parents = chain.slice(1);
  const scope = isRoot ? '' : owner;
  const queue = queueFor(data, scope);
  const aside = setAside(data, scope).length;
  const freshToday = queue.filter(isNew).length;

  /** where an inherited value comes from (tooltip on the row) */
  const fromLabel = (key: StudyKey) => {
    if (key === 'newPerDay' || key === 'reviewsPerDay') return isRoot ? '' : isGroup ? 'No limit of its own: its sets bring theirs' : 'The general limit';
    const r = resolveOption(data, owner, key);
    if (r.from === owner) return '';
    return r.from ? `From ${ownerTitle(data, r.from)}` : '';
  };
  const isGroup = owner.startsWith('g:');
  /** a level's own value, removable with the ↺ beside it */
  const mineOf = (key: StudyKey) => own[key] !== undefined && !(isRoot && key === 'newPerDay' && own.newPerDay === STUDY_DEFAULTS.newPerDay);
  const reset = (key: StudyKey, onReset = () => set({ [key]: undefined })) =>
    mineOf(key) ? (
      <button className="so-reset" data-hint={isRoot ? 'Back to the default' : 'Back to the inherited value'} aria-label="Reset" onClick={onReset}>
        <Icon name="undo" size={13} />
      </button>
    ) : (
      <span className="so-reset-gap" />
    );

  // sets / supersets below that set options themselves (only for supersets and All sets)
  const below = belowWithOptions(data, owner);

  /** one row: label left (hint + where an inherited value comes from as a tooltip), control right */
  const row = (key: StudyKey, title: string, hint: string, control: ReactNode, extra?: ReactNode) => {
    const from = own[key] === undefined ? fromLabel(key) : '';
    return (
      <div className="so-row" key={key} data-hint={[hint, from].filter(Boolean).join(' · ')}>
        <span className="so-label">
          {title}
          {extra}
        </span>
        <span className="so-ctl">
          {reset(key)}
          {control}
        </span>
      </div>
    );
  };

  const num = (key: StudyKey, choices: number[], unit?: string, optionLabel?: (v: number) => string) => (
    <NumField
      value={own[key] as number | undefined}
      ghost={(() => {
        const v = resolveOption(data, owner, key).value as number;
        return optionLabel ? optionLabel(v) : String(v);
      })()}
      label={String(key)}
      choices={choices}
      unit={unit}
      optionLabel={optionLabel}
      text={(v) => (v === undefined ? '' : optionLabel ? optionLabel(v) : String(v))}
      parse={(t) => (t.trim() === '' ? undefined : /^\d{1,5}$/.test(t.trim()) ? Number(t.trim()) : optionLabel && t.trim().toLowerCase() === optionLabel(0).toLowerCase() ? 0 : null)}
      onChange={(v) => set({ [key]: v })}
    />
  );

  const seg = <V extends string | boolean>(key: StudyKey, choices: { v: V; label: string }[]) => {
    const r = resolveOption(data, owner, key);
    const mine = own[key] !== undefined;
    return (
      <div className="seg-pick" role="radiogroup" aria-label={String(key)}>
        {choices.map((c) => (
          <button key={String(c.v)} role="radio" aria-checked={r.value === c.v} className={r.value === c.v ? (mine ? 'on' : 'on inh') : ''} onClick={() => set({ [key]: c.v })}>
            {c.label}
          </button>
        ))}
      </div>
    );
  };
  /** several at once, same look as the single choices */
  const multi = <V extends string>(key: StudyKey, choices: { v: V; label: string; hint?: string }[], min = 0) => {
    const cur = resolveOption(data, owner, key).value as V[];
    const mine = own[key] !== undefined;
    return (
      <div className="seg-pick so-multi" role="group" aria-label={String(key)}>
        {choices.map((c) => {
          const on = cur.includes(c.v);
          return (
            <button
              key={c.v}
              aria-pressed={on}
              data-hint={c.hint}
              className={on ? (mine ? 'on' : 'on inh') : ''}
              onClick={() => {
                const next = on ? cur.filter((x) => x !== c.v) : [...cur, c.v];
                if (next.length >= min) set({ [key]: next });
              }}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    );
  };

  /* daily limits: every set has the general one unless it sets its own; a superset with one decides over its sets */
  const limitWord = (key: LimitKey, v: number | undefined) => (v === undefined || !Number.isFinite(v) || isNoLimit(key, v) ? 'no limit' : `${v}`);
  /** the faint number an empty field shows: a set's general limit, a superset's what its sets add up to */
  const ghost = (key: LimitKey) => {
    const v = isGroup ? groupTotal(data, owner.slice(2), key) : generalLimit(data, key);
    return Number.isFinite(v) ? String(v) : '–';
  };
  const today = todayLimits(data, owner);
  const todaySet = today.newPerDay !== undefined || today.reviewsPerDay !== undefined;
  const limitHint = (key: LimitKey) =>
    isRoot
      ? 'The default for every set and its starting value; sets with their own number keep it. – = no limit.'
      : isGroup
        ? 'Empty = what its sets add up to. A number here decides over every set inside. – = no limit.'
        : `Empty = the general limit (${limitWord(key, generalLimit(data, key))}). – = no limit.`;
  const limitRow = (key: LimitKey, title: string) => {
    if (limitScope === 'general')
      return row(key, title, limitHint(key), <LimitField limit={key} value={own[key] as number | undefined} ghost={ghost(key)} label={title} onChange={(v) => set({ [key]: v })} />, today[key] !== undefined && <span className="so-tag">today {limitWord(key, today[key])}</span>);
    const mine = today[key];
    const usual = own[key] !== undefined ? limitText(key, own[key] as number) || '–' : ghost(key);
    return (
      <div className="so-row" key={key} data-hint="Only for today; tomorrow the usual limit is back. – = no limit.">
        <span className="so-label">
          {title}
          <span className="so-tag">today</span>
        </span>
        <span className="so-ctl">
          {mine !== undefined ? (
            <button className="so-reset" data-hint="Back to the usual limit" aria-label="Reset" onClick={() => setToday({ [key]: undefined })}>
              <Icon name="undo" size={13} />
            </button>
          ) : (
            <span className="so-reset-gap" />
          )}
          <LimitField limit={key} value={mine} ghost={usual} label={`${title} today`} onChange={(v) => setToday({ [key]: v })} />
        </span>
      </div>
    );
  };

  // the languages these cards are read in, and those without a voice here
  const lang = resolveOption(data, owner, 'speakLang').value;
  const scopeDecks = isRoot ? null : new Set(isGroup ? decksInGroup(data, owner.slice(2)).map((k) => k.id) : [owner]);
  const langs =
    lang !== 'auto'
      ? [lang]
      : [...new Set(data.cards.filter((c) => !scopeDecks || scopeDecks.has(c.deckId)).flatMap((c) => (['front', 'back'] as const).flatMap((s) => readable(sideWords(c, s))?.lang ?? [])))];
  const silent = resolveOption(data, owner, 'speak').value === 'off' ? [] : langs.filter((l) => !pickVoice(voices, l));

  const timingKeys: StudyKey[] = ['method', 'keepPercent', 'spread', 'againMinutes', 'hardMinutes', 'graduatingDays', 'easyDays', 'intervalPercent', 'maxDays'];
  const ownCount = Object.keys(own).filter((k) => !(isRoot && k === 'newPerDay' && own.newPerDay === STUDY_DEFAULTS.newPerDay)).length + (todaySet ? 1 : 0);
  const fsrs = resolveOption(data, owner, 'method').value === 'fsrs';
  /** a new card in this set, for the line under Timing */
  const sample = { c: { id: 'sample', deckId: 'sample', srs: newSrs() } as Card, d: { ...data, decks: [{ id: 'sample', study: effectiveOptions(data, owner) } as Deck], cards: [] } };
  const resetAll = async () => {
    const ok = await confirmDialog({
      title: isRoot ? 'Reset to the defaults?' : `Reset “${ownerTitle(data, owner)}” to default?`,
      body: isRoot ? 'All sets go back to the built-in options (10 new cards a day, no review limit, …). Sets and supersets with options of their own keep them.' : `Its own options go, and it uses ${parents.length > 1 ? `those of ${ownerTitle(data, parents[0])}` : 'the general options'} again.`,
      ok: 'Reset',
    });
    if (ok) update((d) => resetOptions(d, owner));
  };
  const section = (title: string, rows: ReactNode, extra?: ReactNode) => (
    <section className="so-group">
      <header>
        <h3>{title}</h3>
        {extra}
      </header>
      {rows}
    </section>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal so-modal" role="dialog" aria-label="Review options" ref={setModal}>
        <TypedHints root={modal} />
        <div className="so-head">
          <div>
            <p className="eyebrow">{isRoot ? 'REVIEW OPTIONS · DEFAULT FOR EVERY SET' : 'REVIEW OPTIONS'}</p>
            <h2>{isRoot ? 'All sets' : ownerTitle(data, owner)}</h2>
            {!isRoot && (
              <p className="so-path">
                {parents
                  .slice()
                  .reverse()
                  .map((o, i) => (
                    <span key={o}>
                      {i > 0 && <span className="so-sep">›</span>}
                      <button className="so-link" onClick={() => onOwner(o)}>
                        {ownerTitle(data, o)}
                      </button>
                    </span>
                  ))}
              </p>
            )}
          </div>
          <span className="so-today" data-hint="Cards to study today with these options">
            <b>{queue.length}</b> today{freshToday ? ` · ${freshToday} new` : ''}
          </span>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="so-body">
          {section(
            'Daily limits',
            <>
              {limitRow('newPerDay', 'New cards')}
              {limitRow('reviewsPerDay', 'Reviews')}
            </>,
            <div className="seg-pick so-scope" role="radiogroup" aria-label="Change limits for" data-hint="Every day: the usual limits. Only today: more or fewer cards just for today; tomorrow the usual limits are back.">
              <button role="radio" aria-checked={limitScope === 'general'} className={limitScope === 'general' ? 'on' : ''} onClick={() => setLimitScope('general')}>
                Every day
              </button>
              <button role="radio" aria-checked={limitScope === 'today'} className={limitScope === 'today' ? 'on' : ''} onClick={() => setLimitScope('today')}>
                Only today{todaySet ? ' •' : ''}
              </button>
            </div>,
          )}

          {section(
            'Order',
            <>
              {row('newOrder', 'New cards', 'As added: in the order you made them. Random: a new shuffle every day.', seg('newOrder', [
                { v: 'added', label: 'As added' },
                { v: 'random', label: 'Random' },
              ]))}
              {row('reviewOrder', 'Reviews', 'Due: the longest waiting first. Hardest: the cards you struggle with most first. By set: one set after the other.', seg('reviewOrder', [
                { v: 'due', label: 'Due' },
                { v: 'random', label: 'Random' },
                { v: 'hardest', label: 'Hardest' },
                { v: 'set', label: 'By set' },
              ]))}
              {row('newMix', 'New cards come', 'Where the new cards go in a session: after the reviews, before them, or spread between them.', seg('newMix', [
                { v: 'after', label: 'After' },
                { v: 'before', label: 'Before' },
                { v: 'mixed', label: 'Mixed' },
              ]))}
            </>,
          )}

          {section(
            'Cards',
            <>
              {row('direction', 'Question cards', 'Which side is asked. Both: a side is picked for every card each day.', seg('direction', [
                { v: 'front', label: 'Front → back' },
                { v: 'back', label: 'Back → front' },
                { v: 'both', label: 'Both' },
              ]))}
              {row('types', 'Card types', 'Only cards of these types come up in reviews.', multi('types', (['basic', 'mc', 'gap', 'tf'] as CardType[]).map((t) => ({ v: t, label: TYPE_LABEL[t] })), 1))}
              {row('gapModes', 'Gaps accept', 'Differences in a typed gap answer that don’t count as mistakes.', multi('gapModes', GAP_MODES.map((m) => ({ v: m.id, label: m.label, hint: m.hint }))))}
              {row(
                'leechLapses',
                'Set aside after',
                'A card forgotten this many times leaves the reviews until you bring it back',
                num('leechLapses', [0, 4, 6, 8, 12], 'lapses', (v) => (v === 0 ? 'Never' : String(v))),
                aside > 0 && (
                  <button className="so-link so-tag-link" onClick={() => openSetAside(isRoot ? '' : owner)}>
                    {aside} set aside
                  </button>
                ),
              )}
            </>,
          )}

          {section(
            'Read aloud',
            <>
              {row('speak', 'Read aloud', 'Read cards with the device’s voices: on the button (or S), or on their own when a side appears.', seg('speak', [
                { v: 'button', label: 'Button' },
                { v: 'front', label: 'Front' },
                { v: 'back', label: 'Back' },
                { v: 'both', label: 'Both' },
                { v: 'off', label: 'Off' },
              ]))}
              {row(
                'speakLang',
                'Language',
                'Automatic picks the language from the writing on each card.',
                <MenuField value={lang} inherited={own.speakLang === undefined} label="Language" opts={[{ v: 'auto', label: 'Automatic' }, ...SPEECH_LANGS.map((l) => ({ v: l.id, label: l.name }))]} onChange={(v) => set({ speakLang: v })} />,
              )}
              {row('pinyin', 'Pinyin', 'Pinyin above Chinese characters.', seg('pinyin', [
                { v: 'off', label: 'Never' },
                { v: 'answer', label: 'With answer' },
                { v: 'always', label: 'Always' },
              ]))}
              {silent.length > 0 && <p className="so-note">No {silent.map(langName).join(' or ')} voice on this device: System Settings → Accessibility → Spoken Content.</p>}
            </>,
          )}

          <section className="so-group">
            <button className={`so-fold ${advanced ? 'open' : ''}`} onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>
              <h3>Timing</h3>
              {timingKeys.some((k) => own[k] !== undefined) && <span className="so-tag">changed</span>}
              <Icon name="chevronRight" size={14} />
            </button>
            {advanced && (
              <div ref={(el) => { if (el && openTiming) { openTiming = false; el.scrollIntoView({ block: 'start' }); } }}>
                <MethodRow owner={owner} row={row} seg={seg('method', [
                  { v: 'classic', label: 'Classic' },
                  { v: 'fsrs', label: 'Newer (FSRS)' },
                ])} />
                {fsrs && row('keepPercent', 'Remember', 'A card comes back when the chance you still know it falls to this', num('keepPercent', [80, 85, 90, 95], '%'))}
                {row('spread', 'Spread cards', 'Moves each due day a little so cards learned together don’t return together', seg('spread', [
                  { v: true, label: 'On' },
                  { v: false, label: 'Off' },
                ]))}
                {row('againMinutes', '“Again” back after', 'A card you pressed “Again” on comes back this many minutes later, in the same session.', num('againMinutes', [1, 5, 10, 15, 30], 'min'))}
                {row('hardMinutes', '“Hard” on a new card', 'A new card you pressed “Hard” on comes back after this long.', num('hardMinutes', [5, 8, 10, 15, 30], 'min'))}
                {!fsrs && row('graduatingDays', '“Good” on a new card', 'A new card you pressed “Good” on is due again after this many days.', num('graduatingDays', [1, 2, 3], 'days'))}
                {!fsrs && row('easyDays', '“Easy” on a new card', 'A new card you pressed “Easy” on is due again after this many days.', num('easyDays', [3, 4, 5, 7], 'days'))}
                {!fsrs && row('intervalPercent', 'Interval strength', 'Below 100 % cards come back sooner (before an exam), above 100 % later.', num('intervalPercent', [80, 90, 100, 110, 125, 150], '%'))}
                {row('maxDays', 'Longest interval', 'No card waits longer than this between reviews.', num('maxDays', [180, 365, 730, 1825, 3650], 'days'))}
                <p className="so-note">
                  A new card now: {(['Again', 'Hard', 'Good', 'Easy'] as const).map((w, i) => `${w} ${cardLabel(sample.d, sample.c, (i + 1) as Grade)}`).join(' · ')}
                </p>
              </div>
            )}
          </section>

          {isRoot && section('Card look', <CardLookRows />)}
        </div>

        <div className="modal-acts so-acts">
          <button className="btn ghost small" disabled={ownCount === 0} onClick={() => void resetAll()}>
            <Icon name="undo" size={13} /> Reset to default
          </button>
          {below.length > 0 && (
            <button
              className="btn ghost small"
              title={below.map((o) => ownerTitle(data, o)).join(', ')}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Use these options everywhere inside?`,
                  body: `${below.length} ${below.length === 1 ? 'set or superset' : 'sets and supersets'} inside ${isRoot ? 'your library' : `“${ownerTitle(data, owner)}”`} set${below.length === 1 ? 's' : ''} options of ${below.length === 1 ? 'its' : 'their'} own. They will use these instead.`,
                  ok: 'Use these everywhere',
                });
                if (ok) update((d) => below.reduce((acc, o) => resetOptions(acc, o), d));
              }}
            >
              Apply to {below.length} inside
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

/** what a superset without its own limit gives: its sets' limits (and inner supersets' own) added up */
function groupTotal(d: Dataset, gid: string, key: LimitKey): number {
  let sum = 0;
  for (const k of d.decks) if (k.groupId === gid && !k.inactive) sum += limitFor(d, k.id, key) ?? 0;
  for (const g of d.deckGroups) if (g.parentId === gid) sum += limitFor(d, `g:${g.id}`, key) ?? groupTotal(d, g.id, key);
  return sum;
}

/** highlights and audio, only under All sets (per device) */
function CardLookRows() {
  const { ui, setUi } = useUi();
  const { style, stretch, speed } = useHighlightPrefs();
  const line = (title: string, hint: string, control: ReactNode) => (
    <div className="so-row" data-hint={hint}>
      <span className="so-label">
        {title}
      </span>
      <span className="so-ctl">
        <span className="so-reset-gap" />
        {control}
      </span>
    </div>
  );
  const pick = <V extends string>(value: V, set: (v: V) => void, choices: { v: V; label: string }[]) => (
    <div className="seg-pick" role="radiogroup">
      {choices.map((c) => (
        <button key={c.v} role="radio" aria-checked={value === c.v} className={value === c.v ? 'on' : ''} onClick={() => set(c.v)}>
          {c.label}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {line('Highlights', 'Marker draws them in the first time; Reveal lets a cursor read through and light them', pick(style, (v) => setUi('cards.hlStyle', v), [
        { v: 'marker', label: 'Marker' },
        { v: 'reveal', label: 'Reveal' },
      ]))}
      {style === 'reveal' && (
        <>
          {line('Stretch letters', 'The letter under the cursor springs up', pick(stretch ? 'on' : 'off', (v) => setUi('cards.hlStretch', v === 'on' ? '1' : '0'), [
            { v: 'on', label: 'On' },
            { v: 'off', label: 'Off' },
          ]))}
          {line('Cursor speed', `${speed} letters a second`, <input className="set-range" type="range" min={15} max={180} step={5} value={speed} onChange={(e) => setUi('cards.hlSpeed', e.target.value)} aria-label="Cursor speed" />)}
          <div className="so-row so-wide">
            <HighlightPreview key={`${stretch}-${speed}`} />
          </div>
        </>
      )}
      {line('Audio', audioModeText(audioMode(ui)), <AudioModePick />)}
      {line('Sounds of older Anki imports', AUDIO_RESTORE_TEXT, <AudioRestoreButton />)}
    </>
  );
}

/** which schedule, with the test on the user's own ratings before a switch */
function MethodRow({ owner, row, seg }: { owner: OptionsOwner; row: (k: StudyKey, t: string, hint: string, c: ReactNode) => ReactNode; seg: ReactNode }) {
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
                ['Classic', test.nowOff],
                ['Newer', test.fsrsOff],
              ] as const
            ).map(([name, off]) => (
              <div key={name}>
                <span>{name}</span>
                <i style={{ width: `${Math.max(2, (off / max) * 100)}%` }} />
                <b>{off.toFixed(1)}</b>
              </div>
            ))}
            <small>How far each was from your real answers. Shorter is better.</small>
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
