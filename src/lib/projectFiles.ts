/* Files that come into a study project: into its folder (sheets into "Exercises"), then to their lecture (lib/projects.ts). */
import type { Dataset, Project } from '../types';
import { importLibraryFiles } from './actions';
import { hold } from './projectBus';
import { addDocs, exerciseFolder, kindFor, OLD_EXAMS, patchProject, placeAll, UNSORTED } from './projects';

type Update = (fn: (d: Dataset) => Dataset) => void;
/** `to` says which lecture or exercise a file belongs to; '' or left out = its name decides, UNSORTED = only into the folder, OLD_EXAMS = a model for practice exams */
export async function bringFiles(update: Update, p: Project, files: File[], to?: (f: File) => string, write = true): Promise<void> {
  hold.n++;
  try {
    const placed: [string, string][] = [];
    const sheet = (f: File) => {
      const at = to?.(f);
      if (at === UNSORTED || at === OLD_EXAMS) return false;
      const s = p.sessions.find((x) => x.id === at);
      return (s?.kind ?? kindFor(f.name)) === 'exercise';
    };
    const sheets = files.filter(sheet);
    const rest = files.filter((f) => !sheets.includes(f));
    // one at a time, so a file that fails doesn't take the others with it
    for (const f of [...rest, ...sheets]) {
      let folder = p.folderId;
      // the store runs a change at once
      if (sheets.includes(f)) update((d) => { const r = exerciseFolder(d, p); folder = r.id; return r.data; });
      for (const id of await importLibraryFiles(update, [f], folder)) placed.push([id, to?.(f) ?? '']);
    }
    update((d) => {
      let out = d;
      const by = new Map<string, string[]>();
      for (const [id, s] of placed) if (s) by.set(s, [...(by.get(s) ?? []), id]);
      for (const [s, ids] of by) {
        const key = s === UNSORTED ? 'skip' : s === OLD_EXAMS ? 'oldExams' : undefined;
        out = key ? patchProject(out, p.id, (q) => ({ [key]: [...(q[key] ?? []), ...ids] })) : addDocs(out, p.id, s, ids, Date.now(), write);
      }
      return placeAll(out, p.id, placed.filter(([, s]) => !s).map(([id]) => id), Date.now(), write);
    });
  } finally {
    hold.n--;
  }
}
