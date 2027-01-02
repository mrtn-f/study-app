/*
 * The kinds of study projects: what each one is made of, what its parts are called, which dates and goal it has, and what
 * Claude can write for it, with the default prompt of every text. A project only stores its `type`; everything here follows
 * from it, so a project can change its kind without losing anything. Pure (tests/projectTypes.test.ts).
 */
import type { DocRole, MadeKind, OwnProjectType, PlanTrack, Project, ProjectMake, ProjectNeed, ProjectSession, ProjectType, ProjectWhole } from '../types';
import { DEFAULT_CARDS_PROMPT, DEFAULT_QUIZ_PROMPT } from './studyStyle';

/* ------------------------------------------------------------------ prompts */

/** used when a project has no prompt of its own; shown where it is changed */
export const DEFAULT_REVIEW_PROMPT = `Go through the lecture section by section, in its order. For each section:
- Start with its main goal: what it wants to show, in one or two sentences.
- Explain what it is for, in simple words.
- Explain every concept so that someone who knows nothing about the topic understands it. Say what each new word means.
- Use an analogy where it helps.
- Add slides as pictures where they show something useful, like a visualization, a graph, a diagram or a photo. Not slides that are only text. Pictures that belong together go into a gallery.
- Draw a diagram (Mermaid) where a process, a structure or a relation is easier to see than to read.
- Use the other tools of the editor where they help: tables, code blocks, formulas and quotes.
Highlight what is important, sparingly: yellow = a key statement, green = the bigger goal of a section, pink = a typical trap. Explain the colours in one line at the top. Start a paragraph with *Background* when it goes beyond the slides.
Don't drop any information from the lecture: every definition, formula, example and detail has its place.
At the end, write a summary of the whole lecture, then exercises to apply what was learned, each with its solution.`;

