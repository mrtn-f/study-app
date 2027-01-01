# MyStudy Card Markdown

A plain-text format for flashcard sets. Write it by hand, ask Claude for it, or export a set from the app.
Files end in `.cards.md` (or `.csv`, see the end). Import them in **Flashcards → New → Import a file**, through the
Claude connector (`flashcards_import_set`), or let **Deck Tailor** convert an existing CSV / Anki / text file into it.

The short reference that the app, Deck Tailor and the connector use lives in `src/lib/formatGuide.ts`.
This page is the long version with examples.

## A whole set

```markdown
---
deck: Eigenvalues
description: Linear Algebra, lecture 4
folder: Linear Algebra
source: Lecture 4 – Eigenvalues
tags: [linear-algebra, exam]
---

## Q: What is an ==eigenvector== of a matrix $A$?
A: A vector $v \neq 0$ with $Av = \lambda v$ for some scalar $\lambda$.
? $A$ only stretches it: the =={green}direction== stays the same.
@source [[#Definition 4.3]]

## MC: Which matrices always have only real eigenvalues?
- [x] Symmetric matrices
- [ ] Rotation matrices
- [ ] Upper triangular complex matrices
- [ ] Every 2×2 matrix
? Spectral theorem.
@source [[#Rotations]]

## GAP
The eigenvalues of $A$ are the roots of the {{characteristic polynomial|χ(t)}} $\det(A - tI)$.
@source [[#The characteristic polynomial]]

## TF: Every real 2×2 matrix has a real eigenvalue.
= false
? The 90° rotation has none.
```

## Front matter

All keys are optional.

| Key | Meaning |
| --- | --- |
| `deck` | Title of the set. Falls back to the file name. |
| `description` | One line shown under the title. |
| `folder` | An existing Library folder (optional). A set with a source is filed beside that document; a folder is never created for a set. |
| `superset` | Where the set sits on the Flashcards page: a path of nested supersets, `Uni / Semester 3 / Algorithms` or `Languages / Spanish` (`›` works too). Missing supersets are created. |
| `source` | Default note for `[[#Section]]` links (matched by title, case does not matter, `.md` / `.pdf` may be left out). |
| `tags` | Tags for every card that has no `@tags` line of its own. |

## Card types

Each card starts with a `## ` heading. Case does not matter (`## mc:` works).

| Heading | Card | Body |
| --- | --- | --- |
| `## Q: question` | Basic: reveal the answer, then grade yourself | More question lines, then `A: answer` (more answer lines may follow). Without an `A:` line, everything below the heading is the answer. |
| `## MC: question` | Multiple choice | `- [ ] option` / `- [x] option`. Several `[x]` → the card asks for all of them and shows a Check button. |
| `## GAP` | Gap text | The text, with `{{answer}}` blanks. |
| `## TF: statement` | True / false | `= true` or `= false`. |

### Gaps

| Write | Means |
| --- | --- |
| `{{roots}}` | one blank |
| `{{roots\|starts with r}}` | a blank with a hint shown inside it |
| `{{colour/color}}` | several accepted answers, the first one is shown as the solution |
| `{{20,000/twenty thousand}}` | the same: spelled-out numbers, abbreviations, synonyms |
| `{{km\/h}}` | a slash that belongs to the answer |

What still counts as right is set in Flashcards → Review options → "Gap texts accept", for all sets, a superset or a set.
On by default: capital letters, accents, punctuation (hyphens and spaces too) and number formats (`20,000` = `20.000` =
`20000`). Off by default: a missing article and small typos. Variations are also edited in the card's form, and after a
wrong answer "Accept … too" adds what was typed to the card.

## Lines every card may have

| Line | Meaning |
| --- | --- |
| `? text` | Explanation shown after answering. Several `?` lines are joined. |
| `@source [[Note#Section]]` | Where the answer is explained. The card gets a **Show in notes** button that opens the note beside the card, scrolled to that heading. |
| `@source [[#Section]]` | The same, in the set's `source` note. |
| `@source [[Script.pdf#p12]]` | A page in a PDF from the library. |
| `@quote words` | Goes with `@source`: the words at that place the card is about, on one line. Opening the source scrolls to them and marks them for a moment; if they are gone, the section or page opens as usual. Cards made from selected text have it; keep it when rewriting a set. |
| `@hint text` | Hint shown on request. |
| `@tags a, b` | Tags for this card. |
| `@ask question` | A question asked Claude about this card and saved with the bookmark (shown as a small box beside the card in reviews and quizzes). Several are allowed. Downloading a set asks whether to include them. |
| `@answer text` | The answer to the `@ask` (or `@followup`) line above it, one `@answer` line per line of the answer (an empty `@answer` is an empty line). |
| `@followup question` | A follow-up question asked Claude after the `@ask` above it (in the same conversation), saved with it; its `@answer` lines follow. Several are allowed, in order. |

### Picture cards (hidden parts)

Made in the app (**Picture with hidden parts**): boxes over a picture's labels, one card per box. In text:

