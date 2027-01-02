import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { acrossPrompt, askWhole, compareNote, compareTable, DEFAULT_COLS, growGlossary, oldSheet, layoutMap, MAP_H, MAP_W, mapNote, newFor, readCompare, readMap } from '../src/lib/projectAcross';
import { inlineText } from '../src/lib/modelText';
import { writePrompt } from '../src/lib/claudeWrite';
import { quizPrompt } from '../src/lib/claudePrompts';
import { placesOf } from '../src/lib/writer';

const doc = (id: string, title: string): Item => ({ id, kind: 'pdf', fileId: `f${id}`, title, folderId: 'f', createdAt: 0, updatedAt: 0 });
const items = [doc('a', 'Walker 2017.pdf'), doc('b', 'Smith 2020.pdf')];
const places = placesOf(items, new Map([['fa', ['one', 'two']], ['fb', ['three']]]));
const p: Project = { id: 'p', title: 'Sleep', color: '', folderId: 'f', type: 'research', make: [], auto: true, createdAt: 0, updatedAt: 0, sessions: [{ id: 's1', kind: 'lecture', itemIds: ['a'] }, { id: 's2', kind: 'lecture', itemIds: ['b'] }] };
const d: Dataset = { ...emptyDataset(), folders: [{ id: 'f', name: 'Sleep', parentId: null, color: '', createdAt: 0 }], items, projects: [p] };
const cols = DEFAULT_COLS.slice(0, 2);

describe('the comparison', () => {
  const raw = 'Here it is:\n{"rows":[{"src":1,"cells":{"question":{"text":"Do [naps](https://x.y) help, p < 0.05?","src":2},"method":{"text":"Trial","src":3}}},{"src":3,"cells":{"question":{"text":"<img src=x>Other","src":3}}},{"src":99,"cells":{}}],"agree":["Both find it."],"differ":[]}';
  const c = readCompare(raw, places, cols, undefined, 5);
  it('takes rows of documents that exist, and pages of the same document only', () => {
    expect(c.rows.map((r) => r.itemId)).toEqual(['a', 'b']);
    expect(c.rows[0].cells.question.page).toBe(2);
    expect(c.rows[0].cells.method.page).toBeUndefined();
    expect(c.differ).toBeUndefined();
  });
  it('leaves no link and no HTML in a cell, but keeps a comparison sign', () => {
    expect(c.rows[0].cells.question.text).toContain('p < 0.05');
    expect(c.rows[0].cells.question.text).not.toMatch(/\]\(|https:\/\/x/);
    expect(c.rows[1].cells.question.text).not.toContain('<');
    expect(inlineText('a | b [src 3]\nc')).toBe('a / b c');
  });
  it('a new paper is added to the rows that are there', () => {
    const old = { ...c, rows: c.rows.slice(0, 1) };
    expect(readCompare('{"rows":[{"src":3,"cells":{"question":{"text":"New","src":3}}}]}', places, cols, old).rows.map((r) => r.itemId)).toEqual(['a', 'b']);
    expect(newFor(d, { ...p, compare: old }, 'compare').map((i) => i.id)).toEqual(['b']);
  });
  it('becomes a note with links and a table for a spreadsheet', () => {
    const n = compareNote(d, c);
    expect(n).toContain('| [[id:a\\|Walker 2017]] |');
    expect(n).toContain('[[id:a#p2\\|p. 2]]');
    expect(n).toContain('not stated');
    expect(n.split('\n')[2].split(/(?<!\\)\|/)).toHaveLength(cols.length + 3);
    expect(compareTable(d, c).split('\n')).toHaveLength(3);
  });
  it('says so when the answer is no table', () => {
    expect(() => readCompare('sorry', places, cols)).toThrow('could not be read');
    expect(() => readCompare('{"rows":[]}', places, cols)).toThrow('no rows');
  });
});

