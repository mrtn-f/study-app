/*
 * MyStudy data model. Everything lives in one JSON file (server/paths.ts → study-data.json) plus the binary files
 * (PDFs, images) in the files/ folder next to it. The app, the Claude connector (mcp/server.ts) and the dev server
 * share these types. Every save bumps `rev`; the app polls it and reloads when Claude changed something.
 */

/** layout only (colours are the theme): 'dusk' = A · Rail (rail + stage; the id stays for older app versions),
 *  'bold' = B · Bold (one sidebar that can collapse by itself, fat type; it replaced the launcher, old id 'launcher'), 'ribbed' = C · Ribbed Glass (one sidebar for everything). The very old 'glass' is read as 'dusk' with the sidebar start page and the Glass theme (normalise in store.tsx). */
export type Design = 'dusk' | 'bold' | 'ribbed';

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  /** one of the palette colours (lib/palette.ts) */
  color: string;
  createdAt: number;
  /** 'pages' = a collection of the Notes section (its own file system, separate from the Library; lib/notes.ts) */
  space?: 'pages';
  /** Library favourite: listed in the file explorer's Favourites section */
  starred?: boolean;
}

/** Notes: an image placed freely on a note (not in the text flow); x / y / w in CSS px of the note page */
export interface NoteFloat {
  id: string;
  /** 'file:<fileId>' (a binary in files/) or a data: / https: URL */
  src: string;
  x: number;
  y: number;
  w: number;
}

export type ItemKind = 'note' | 'pdf' | 'image' | 'file' | 'notebook';

/** pen tips (lib/inkRender.ts); a stroke without one is drawn like a ballpoint */
export type PenType = 'fountain' | 'ballpoint' | 'fineliner' | 'brush' | 'pencil';
/** perfect shapes (shape tool, or hold the pen still at the end of a line) */
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle' | 'polygon';

export interface InkStroke {
  /** pen = opaque line, marker = translucent highlighter */
  tool: 'pen' | 'marker';
  color: string;
  width: number;
  /** points in page coordinates (0..1 of the page width / height) with pressure */
  pts: [number, number, number][];
  /** pen tip */
  pen?: PenType;
  /** a perfect shape: the points are its corners (or an ellipse's outline), drawn with an even width */
  shape?: ShapeKind;
  /** a closed shape filled with its colour, lightly */
  fill?: boolean;
  /** a piece left by the segment eraser: blunt (untapered) ends where it was cut — both (true) or one */
  cut?: boolean | 'start' | 'end';
  /** when it was drawn (epoch ms): groups handwriting into words for tidying */
  t?: number;
}

/** rectangles on a PDF page in page coordinates 0..1: x, y, w, h */
export type PageRect = [number, number, number, number];

/**
 * PDF workspace (LiquidText-style, lib/pdfWorkspace.ts): cards on a canvas beside the PDF. An excerpt (words or a
 * cut-out area) remembers where it came from (document + page + rectangles), so tapping it jumps back.
 *   excerpt = from the PDF · note = typed text · image / media = an added picture, audio or video file (`fileId`)
 *   link = a web address (`url`) or a document of the Library (`itemId`)
 */
export interface Excerpt {
  id: string;
  kind: 'excerpt' | 'note' | 'image' | 'media' | 'link';
  text: string;
  page?: number;
  rects?: PageRect[];
  /** excerpts from another PDF of the workspace (`Item.wsDocs`): its item id; unset = the PDF the workspace belongs to */
  doc?: string;
  /** the highlight (PdfMark) it was made from: the passage is then drawn once */
  markId?: string;
  /** position on the workspace canvas (px); in a group `y` is only the place in its list */
  x: number;
  y: number;
  /** card width (default CARD_W) */
  w?: number;
  color: string;
  /** your own words under an excerpt */
  note?: string;
  /** the picture of a cut-out area, or an added picture / audio / video file */
  fileId?: string;
  mime?: string;
  /** an older cut-out in the shape of a circle / ellipse (new ones are always rectangles) */
  round?: boolean;
  /** height / width of the picture, so the card has its size before the picture loads */
  ratio?: number;
  url?: string;
  itemId?: string;
  /** the group (WsGroup) it is stuck to */
  group?: string;
  createdAt: number;
}

/** cards stuck together on the workspace: a column that moves as one */
export interface WsGroup {
  id: string;
  title?: string;
  x: number;
  y: number;
  closed?: boolean;
}

/** one end of a link: a workspace card, or a spot in a PDF */
export type LinkEnd = { card: string } | { doc?: string; page: number; x: number; y: number; rects?: PageRect[]; text?: string };

/** a line drawn between two places (LiquidText's ink links); tapping it goes to the other end */
export interface WsLink {
  id: string;
  a: LinkEnd;
  b: LinkEnd;
  color: string;
  label?: string;
}