```
## Q: 
A: Stroma
@hide file:fabc123 0.75 2 only
@box 62,18,20,6 Outer membrane
@box 62,31,20,6 Stroma
```

`@hide` = the stored picture, its height / width, the number of the box this card asks for, and `only` when just that box
is covered (else all are). Each `@box` is `left,top,width,height` in percent of the picture, then the label. The question
after `## Q:` is optional. Keep these lines as they are: the picture only exists where the set was made (a `.mystudy`
bundle carries it along). In CSV they stand in an extra `hide` column.

Section names are matched forgivingly: the exact heading first, then a heading that starts with the text, then one that
contains it. `[[#characteristic poly]]` finds "The characteristic polynomial".

## Inline formatting

Works in questions, answers, options and explanations.

| Write | Shows |
| --- | --- |
| `==key word==` | A highlight that sweeps in like a marker, left to right with a shimmer, the first time the card is seen. |
| `=={green}key word==` | Coloured highlight: `yellow` (default), `green`, `blue`, `pink`, `orange`. |
| `**bold**`, `*italic*`, `` `code` `` | as usual |
| `$x^2$`, `$$\int_0^1 f\,dx$$` | math (KaTeX) |
| ```` ```mermaid ```` blocks | a diagram (flowchart, mind map, sequence, timeline …), drawn by Mermaid |
| ```` ```python ```` blocks, `![alt](url)`, `[text](url)` | code, images, links |
| `[sound:https://…/word.mp3]`, `[sound:file:<id>.mp3]` | Audio, written as in Anki: a play button in the text. The side's audio plays by itself when it is shown (or only with the button: Settings → Flashcards → Audio); the **Replay** button on the card or `R` plays it again. `file:` sounds are stored files (Anki imports). |

## Writing good cards

- One thing per card; the overview of a concept or algorithm (its steps) is one card. Pick the type that fits the fact instead of writing two cards about it.
- GAP for definitions and formulas, MC for "which of these", TF for common misconceptions, Q for explanations.
- Highlight only the 1–3 words that matter. Never highlight inside MC options, TF statements or gaps: it gives the answer away.
- MC: 3–4 options, plausible distractors from the same topic.
- Link every card to its section with `@source` when there is a lecture note.
- Write the cards in the language of the source material (German notes → German cards) unless asked otherwise. The
  format keywords (`Q`, `A`, `MC`, `GAP`, `TF`, `true` / `false`, `@source` …) always stay in English.

## Quizzes

Quizzes (Quizzes → Create quiz, or the connector's `quiz_create`) use the same format: every card is one question
(mostly MC, some TF / GAP / Q, each with a `?` explanation), `deck:` is the quiz title. Quiz questions are not
scheduled like flashcards.

## Lecture notes with linked cards

The connector tool `flashcards_import_set` takes an optional `note` (title + Markdown). The note is imported first, the
set's `source` is set to it, and every `@source [[#Section]]` link points into it. In the note, use normal Markdown
headings (`## Definition 4.3`) for the sections the cards link to.

## CSV

One card per row. The header row is required for anything but plain front/back sheets.

```csv
type,front,back,options,explanation,source,hint,tags
basic,What is an eigenvalue?,A scalar λ with ==Av = λv==,,,[[#Definition 4.3]],,definition
mc,Eigenvalues of (2 1; 1 2)?,,*1 and 3|2 and 2|0 and 4,χ(t)=(t−1)(t−3),,,
gap,The eigenvalues are the {{roots}} of χ(t).,,,,,,
tf,Every real 2×2 matrix has a real eigenvalue.,false,,The 90° rotation has none.,,,
```

- `type`: `basic` / `q`, `mc`, `gap` / `cloze`, `tf`. Left empty, it is guessed (options → mc, `{{…}}` → gap, else basic).
- `options`: separated by `|`; mark the right ones with a leading or trailing `*`. For mc cards, `back` may instead name the right option or its number.
- `tf`: `back` is `true` or `false`.
- A sheet without this header is read as `front,back[,tags]`.
- Quote cells that contain commas or line breaks (`"a, b"`); double quotes inside are doubled (`""`).

## Other imports

- **Anki**: `.apkg` / `.colpkg` packages from any Anki version (pictures and sounds included) and "Notes in Plain Text" exports
  (`.txt`, tab separated). The import shows a **Card layout** for every note type: drag its fields onto Front, Back or
  "Not shown" and pick Q & A or gap text; the preview shows the result. Cloze deletions become gaps, MathJax becomes
  `$…$`. Sets can be exported back as an Anki package (Flashcards → Export), sounds included. Cards imported before
  MyStudy kept audio get their sounds back by choosing the same package again: the import shows "Add audio", or
  Settings → Flashcards → "Audio for cards imported earlier" (⌘K "Add audio to Anki cards imported earlier").
- **Deck Tailor** (Flashcards → New → Make cards with Claude) upgrades any of these with Claude: highlights, choice and gap cards, explanations, and
  links into a lecture note. You can edit the result before importing it or download it as `.cards.md`.
