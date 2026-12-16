# MyStudy

A study desk for lectures: a library of notes and PDFs, a tabbed window manager to read side by side, flashcards and
quizzes with spaced repetition, and a Claude connector that creates linked card sets for you.

```sh
npm install
npm run dev     # http://localhost:5183
```

- **Three designs** (Settings → Design): Dusk, Glass, Launcher.
- **Library**: folders, Markdown notes, PDFs with ink, split / floating windows.
- **Flashcards**: basic, multiple choice, gap text, true / false, animated highlights, math, "Show in notes" links.
- **Flashcard Workshop**: create, edit, import (Card Markdown, CSV, Anki), and **Deck Tailor** to upgrade a set with Claude.
- **Claude connector**: `docs/CONNECTOR.md`. **Card format**: `docs/CARD_FORMAT.md`.
- **Search everything** with ⌘K: pages, files, sets and every action the app offers (Tab switches the filter).
- **Edit pages as text** (Notion-style menus on selection and `/`) or as Markdown.
- **Bin** keeps deleted things for 14 days. **Monthly backup** reminder to a folder or an external drive.
- **Cloud sync** through your own Azure Function (`npm run azure:deploy`, off until you turn it on in Settings → Sync).
- Shows today's MyCalendar appointments and ticks a review habit there.
