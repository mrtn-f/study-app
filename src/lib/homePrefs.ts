/*
 * How the start pages of the Library and of Notes look (settings.ui, this device): changed with the switches beside
 * Recent, the wheel at the top right of Notes, Settings → Notes, or ⌘K.
 */
type Ui = Record<string, string>;

export const RECENT_VIEW = 'lib.recentView';
export const RECENT_ROWS = 'lib.recentRows';
export type RecentView = 'cards' | 'list' | 'pages';
export const recentView = (ui: Ui): RecentView => (ui[RECENT_VIEW] === 'list' || ui[RECENT_VIEW] === 'pages' ? ui[RECENT_VIEW] : 'cards') as RecentView;
export const recentRows = (ui: Ui): 'one' | 'two' => (ui[RECENT_ROWS] === 'one' ? 'one' : 'two');

export const NOTES_SHOW = 'notes.show';
export const NOTES_QUICK_OPEN = 'notes.quickOpen';
export const NOTES_TEMP = 'notes.showTemp';
export const NOTES_PIN_ROWS = 'notes.pinRows';
export const NOTES_LATEST_ROWS = 'notes.latestRows';

export interface NotesPrefs {
  /** only the headlines, big, instead of the start of the text */
  heads: boolean;
  /** the New note box keeps its writing area open */
  quickOpen: boolean;
  /** the Temporary section */
  temp: boolean;
  pinRows: 1 | 2;
  latestRows: 1 | 2;
}
export const notesPrefs = (ui: Ui): NotesPrefs => ({
  heads: ui[NOTES_SHOW] === 'heads',
  quickOpen: ui[NOTES_QUICK_OPEN] === '1',
  temp: ui[NOTES_TEMP] !== '0',
  pinRows: ui[NOTES_PIN_ROWS] === '2' ? 2 : 1,
  latestRows: ui[NOTES_LATEST_ROWS] === '1' ? 1 : 2,
});

/** Cards page: the sets as piles or as a list; design B starts with the list */
export const CARDS_VIEW = 'cards.view';
export type CardsView = 'piles' | 'list';
export const cardsView = (s: { design: string; ui: Record<string, string> }): CardsView => (s.ui[CARDS_VIEW] === 'piles' || s.ui[CARDS_VIEW] === 'list' ? s.ui[CARDS_VIEW] : s.design === 'bold' ? 'list' : 'piles');

/** Cards page: the Inactive section folded away ('1'), the folder wheel, and its Smart filter (`folderTree` in lib/supersets.ts) */
export const CARDS_FOLDED = 'cards.inactiveFolded';
export const CARDS_WHEEL = 'cards.wheel';
export const CARDS_AUTO = 'cards.autoFolders';
export const cardsWheel = (ui: Ui) => ui[CARDS_WHEEL] !== '0';
export const cardsAuto = (ui: Ui) => ui[CARDS_AUTO] !== '0';

/** Quizzes page: the wheel (default) or the lecture shelf, the open folder, and the folder wheel */
export const QUIZ_VIEW = 'quiz.view';
export const QUIZ_FOLDER = 'quiz.folder';
export const QUIZ_WHEEL = 'quiz.wheel';
export type QuizView = 'wheel' | 'shelf';
export const quizView = (ui: Ui): QuizView => (ui[QUIZ_VIEW] === 'shelf' ? 'shelf' : 'wheel');
