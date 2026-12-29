/**
 * Every stored file (files/<id>) a dataset still uses: imported PDFs / images, and a notebook's paper (PDF page or
 * image) and placed images, pictures and recordings on a PDF's workspace, pictures in flashcards, examples of a waiting quiz — in the Library and in the Bin — and the custom notebook papers in settings. Used by the clean-up of unused files (server/store.ts)
 * and by both sync engines (server/sync.ts, src/native/sync.ts). Pure.
 */
type ItemLike = { fileId?: string; content?: string; floats?: { src: string }[]; excerpts?: { fileId?: string }[]; sheets?: { bg?: { fileId?: string }; images?: { fileId?: string }[] }[] };
type CardLike = { hide?: { fileId?: string }; front?: string; back?: string; explanation?: string; options?: { text?: string }[] };
type DocLike = { wishes?: { quiz?: { context?: { fileId?: string }[] } }[]; items?: ItemLike[]; cards?: CardLike[]; quizSets?: { questions?: CardLike[] }[]; bin?: { items?: ItemLike[]; cards?: CardLike[]; quizSets?: { questions?: CardLike[] }[] }[]; settings?: { notebook?: { papers?: { fileId?: string }[] } } };

export function fileIdsOf(d: DocLike): Set<string> {
  const ids = new Set<string>();
  // examples attached to a quiz that waits for the Mac (lib/wishes.ts)
  for (const w of d.wishes ?? []) for (const c of w.quiz?.context ?? []) if (c.fileId) ids.add(c.fileId);
  // custom notebook papers (Settings → Notebooks)
  for (const p of d.settings?.notebook?.papers ?? []) if (p.fileId) ids.add(p.fileId);
  for (const i of [...(d.items ?? []), ...(d.bin ?? []).flatMap((e) => e.items ?? [])]) {
    if (i.fileId) ids.add(i.fileId);
    // cut-outs, pictures and recordings on a PDF's workspace
    for (const e of i.excerpts ?? []) if (e.fileId) ids.add(e.fileId);
    for (const s of i.sheets ?? []) {
      if (s.bg?.fileId) ids.add(s.bg.fileId);
      for (const m of s.images ?? []) if (m.fileId) ids.add(m.fileId);
    }
    // Notes keep pictures as 'file:<id>' in their text and in their free pictures
    for (const t of [i.content ?? '', ...(i.floats ?? []).map((f) => f.src)]) for (const m of t.matchAll(/file:([A-Za-z0-9_-]{4,64})/g)) ids.add(m[1]);
  }
  // flashcards and quiz questions keep pictures (e.g. from Anki packages) as 'file:<id>' in their text
  const all = [d, ...(d.bin ?? [])];
  for (const c of [...all.flatMap((e) => e.cards ?? []), ...all.flatMap((e) => e.quizSets ?? []).flatMap((z) => z.questions ?? [])])
    for (const t of [c.front, c.back, c.explanation, c.hide && `file:${c.hide.fileId}`, ...(c.options ?? []).map((o) => o.text)])
      if (t) for (const m of t.matchAll(/file:([A-Za-z0-9_-]{4,64})/g)) ids.add(m[1]);
  return ids;
}