/** a highlight on the PDF's own text */
export interface PdfMark {
  id: string;
  page: number;
  rects: PageRect[];
  text: string;
  color: string;
  createdAt: number;
}

/** notebook page backgrounds (GoodNotes-style paper) */
export type SheetTemplate = 'blank' | 'lined' | 'grid' | 'dotted' | 'cornell';

/** an image placed on a notebook page; position and size in page coordinates (x, w: 0..1 of the width; y, h: of the height) */
export interface PlacedImage {
  id: string;
  fileId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** typed text on a notebook page (same coordinates as PlacedImage, h unused) */
export interface SheetText {
  id: string;
  x: number;
  y: number;
  w: number;
  text: string;
  size?: number;
  color?: string;
}

/** one page of a notebook */
export interface Sheet {
  id: string;
  template: SheetTemplate;
  /** height / width (A4 portrait = 1.414; an imported PDF page keeps its own) */
  ratio: number;
  /** dark paper (the template's lines drawn light on a dark page) */
  dark?: boolean;
  /** an imported PDF page or image as the paper; `paper` = the id of the custom paper template it came from */
  bg?: { fileId: string; kind: 'pdf' | 'image'; page?: number; paper?: string };
  ink: InkStroke[];
  images?: PlacedImage[];
  texts?: SheetText[];
}

/** a comment beside a note or PDF (lib/comments.ts, components/Comments.tsx) */
/** a reading spot: a text block (notes / pages) or a page (PDFs / notebooks), and how far down it */
export interface LeftOff {
  /** when it was left (epoch ms) */
  at: number;
  /** PDFs / notebooks: the page, 1-based */
  page?: number;
  /** notes / pages: the block's position among the text's blocks, and its first words (lib/leftOff.ts snippet) */
  block?: number;
  text?: string;
  /** how far down that block / page, 0–1 */
  f: number;
  /** share of the whole scroll height, the fallback when neither is found */
  frac: number;
}

export interface NoteComment {
  id: string;
  /** the words the comment is on (notes: matched ignoring whitespace; PDFs: the selected text) */
  quote: string;
  /** notes: a few characters before the quote, to pick the right one when the words appear more than once */
  prefix?: string;
  /** PDFs: page number (1-based) and the text rectangles on it (page coordinates 0..1: x, y, w, h) */
  page?: number;
  rects?: PageRect[];
  /** notebooks and pictures: the spot a comment's pin is on (0..1 of the page / picture); no words (lib/pins.ts) */
  pin?: { x: number; y: number };
  /** notebooks: the id of the page (`Sheet.id`) the pin is on */
  sheet?: string;
  /** PDFs: more passages the same comment is on */
  spots?: { page: number; rects: PageRect[]; quote: string }[];
  text: string;
  createdAt: number;
  updatedAt?: number;
  resolved?: boolean;
  /** when it was last marked done (kept for the history when it is reopened: then `resolved` goes) */
  resolvedAt?: number;
  /** when it was last reopened */
  reopenedAt?: number;
  /** in `Item.deletedComments`: when it was deleted */
  deletedAt?: number;
  /** when it was last restored from the deleted ones */
  restoredAt?: number;
  /** the checkbox top right of the block is off: its words are underlined only while the block is hovered / active */
  hoverOnly?: boolean;
  /** a question asked Claude about these words, saved with the bookmark: `text` is Claude's answer (Markdown) */
  ai?: { q: string; short?: boolean; more?: AskTurn[] };
  /** a comment on a picture instead of words (notes, pages): the picture's own source (`picKey`: 'file:<id>', a URL, or
   *  'h:<hash>' for a long data: URL) and which one of the pictures with that source it is (0 = the first); `quote` is
   *  then just its label (header / alt text or "Picture") and nothing is underlined */
  pic?: string;
  picN?: number;
}

export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  folderId: string | null;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  /** Library favourite: listed in the file explorer's Favourites section */
  starred?: boolean;
  /** note: markdown text */
  content?: string;
  /** pdf / image / file: id of the binary in files/ */
  fileId?: string;
  mime?: string;
  size?: number;
  /** PDF of a project whose name doesn't say what it is about: the topic on its first slide ('' = none found) */
  heading?: string;
  /** pdf reading position */
  page?: number;
  pages?: number;
  /** pdf: shown with dark paper and light text, pictures in their own colours (lib/pdfDark.ts) */
  darkPages?: boolean;
  /** pdf ink per page number (1-based) */
  ink?: Record<string, InkStroke[]>;
  /** pdf: highlights on its text */
  marks?: PdfMark[];
  /** pdf: the cards on the workspace beside it, their groups, the links and the drawing on the canvas */
  excerpts?: Excerpt[];
  wsGroups?: WsGroup[];
  wsLinks?: WsLink[];
  wsInk?: InkStroke[];
  /** pdf: other PDFs read together with this one on the same workspace (item ids) */
  wsDocs?: string[];
  /** notebook: its pages */
  sheets?: Sheet[];
  /** notebook: cover colour */
  cover?: string;
  comments?: NoteComment[];
  /** deleted comments, kept for the comment history (restore); Settings → Comments decides if the history shows them */
  deletedComments?: NoteComment[];
  /** marked "review this" — shows in Up next */
  reviewDue?: string;
  /** uni tasks in MyCalendar it belongs to: "to review" while one is active there (lib/uniLinks.ts) */
  uniTasks?: UniLink[];
  tags?: string[];
  /** 'pages' = lives in the Pages section, not in the Library (lib/spaces.ts) */
  space?: 'pages';
  /** Pages: pinned to the top of the Pages screen */
  pinned?: boolean;
  /** Notes: place among the pinned notes (dragged by hand; lower first, unset after the ordered ones) */
  pinOrder?: number;
  /** Pages: a temporary page goes to the Bin at this time (epoch ms) */
  expiresAt?: number;
  /** Notes: images placed freely on the page */
  floats?: NoteFloat[];
  /** Notes: drawing on the page; points are CSS px of the note page (x, y, pressure) */
  sketch?: InkStroke[];
  /** Notes: the title comes from the first line (none typed) — a "# …" first line then stays in the text */
  autoTitle?: boolean;
  /** Notes: made by the ⌘P quick note and not kept yet — removed (not binned) when it is still empty */
  draft?: boolean;
  /** notes + Library pages: locked folded sections (HeadingFolds keys `H2:Text:0`) — folded every time the page opens */
  foldLocks?: string[];
  /** where reading stopped when it was last closed or its tab was left (lib/leftOff.ts, components/LeftOff.tsx) */
  leftOff?: LeftOff;
  /** questions asked Claude about this document (or words selected in it) and saved with the bookmark — lib/asks.ts */
  asks?: AskNote[];
  /** marked for review and finished (epoch ms) */
  reviewedAt?: number;
  /** marked as read on the lecture page / exam plan (lib/lectures.ts), epoch ms */
  readAt?: number;
  /** written by Claude from other documents: a one-page summary, or practice problems with worked solutions */
  made?: { kind: MadeKind; from: string[]; at: number };
}
/** what Claude writes as a note: one page, practice problems, or a whole lecture explained (projects) */
export type MadeKind = 'summary' | 'exercises' | 'review' | 'paper' | 'critique' | 'facts' | 'grammar' | 'reading' | 'chapter' | 'gaps' | 'outline' | 'notes' | 'questions' | 'sheet' | 'glossary';