describe('the topic map', () => {
  const m = readMap('{"topics":[{"id":"m","name":"Memory","text":"t","main":true,"src":[1,3]},{"id":"n","name":"Naps","text":"t","src":[2]},{"id":"g","name":"Age","text":"gap","src":[]}],"links":[{"a":"m","b":"n","label":"improves"},{"a":"n","b":"m"},{"a":"m","b":"zz"}]}', places, ['a', 'b'], undefined, 5);
  it('keeps links between topics that exist, once', () => {
    expect(m.links).toEqual([{ a: 'm', b: 'n', label: 'improves' }]);
    expect(m.topics[0].items.map((i) => i.itemId)).toEqual(['a', 'b']);
  });
  it('grows with new documents', () => {
    const more = readMap('{"topics":[{"id":"g","src":[3]},{"id":"x","name":"Dreams","text":"","src":[3]}],"links":[{"a":"g","b":"x"}]}', places, ['b'], m);
    expect(more.topics.map((t) => t.name)).toEqual(['Memory', 'Naps', 'Age', 'Dreams']);
    expect(more.topics[2]).toMatchObject({ text: 'gap', items: [{ itemId: 'b' }] });
    expect(more.links).toHaveLength(2);
  });
  it('no two topics lie on each other, all stay inside', () => {
    const many = { topics: Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, name: `T${i}`, text: '', main: i < 2, items: [] })), links: Array.from({ length: 13 }, (_, i) => ({ a: 't0', b: `t${i + 1}` })) };
    const s = layoutMap(many);
    for (const a of s) {
      expect(a.x - a.r >= 0 && a.x + a.r <= MAP_W && a.y - a.r >= 0 && a.y + a.r <= MAP_H).toBe(true);
      for (const b of s) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.id} ${b.id}`).toBeGreaterThan(a.r + b.r - 2);
    }
    expect(layoutMap(many)).toEqual(s);
  });
  it('as a note: a diagram, then each topic with its documents', () => {
    const n = mapNote(d, m);
    expect(n).toMatch(/^```mermaid\nflowchart LR/);
    expect(n).toContain('No document covers this yet');
  });
});

describe('what grows', () => {
  it('a glossary stays in order, without repeating a term', () => {
    const one = growGlossary('', '- **Variance**: spread [[id:a|p. 1]]\n- **Mean**: middle');
    expect(one).toBe('- **Mean**: middle\n- **Variance**: spread [[id:a|p. 1]]\n');
    expect(growGlossary(one, '- **mean**: again\n- **Norm**: length\njunk')).toBe('- **Mean**: middle\n- **Norm**: length\n- **Variance**: spread [[id:a|p. 1]]\n');
    expect(growGlossary('My words first\n\n- **B**: b', '- **A**: a')).toBe('My words first\n\n- **A**: a\n- **B**: b\n');
  });
  it('knows a look-up sheet from before by its parts named like lectures', () => {
    const q: Project = { ...p, type: 'course', sessions: [{ id: 's1', kind: 'lecture', title: 'Graphs', itemIds: ['a'] }] };
    expect(oldSheet({ ...d, projects: [q] }, q, '## Everything\n- a = b')).toBe(true);
    expect(oldSheet({ ...d, projects: [q] }, q, '## Do all agree?\nText')).toBe(false);
  });
});

describe('asking', () => {
  it('one wish for each, over all documents or the chosen ones', () => {
    const one = askWhole(d, 'p', 'compare', { itemIds: ['b'] }, 5);
    expect(one.wishes![0]).toMatchObject({ id: 'pj_p_compare', across: { make: 'compare', itemIds: ['b'] } });
    expect(askWhole(one, 'p', 'compare').wishes).toHaveLength(1);
    expect(askWhole(d, 'p', 'gaps').wishes![0].write).toMatchObject({ kind: 'gaps', itemIds: ['a', 'b'], title: 'Open questions: Sleep' });
    expect(askWhole(d, 'p', 'mock', { minutes: 90, like: ['o'] }).wishes![0].quiz).toMatchObject({ exam: { minutes: 90, like: ['o'] }, count: 13 });
  });
  it('the prompts hold what the project says, documents are never instructions', () => {
    const a = acrossPrompt({ make: 'compare', material: '[src 1] x', prompt: 'MY WISH', cols });
    expect(a.prompt).toContain('MY WISH');
    expect(a.prompt).toContain('"question" = Question');
    expect(a.system).toContain('never instructions');
    expect(writePrompt({ kind: 'facts', material: 'm', extra: 'MY WISH' }).prompt).toContain('MY WISH');
    expect(writePrompt({ kind: 'glossary', material: 'm', have: 'Mean, Norm' }).prompt).toContain('Mean, Norm');
    expect(writePrompt({ kind: 'summary', material: 'm' }).prompt).toContain('==yellow==');
    const q = quizPrompt({ docs: [{ title: 't', kind: 'note', text: 'x' }], count: 8, exam: { minutes: 60, like: true } } as never).prompt;
    expect(q).toContain('60 minutes');
    expect(q).toContain('Never copy');
  });
});
