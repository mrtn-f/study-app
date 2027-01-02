/** Style rules that make the browser restyle a whole document for every small change (Jan 2 2027: 50 s for a big library) */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const files = readdirSync('src/styles').filter((f) => f.endsWith('.css'));
const css = (f: string) => readFileSync(`src/styles/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** the selector without everything in brackets */
const bare = (sel: string) => {
  sel = sel.replace(/:is\(/g, '.is(');
  let depth = 0;
  return [...sel].filter((c) => (c === '(' && depth++, c === ')' ? (depth--, false) : !depth)).join('');
};
/** `.a:has(.b) > :not(.b)`: what the rule changes has no class, tag or attribute of its own */
const unnamed = (sel: string) => {
  const last = bare(sel).trim().split(/[\s>+~]+/);
  return last.length > 1 && /:has\b/.test(last.slice(0, -1).join(' ')) && !/[.#\[]|^[a-z]/i.test(last[last.length - 1]);
};

it('a rule with :has() names what it changes: a bare ":not(…)" or "*" behind it makes every change restyle everything', () => {
  expect(unnamed('.cs-grid:has(.fanned) > :not(.fanned)')).toBe(true);
  expect(unnamed('.cs-grid:has(.fanned) *')).toBe(true);
  expect(unnamed('.cs-grid:has(> .cstack.fanned) > .cstack:not(.fanned)')).toBe(false);
  const rules = files.flatMap((f) => [...css(f).matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => s.includes(':has(') && !s.startsWith('@')).map((s) => ({ f, s })));
  expect(rules.length).toBeGreaterThan(20);
  expect(rules.filter((r) => unnamed(r.s)).map((r) => `${r.f}: ${r.s}`)).toEqual([]);
});

it('hiding a tab sets nothing that is inherited', () => {
  const kept = /:is\(\.wm-content, \.page-kept\)\[hidden\] \{([^}]*)\}/.exec(css('base.css'))![1];
  expect(kept).toContain('content-visibility: hidden');
  expect(kept).not.toMatch(/(^|[\s;])(pointer-events|visibility|color|font|cursor)\s*:/);
});

it('the selection colour is not worked out for every element of a document in the Mac app', () => {
  const every = files.flatMap((f) => [...css(f).matchAll(/([^{},]+)::selection/g)].map((m) => m[1]).filter((s) => /\s$/.test(s)));
  expect(every.filter((s) => !s.includes('[data-native]'))).toEqual([]);
});