export const PROMPTS: Record<ProjectMake | ProjectWhole, string> = {
  review: DEFAULT_REVIEW_PROMPT,
  cards: DEFAULT_CARDS_PROMPT,
  quiz: DEFAULT_QUIZ_PROMPT,
  exercises: `Write exercises like the ones on the sheets of this course, from easy to hard. Each one makes me use the material, and each has a worked solution.`,
  summary: `Write the most important statements, definitions and formulas, so that I can look at it the evening before.
Highlight sparingly: yellow = a key statement, green = why it matters, pink = a typical trap.`,
  paper: `Summarise this paper so that I know in two minutes whether I need it.
- Start with its question and its answer in two sentences.
- Then: method, data, main results with their numbers, and the limits the authors name.
- Say what it adds to what was known before.
- Give the page for every result. If the paper doesn't say something, write that it doesn't.
Highlight the main result in yellow, and limits that matter in pink.`,
  critique: `Review this paper critically, as a fair reviewer would.
- Do the methods and data support the claims? Where not, say why.
- Name strengths, weak points and what is missing.
- Keep apart what the authors show and what they only suggest.
- End with how far I can rely on it for my question.`,
  facts: `List the facts I would cite: definitions, numbers, sample sizes, effect sizes and key statements. One line each, with the page and, for definitions, the exact words.`,
  compare: `Compare the papers in one table, one row each, with the columns I chose.
- Keep each cell short and give its page.
- Write "not stated" instead of guessing.
- Below the table: where they agree, and where they contradict each other, with a likely reason.`,
  map: `Build a map of the whole topic from all documents.
- The main topics in the middle, smaller ones around them.
- Say on each line how two topics are related.
- Name the documents that deal with each topic.
- Add topics that only one document covers, or none although it would belong here.`,
  gaps: `List the questions that stay open across all papers: what nobody studied, where results contradict each other, and what the authors suggest as next steps. Name the papers for each.`,
  vocab: `Make a card for each new word or phrase of this unit.
- Word on the front, meaning on the back, with a short everyday example sentence.
- Add what I need to use it: article, plural, verb forms, or pinyin and tone.
- Ask the important ones in both directions.`,
  grammar: `Explain the grammar of this unit in simple words. Say when it is used, how it is built and how it differs from my language. Give five examples and the mistakes learners typically make.
Highlight the pattern itself in yellow and typical mistakes in pink.`,
  reading: `Write a short text or dialogue at my level that uses this unit's words and grammar in a real situation. At most five new words, explained below. End with three questions about it.`,
  practice: `Practise using the language: gap texts, translating short sentences both ways, putting words in order and correcting mistakes. No questions about grammar terms.`,
  chapter: `Summarise the chapter: what it is about, its ideas with an example each, and what I can do with it. Keep it under two pages.
Highlight the key statement of each idea in yellow.`,
  outline: `Suggest an outline for my talk from these sources: one message, three to five parts, and the slides with their key statement. Keep to the length I have. Say which source supports what.`,
  questions: `Ask the questions my audience or examiners would ask after this talk, from easy to hard, each with a good short answer and its source.`,
  notes: `Write speaker notes for each part: short spoken sentences, the transition to the next part, and the time it takes.`,
  sheet: `Give me the map of the whole project, built from its goals and not from its lectures. Two people use it:
- Someone who knows little or nothing about the subject reads it from the top and understands what it is all about, which goals it pursues, and why each thing in the lectures was shown.
- Someone with a task in front of them starts at the goal the task asks for and goes down step by step, like a checklist: which properties does my case have? Each answer leads to the next question, until they stand at the one workflow and the final formula they need, with the link to the lecture that explains it in detail.

What belongs on each level:
1. Goals: what one wants to find out or achieve, in the words a task would use. Never chapters, methods or definitions. Say in plain words what the goal means, why anybody wants it and how a task asks for it.
2. Questions: the property to check next, in the order I would really check them. Say how I check it (by looking, by calculating, with which test), what the words in it mean, and why this property decides what comes next.
3. Answers: every case that can occur, also the unpleasant ones (condition fails, several solutions, no solution), each with what follows from it. If more has to be known, the next question comes below it.
4. The end of each way: the steps to do in order, the final formula with every symbol explained, what the result tells me, a tiny example with numbers, and the typical trap.

An example. A course is about dynamical systems on networks. Its goals are things like "Do all agents agree in the end (consensus)?", "Which value do they agree on?", "How fast?", "Can I steer the network?". Below the first goal the way splits by the properties of the network: does time run in steps or continuously? How many groups are there that listen to nobody outside (sinks)? Is that group periodic? Each combination has its own conclusion, way of calculating and formula. So with the task "Check if this network reaches consensus, and if so, which value and how fast" I go down these questions with my network and arrive at "yes, the value is c = wᵀx(0), and this is how you get w" and then at the formula for the speed that fits my matrix.

A method, a theorem or a definition appears where it helps to reach a goal, and there it says what it is good for. Exercise sheets and old exams show which tasks are really set: every kind of task needs a way through the map.`,
  glossary: `Explain every technical term in one sentence, as it is used here.`,
  mock: `Write a practice exam that could really be set.
- Cover the whole material, and weigh it like the lectures do.
- Mix short questions about facts with larger ones that apply methods.
- Give each question points that match the work it takes.
- If old exams are attached, follow their style, length and kinds of questions, but don't copy their questions.`,
};

/* ------------------------------------------------------------------ what can be written */

export interface Make<T = ProjectMake> {
  id: T;
  name: string;
  desc: string;
}
/** what becomes of it: a card set, a quiz or a note */
export const makeForm = (m: ProjectMake): 'cards' | 'quiz' | 'note' => (m === 'cards' || m === 'vocab' ? 'cards' : m === 'quiz' || m === 'practice' ? 'quiz' : 'note');