/** an open uni task of MyCalendar */
export interface UniTaskRef {
  /** the task's id in MyCalendar */
  id: string;
  title: string;
  course?: string;
  kind?: string;
  /** day and start of the lecture it came from */
  date?: string;
  start?: number;
  due?: string;
  /** parked under "Passive" in MyCalendar */
  passive?: boolean;
}
/** a file's link to a uni task (lib/uniLinks.ts) */
export interface UniLink extends UniTaskRef {
  /** this file was reviewed / the task was ticked (epoch ms) */
  done?: number;
  /** changed here and not written to MyCalendar yet */
  pending?: 'done' | 'open';
  /** the task no longer exists in MyCalendar */
  gone?: boolean;
}

/** one follow-up question to Claude and its answer (Markdown), kept under the first question of an AskNote / AI comment */
export interface AskTurn {
  q: string;
  a: string;
  at: number;
}

/** a question asked Claude about a card, quiz question or document, saved with its answer (components/AskClaude.tsx) */
export interface AskNote {
  id: string;
  /** the question */
  q: string;
  /** Claude's answer (Markdown) */
  a: string;
  at: number;
  /** the selected words it was asked about (documents) */
  quote?: string;
  /** PDF page of those words */
  page?: number;
  /** saved as Claude's shorter summary of the question and answer */
  short?: boolean;
  /** follow-up questions asked after the first one, oldest first (the first question + answer are q / a) */
  more?: AskTurn[];
}

/* ---------------------------------------------------------------- flashcards */

/** a difference a typed gap may have and still count: capitals, accents, punctuation, number formats, articles, a typo */
export type GapMode = 'case' | 'accents' | 'punct' | 'numbers' | 'articles' | 'typos';

export type CardType = 'basic' | 'mc' | 'gap' | 'tf';

/** where the answer is explained: a note (or pdf) and a heading anchor inside it */
export interface CardSource {
  itemId?: string;
  /** shown when the item is missing (e.g. "Lecture 4") */
  title?: string;
  /** heading slug inside a note (lib/slug.ts) */
  anchor?: string;
  /** readable label of the section (the heading text) */
  label?: string;
  /** pdf page */
  page?: number;
  /** the selected words the card was made from: opening the source goes to them */
  quote?: string;
}

