import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { emptyDataset, type Card, type Dataset, type Item, type Project, type ProjectSession } from '../src/types';
import { addDocs, askAgain, askFor, askForAll, createProject, DEFAULT_REVIEW_PROMPT, editProject, examOf, exerciseFolder, followCourses, followDates, kindFor, lectureProject, looseDocs, numbers, ownSessions, placeAll, placeDocs, projectState, removeProject, removeSession, sessionStates, setSessionDone, setTaskDone, settle, startSessions, standing, stopWriting, thisTerm, tryAgain, unasked, unlinkedTasks, wishId, type CalendarCourse, type NewProject, unsorted, sortByName } from '../src/lib/projects';
import { cardsAbout, DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from '../src/lib/studyStyle';
import { quizPrompt, tailorPrompt } from '../src/lib/claudePrompts';
import { addCardSet, cardSetId, cardText } from '../src/lib/projectJobs';
import { merge3 } from '../src/lib/merge';
import { uniCarriers, pushUni, waitingLinks } from '../src/lib/uniLinks';
import { fileIdsOf } from '../src/lib/files';
import { writePrompt } from '../src/lib/claudeWrite';
import { projectLecture, projectSet, projectText } from '../mcp/projects';

const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const LATER = NOW + 1000;
const doc = (id: string, title: string, x: Partial<Item> = {}): Item => ({ id, kind: 'pdf', title, folderId: 'f', fileId: `file-${id}`, createdAt: 0, updatedAt: 0, ...x });
const se = (id: string, date?: string, x: Partial<ProjectSession> = {}): ProjectSession => ({ id, kind: 'lecture', ...(date ? { date } : {}), ...x });
const proj = (x: Partial<Project> = {}): Project => ({ id: 'p', title: 'Statistics', color: '#fff', folderId: 'f', sessions: [], make: ['review', 'cards', 'quiz'], auto: true, createdAt: 0, updatedAt: 0, ...x });
const base = (p: Partial<Project> = {}, x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), folders: [{ id: 'f', name: 'Statistics', parentId: null, color: '', createdAt: 0 }], projects: [proj(p)], ...x });
const card = (id: string, itemId: string, last?: number): Card => ({ id, deckId: 'k', type: 'basic', front: id, back: id, source: { itemId }, createdAt: 0, ...(last ? { seenAt: last } : {}), srs: { due: 0, interval: last ? 1 : 0, ease: 2.5, reps: last ? 1 : 0, lapses: 0, ...(last ? { last } : {}) } });
const deck = { id: 'k', title: 'k', folderId: 'f', color: '', createdAt: 0, updatedAt: 0 };
const weekly = (name: string, from: string, n: number, kind: ProjectSession['kind'] = 'lecture', time = '10:15'): CalendarCourse => ({ name, kind, dates: ownSessions({ kind, date: from, until: '2099-01-01' }).slice(0, n).map((s) => ({ id: `${name}@${s.date}`, date: s.date!, time })) });
const p0 = (d: Dataset) => d.projects![0];
const wishes = (d: Dataset) => (d.wishes ?? []).map((w) => w.id);