export const MAKES: Make[] = [
  { id: 'review', name: 'Lecture review', desc: 'The whole lecture explained in simple words' },
  { id: 'paper', name: 'Paper summary', desc: 'Question, method, results and limits in two minutes' },
  { id: 'critique', name: 'Paper review', desc: 'How far can you rely on it?' },
  { id: 'facts', name: 'Facts to cite', desc: 'Numbers and definitions with their page' },
  { id: 'chapter', name: 'Chapter summary', desc: 'The ideas with an example each' },
  { id: 'vocab', name: 'Vocabulary cards', desc: 'New words with an example' },
  { id: 'grammar', name: 'Grammar explained', desc: 'When to use it, how it is built, typical mistakes' },
  { id: 'reading', name: 'Reading text', desc: 'A short story or dialogue at your level' },
  { id: 'cards', name: 'Flashcards', desc: 'A small card set for each' },
  { id: 'quiz', name: 'Quiz', desc: '10 questions that apply it' },
  { id: 'practice', name: 'Practice', desc: 'Gaps, translating, word order, corrections' },
  { id: 'exercises', name: 'Exercises', desc: '5 problems with worked solutions' },
  { id: 'summary', name: 'Summary', desc: 'The most important things on one page' },
];
export const WHOLES: Make<ProjectWhole>[] = [
  { id: 'compare', name: 'Compare papers', desc: 'One table over the papers you pick' },
  { id: 'map', name: 'Topic map', desc: 'All topics, how they are related, and who covers what' },
  { id: 'gaps', name: 'Open questions', desc: 'What nobody has answered yet' },
  { id: 'outline', name: 'Outline', desc: 'A suggestion for the structure and the slides' },
  { id: 'notes', name: 'Speaker notes', desc: 'What to say, with the time' },
  { id: 'questions', name: 'Likely questions', desc: 'What the audience may ask, with answers' },
  { id: 'mock', name: 'Practice exam', desc: 'Against the clock, in the style of old exams' },
  { id: 'sheet', name: 'Project overview', desc: 'From the goals, question by question, down to the formula you need' },
  { id: 'glossary', name: 'Glossary', desc: 'Every term in one sentence, grows with each lecture' },
];
export const makeOf = (id: ProjectMake | ProjectWhole): Make<ProjectMake | ProjectWhole> => [...MAKES, ...WHOLES].find((m) => m.id === id)!;

/* ------------------------------------------------------------------ the kinds */

export interface Words {
  one: string;
  many: string;
}
export interface TypeInfo {
  id: ProjectType;
  name: string;
  desc: string;
  icon: string;
  example: string;
  /** what it is made of, when it takes place, where it leads (the three lines below the choice) */
  parts: string;
  when: string;
  goalText: string;
  unit: Words;
  second: Words;
  /** each document is a unit of its own (papers, sources), listed under themes */
  single?: boolean;
  /** what a date can be; `title` = an appointment of that name */
  dates: { kind: ProjectSession['kind']; name: string }[];
  datesTitle: string;
  addDocs: string;
  make: ProjectMake[];
  on: ProjectMake[];
  whole: ProjectWhole[];
  needs: ProjectNeed[];
  /** how a unit that is done is called, and the dot of one that isn't */
  done: string;
  goal: { title: string; text: string; name: string };
  planTitle: string;
  tracks: Record<PlanTrack, string>;
  about: string;
}