/** a card about a picture with covered parts: `ask` is the box it asks for, `Card.back` that box's words */
export interface HiddenParts {
  fileId: string;
  /** height / width of the picture */
  ratio: number;
  /** rectangles in picture coordinates 0..1 */
  boxes: { id: string; r: PageRect; label: string }[];
  ask: string;
  /** cover all boxes (default) or only the one asked for */
  only?: boolean;
}

export interface CardOption {
  text: string;
  correct: boolean;
}

export interface Srs {
  /** epoch ms when it is due again; 0 = new */
  due: number;
  /** days */
  interval: number;
  ease: number;
  reps: number;
  lapses: number;
  last?: number;
}

export interface Card {
  id: string;
  deckId: string;
  type: CardType;
  /** markdown with MyStudy inline syntax (==highlight==, {{gap}}, $math$ …) */
  front: string;
  /** basic: the answer. gap: unused (gaps live in front). mc/tf: optional extra text after answering */
  back?: string;
  options?: CardOption[];
  /** tf: the correct answer */
  truth?: boolean;
  explanation?: string;
  hint?: string;
  /** basic cards: a picture with covered parts under the question (components/HideParts.tsx) */
  hide?: HiddenParts;
  source?: CardSource;
  tags?: string[];
  srs: Srs;
  createdAt: number;
  /** out of rotation: no review asks it until it is put back (lib/cardActions.ts) */
  off?: boolean;
  /** set the first time the card was shown — highlights play their marker animation only before that */
  seenAt?: number;
  /** brought back after it was set aside: how often it had been forgotten by then (lib/reviewEnd.ts) */
  keptAt?: number;
  /** questions asked Claude about this card and saved (boxes around the card) — lib/asks.ts */
  asks?: AskNote[];
}

export interface Deck {
  id: string;
  title: string;
  description?: string;
  folderId: string | null;
  /** default source note for cards without their own */
  sourceItemId?: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  /** "Deck Tailor" / import provenance */
  origin?: string;
  /** the superset it belongs to (lib/supersets.ts); none = top level */
  groupId?: string | null;
  /** inactive sets sit below the active ones and are left out of "Review all" */
  inactive?: boolean;
  /** review options this set sets itself (the rest comes from its supersets / All sets — lib/studyOptions.ts) */
  study?: StudyOptions;
  /** daily limits changed only for one day (Review options → "Only today"; lib/studyOptions.ts) */
  studyToday?: TodayLimits;
}

/**
 * Daily limits that hold for one day only and replace the level's usual limits on that day ("Only today" in
 * Review options). `day` = the local day they belong to (dayOf in lib/studyOptions.ts, starts 3 am); on any other day they are ignored.
 */
export interface TodayLimits {
  day: number;
  newPerDay?: number;
  /** 0 = no limit today */
  reviewsPerDay?: number;
}

/**
 * Review options of a set, a superset or "All sets" (settings.study). Every field is optional: unset = inherited from
 * the level above (lib/studyOptions.ts). The daily limits are budgets shared by everything below the level that sets them.
 */
export interface StudyOptions {
  /** new cards per day */
  newPerDay?: number;
  /** reviews per day (0 = no limit) */
  reviewsPerDay?: number;
  /** order of new cards: as added or random */
  newOrder?: 'added' | 'random';
  /** order of due reviews: oldest due first, random, hardest first (lowest ease) or set by set */
  reviewOrder?: 'due' | 'random' | 'hardest' | 'set';
  /** where new cards go in a session: after the reviews, before them or mixed in */
  newMix?: 'after' | 'before' | 'mixed';
  /** basic cards: ask the front (default), the back, or either side */
  direction?: 'front' | 'back' | 'both';
  /** card types that are studied (default all) */
  types?: CardType[];
  /** learning: "Again" brings a card back after this many minutes (1) */
  againMinutes?: number;
  /** learning: "Hard" on a new card brings it back after this many minutes (8) */
  hardMinutes?: number;
  /** first interval after "Good" on a new card, days (1) */
  graduatingDays?: number;
  /** first interval after "Easy" on a new card, days (4) */
  easyDays?: number;
  /** longest interval, days */
  maxDays?: number;
  /** all intervals are multiplied by this percentage (100) */
  intervalPercent?: number;
  /** move cards learned together a few percent apart (default on) */
  spread?: boolean;
  /** how intervals are worked out: the present schedule, or FSRS (lib/fsrs.ts) */
  method?: 'classic' | 'fsrs';
  /** FSRS: a card comes back when the chance to remember it has fallen to this many percent (90) */
  keepPercent?: number;
  /** gap texts: what may differ from the written answer (lib/cardFormat.ts GAP_MODES; default DEFAULT_GAP_MODES) */
  gapModes?: GapMode[];
  /** a card forgotten this many times is set aside (left out of reviews); 0 = never */
  leechLapses?: number;
  /** reading cards aloud with the device's voices: only with the button (default), or by itself when a side appears */
  speak?: 'button' | 'front' | 'back' | 'both' | 'off';
  /** the language that is read aloud, 'auto' (default) = recognised from the writing (e.g. 'zh-CN', 'es-ES') */
  speakLang?: string;
  /** pinyin above Chinese characters: never (default), once the answer is shown, or always */
  pinyin?: 'off' | 'answer' | 'always';
}

