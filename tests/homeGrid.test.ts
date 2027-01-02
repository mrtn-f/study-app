import { describe, expect, it } from 'vitest';
import { emptyDataset, type Settings } from '../src/types';
import { activeProfile, addWidget, dropProfile, dropWidget, fitted, GAP, hit, knownByCourse, layoutOf, leastOf, MAX_PROFILES, moveWidget, newProfile, newWidget, nextProfile, pack, PRESETS, presetLayout, PROFILE, PROFILES, profilesOf, refit, resizeWidget, ROW, saveProfile, setLayout, TYPES, WIDGETS, type Cols, type Widget } from '../src/lib/homeGrid';
import { demoDataset } from '../src/lib/demoData';
import { daysLeftWords, flipDate, showsDate } from '../src/lib/home';

const base: Settings = emptyDataset().settings;
const sound = (list: Widget[], c: Cols) => {
  list.forEach((a, i) => {
    expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= c, `${a.t} inside ${c} columns`).toBe(true);
    list.slice(i + 1).forEach((b) => expect(hit(a, b), `${a.t} over ${b.t}`).toBe(false));
  });
};
/** the same "random" numbers every run */
const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe('own start screens: the grid', () => {
  it('never lets widgets overlap or hang over the edge, whatever is done to them', () => {
    for (const c of [12, 6, 2] as Cols[]) {
      const rnd = dice(c * 977);
      const n = (m: number) => Math.floor(rnd() * m);
      let list: Widget[] = [];
      for (let i = 0; i < 400; i++) {
        const w = list[n(list.length)];
        const what = rnd();
        if (!w || (what < 0.2 && list.length < 14)) list = addWidget(list, newWidget(TYPES[n(TYPES.length)], c), c);
        else if (what < 0.6) list = moveWidget(list, w.id, n(16) - 2, n(30) - 2, c);
        else if (what < 0.9) list = resizeWidget(list, w.id, n(15), n(15), c);
        else list = dropWidget(list, w.id);
        sound(list, c);
        for (const x of list) expect(x.w >= leastOf(x.t, c)[0] && x.h >= leastOf(x.t, c)[1]).toBe(true);
        // settled: packing again changes nothing
        expect(pack(list).map((x) => [x.id, x.y]).sort()).toEqual(list.map((x) => [x.id, x.y]).sort());
      }
    }
  });
  it('gives way to the widget that is moved there', () => {
    const list = pack([newWidget('cards', 12, { id: 'a', x: 0, y: 0 }), newWidget('notes', 12, { id: 'b', x: 0, y: 8 })]);
    const now = moveWidget(list, 'b', 0, 0, 12);
    expect(now.find((w) => w.id === 'b')!.y).toBe(0);
    expect(now.find((w) => w.id === 'a')!.y).toBe(8);
  });
  it('refits every layout to the iPad and the phone without losing a widget', () => {
    for (const p of PRESETS) {
      const big = presetLayout(p.id);
      sound(big, 12);
      for (const c of [6, 2] as Cols[]) {
        const small = refit(big, 12, c);
        sound(small, c);
        expect(small.map((w) => w.id).sort()).toEqual(big.map((w) => w.id).sort());
        sound(refit(small, c, 12), 12);
      }
    }
    const all = TYPES.reduce<Widget[]>((l, t) => addWidget(l, newWidget(t, 12), 12), []);
    for (const c of [6, 2] as Cols[]) sound(refit(all, 12, c), c);
    expect(TYPES.length).toBe(23);
    for (const t of TYPES) expect(WIDGETS[t].size[0] >= WIDGETS[t].min[0] && WIDGETS[t].size[1] >= WIDGETS[t].min[1]).toBe(true);
  });
});

it('takes the heights of the fixed page, so nothing jumps when arranging starts', () => {
  // a term with n courses is 87 + 76 n px high: the row below it starts on the grid whatever n is
  for (const n of [1, 3, 8]) {
    const p = fitted(newProfile(base, 'projects'), 12, { term: 87 + 76 * n, plan: 400, due: 380 });
    const list = layoutOf(p, 12);
    sound(list, 12);
    const [term, plan, due] = ['term', 'plan', 'due'].map((t) => list.find((w) => w.t === t)!);
    expect(plan.y * (ROW + GAP)).toBe(114 + 76 * n);
    expect([due.y, due.h, term.h]).toEqual([plan.y, plan.h, plan.y]);
    expect(plan.h * (ROW + GAP) - GAP).toBeGreaterThanOrEqual(399);
  }
});

