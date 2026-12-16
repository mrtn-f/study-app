import { describe, expect, it } from 'vitest';
import { importParsed, parseAnyCardText, parseCardCsv, parseCsv, resolveSource } from '../src/lib/importers';
import { emptyDataset, type Item } from '../src/types';

describe('csv', () => {
  it('handles quotes, commas and newlines', () => {
    expect(parseCsv('a,"b, c","d ""e""\nf"\n1,2,3')).toEqual([
      ['a', 'b, c', 'd "e"\nf'],
      ['1', '2', '3'],
    ]);
  });
  it('turns rows into cards', () => {
    const r = parseCardCsv(
      'type,front,back,options,explanation,source,hint,tags\n' +
        'q,What is 2+2?,4,,,,,math\n' +
        'mc,Capital of France?,,Paris*|Lyon|Nice,,,,\n' +
        'gap,The {{sun}} is a star,,,,,,\n' +
        'tf,The earth is flat,false,,,,,\n',
    );
    expect(r.cards.map((c) => c.type)).toEqual(['basic', 'mc', 'gap', 'tf']);
    expect(r.cards[1].options?.find((o) => o.correct)?.text).toBe('Paris');
    expect(r.cards[3].truth).toBe(false);
  });
});

describe('parseAnyCardText', () => {
  it('reads Anki tab-separated exports', () => {
    const r = parseAnyCardText('deck.txt', '#separator:tab\n#html:true\nFront <b>bold</b>\tBack');
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0].front).toContain('**bold**');
    expect(r.cards[0].back).toBe('Back');
  });
  it('treats pasted csv as csv, not Anki', () => {
    const r = parseAnyCardText('pasted', 'front,back\nQuestion,Answer');
    expect(r.cards[0]).toMatchObject({ type: 'basic', front: 'Question', back: 'Answer' });
  });
  it('reads Card Markdown', () => {
    expect(parseAnyCardText('x.cards.md', '## Q: a\nA: b').cards).toHaveLength(1);
  });
});

describe('importParsed', () => {
  const note: Item = {
    id: 'n1',
    kind: 'note',
    title: 'Lecture 4',
    folderId: null,
    createdAt: 0,
    updatedAt: 0,
    content: '# Lecture 4\n\n## Definition 4.3\ntext\n\n## The characteristic polynomial\ntext',
  };
  const data = { ...emptyDataset(), items: [note] };

  it('links sections to headings, also when the name is shortened', () => {
    expect(resolveSource({ title: 'Lecture 4', section: 'characteristic polyn' }, data.items)).toMatchObject({
      itemId: 'n1',
      anchor: 'the-characteristic-polynomial',
    });
  });

  it('creates the folder and links [[#Section]] to the default source', () => {
    const parsed = parseAnyCardText('x.cards.md', '---\ndeck: D\nfolder: Maths\nsource: Lecture 4\n---\n## Q: a\nA: b\n@source [[#Definition 4.3]]');
    const out = importParsed(data, parsed);
    expect(out.folders.map((f) => f.name)).toEqual(['Maths']);
    expect(out.deck).toMatchObject({ title: 'D', folderId: out.folders[0].id, sourceItemId: 'n1' });
    expect(out.cards[0].source).toMatchObject({ itemId: 'n1', anchor: 'definition-4-3' });
    expect(out.cards[0].srs.reps).toBe(0);
  });
});