/** a superset: a group of card sets and other supersets, nested freely (Languages › Spanish, Uni › Semester › Course) */
export interface DeckGroup {
  id: string;
  title: string;
  parentId: string | null;
  color: string;
  createdAt: number;
  updatedAt: number;
  /** review options for every set inside (lib/studyOptions.ts) */
  study?: StudyOptions;
  /** daily limits changed only for one day (lib/studyOptions.ts) */
  studyToday?: TodayLimits;
}

/** a quiz question: written in Card Markdown like a flashcard (mc / tf / gap / basic), but without scheduling */
export type QuizQuestion = Omit<Card, 'deckId' | 'srs' | 'createdAt' | 'seenAt'>;

/** a quiz Claude made from documents (Quizzes → Create quiz, or the connector's quiz_create) */
export interface QuizSet {
  id: string;
  title: string;
  description?: string;
  /** the notes / PDFs it was made from */
  sourceItemIds: string[];
  /** Library folder it is filed under in the Quizzes page (the folder of its documents) */
  folderId: string | null;
  questions: QuizQuestion[];
  /** a practice exam: answered against the clock, results at the end */
  exam?: { minutes: number };
  createdAt: number;
  updatedAt: number;
  origin?: string;
}

export interface ReviewLog {
  cardId: string;
  deckId: string;
  at: number;
  /** 1 again · 2 hard · 3 good · 4 easy */
  grade: 1 | 2 | 3 | 4;
}

export interface QuizResult {
  id: string;
  /** the card set a quick quiz was drawn from ('' for a QuizSet) */
  deckId: string;
  /** the QuizSet this attempt belongs to */
  quizId?: string;
  at: number;
  total: number;
  correct: number;
  /** answered so far — an unfinished quiz shows in Continue */
  answered: number;
  cardIds: string[];
  /** one letter per answered question in the order of `cardIds`: 1 right, 0 wrong, - unknown; missing in older attempts */
  marks?: string;
  /** a practice exam: points reached and possible */
  points?: { got: number; of: number };
  /** a practice exam's answers and points per question, in the order of `cardIds` (kept for the latest attempt only);
   *  `got` null = an open question not marked yet */
  exam?: { answers: ExamAnswer[]; got: (number | null)[] };
}

/** mc: option indices · gap: the typed words · tf: the choice · open: the text · null: not answered */
export type ExamAnswer = number[] | string[] | string | boolean | null;

/** an exam and what it covers (lib/examPlan.ts, pages/Exam.tsx) */
export interface Exam {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  /** the appointment in MyCalendar it comes from: the date follows it */
  eventId?: string;
  /** Library folders whose lectures belong to it (with their sub-folders) */
  folderIds: string[];
  /** documents in those folders that are not part of the exam */
  skip?: string[];
  /** weekdays without studying, 0 = Sunday */
  restDays?: number[];
  /** the study project it belongs to */
  projectId?: string;
  createdAt: number;
  updatedAt: number;
}

/* ---------------------------------------------------------------- study projects (lib/projects.ts) */

/** what kind of project it is: words, dates, texts and the goal follow it (lib/projectTypes.ts); unset = a course */
export type ProjectType = 'course' | 'research' | 'language' | 'book' | 'talk' | 'mix';

/** what is written for every lecture, paper, unit … of a project */
export type ProjectMake = 'review' | 'cards' | 'quiz' | 'exercises' | 'summary' | 'paper' | 'critique' | 'facts' | 'vocab' | 'grammar' | 'reading' | 'practice' | 'chapter';
/** what is written about everything in it, when asked for (`sheet` and `glossary` can grow with each lecture) */
export type ProjectWhole = 'compare' | 'map' | 'gaps' | 'outline' | 'notes' | 'questions' | 'sheet' | 'glossary' | 'mock';

export interface ProjectTask {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  due?: string;
  /** when it was ticked (epoch ms) */
  done?: number;
}

/** what has to be done before a lecture counts as worked through */
export type ProjectNeed = 'read' | 'review' | 'cards' | 'quiz' | 'exercise';

/** something that is due some days before (-) or after (+) every lecture, exercise … */
export interface DueRule {
  id: string;
  on: ProjectSession['kind'];
  what: ProjectNeed | 'task';
  /** what = 'task': its words */
  title?: string;
  days: number;
  /** the day it was made: earlier dates are left alone */
  from?: string;
}

/** one lecture or one exercise of a project: its day, and the documents once they are there. In other kinds of projects
 *  'lecture' is the paper, unit, chapter …, 'exercise' the user's own chapter or part; 'event' = an appointment without documents */