describe('own start screens: profiles', () => {
  it('keeps five at most, each with its own name', () => {
    let s = base;
    for (let i = 0; i < 7; i++) s = saveProfile(s, newProfile(s, 'mix'));
    expect(profilesOf(s.ui).map((p) => p.name)).toEqual(['My screen', 'My screen 2', 'My screen 3', 'My screen 4', 'My screen 5']);
    expect(profilesOf(s.ui)).toHaveLength(MAX_PROFILES);
    const first = profilesOf(s.ui)[0];
    s = saveProfile(s, { ...first, name: '  Exams  ' });
    expect(activeProfile(s.ui)!.name).toBe('Exams');
    expect(profilesOf(s.ui)).toHaveLength(5);
  });
  it('switches through the fixed page and every profile, and back to the fixed page when one is deleted', () => {
    let s = saveProfile(base, newProfile(base, 'mix'));
    s = saveProfile(s, newProfile(s, 'panels'));
    const [a, b] = profilesOf(s.ui);
    const seen = [1, 2, 3].map(() => (s = nextProfile(s)).ui[PROFILE]);
    expect(seen).toEqual(['', a.id, b.id]);
    s = dropProfile(s, b.id);
    expect(s.ui[PROFILE]).toBe('');
    expect(activeProfile(s.ui)).toBeUndefined();
    expect(profilesOf(s.ui).map((p) => p.id)).toEqual([a.id]);
  });
  it('comes back from storage as it was saved', () => {
    const p = newProfile(base, 'mix');
    expect(layoutOf(activeProfile(saveProfile(base, p).ui)!, 12)).toEqual(pack(layoutOf(p, 12)));
  });
  it('arranges each width apart, with the same widgets on all of them', () => {
    let p = newProfile(base, 'mix');
    const phone = layoutOf(p, 2);
    p = setLayout(p, 2, moveWidget(phone, phone[phone.length - 1].id, 0, 0, 2));
    const big = layoutOf(p, 12);
    p = setLayout(p, 12, addWidget(dropWidget(big, big[0].id), newWidget('words', 12, { id: 'new', opt: 'Hello' }), 12));
    expect(layoutOf(p, 2).some((w) => w.id === big[0].id)).toBe(false);
    expect(layoutOf(p, 2).find((w) => w.id === 'new')!.opt).toBe('Hello');
    sound(layoutOf(p, 2), 2);
    sound(layoutOf(p, 12), 12);
  });
  it('survives broken or unknown data', () => {
    const ui = (v: unknown) => ({ [PROFILES]: typeof v === 'string' ? v : JSON.stringify(v) });
    for (const v of ['{', 'null', '{}', [null, 3, { id: 4 }]]) expect(profilesOf(ui(v))).toEqual([]);
    const [p] = profilesOf(ui([{ id: 'a', layouts: { 12: [{ id: 'x', t: 'gone' }, { id: 'y', t: 'toString' }, { id: 'z', t: 'cards', x: 99, y: -4, w: 50, h: 'a', look: 'neon' }, { id: 'q', t: 'notes', x: 0, y: 0 }] } }]));
    expect(p.name).toBe('My screen');
    expect(p.layouts[12]!.map((w) => w.id).sort()).toEqual(['q', 'z']);
    sound(p.layouts[12]!, 12);
  });
});

it('counts known cards per course, or per superset without one', () => {
  const d = demoDataset();
  const courses = knownByCourse(d);
  expect(courses.length).toBeGreaterThan(0);
  const sets = knownByCourse({ ...d, projects: [] });
  for (const r of [...courses, ...sets]) expect(r.known <= r.cards && r.cards > 0).toBe(true);
  expect(sets.reduce((n, r) => n + r.cards, 0)).toBe(d.cards.filter((c) => d.decks.some((k) => k.id === c.deckId && !k.inactive)).length);
});

describe('exams on Your term', () => {
  it('each one remembers which side is up, gone ones are forgotten', () => {
    const all = ['a', 'b', 'c'];
    let v = flipDate(undefined, 'a', all);
    expect(all.map((x) => showsDate(v, x))).toEqual([true, false, false]);
    v = flipDate(`${v} old`, 'c', all);
    expect(v).toBe('a c');
    expect(flipDate(v, 'a', all)).toBe('c');
    expect(flipDate('*', 'b', all)).toBe('a c');
  });
  it('says the days left', () => {
    expect([45, 1, 0].map((n) => daysLeftWords(n).join(''))).toEqual(['45 days left', 'Tomorrow', 'Today']);
  });
});
