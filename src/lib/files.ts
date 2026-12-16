/**
 * Every stored file (files/<id>) a dataset still uses: imported PDFs / images, and a notebook's paper (PDF page or
 * image) and placed images — in the Library and in the Bin. Used by the clean-up of unused files (server/store.ts)
 * and by both sync engines (server/sync.ts, src/native/sync.ts). Pure.
 */
type ItemLike = { fileId?: string; sheets?: { bg?: { fileId?: string }; images?: { fileId?: string }[] }[] };
type DocLike = { items?: ItemLike[]; bin?: { items?: ItemLike[] }[] };

export function fileIdsOf(d: DocLike): Set<string> {
  const ids = new Set<string>();
  for (const i of [...(d.items ?? []), ...(d.bin ?? []).flatMap((e) => e.items ?? [])]) {
    if (i.fileId) ids.add(i.fileId);
    for (const s of i.sheets ?? []) {
      if (s.bg?.fileId) ids.add(s.bg.fileId);
      for (const m of s.images ?? []) if (m.fileId) ids.add(m.fileId);
    }
  }
  return ids;
}