export type DocRole = 'script' | MadeKind;
export interface ProjectSession {
  id: string;
  kind: 'lecture' | 'exercise' | 'event';
  /** YYYY-MM-DD; unset = material without a day */
  date?: string;
  /** "10:15" */
  time?: string;
  /** its own name; unset = "Lecture 5" by its place in the row, with its topic (lib/lectureNames.ts) */
  title?: string;
  /** what it is about, as typed in ('' = none); unset = found in its documents */
  topic?: string;
  /** the theme it is listed under (papers, sources) */
  group?: string;
  /** the course in MyCalendar it comes from: day and time follow it */
  course?: string;
  itemIds?: string[];
  /** what a document of `itemIds` is used as, by its id: the script Claude writes from, or the user's own review, summary,
   *  exercises … in place of Claude's. Without an entry it is simply one of the documents */
  as?: Record<string, DocRole>;
  tasks?: ProjectTask[];
  /** exercise: the day it is handed in (unset = its own day) */
  due?: string;
  /** exercise: what was reached, of how many points */
  points?: { got: number; of: number };
  /** cancelled, or left out by the user */
  off?: boolean;
  /** a date of MyCalendar the user deleted here (always with `off`): kept, or it would come back; shown nowhere */
  gone?: boolean;
  /** moved here by the user: the day MyCalendar has for it. Its own day stays until MyCalendar moves it too */
  moved?: { date?: string; time?: string };
  /** ticked by hand, or in MyCalendar (epoch ms) */
  done?: number;
  /** what this one needs to be done (unset = Project.needs) */
  needs?: ProjectNeed[];
  /** tasks that come from a rule (DueRule.id) and when they were ticked */
  ruled?: Record<string, number>;
  /** what Claude was already asked to write, so nothing is written twice */
  asked?: (ProjectMake | ProjectWhole)[];
  /** the uni tasks in MyCalendar that belong to it (lib/uniLinks.ts) */
  uniTasks?: UniLink[];
}

/** the lines of the plan: reading and the like · exercises, own chapters · cards and quizzes */
export type PlanTrack = 'units' | 'second' | 'cards';
export interface CatchUpPlan {
  until: string;
  from: string;
  /** in which order (unset = together, by their days) */
  order?: 'seq' | 'rev' | 'together' | 'new';
  /** own timeline: when each track is worked on; unset = simple mode */
  bars?: { track: PlanTrack; from: string; to: string }[];
  /** days on which tracks overlap: how much of the time each one gets (unset = the same) */
  shares?: Record<string, Partial<Record<PlanTrack, number>>>;
  /** minutes a day (own timeline; unset = whatever it takes) */
  minutes?: number;
}

/** a comparison of papers: one row each, every cell with the page it is from */
export interface ProjectCompare {
  cols: { id: string; name: string }[];
  rows: { itemId: string; cells: Record<string, { text: string; page?: number }> }[];
  /** where they agree and where not (Markdown) */
  agree?: string;
  differ?: string;
  at: number;
}
/** the topics of all documents and how they are related */
export interface ProjectMap {
  topics: { id: string; name: string; text: string; main?: boolean; items: { itemId: string; page?: number }[] }[];
  links: { a: string; b: string; label?: string }[];
  /** the documents it was made from */
  from: string[];
  at: number;
}

/** how a project's lectures are called: "Lecture 4: Trees", "Lecture 4" with the topic below, the other way round, or only the number */
export type Naming = 'both' | 'number' | 'topic' | 'plain';
export interface Project {
  /** its superset on the Cards page, and the folders (ids) its own folder was in when it was put there (lib/projectCards.ts) */
  cardsAt?: { group: string; at: string };
  id: string;
  title: string;
  color: string;
  type?: ProjectType;
  /** a course at school: lessons, homework, tests */
  school?: boolean;
  /** the Library folder its documents are in; exercise sheets go to a folder "Exercises" inside */
  folderId: string;
  /** courses of MyCalendar's uni tab (id = the course's name), or other appointments there */
  courses?: { id: string; kind: ProjectSession['kind'] }[];
  sessions: ProjectSession[];
  naming?: Naming;
  /** themes that papers are listed under, in order */
  groups?: string[];
  /** old exams: models for practice exams, not read as lectures */
  oldExams?: string[];
  /** what is written for every lecture */
  make: ProjectMake[];
  /** written by itself as soon as a lecture has its documents */
  auto: boolean;
  /** project overview ('sheet') and glossary that grow with every lecture */
  keep?: ('sheet' | 'glossary')[];
  /** how the lecture reviews are written ('' or unset = DEFAULT_REVIEW_PROMPT) */
  reviewPrompt?: string;
  /** how its flashcards and quizzes are made ('' or unset = lib/studyStyle.ts) */
  cardsPrompt?: string;
  quizPrompt?: string;
  /** own prompts of all other texts (unset = PROMPTS in lib/projectTypes.ts) */
  prompts?: Partial<Record<ProjectMake | ProjectWhole, string>>;
  /** what Claude should know about it (added to everything it writes) */
  about?: string;
  /** documents in its folder that were taken out of it by hand */
  skip?: string[];
  /** what counts as done (unset = as the kind of project has it) */
  needs?: ProjectNeed[];
  rules?: DueRule[];
  /** percent of the exercise points needed to be allowed into the exam */
  admission?: number;
  /** deadlines that are no exams (those are Dataset.exams) */
  goals?: { id: string; title: string; date: string }[];
  /** language: where it should lead ("HSK 3"), and new words a day */
  level?: string;
  words?: number;
  /** chapters a week, counted from a day */
  pace?: { n: number; from: string };
  compare?: ProjectCompare;
  map?: ProjectMap;
  /** everything done by this day, spread from `from` on */
  catchUp?: CatchUpPlan;
  /** weekdays without studying, 0 = Sunday */
  restDays?: number[];
  /** set aside: no plan, never "behind", nothing written */
  paused?: boolean;
  /** finished (epoch ms): paused for good, its cards come up with the others */
  finished?: number;
  /** the steps (their keys) the plan had for the last day the app was open; what a day before today left open, until the user says
   *  what happens with it; and the steps put on top of a day by that answer (lib/projectLeft.ts) */
  dayPlan?: { day: string; steps: string[] };
  leftOver?: { from: string; steps: string[] };
  onTop?: { day: string; steps: string[] };
  /** the last week whose look back was closed (its Monday) */
  lookedBack?: string;
  createdAt: number;
  updatedAt: number;
}