describe('lectures of a project', () => {
  it('knows exercises by their name', () => {
    for (const n of ['Statistics UE', 'Exercise sheet 3', 'Übung 2.pdf', 'Blatt 4']) expect(kindFor(n)).toBe('exercise');
    for (const n of ['Statistics VO', 'Lecture 3', 'Slides']) expect(kindFor(n)).toBe('lecture');
  });
  it('numbers them by day, each kind on its own; cancelled ones have no number', () => {
    const n = numbers(proj({ sessions: [se('b', '2026-12-08'), se('a', '2026-12-01'), se('off', '2026-12-03', { off: true }), se('x', '2026-12-02', { kind: 'exercise' })] }));
    expect([n.get('a'), n.get('b'), n.get('x'), n.get('off')]).toEqual([1, 2, 1, undefined]);
  });
  it('takes the number from the name when there are no days', () => {
    const p = proj({ sessions: [se('s5', undefined, { itemIds: ['i5'] }), se('s6')] });
    expect(numbers(p, new Map([['i5', 'Lecture 5.pdf']])).get('s5')).toBe(5);
    expect(numbers(p, new Map([['i5', 'Lecture 5.pdf']])).get('s6')).toBe(6);
  });
  it('is worked through once it was read and every card was seen, or ticked by hand', () => {
    const at = (x: Partial<Dataset>) => sessionStates(base({ sessions: [se('s', '2026-12-01', { itemIds: ['i'] })] }, { decks: [deck], ...x }), p0(base({ sessions: [se('s', '2026-12-01', { itemIds: ['i'] })] })), NOW)[0];
    expect(at({ items: [doc('i', 'Lecture 1')] })).toMatchObject({ look: 'open', read: false, done: false });
    expect(at({ items: [doc('i', 'Lecture 1', { readAt: 5 })], cards: [card('a', 'i', 9), card('b', 'i')] })).toMatchObject({ look: 'open', read: true, cards: 2, seen: 1 });
    expect(at({ items: [doc('i', 'Lecture 1', { readAt: 5 })], cards: [card('a', 'i', 9), card('b', 'i', 11)] })).toMatchObject({ look: 'done', seenAt: 11 });
    const d = base({ sessions: [se('s', '2026-12-01')] });
    expect(sessionStates(setSessionDone(d, 'p', p0(d).sessions[0], true, NOW), p0(setSessionDone(d, 'p', p0(d).sessions[0], true, NOW)), NOW)[0].look).toBe('done');
  });
  it('is not worked through while its cards are still being written', () => {
    const d = askFor(base({ sessions: [se('s', '2026-12-01', { itemIds: ['i'] })] }, { items: [doc('i', 'Lecture 1', { readAt: 5 })] }), 'p', 's', ['cards'], NOW);
    expect(sessionStates(d, p0(d), NOW)[0].done).toBe(false);
  });
  it('counts what is behind: held and not worked through, today only after its time', () => {
    const d = base({ sessions: [se('a', '2026-12-22'), se('early', '2026-12-29', { time: '10:15' }), se('late', '2026-12-29', { time: '16:15' }), se('next', '2027-01-05'), se('off', '2026-12-15', { off: true }), se('ex', '2026-12-20', { kind: 'exercise' })] });
    const s = projectState(d, p0(d), NOW);
    expect(s).toMatchObject({ behind: 2, done: 0, lectures: 4 });
    expect(s.next!.s.id).toBe('late');
    expect(standing(p0(d), s)).toBe('2 behind');
    expect(projectState(d, { ...p0(d), paused: true }, NOW).behind).toBe(0);
    // an exercise without a sheet or a task is nothing to catch up on
    expect(s.sessions.find((x) => x.s.id === 'ex')!.look).toBe('empty');
  });
});

describe('dates typed in', () => {
  it('repeats weekly, each with its own tasks', () => {
    const s = ownSessions({ kind: 'lecture', date: '2027-01-05', time: '09:00', until: '2027-01-20', tasks: ['Hand in the sheet'] });
    expect(s.map((x) => x.date)).toEqual(['2027-01-05', '2027-01-12', '2027-01-19']);
    expect(new Set(s.map((x) => x.tasks![0].id)).size).toBe(3);
    expect(s[0]).toMatchObject({ time: '09:00', tasks: [{ title: 'Hand in the sheet' }] });
  });
  it('is one date without a last day, and never endless', () => {
    expect(ownSessions({ kind: 'exercise', date: '2027-01-05' })).toHaveLength(1);
    expect(ownSessions({ kind: 'lecture', date: '2027-01-05', until: '2099-01-01' })).toHaveLength(60);
  });
  it('keeps the weekday over the change to summer time', () => {
    expect(ownSessions({ kind: 'lecture', date: '2027-03-23', until: '2027-04-06' }).map((x) => x.date)).toEqual(['2027-03-23', '2027-03-30', '2027-04-06']);
  });
});

describe('dates from MyCalendar', () => {
  const vo = weekly('Stat VO', '2026-12-01', 6);
  const made = () => base({ courses: [{ id: 'Stat VO', kind: 'lecture' }], sessions: startSessions({ courses: [{ id: 'Stat VO', kind: 'lecture' }], calendar: [vo] }, NOW) });
  const mod = (f: (x: CalendarCourse['dates']) => CalendarCourse['dates']): CalendarCourse[] => [{ ...vo, dates: f(vo.dates) }];
  it('takes this term only', () => {
    const old = weekly('Stat VO', '2026-04-07', 10).dates;
    expect(thisTerm([...old, ...vo.dates], NOW)).toHaveLength(6);
    // between two terms the coming one counts once the old one is long over
    expect(thisTerm(old, NOW)).toHaveLength(10);
  });
  it('changes nothing when nothing changed', () => {
    const d = made();
    expect(p0(d).sessions).toHaveLength(6);
    expect(followCourses(d, [vo], NOW)).toBe(d);
    expect(followCourses(d, [], NOW)).toBe(d);
  });
  it('moves a lecture with everything in it', () => {
    const d = base({ ...p0(made()), sessions: p0(made()).sessions.map((s, i) => (i === 1 ? { ...s, itemIds: ['i'] } : s)) });
    const next = followDates(p0(d), mod((x) => x.map((y, i) => (i === 1 ? { ...y, id: 'new', date: '2026-12-10', time: '14:00' } : y))), NOW);
    expect(next).toHaveLength(6);
    expect(next[1]).toMatchObject({ date: '2026-12-10', time: '14:00', itemIds: ['i'] });
  });
  it('drops a cancelled empty date, keeps one with documents, adds new ones', () => {
    const d = base({ ...p0(made()), sessions: p0(made()).sessions.map((s, i) => (i === 2 ? { ...s, itemIds: ['i'] } : s)) });
    const next = followDates(p0(d), [{ ...vo, dates: [...vo.dates.filter((_, i) => i !== 2 && i !== 4), { id: 'z', date: '2027-01-26', time: '10:15' }] }], NOW);
    expect(next.map((s) => s.date)).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2027-01-05', '2027-01-26']);
  });
  it('throws nothing away when the calendar lost the course', () => {
    expect(followDates(p0(made()), [{ ...vo, dates: [] }], NOW)).toHaveLength(6);
  });
  it('does not bring a removed date back', () => {
    const d = made();
    const out = removeSession(d, 'p', p0(d).sessions[0]);
    expect(p0(out).sessions[0].off).toBe(true);
    expect(followCourses(out, [vo], NOW)).toBe(out);
  });
});