export const TYPES: TypeInfo[] = [
  {
    id: 'course', name: 'Course', desc: 'Uni or school: lectures, exercises, an exam', icon: 'cap', example: 'Linear Algebra',
    parts: 'Lectures and exercises', when: 'Every week, from a timetable', goalText: 'An exam, or several',
    unit: { one: 'Lecture', many: 'Lectures' }, second: { one: 'Exercise', many: 'Exercises' },
    dates: [{ kind: 'lecture', name: 'Lecture' }, { kind: 'exercise', name: 'Exercise' }, { kind: 'event', name: 'Appointment' }],
    datesTitle: 'When does it take place?', addDocs: 'Add slides',
    make: ['review', 'cards', 'quiz', 'exercises', 'summary'], on: ['review', 'cards', 'quiz'], whole: ['sheet', 'mock', 'glossary', 'map'],
    needs: ['read', 'cards'], done: 'worked through',
    goal: { title: 'When is the exam?', text: 'It gets an exam plan with a portion for every day until then.', name: 'exam' },
    planTitle: 'Do you have to catch up?', tracks: { units: 'Lectures', second: 'Exercises', cards: 'Cards and quizzes' },
    about: 'The exam is written and has no multiple choice. Proofs matter more than calculating. Write in English.',
  },
  {
    id: 'research', name: 'Research', desc: 'Papers, a thesis, a literature review', icon: 'lens', example: 'Sleep and memory',
    parts: 'Papers by theme, and your own chapters', when: 'Mostly none. Meetings and chapter dates if you like', goalText: 'A day to hand in, or none',
    unit: { one: 'Paper', many: 'Papers' }, second: { one: 'Chapter', many: 'Own chapters' }, single: true,
    dates: [{ kind: 'event', name: 'Meeting' }, { kind: 'exercise', name: 'Chapter due' }],
    datesTitle: 'Are there any dates?', addDocs: 'Add papers',
    make: ['paper', 'critique', 'facts', 'cards'], on: ['paper', 'facts'], whole: ['sheet', 'compare', 'map', 'gaps', 'glossary'],
    needs: ['read'], done: 'read',
    goal: { title: 'Is there a deadline?', text: 'The day you hand it in. Leave it empty if there is none.', name: 'submission' },
    planTitle: 'Plan the reading and writing?', tracks: { units: 'Read papers', second: 'Write chapters', cards: 'Cards' },
    about: 'My question is whether short naps help students. I know statistics well. Write in English.',
  },
  {
    id: 'language', name: 'Language', desc: 'Words, grammar, reading and speaking', icon: 'lang', example: 'Chinese',
    parts: 'Units or topics', when: 'A class if there is one, else a goal for each day', goalText: 'A level and a test day, or none',
    unit: { one: 'Unit', many: 'Units' }, second: { one: 'Exercise', many: 'Exercises' },
    dates: [{ kind: 'event', name: 'Class' }, { kind: 'event', name: 'Tandem' }, { kind: 'lecture', name: 'Unit' }],
    datesTitle: 'Do you have a class?', addDocs: 'Add material',
    make: ['vocab', 'grammar', 'reading', 'practice'], on: ['vocab', 'grammar', 'reading', 'practice'], whole: ['sheet', 'glossary'],
    needs: ['cards'], done: 'learned',
    goal: { title: 'What are you aiming for?', text: 'A level, and the day of a test if there is one.', name: 'test' },
    planTitle: 'Learn up to a day?', tracks: { units: 'New units', second: 'Exercises', cards: 'Words and practice' },
    about: 'I speak German and English. Use traditional characters. Explain in English.',
  },
  {
    id: 'book', name: 'Book or online course', desc: 'Chapters at your own pace, maybe a certificate', icon: 'book', example: 'Machine learning basics',
    parts: 'Chapters', when: 'None. You can set a pace, such as two chapters a week', goalText: 'Finished by a day, or a test',
    unit: { one: 'Chapter', many: 'Chapters' }, second: { one: 'Exercise', many: 'Practice' },
    dates: [{ kind: 'event', name: 'Live session' }, { kind: 'lecture', name: 'Chapter' }],
    datesTitle: 'How fast do you want to go?', addDocs: 'Add chapters',
    make: ['chapter', 'cards', 'quiz', 'exercises'], on: ['chapter', 'cards', 'quiz'], whole: ['sheet', 'glossary', 'map', 'mock'],
    needs: ['read'], done: 'read',
    goal: { title: 'Until when?', text: 'The day you want to be finished, or the day of a test.', name: 'finished' },
    planTitle: 'Plan the chapters?', tracks: { units: 'Chapters', second: 'Practice', cards: 'Cards and quizzes' },
    about: 'I can program in Python. Use examples from biology.',
  },
  {
    id: 'talk', name: 'Talk or seminar', desc: 'A presentation or a seminar paper', icon: 'talk', example: 'Seminar: privacy',
    parts: 'Sources, and your own parts', when: 'Rehearsals and meetings', goalText: 'The day of the talk, or of handing in',
    unit: { one: 'Source', many: 'Sources' }, second: { one: 'Part', many: 'My parts' }, single: true,
    dates: [{ kind: 'event', name: 'Meeting' }, { kind: 'event', name: 'Rehearsal' }, { kind: 'exercise', name: 'Part due' }],
    datesTitle: 'Any dates on the way?', addDocs: 'Add sources',
    make: ['paper', 'facts'], on: ['paper'], whole: ['outline', 'notes', 'questions', 'sheet', 'map'],
    needs: ['read'], done: 'read',
    goal: { title: 'When is it?', text: 'The day of your talk, or the day you hand in.', name: 'talk' },
    planTitle: 'Plan the work?', tracks: { units: 'Read sources', second: 'Make the parts', cards: 'Cards' },
    about: 'The talk is 15 minutes for students who don’t know the topic.',
  },
  {
    id: 'mix', name: 'Something else', desc: 'Start empty and pick from everything', icon: 'mix', example: 'My project',
    parts: 'Sections you name yourself', when: 'If you want', goalText: 'If you want',
    unit: { one: 'Section', many: 'Sections' }, second: { one: 'Exercise', many: 'Exercises' },
    dates: [{ kind: 'event', name: 'Appointment' }, { kind: 'lecture', name: 'Section' }, { kind: 'exercise', name: 'Exercise' }],
    datesTitle: 'Any dates?', addDocs: 'Add files',
    make: ['summary', 'cards', 'quiz', 'paper', 'vocab', 'exercises', 'review', 'grammar', 'reading', 'practice', 'facts', 'critique', 'chapter'], on: [], whole: ['sheet', 'compare', 'map', 'mock', 'glossary', 'gaps', 'outline', 'questions', 'notes'],
    needs: ['read'], done: 'done',
    goal: { title: 'Is there a day it has to be done by?', text: 'An exam, a deadline or a goal of your own.', name: 'goal' },
    planTitle: 'Plan the work?', tracks: { units: 'Sections', second: 'Exercises', cards: 'Cards and quizzes' },
    about: 'Write in English.',
  },
];