/** a project's setup under a name of its own, to start others with */
export interface OwnProjectType {
  id: string;
  name: string;
  setup: Pick<Project, 'type' | 'school' | 'make' | 'auto' | 'keep' | 'reviewPrompt' | 'cardsPrompt' | 'quizPrompt' | 'prompts' | 'about' | 'needs' | 'rules' | 'admission' | 'level' | 'words' | 'restDays'>;
  createdAt: number;
  updatedAt: number;
}

/** a habit in MyCalendar and what ticks it (lib/habit.ts) */
export interface HabitLink {
  id: string;
  habitId: string;
  /** all due cards · one set · today's work of all projects · of one project · any studying */
  when: 'cards' | 'deck' | 'projects' | 'project' | 'any';
  /** the set or the project */
  ref?: string;
}

/** one finished round of the focus timer (components/FocusTimer.tsx) */
export interface FocusLog {
  id: string;
  /** when it began (epoch ms) */
  at: number;
  minutes: number;
  title: string;
  itemId?: string;
  /** written to MyCalendar as this appointment (by the Mac) */
  eventId?: string;
}

/** a question about the whole library with Claude's answer; [1], [2] … in the answer are `sources` (lib/libraryAsk.ts) */
export interface LibraryAsk {
  id: string;
  q: string;
  /** '' while it waits for the Mac */
  a: string;
  at: number;
  sources: { n: number; title: string; itemId?: string; cardId?: string; page?: number; quote: string }[];
}

export interface Settings {
  design: Design;
  /** colour theme id (src/lib/themes.ts); unset = the design's own (A → Dusk, B → Daylight, C → Ribbed Glass) */
  theme?: string;
  /** small UI state (navigator open, …): stays on this device, never synced (src/lib/deviceState.ts) */
  ui: Record<string, string>;
  /** the MyCalendar habit that gets ticked when today's reviews are done ('' = none) */
  reviewHabitId?: string;
  /** what ticks it: every due card reviewed (default), or any studying: that, a finished quiz, a lecture read or a focus round */
  habitCounts?: 'cards' | 'any';
  /** habits in MyCalendar and what ticks them; unset = the two fields above, from before there were several */
  habitLinks?: HabitLink[];
  /** the link to MyCalendar as a whole; false = nothing is read from it or written to it */
  calendarLink?: boolean;
  /** its parts, all on unless false: uni tasks · today's appointments on Home · exams · courses for projects */
  calendarUni?: boolean;
  calendarToday?: boolean;
  calendarExams?: boolean;
  calendarCourses?: boolean;
  /** the plans' tasks stand on MyCalendar's Today page (default on; lib/calendarTasks.ts) */
  calendarStudy?: boolean;
  /** when a project's uni task is ticked there: the lecture is worked through (default), or only by hand */
  calendarUniTick?: 'worked' | 'hand';
  /** finished focus rounds are written to MyCalendar as appointments (default on) */
  focusToCalendar?: boolean;
  /** new cards per day over all sets (= "All sets" in the Flashcards review options; lib/studyOptions.ts) */
  newPerDay: number;
  /** review options of "All sets" (Flashcards → Review options); sets and supersets can override them */
  study?: StudyOptions;
  /** "All sets" daily limits changed only for today */
  studyToday?: TodayLimits;
  /** notebooks: the paper for new notebooks and "+ Page" (lib/notebook.ts paper ids) and imported custom papers */
  notebook?: { paper?: string; papers?: PaperTemplate[] };
}