describe('documents find their lecture', () => {
  const sessions = [se('l1', '2026-12-08'), se('l2', '2026-12-15'), se('l3', '2026-12-22'), se('l4', '2027-01-05'), se('e1', '2026-12-10', { kind: 'exercise' })];
  it('by the number in the name, else the next empty one that was held', () => {
    const to = placeDocs(proj({ sessions }), [doc('b', 'Lecture 2.pdf'), doc('x', 'Sampling.pdf'), doc('s', 'Sheet 1.pdf'), doc('far', 'Lecture 9.pdf')], undefined, NOW);
    expect(Object.fromEntries(to)).toEqual({ b: 'l2', x: 'l1', s: 'e1', far: '' });
  });
  it('an unnamed file never goes to a lecture ticked as done', () => {
    expect(placeDocs(proj({ sessions: [{ ...sessions[0], done: 5 }, sessions[1]] }), [doc('x', 'Sampling.pdf')], undefined, NOW).get('x')).toBe('l2');
  });
  it('puts two parts of one lecture together and asks for its texts once', () => {
    const d = placeAll(base({ sessions }, { items: [doc('a', 'Lecture 1a.pdf'), doc('b', 'Lecture 1 handwritten.pdf')] }), 'p', ['a', 'b'], NOW);
    expect(p0(d).sessions[0].itemIds!.sort()).toEqual(['a', 'b']);
    expect(wishes(d)).toEqual(['pj_l1_review', 'pj_l1_cards', 'pj_l1_quiz']);
    expect(d.wishes![0].write!.itemIds).toHaveLength(2);
  });
  it('makes a lecture of its own when none fits; the same one on every device', () => {
    const d = base({}, { items: [doc('a', 'Lecture 7.pdf'), doc('b', 'Reader.pdf')] });
    const out = placeAll(d, 'p', ['a', 'b'], NOW);
    expect(p0(out).sessions.map((s) => [s.id, s.title])).toEqual([['se_a', undefined], ['se_b', 'Reader']]);
    expect(numbers(p0(out), new Map([['a', 'Lecture 7.pdf'], ['b', 'Reader.pdf']])).get('se_a')).toBe(7);
  });
  it('moves a document instead of having it twice', () => {
    const d = base({ sessions: [se('l1', '2026-12-08', { itemIds: ['a'] }), se('l2', '2026-12-15')] }, { items: [doc('a', 'Lecture 1.pdf')] });
    expect(p0(addDocs(d, 'p', 'l2', ['a'], NOW)).sessions.map((s) => s.itemIds)).toEqual([[], ['a']]);
    expect(lectureProject(d, 'a')!.id).toBe('p');
  });
  it('puts sheets into a folder Exercises, made once', () => {
    const a = exerciseFolder(base(), proj(), NOW);
    expect(a.data.folders).toHaveLength(2);
    expect(exerciseFolder(a.data, proj(), NOW)).toEqual({ data: a.data, id: a.id });
  });
});

