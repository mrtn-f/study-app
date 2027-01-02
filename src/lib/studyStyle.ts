/*
 * How flashcard sets and quizzes are made unless somebody says otherwise: the default prompts of a study project (shown
 * in its slides, lib/projects.ts), of Create quiz and the Deck Tailor (lib/claudePrompts.ts), and what the connector tells
 * Claude (mcp/server.ts). Marten's own description, one text for all of them. Pure.
 */
import type { Dataset } from '../types';

export const DEFAULT_CARDS_PROMPT = `The flashcards are for learning the content of the lecture, and I want to get through them quickly.
- Cover the whole content and leave nothing out, but keep the set small.
- Don't split a concept or algorithm into many cards. Usually one card asks for the overview, such as its steps. Add small cards only for specific details or things around it.
- Prefer questions where I recall the concepts and steps myself. Use multiple choice, gap texts and other types where they fit better, like for numbers.
- No long calculations or larger examples. Those belong in the quiz.
- When it fits, draw a graphic for the answer, like a filled-in scoring matrix with coloured cells.`;

export const DEFAULT_QUIZ_PROMPT = `The quiz is for applying what the flashcards teach.
- Ask for examples, practice and calculations: carry out a method, work through a case, interpret a result.
- Add to the flashcards instead of asking for the same facts again.
- Cover the important concepts of the whole lecture.
- When it fits, draw a graphic for a question or its solution, like a scoring matrix with a cell to work out or a small plot to read.`;

/** what the flashcards already ask about these documents, for a quiz that adds to them (at most `max` questions) */
export function cardsAbout(d: Dataset, itemIds: string[], max = 120): string[] {
  const ids = new Set(itemIds);
  for (const i of d.items) if (i.made && i.made.from.every((x) => ids.has(x))) ids.add(i.id);
  const decks = new Set(d.decks.filter((k) => k.sourceItemId && ids.has(k.sourceItemId)).map((k) => k.id));
  return d.cards
    .filter((c) => (c.source?.itemId ? ids.has(c.source.itemId) : decks.has(c.deckId)))
    .map((c) => c.front.replace(/\s+/g, ' ').trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, max);
}
