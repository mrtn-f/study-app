/**
 * The reference for MyStudy Card Markdown — shown in the Workshop's "Format guide", given to Claude by the Deck
 * Tailor and returned by the connector's flashcards_format_guide tool. docs/CARD_FORMAT.md is the long version.
 */
export const CARD_FORMAT_GUIDE = `# MyStudy Card Markdown (.cards.md)

A set is one Markdown file: optional front matter, then one card per "## " heading.

---
deck: Eigenvalues                     # set title (required when importing as a new set)
description: Linear Algebra, lecture 4
folder: Linear Algebra                # optional: an existing library folder
superset: Uni / Semester 3 / Linear Algebra   # where the set sits on the Flashcards page (nested supersets, created if missing)
source: Lecture 4 – Eigenvalues       # default note for [[#Section]] links
tags: [linear-algebra, exam]
---

## Card types

## Q: question text                   basic card. More question lines may follow; the answer starts at a line "A: …".
A: answer text                        (without an "A:" line, all lines under the heading are the answer)

## MC: question text                  multiple choice; one or more options marked [x]
- [ ] wrong option
- [x] right option

## GAP                                gap text; each {{…}} becomes a blank to fill in
The eigenvalues are the {{roots}} of the {{characteristic polynomial|χ(t)}}.
    {{answer}}           one blank
    {{answer|hint}}      blank with a hint shown inside it
    {{colour/color}}     several accepted answers; the first one is shown as the solution
    {{20,000/twenty thousand}}   list every fair way to write it: spelled-out numbers, abbreviations, synonyms
    {{km\\/h}}            "\\/" is a slash that belongs to the answer
    Capital letters, accents, punctuation and thousands separators (20,000 = 20000) don't matter unless the user
    turned that off in the review options (gapModes), so don't list those.

## TF: statement                      true / false
= false

## Lines every card may have
? explanation shown after answering (several "? " lines are joined)
@source [[Note title#Section heading]]   link to where the answer is explained — the card gets a "Show in notes" button
@source [[#Section heading]]             the same, in the set's default source note
@source [[Script.pdf#p12]]               a PDF page
@quote the roots of the polynomial        the words there the card is about (after @source): they are marked when opened
@hint short hint shown on request
@tags definition, proof
@ask Why is it called "eigen"?           a question asked Claude about the card and saved (shown as a box beside the card)
@answer German for "own": …               its answer, one @answer line per line (export asks whether to include them)
@followup And "eigenvalue"?              a follow-up question asked after it, with its own @answer lines below
@hide file:<id> 0.75 2                   a picture card (made in the app: boxes over a picture's labels, one card per box):
@box 62,18,20,6 Outer membrane           height/width, the box this card asks for, "only" = cover just that one; then one
                                         line per box (left,top,width,height in percent, label). The question may be empty
                                         and "A:" is the asked box's label. Keep these lines exactly; never invent them

## Inline formatting (front, answers, options, explanations)
==key words==            highlight — sweeps in like a marker (left to right, with a shimmer) the first time the card is seen
=={green}key words==     coloured highlight: yellow (default), green, blue, pink, orange
**bold**  *italic*  \`code\`
$x^2$ inline math, $$\\int_0^1 f(x)\\,dx$$ display math (KaTeX / LaTeX)
\`\`\`mermaid … \`\`\` a diagram (flowchart, mindmap, sequenceDiagram, timeline …), drawn on the card
\`\`\`python … \`\`\` code blocks,  ![alt](image-url) images,  [text](https://…) links
[sound:https://…/word.mp3]  audio (as in Anki): a play button; plays by itself when its side is shown. Keep existing
                         [sound:file:…] tags exactly as they are

## Rules
- Language: write the cards in the language of the source material (German notes → German cards), unless the user
  asks for another language. Keep technical terms as the source uses them. Card keywords (Q, A, MC, GAP, TF, true,
  false, @source …) always stay in English.
- Write "## Q:", "## MC:", "## GAP", "## TF:" exactly like this (case does not matter).
- Highlight only the 1–3 words that matter, never whole sentences.
- Don't highlight inside MC options, TF statements or gaps (it would give the answer away); highlight in answers and explanations.
- MC: 3–4 options, plausible distractors from the same topic, at least one [x].
- Keep each card about one thing. The overview of a concept or algorithm is one thing: its steps belong on one card.
- Prefer Q where the user should recall something unaided; MC, GAP and TF where they fit better (numbers, names, terms).
- Give a gap its accepted variations with "/" whenever a right answer can be written in more than one way.

## CSV alternative (one card per row, header required)
type,front,back,options,explanation,source,hint,tags
basic,What is an eigenvalue?,A scalar λ with ==Av = λv==,,,[[#Definition 4.3]],,definition
mc,Eigenvalues of (2 1; 1 2)?,,*1 and 3|2 and 2|0 and 4,χ(t)=(t−1)(t−3),,,
gap,The eigenvalues are the {{roots}} of χ(t).,,,,,,
tf,Every real 2×2 matrix has a real eigenvalue.,false,,The 90° rotation has none.,,,
(options: separated by |, mark the right ones with a leading or trailing *; tf: back = true/false. A sheet without this header is read as front,back.)
`;