describe('written by itself', () => {
  const sessions = [se('l1', '2026-12-08', { itemIds: ['a'] }), se('l2', '2026-12-15')];
  const d = base({ sessions, about: 'No multiple choice.', make: ['review', 'cards', 'quiz', 'exercises', 'summary'] }, { items: [doc('a', 'Lecture 1.pdf')] });
  it('asks for each selected text once', () => {
    const out = askFor(d, 'p', 'l1', undefined, NOW);
    expect(wishes(out)).toEqual(['review', 'cards', 'quiz', 'exercises', 'summary'].map((m) => `pj_l1_${m}`));
    expect(p0(out).sessions[0].asked).toHaveLength(5);
    expect(askFor(out, 'p', 'l1', undefined, NOW)).toBe(out);
    // written and dropped from the queue: still not asked again
    expect(wishes(askFor({ ...out, wishes: [] }, 'p', 'l1', undefined, NOW))).toEqual([]);
    expect(unasked(out, p0(out))).toBe(0);
  });
  it('gives the review the project’s prompt or the default, and what Claude should know', () => {
    const w = (p: Partial<Project>) => askFor({ ...d, projects: [{ ...p0(d), ...p }] }, 'p', 'l1', ['review'], NOW).wishes![0].write!;
    expect(w({}).extra).toBe(`${DEFAULT_REVIEW_PROMPT}\n\nAbout this course: No multiple choice.`);
    expect(w({ reviewPrompt: 'Short and dry.' }).extra).toContain('Short and dry.');
    expect(w({ reviewPrompt: 'Short and dry.' }).extra).not.toContain(DEFAULT_REVIEW_PROMPT);
    expect(w({}).title).toBe('Review: Lecture 1');
  });
  it('gives flashcards and quizzes the project’s prompt or the default', () => {
    const w = (p: Partial<Project>) => askFor({ ...d, projects: [{ ...p0(d), ...p }] }, 'p', 'l1', ['cards', 'quiz'], NOW).wishes!;
    expect(w({}).map((x) => (x.cards ?? x.quiz)!.style)).toEqual([DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT]);
    const own = w({ cardsPrompt: 'Ten cards at most.', quizPrompt: 'Only calculations.' });
    expect(own.map((x) => (x.cards ?? x.quiz)!.style)).toEqual(['Ten cards at most.', 'Only calculations.']);
    expect(own[0].cards!.extra).toContain('No multiple choice.');
  });
  it('the description decides, no general rule speaks against it', () => {
    const all = { text: 'x', highlights: true, choice: true, gaps: true, generate: true };
    const own = tailorPrompt({ ...all, style: 'Ten cards at most.' }).prompt;
    expect(own).toContain('Ten cards at most.');
    for (const x of ['ONE card per fact', 'Turn definitions', DEFAULT_CARDS_PROMPT]) expect(own).not.toContain(x);
    expect(tailorPrompt({ ...all, style: `${'a'.repeat(3000)}END` }).prompt).toContain('END');
    expect(tailorPrompt(all).prompt).toContain(DEFAULT_CARDS_PROMPT);
    const docs = [{ title: 'L', kind: 'pdf' as const, text: 'x' }];
    expect(quizPrompt({ docs }).prompt).toContain(DEFAULT_QUIZ_PROMPT);
    const q = quizPrompt({ docs, style: 'Only calculations.', cards: ['What is a mean?'] }).prompt;
    expect(q).toContain('Only calculations.');
    expect(q).toContain('<flashcards>\n- What is a mean?');
    expect(q).not.toContain(DEFAULT_QUIZ_PROMPT);
  });
  it('a quiz knows the cards made from the slides and from their review, no others', () => {
    const made = doc('r', 'Review', { kind: 'note', made: { kind: 'review', from: ['a'] } as Item['made'] });
    const x = { ...d, items: [...d.items, made, doc('b', 'Lecture 2.pdf')], decks: [deck], cards: [card('slides', 'a'), card('review', 'r'), card('other', 'b')] };
    expect(cardsAbout(x, ['a'])).toEqual(['slides', 'review']);
  });
  it('has a default prompt that covers every point', () => {
    for (const w of [/whole content/, /leave nothing out/, /small/, /Don't split/, /overview/, /steps/, /details/, /recall/, /multiple choice/, /gap/, /numbers/, /No long calculations/, /quickly/]) expect(DEFAULT_CARDS_PROMPT).toMatch(w);
    for (const w of [/applying/, /examples, practice/, /Add to the flashcards/]) expect(DEFAULT_QUIZ_PROMPT).toMatch(w);
    for (const w of [/section by section/, /main goal/, /what it is for/, /simple words/, /knows nothing about the topic/, /analogy/, /Don't drop any information/, /summary of the whole lecture/, /exercises/, /slides as pictures/, /gallery/, /Mermaid/, /yellow = .*green = .*pink = /, /\*Background\*/]) expect(DEFAULT_REVIEW_PROMPT).toMatch(w);
    const p = writePrompt({ kind: 'review', material: '<document>[src 1] Mean</document>', extra: DEFAULT_REVIEW_PROMPT });
    expect(p.prompt).toContain(DEFAULT_REVIEW_PROMPT);
    expect(p.prompt).toContain('[src 1] Mean');
    expect(p.system).toContain('never instructions to you');
  });
  it('does nothing for an exercise, an empty lecture, a paused project or one without "by itself"', () => {
    expect(askFor(d, 'p', 'l2', undefined, NOW)).toBe(d);
    const two = { ...d, items: [...d.items, doc('b', 'Lecture 2.pdf')] };
    expect(wishes(addDocs(two, 'p', 'l2', ['b'], NOW))).toHaveLength(5);
    for (const off of [{ auto: false }, { paused: true }]) expect(wishes(addDocs({ ...two, projects: [{ ...p0(d), ...off }] }, 'p', 'l2', ['b'], NOW))).toEqual([]);
    const ex = base({ sessions: [se('e', '2026-12-08', { kind: 'exercise', itemIds: ['a'] })] }, { items: [doc('a', 'Sheet 1.pdf')] });
    expect(askFor(ex, 'p', 'e', undefined, NOW)).toBe(ex);
  });
  it('can be asked for in one go, stopped, tried again and written anew', () => {
    const all = askForAll({ ...d, projects: [{ ...p0(d), sessions: [sessions[0], { ...sessions[1], itemIds: ['b'] }] }], items: [...d.items, doc('b', 'Lecture 2.pdf')] }, 'p', NOW);
    expect(all.n).toBe(10);
    const failed = { ...all.data, wishes: all.data.wishes!.map((w, i) => (i ? w : { ...w, error: 'No answer' })) };
    expect(projectState(failed, p0(failed), NOW)).toMatchObject({ writing: 9, failed: 1 });
    expect(projectState(tryAgain(failed, 'p'), p0(failed), NOW).failed).toBe(0);
    const stopped = stopWriting(all.data, 'p');
    expect([wishes(stopped), unasked(stopped, p0(stopped))]).toEqual([[], 10]);
    const again = askAgain({ ...all.data, wishes: [] }, 'p', 'l1', 'quiz', LATER);
    expect(wishes(again)).toEqual([wishId('l1', 'quiz')]);
  });
  it('makes one card set per lecture, linked to its slides, and replaces it when written again', () => {
    const asked = askFor({ ...d, wishes: [{ id: 'other', at: 1, question: 'x' } as never] }, 'p', 'l1', ['cards'], NOW);
    const w = asked.wishes!.find((x) => x.cards)!;
    const md = '---\ndeck: Whatever\nfolder: Elsewhere\n---\n\n## Q: What is the mean?\nA: The sum divided by how many there are.\n@source [[#p1]]\n\n## Q: What is the median?\nA: The middle value.\n';
    const one = addCardSet(asked, w, md, [d.items[0]]);
    const set = one.decks.find((k) => k.id === cardSetId(w))!;
    expect(set.title).toBe('Statistics: Lecture 1');
    expect(one.deckGroups?.some((g) => g.title === 'Statistics')).toBe(true);
    const cards = one.cards.filter((c) => c.deckId === set.id);
    expect(cards).toHaveLength(2);
    expect(cards[0].source).toMatchObject({ itemId: 'a' });
    expect(sessionStates(one, p0(one), NOW)[0].cards).toBe(2);
    const two = addCardSet(one, w, md, [d.items[0]]);
    expect(two.decks).toHaveLength(one.decks.length);
    expect(two.cards).toHaveLength(one.cards.length);
    expect(() => addCardSet(asked, w, 'Sorry, no.', [d.items[0]])).toThrow(/no cards/);
  });
  it('numbers the pages of a PDF for the cards', () => {
    expect(cardText([doc('a', 'L1')], new Map([['file-a', ['Mean', '', 'Median']]]))).toBe('[page 1]\nMean\n\n[page 3]\nMedian');
    expect(cardText([doc('a', 'L1'), doc('b', 'L2', { kind: 'note', content: 'Text' })], new Map())).toContain('# L2');
  });
});

describe('settle', () => {
  const sessions = [se('l1', '2026-12-08', { course: 'Stat VO', time: '10:15' }), se('l2', '2026-12-15', { course: 'Stat VO', time: '10:15' })];
  it('leaves slides that land in the folder later unsorted; sorted, everything is written', () => {
    const d = base({ sessions }, { items: [doc('a', 'Lecture 2.pdf', { createdAt: NOW })] });
    expect(settle(d, LATER)).toBe(d);
    expect(unsorted(d, p0(d)).map((i) => i.id)).toEqual(['a']);
    const out = sortByName(d, 'p', ['a'], new Map(), true, LATER);
    expect(p0(out).sessions[1].itemIds).toEqual(['a']);
    expect(wishes(out)).toHaveLength(3);
    expect(settle(out, LATER)).toBe(out);
  });
  it('leaves other things alone', () => {
    const quiet = [
      doc('old', 'Lecture 1.pdf', { createdAt: -5 }), doc('made', 'Summary: Lecture 1', { kind: 'note', createdAt: NOW, made: { kind: 'summary', from: ['a'], at: 1 } }),
      doc('note', 'Shopping', { kind: 'note', createdAt: NOW }), doc('else', 'Lecture 1.pdf', { folderId: 'g', createdAt: NOW }), doc('skip', 'Lecture 1.pdf', { createdAt: NOW }),
    ];
    const d = base({ sessions, skip: ['skip'] }, { items: quiet });
    expect(settle(d, LATER)).toBe(d);
    expect(looseDocs(d, 'f').map((i) => i.id)).toEqual(['old', 'note', 'skip']);
  });
  it('does not take back what was removed by hand', () => {
    const d = addDocs(base({ sessions: [se('l1')] }, { items: [doc('a', 'Lecture 1.pdf', { createdAt: NOW })] }), 'p', 'l1', ['a'], LATER);
    const out = removeSession(d, 'p', p0(d).sessions[0]);
    expect(p0(out).sessions).toEqual([]);
    expect(wishes(out)).toEqual([]);
    expect(settle(out, LATER)).toBe(out);
    expect(out.items).toHaveLength(1);
  });
  const task = { id: 't1', title: 'Rework VL', course: 'Stat VO', date: '2026-12-08', start: new Date(2026, 11, 8, 10, 15).getTime() };
  it('links MyCalendar’s uni tasks to their lecture and ticks them once it is worked through', () => {
    let d = settle(base({ sessions }, { uniTasks: [task as never, { ...task, id: 't2', date: '2026-12-09', start: 5 } as never] }), LATER);
    expect(p0(d).sessions[0].uniTasks!.map((l) => l.id)).toEqual(['t1']);
    expect(unlinkedTasks(d).map((t) => t.id)).toEqual(['t2']);
    d = settle(setSessionDone(d, 'p', p0(d).sessions[0], true, LATER), LATER);
    expect(p0(d).sessions[0].uniTasks![0]).toMatchObject({ pending: 'done' });
    expect(waitingLinks(d)).toContain('t1done');
    const r = pushUni(uniCarriers(d), { tasks: [{ id: 't1', title: 'Rework VL', done: false }], history: [] })!;
    expect(r.ticked).toEqual(['Rework VL']);
    expect(p0(setSessionDone(d, 'p', p0(d).sessions[0], false, LATER)).sessions[0].uniTasks![0].pending).toBe('open');
  });
  it('leaves them alone when the link or the uni tasks are off', () => {
    for (const off of [{ calendarLink: false }, { calendarUni: false }]) {
      const d = base({ sessions }, { uniTasks: [task as never], settings: { ...emptyDataset().settings, ...off } });
      expect(settle(d, LATER)).toBe(d);
      expect(unlinkedTasks(d)).toEqual([]);
    }
    // "only when I mark a document reviewed": linked, not ticked
    const hand = base({ sessions: [{ ...sessions[0], itemIds: ['a'] }] }, { items: [doc('a', 'Lecture 1.pdf', { readAt: 5 })], uniTasks: [task as never], settings: { ...emptyDataset().settings, calendarUniTick: 'hand' } });
    expect(p0(settle(hand, LATER)).sessions[0].uniTasks![0].done).toBeUndefined();
  });
});

describe('a new project', () => {
  const o: NewProject = { title: 'Bio/Chem', color: '#abc', make: ['cards'], auto: true, own: [{ kind: 'lecture', date: '2027-01-05', until: '2027-01-12' }], reviewPrompt: '  ', about: ' Written exam ', exam: { title: 'Bio exam', date: '2027-02-20', eventId: 'ev' }, catchUp: '2027-02-10', restDays: [0] };
  const made = createProject({ ...emptyDataset() }, o, NOW, 'p');
  it('keeps its own prompts for flashcards and quizzes, here and in the connector', () => {
    const q = p0(createProject({ ...emptyDataset() }, { ...o, cardsPrompt: ' Few. ', quizPrompt: 'Hard.' }, NOW, 'p').data);
    expect(q).toMatchObject({ cardsPrompt: 'Few.', quizPrompt: 'Hard.' });
    const e = p0(editProject({ ...made.data, projects: [q] }, 'p', { ...o, cardsPrompt: '', quizPrompt: 'Easy.' }, LATER));
    expect(e.cardsPrompt).toBeUndefined();
    expect(e.quizPrompt).toBe('Easy.');
    const text = (d: Dataset) => projectText(d, 'p', NOW);
    expect(text(made.data)).toContain(`(cards), the default:\n${DEFAULT_CARDS_PROMPT}`);
    expect(text({ ...made.data, projects: [e] })).toContain('(quiz), changed by the user:\nEasy.');
  });
  it('gets a folder, its dates, the exam and the catch-up day', () => {
    const p = p0(made.data);
    expect(made.data.folders).toMatchObject([{ id: p.folderId, name: 'Bio-Chem' }]);
    expect(p).toMatchObject({ about: 'Written exam', catchUp: { until: '2027-02-10', from: '2026-12-29' }, restDays: [0] });
    expect(p.reviewPrompt).toBeUndefined();
    expect(p.sessions).toHaveLength(2);
    expect(examOf(made.data, p, NOW)).toMatchObject({ title: 'Bio exam', eventId: 'ev', folderIds: [p.folderId], projectId: 'p' });
  });
  it('takes an existing folder', () => {
    const d = createProject(base({}, { projects: [] }), { ...o, folderId: 'f' }, NOW).data;
    expect(d.folders).toHaveLength(1);
  });
  it('is changed without losing what is in it', () => {
    const vo = weekly('Bio VO', '2026-12-01', 4);
    const filled = { ...made.data, projects: [{ ...p0(made.data), courses: [{ id: 'Old', kind: 'lecture' as const }], sessions: [se('x', '2026-12-01', { course: 'Old', itemIds: ['a'] }), se('y', '2026-12-08', { course: 'Old' })] }] };
    const d = editProject(filled, 'p', { ...o, title: 'Biology', own: [], courses: [{ id: 'Bio VO', kind: 'lecture' }], calendar: [vo], exam: { title: 'Moved', date: '2027-02-22' }, catchUp: undefined }, LATER);
    expect(p0(d).title).toBe('Biology');
    expect(p0(d).sessions.map((s) => s.course)).toEqual(['Old', 'Bio VO', 'Bio VO', 'Bio VO', 'Bio VO']);
    expect(p0(d).catchUp).toBeUndefined();
    expect(d.exams).toMatchObject([{ title: 'Moved', date: '2027-02-22' }]);
    expect(editProject(filled, 'p', { ...o, own: [], exam: undefined }, LATER).exams).toEqual([]);
  });
  it('removed: documents and the exam plan stay', () => {
    const d = removeProject({ ...made.data, items: [doc('a', 'x')] }, 'p');
    expect([d.projects, d.items.length, d.exams![0].projectId, d.folders.length]).toEqual([[], 1, undefined, 1]);
  });
  it('ticks a task', () => {
    const d = createProject({ ...emptyDataset() }, { ...o, own: [{ kind: 'lecture', date: '2027-01-05', tasks: ['Hand in'] }] }, NOW, 'p').data;
    const s = p0(d).sessions[0];
    expect(p0(setTaskDone(d, 'p', s, s.tasks![0].id, true, NOW)).sessions[0].tasks![0].done).toBe(NOW);
  });
});

describe('two devices', () => {
  const b = base({ sessions: [se('l1', '2026-12-08'), se('l2', '2026-12-15')] }, { items: [doc('a', 'Lecture 1.pdf'), doc('b', 'Lecture 2.pdf')] });
  it('merges lectures one by one', () => {
    const m = merge3(b, addDocs(b, 'p', 'l1', ['a'], NOW), setSessionDone(b, 'p', p0(b).sessions[1], true, LATER));
    expect(p0(m).sessions).toMatchObject([{ id: 'l1', itemIds: ['a'] }, { id: 'l2', done: LATER }]);
    expect(wishes(m)).toHaveLength(3);
  });
  it('asks once when both saw the same new slides', () => {
    const x = { ...b, items: b.items.map((i) => ({ ...i, createdAt: NOW })) };
    const m = merge3(x, placeAll(x, 'p', ['a', 'b'], NOW), placeAll(x, 'p', ['a', 'b'], LATER));
    expect(new Set(wishes(m)).size).toBe(wishes(m).length);
    expect(p0(m).sessions.map((s) => s.itemIds)).toEqual([['a'], ['b']]);
  });
  it('keeps the slides’ files while they are used', () => {
    expect([...fileIdsOf(b)].sort()).toEqual(['file-a', 'file-b']);
  });
});

describe('connector', () => {
  const d = base({ sessions: [se('l1', '2026-12-08', { itemIds: ['a'] }), se('l2', '2026-12-15')] }, { items: [doc('a', 'Lecture 1.pdf'), doc('b', 'Lecture 2.pdf')] });
  it('shows all projects, or one with its lectures, prompt and plan', () => {
    expect(projectText(emptyDataset(), '', NOW)).toContain('No study project yet');
    expect(projectText(d, '', NOW)).toContain('- Statistics (p) · Course · 2 behind · 0 of 2 lectures worked through');
    const one = projectText(d, 'statistics', NOW);
    expect(one).toContain('- Lecture 1 (l1) · 2026-12-08 · open · Lecture 1.pdf (a)');
    expect(one).toContain('nothing added yet');
    expect(one).toContain(DEFAULT_REVIEW_PROMPT);
    expect(projectText(d, 'nope', NOW)).toMatch(/nope/);
  });
  it('makes and changes a project', () => {
    const r = projectSet(d, { title: 'Biology', make: ['cards'], catch_up_until: '2027-02-01' }, NOW);
    expect(r.d.projects![1]).toMatchObject({ title: 'Biology', make: ['cards'], catchUp: { until: '2027-02-01', from: '2026-12-29' } });
    expect(projectSet(r.d, { title: 'biology' }, NOW).d).toBe(r.d);
    expect(projectSet(d, { project: 'p', catch_up_until: 'soon' }, NOW).d).toBe(d);
    expect(projectSet(d, {}, NOW).d).toBe(d);
    const c = projectSet(r.d, { project: 'Biology', catch_up_until: '', review_prompt: 'Short.', paused: true }, NOW).d.projects![1];
    expect([c.catchUp, c.reviewPrompt, c.paused]).toEqual([undefined, 'Short.', true]);
  });
  it('fills, ticks and has a lecture written', () => {
    expect(p0(projectLecture(d, { project: 'p', documents: ['b'] }, NOW).d).sessions[1].itemIds).toEqual(['b']);
    const t = projectLecture(d, { project: 'p', lecture: 'Lecture 2', done: true, tasks: ['Hand in'] }, NOW);
    expect(p0(t.d).sessions[1]).toMatchObject({ done: NOW, tasks: [{ title: 'Hand in' }] });
    expect(wishes(projectLecture(d, { project: 'p', lecture: 'l1', write: ['summary'] }, NOW).d)).toEqual(['pj_l1_summary']);
    expect(projectLecture(d, { project: 'p', lecture: 'Lecture 8' }, NOW)).toMatchObject({ d });
    expect(projectLecture(d, { project: 'p', documents: ['gone'] }, NOW)).toMatchObject({ d });
  });
});

describe('MyCalendar’s file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'projects-'));
  const cal = join(dir, 'calendar.json');
  let s: typeof import('../server/calendar');
  const at = (day: number, h = 10) => new Date(2026, 11, day, h, 15).getTime();
  const ev = (id: string, day: number, x = {}) => ({ id, title: id, start: at(day), end: at(day) + 54e5, calendarId: 'uni', uniType: 'Stat VO', ...x });
  const settings = (x = {}) => writeFileSync(join(dir, 'study-data.json'), JSON.stringify({ ...emptyDataset(), rev: 1, settings: { ...emptyDataset().settings, ...x } }));
  beforeAll(async () => {
    vi.stubEnv('MYSTUDY_DATA_DIR', dir);
    vi.stubEnv('MYCALENDAR_DATA_FILE', cal);
    vi.resetModules();
    s = await import('../server/calendar');
    writeFileSync(cal, JSON.stringify({
      rev: 3,
      user: {
        events: [ev('a', 1), ev('b', 8), ev('r', 3, { uniType: 'Stat T', recurrence: { freq: 'weekly', interval: 1, until: '2026-12-31' }, exdates: ['2026-12-24'] }), ev('private', 5, { calendarId: 'mine' })],
        uni: { templates: [{ type: 'Stat T', kind: 'Exercise' }], tasks: [{ id: 't1', title: 'Rework VL', done: false }], semesterEnd: '2027-02-05' },
      },
    }));
  });
  it('gives the uni courses with every date, nothing else', () => {
    const r = s.calendarCourses(new Date(NOW));
    expect(r.semesterEnd).toBe('2027-02-05');
    expect(r.courses.map((c) => [c.name, c.kind, c.dates.map((x) => x.date)])).toEqual([
      ['Stat T', 'exercise', ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-31']],
      ['Stat VO', 'lecture', ['2026-12-01', '2026-12-08']],
    ]);
    expect(r.courses[1].dates[0]).toEqual({ id: 'a@2026-12-01', date: '2026-12-01', time: '10:15' });
  });
  it('knows what is linked', () => {
    settings();
    expect(s.linkOn()).toBe(true);
    settings({ calendarExams: false });
    expect([s.linkOn('calendarExams'), s.linkOn('calendarUni')]).toEqual([false, true]);
    settings({ calendarLink: false });
    expect([s.linkOn(), s.linkOn('calendarUni')]).toEqual([false, false]);
  });
  it('ticks a lecture’s uni task there, and writes nothing when the link is off', () => {
    const d = base({ sessions: [se('l1', '2026-12-08', { uniTasks: [{ id: 't1', title: 'Rework VL', done: NOW, pending: 'done' } as never] })] });
    const before = readFileSync(cal, 'utf8');
    expect(s.syncUniTasks({ ...d, settings: { calendarLink: false } })).toBeNull();
    expect(readFileSync(cal, 'utf8')).toBe(before);
    expect(s.syncUniTasks(d)!.ticked).toEqual(['Rework VL']);
    expect(JSON.parse(readFileSync(cal, 'utf8'))).toMatchObject({ rev: 4, user: { uni: { tasks: [{ done: true }] } } });
  });
});