/** a custom notebook paper: an imported image or PDF page used as the background of new pages */
export interface PaperTemplate {
  id: string;
  name: string;
  fileId: string;
  kind: 'pdf' | 'image';
  /** PDF page (1-based) */
  page?: number;
  /** height / width */
  ratio: number;
  createdAt: number;
}

export interface Dataset {
  version: 1;
  rev?: number;
  folders: Folder[];
  items: Item[];
  decks: Deck[];
  /** supersets of card sets */
  deckGroups: DeckGroup[];
  cards: Card[];
  reviews: ReviewLog[];
  /** quiz attempts */
  quizzes: QuizResult[];
  /** quizzes made from documents */
  quizSets: QuizSet[];
  settings: Settings;
  /** deleted things, kept BIN_DAYS days (lib/bin.ts) */
  bin: BinEntry[];
  /** MyCalendar's open uni tasks as the Mac last saw them, so every device can link files to them (lib/uniLinks.ts) */
  uniTasks?: UniTaskRef[];
  /** questions and quizzes that wait for Claude on the Mac */
  wishes?: ClaudeWish[];
  exams?: Exam[];
  projects?: Project[];
  projectTypes?: OwnProjectType[];
  focus?: FocusLog[];
  libraryAsks?: LibraryAsk[];
  /** cloud sync shared by all devices: cross-device sync on / off (set on the Mac, lib/storageModes.ts) */
  syncShared?: { crossDevice?: boolean; changedAt?: number; by?: string };
}

/** something asked of Claude on an iPad / iPhone: it waits here (synced) until MyStudy on the Mac answers it (lib/wishes.ts) */
export interface ClaudeWish {
  id: string;
  at: number;
  /** Claude tried and failed; "Try again" clears it */
  error?: string;
  /** a question (Ask Claude) */
  ask?: {
    target: { kind: 'card'; id: string } | { kind: 'quiz'; quizId: string; id: string } | { kind: 'item'; id: string };
    question: string;
    /** the saved question / comment that takes the answer; when it exists already this is a follow-up */
    saveAs: string;
    /** also give Claude the lecture / the whole document */
    withDocs?: boolean;
    quote?: string;
    page?: number;
    /** where the comment goes (words or a picture) */
    cm?: { quote: string; prefix?: string; pic?: string; picN?: number; page?: number; rects?: [number, number, number, number][] };
    picture?: string;
  };
  /** a quiz to write */
  quiz?: {
    title: string;
    itemIds: string[];
    count: number;
    language: string;
    extra: string;
    wanted?: string;
    /** how the quiz is made (a project's prompt); unset = the default */
    style?: string;
    context?: { name: string; kind: 'text' | 'image'; text?: string; mime?: string; fileId?: string }[];
    /** a practice exam of this many minutes, like these old ones */
    exam?: { minutes: number; like?: string[] };
  };
  /** a comparison or a topic map for a project (Project.compare, Project.map) */
  across?: { make: 'compare' | 'map'; itemIds: string[]; prompt: string; cols?: { id: string; name: string }[] };
  /** written for a project's lecture (lib/projects.ts) */
  project?: { id: string; sessionId: string; make: ProjectMake | ProjectWhole };
  /** flashcards to write from documents, as a set of their own */
  cards?: { title: string; itemIds: string[]; extra: string; group: string; style?: string };
  /** a summary, exercises or a lecture review to write (Item.made) */
  write?: { kind: MadeKind; itemIds: string[]; title: string; language: string; extra: string; count?: number; replace?: string;
    /** only what these documents add, put into `replace` (project overview, glossary) */
    grow?: boolean;
    /** project overview: written from scratch, also when there is one */
    anew?: boolean;
  };
  /** a question about the whole library: `LibraryAsk.id` takes the answer */
  library?: { question: string; saveAs: string; history?: { q: string; a: string }[] };
}

/** one deleted thing with everything that went with it (a folder takes its sub-folders, files and sets) */
export interface BinEntry {
  id: string;
  kind: 'item' | 'folder' | 'deck' | 'quiz';
  title: string;
  deletedAt: number;
  folders: Folder[];
  items: Item[];
  decks: Deck[];
  cards: Card[];
  /** kind 'quiz': the quiz with its results */
  quizSets?: QuizSet[];
  quizzes?: QuizResult[];
  /** flashcard sets that stayed although their folder or lecture went: where they belonged, linked again on restoring */
  setLinks?: { deckId: string; folderId?: string; sourceItemId?: string }[];
}

export const emptyDataset = (): Dataset => ({
  version: 1,
  folders: [],
  items: [],
  decks: [],
  deckGroups: [],
  cards: [],
  reviews: [],
  quizzes: [],
  quizSets: [],
  settings: { design: 'dusk', ui: {}, newPerDay: 10 },
  bin: [],
});