const SCHOOL: Partial<TypeInfo> = {
  parts: 'Lessons and homework', unit: { one: 'Lesson', many: 'Lessons' }, second: { one: 'Homework', many: 'Homework' },
  dates: [{ kind: 'lecture', name: 'Lesson' }, { kind: 'exercise', name: 'Homework' }, { kind: 'event', name: 'Appointment' }],
  addDocs: 'Add material', goal: { title: 'When is the test?', text: 'It gets a plan with a portion for every day until then.', name: 'test' },
  tracks: { units: 'Lessons', second: 'Homework', cards: 'Cards and quizzes' }, goalText: 'A test, or several',
};
/** everything about a project's kind (projects from before there were kinds are courses) */
export function typeOf(p: Pick<Project, 'type' | 'school'> | undefined): TypeInfo {
  const t = TYPES.find((x) => x.id === p?.type) ?? TYPES[0];
  return t.id === 'course' && p?.school ? { ...t, ...SCHOOL } : t;
}
/** the name of a text in this kind of project: a talk has sources, a school lesson is no lecture */
export function makeName(t: TypeInfo, id: ProjectMake | ProjectWhole): string {
  if (id === 'paper' && t.id === 'talk') return 'Source summary';
  if (id === 'review') return t.unit.one === 'Lecture' ? 'Lecture review' : `${t.unit.one} explained`;
  if (id === 'compare' && t.id !== 'research') return 'Compare documents';
  return makeOf(id).name;
}
/** what a document is used as in a part of the project (ProjectSession.as) */
export const roleName = (t: TypeInfo, r: DocRole): string => (r === 'script' ? 'Script' : makeName(t, r as ProjectMake));
export const wordsOf = (t: TypeInfo, kind: ProjectSession['kind']): Words => (kind === 'exercise' ? t.second : kind === 'event' ? { one: 'Appointment', many: 'Appointments' } : t.unit);
/** the name of a note Claude wrote, in front of what it is about */
export const MADE_NAME: Record<MadeKind, string> = {
  summary: 'Summary', exercises: 'Exercises', review: 'Review', paper: 'Summary', critique: 'Paper review', facts: 'Facts', grammar: 'Grammar', reading: 'Reading', chapter: 'Chapter summary',
  gaps: 'Open questions', outline: 'Outline', notes: 'Speaker notes', questions: 'Likely questions', sheet: 'Project overview', glossary: 'Glossary',
};

