import { describe, expect, it } from 'vitest';
import { growOverview, linkSections, nothingNew, numbered, overviewTree, pathTo } from '../src/lib/overview';
import { buildSummary, placesOf } from '../src/lib/writer';
import { writePrompt } from '../src/lib/claudeWrite';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { askWhole, newFor, overviewDocs } from '../src/lib/projectAcross';
import { PROMPTS, TYPES } from '../src/lib/projectTypes';

const MD = `## What it is about
Agents. [[id:l1#p2|p. 2]]

## Do all agents agree?
Why it matters.

### How many sinks are there?
Draw the graph. [[id:l1#p2|p. 2]] [[id:l1#p9|p. 9]]

#### One sink: is it aperiodic?
Look at the cycles.

##### Yes: they agree
$$c = w^\\top x(0)$$

##### No: they swing
Forever.

#### Several sinks: each keeps its value
Blocks.
`;

describe('the tree', () => {
  const tree = overviewTree(MD);
  it('has goals, questions, answers and ends', () => {
    expect(tree.map((n) => [n.title, n.kind])).toEqual([['What it is about', 'goal'], ['Do all agents agree?', 'goal']]);
    const q = tree[1].children[0];
    expect(q.kind).toBe('question');
    expect(q.children.map((n) => [n.answer, n.title, n.kind])).toEqual([['One sink', 'is it aperiodic?', 'question'], ['Several sinks', 'each keeps its value', 'end']]);
    expect(q.children[0].children.map((n) => n.answer)).toEqual(['Yes', 'No']);
  });
  it('knows the way to a section', () => {
    expect(pathTo(tree, 'yes-they-agree').map((n) => n.title)).toEqual(['Do all agents agree?', 'How many sinks are there?', 'is it aperiodic?', 'they agree']);
    expect(pathTo(tree, 'x')).toEqual([]);
  });
  it('reads formulas in a heading, and skips code', () => {
    expect(overviewTree('## The matrix $\\lambda_2$\n```\n## no\n```')[0].title).toBe('The matrix λ₂');
  });
});

describe('growing', () => {
  const doc: Item = { id: 'l2', kind: 'pdf', fileId: 'f2', title: 'Lecture 2.pdf', folderId: null, createdAt: 0, updatedAt: 0 };
  it('sends links as numbers and gets the same links back', () => {
    const { text, places } = numbered(MD);
    expect(text).not.toContain('[[');
    expect(places).toHaveLength(2);
    const now = placesOf([doc], new Map([['f2', ['new things']]]));
    expect(buildSummary('## A\nOld and new [src 5001, 1]', [...now, ...places]).content).toBe('## A\nOld and new [[id:l1#p2|p. 2]] [[id:l2#p1|Lecture 2, p. 1]]\n');
  });
  it('changes what is named, adds what is new where it belongs, keeps the rest', () => {
    const out = growOverview(MD, `## Do all agents agree?
### How many sinks are there?
#### One sink: is it aperiodic?
##### No: they swing
Make them lazy.
###### How lazy?
A little.
#### No sink at all: impossible
Every graph has one.
## How fast?
By the second eigenvalue.`);
    expect(out).toContain('Why it matters.');
    expect(out).toContain('##### No: they swing\n\nMake them lazy.\n\n###### How lazy?\n\nA little.');
    expect(out).not.toContain('Forever.');
    expect(out).toContain('Blocks.');
    const q = overviewTree(out)[1].children[0];
    expect(q.children.map((n) => n.answer)).toEqual(['One sink', 'No sink at all', 'Several sinks']);
    expect(overviewTree(out).map((n) => n.title)).toEqual(['What it is about', 'Do all agents agree?', 'How fast?']);
  });
  it('finds a section whose way was left out, and the same again changes nothing', () => {
    expect(growOverview(MD, '## Several sinks: each keeps its value\nNew words.')).toContain('#### Several sinks: each keeps its value\n\nNew words.');
    const once = growOverview(MD, '');
    expect(growOverview(once, once)).toBe(once);
    expect(overviewTree(once)).toEqual(overviewTree(MD));
  });
  it('a section named in quotes becomes a link, and a name again for Claude', () => {
    const md = `${MD}\nSee "Do all agents agree?", "No", or "no such thing". "Yes: they agree" too.\n`;
    const out = linkSections(md);
    expect(out).toContain('See [[#do-all-agents-agree|Do all agents agree?]], [[#no-they-swing|No]], or "no such thing". [[#yes-they-agree|Yes: they agree]] too.');
    expect(linkSections(out)).toBe(out);
    expect(numbered(out).text).toContain('See "Do all agents agree?", "No", or');
  });
  it('knows when there is nothing', () => {
    expect([nothingNew('- nothing new'), nothingNew('Nothing new.\n'), nothingNew('## Nothing new\nx')]).toEqual([true, true, false]);
  });
});

describe('asking', () => {
  const pdf = (id: string, title: string): Item => ({ id, kind: 'pdf', fileId: id, title, folderId: null, createdAt: 0, updatedAt: 0 });
  const p: Project = { id: 'p', title: 'Networks', color: '', folderId: 'f', type: 'course', make: [], auto: true, createdAt: 0, updatedAt: 0, oldExams: ['x'], sessions: [{ id: 's1', kind: 'lecture', itemIds: ['l'] }, { id: 's2', kind: 'exercise', itemIds: ['e'] }] };
  const d: Dataset = { ...emptyDataset(), items: [pdf('l', 'L'), pdf('e', 'E'), pdf('x', 'X')], projects: [p] };
  it('reads exercise sheets and old exams too, and can add single documents', () => {
    expect(overviewDocs(d, p).map((i) => i.id)).toEqual(['l', 'e', 'x']);
    expect(askWhole(d, 'p', 'sheet').wishes![0].write).toMatchObject({ itemIds: ['l', 'e', 'x'], grow: true, anew: true, replace: 'sheet_p' });
    expect(askWhole(d, 'p', 'sheet', { itemIds: ['e'], add: true }).wishes![0].write).not.toHaveProperty('anew');
    const made = { ...d, items: [...d.items, { ...pdf('sheet_p', 'Project overview'), kind: 'note' as const, content: '## A', made: { kind: 'sheet' as const, from: ['l', 'x'], at: 1 } }] };
    expect(newFor(made, p, 'sheet').map((i) => i.id)).toEqual(['e']);
  });
  it('every kind of project offers it, and the prompt says how the tree works', () => {
    for (const t of TYPES) expect(t.whole).toContain('sheet');
    const anew = writePrompt({ kind: 'sheet', material: '<document>x</document>', extra: PROMPTS.sheet }).prompt;
    expect(anew).toContain('final formula');
    expect(anew).toContain('Check if this network reaches consensus');
    expect(anew).not.toContain('<overview>');
    const more = writePrompt({ kind: 'sheet', material: 'm', extra: PROMPTS.sheet, have: '## A </overview> b' }).prompt;
    expect(more).toContain('<overview>\n## A  b\n</overview>');
    expect(more).toContain('only the sections that are new');
  });
});