/** the prompt a text is written with, and whether it is the project's own */
export function promptOf(p: Partial<Project> | undefined, id: ProjectMake | ProjectWhole): { text: string; own: boolean } {
  const own = (id === 'review' ? p?.reviewPrompt : id === 'cards' ? p?.cardsPrompt : id === 'quiz' ? p?.quizPrompt : p?.prompts?.[id])?.trim();
  return { text: own || PROMPTS[id], own: !!own };
}
/** sets the project's own prompt; '' or the default's words = the default again */
export function withPrompt<T extends Partial<Project>>(p: T, id: ProjectMake | ProjectWhole, text: string): T {
  const own = text.trim() && text.trim() !== PROMPTS[id] ? text.trim() : undefined;
  if (id === 'review') return { ...p, reviewPrompt: own };
  if (id === 'cards') return { ...p, cardsPrompt: own };
  if (id === 'quiz') return { ...p, quizPrompt: own };
  const { [id]: _, ...rest } = p.prompts ?? {};
  const prompts = own ? { ...rest, [id]: own } : rest;
  return { ...p, prompts: Object.keys(prompts).length ? prompts : undefined };
}
/** everything that can have a prompt in this kind of project */
export const promptsFor = (t: TypeInfo): (ProjectMake | ProjectWhole)[] => [...t.make, ...t.whole];

/* ------------------------------------------------------------------ which kind is it */

const HINTS: [ProjectType, RegExp][] = [
  ['language', /\b(chinese|mandarin|english|german|french|spanish|italian|japanese|korean|russian|arabic|portuguese|dutch|turkish|latin|hsk|jlpt|toefl|ielts|vokabel\w*|vocabulary|grammar|chinesisch|englisch|deutsch|französisch|spanisch|italienisch|japanisch|a1|a2|b1|b2|c1|c2)\b/i],
  ['research', /\b(thesis|paper|papers|research|literature|review article|bachelorarbeit|masterarbeit|dissertation|forschung|state of the art)\b/i],
  ['talk', /\b(talk|seminar|presentation|referat|vortrag|präsentation|colloquium|hausarbeit)\b/i],
  ['book', /\b(book|buch|mooc|coursera|udemy|edx|online course|onlinekurs|tutorial|certificate)\b/i],
  ['course', /\b(lecture|vorlesung|vl|vo|ue|exam|klausur|semester|uni)\b/i],
];
const PAPER = /\b(19|20)\d{2}\b|et al|arxiv|doi|preprint/i;
/** a guess from the name and the files; undefined = nothing speaks for one */
export function guessType(title: string, files: string[] = []): ProjectType | undefined {
  const byName = HINTS.find(([, re]) => re.test(title))?.[0];
  if (byName) return byName;
  if (files.length > 1) {
    const share = (re: RegExp) => files.filter((f) => re.test(f)).length / files.length;
    if (share(/\b(lecture|lec|vl|vorlesung|sheet|blatt|übung|exercise)\b|^(vl|l)?\s*\d{1,2}\b/i) > 0.4) return 'course';
    if (share(/\b(chapter|kapitel|ch)\b/i) > 0.4) return 'book';
    if (share(/\b(unit|lektion|lesson)\b/i) > 0.4) return 'language';
    if (share(PAPER) > 0.5) return 'research';
  }
  return undefined;
}

/* ------------------------------------------------------------------ own kinds */

const SETUP = ['type', 'school', 'make', 'auto', 'keep', 'reviewPrompt', 'cardsPrompt', 'quizPrompt', 'prompts', 'about', 'needs', 'rules', 'admission', 'level', 'words', 'restDays'] as const;
/** what a project's setup is, without its documents, dates and progress */
export const setupOf = (p: Partial<Project>): OwnProjectType['setup'] => Object.fromEntries(SETUP.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])) as unknown as OwnProjectType['setup'];

/* -------------------------------------------------------------------- what counts as done */

/** the things a unit can need to be done, as they are called in this kind of project */
export function needNames(p: Pick<Project, 'type' | 'school'>): { id: ProjectNeed; name: string; desc: string }[] {
  const t = typeOf(p);
  const text = t.make.find((m) => makeForm(m) === 'note');
  return [
    { id: 'read', name: t.id === 'course' && !p.school ? 'Slides read' : `${t.unit.one} read`, desc: 'You were at the end of the document, or ticked it' },
    ...(text ? [{ id: 'review' as const, name: `${makeName(t, text)} read`, desc: 'The text Claude wrote, or your own' }] : []),
    { id: 'cards', name: 'Cards seen', desc: 'Every card of it was answered once' },
    { id: 'quiz', name: 'Quiz done', desc: 'Handed in once, whatever the result' },
    ...(t.single ? [] : [{ id: 'exercise' as const, name: `${t.second.one} done`, desc: `The ${t.second.one.toLowerCase()} with the same number is ticked` }]),
  ];
}
