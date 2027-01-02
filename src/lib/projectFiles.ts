/* Files that come into a study project: into its folder (sheets into "Exercises", those of a chosen folder into its subfolders),
   then to the lecture they were put at, or to "Not sorted" (lib/projects.ts). */
import type { Dataset, Project } from '../types';
import { toast } from '../components/Toast';
import { importLibraryFiles, isStudyFile } from './actions';
import { uid } from './ids';
import { pickFiles } from './pickFiles';
import { pathOf } from './readFolder';
import { hold } from './projectBus';
import { addDocs, asOldExams, exerciseFolder, kindFor, OLD_EXAMS, patchProject, UNSORTED } from './projects';

type Update = (fn: (d: Dataset) => Dataset) => void;
/** the folder `path` below `root`; what isn't there yet is made */
export function subfolder(d: Dataset, root: string, path: string[], color: string, now = Date.now()): { data: Dataset; id: string } {
  let id = root;
  let folders = d.folders;
  for (const name of path) {
    const have = folders.find((f) => f.parentId === id && f.name.toLowerCase() === name.toLowerCase());
    if (!have) folders = [...folders, { id: uid('f'), name, parentId: id, color, createdAt: now }];
    id = have?.id ?? folders[folders.length - 1].id;
  }
  return { data: folders === d.folders ? d : { ...d, folders }, id };
}
/** `to` says which lecture or exercise a file belongs to; left out = UNSORTED, OLD_EXAMS = a model for practice exams. Nothing is sorted by itself */
export async function bringFiles(update: Update, p: Project, files: File[], to: (f: File) => string = () => UNSORTED, write = true): Promise<void> {
  hold.n++;
  try {
    const placed: [string, string][] = [];
    const sheet = (f: File) => {
      const at = to(f);
      if (at === UNSORTED || at === OLD_EXAMS || pathOf(f).length) return false;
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
      else if (pathOf(f).length) update((d) => { const r = subfolder(d, p.folderId, pathOf(f), p.color); folder = r.id; return r.data; });
      for (const id of await importLibraryFiles(update, [f], folder)) placed.push([id, to(f)]);
    }
    update((d) => {
      let out = d;
      const by = new Map<string, string[]>();
      for (const [id, s] of placed) by.set(s, [...(by.get(s) ?? []), id]);
      for (const [s, ids] of by) {
        out = s === UNSORTED ? patchProject(out, p.id, (q) => ({ skip: [...(q.skip ?? []), ...ids] })) : s === OLD_EXAMS ? patchProject(out, p.id, (q) => asOldExams(q, ids)) : addDocs(out, p.id, s, ids, Date.now(), write);
      }
      return out;
    });
  } finally {
    hold.n--;
  }
}

type Go = { openStudy: (page: 'project', id: string) => void };
/** projects out of .mystudy files (drag and drop, or `pickProjects`): one is opened, several stay in the list. A file with only
 *  documents comes into the Library as with the import there */
export async function importProjects(update: Update, nav: Go, files: File[]): Promise<void> {
  const ours = files.filter((f) => isStudyFile(f.name));
  if (!ours.length) return void toast('A project comes as a .mystudy file, from “Export project” in MyStudy');
  const ids: string[] = [];
  let docs = 0;
  for (const f of ours) {
    try {
      const before = ids.length;
      await importLibraryFiles(update, [f], null, (id) => ids.push(id));
      if (ids.length === before) docs++;
    } catch (e) {
      toast(`“${f.name}” could not be imported: ${(e as Error).message}`);
    }
  }
  if (docs) toast(docs === 1 ? 'This file holds no project, its documents are in the Library now' : `${docs} files hold no project, their documents are in the Library now`);
  if (ids.length === 1) nav.openStudy('project', ids[0]);
}
export const pickProjects = (update: Update, nav: Go) => pickFiles('.mystudy').then((f) => (f.length ? importProjects(update, nav, f) : undefined)).catch((e: Error) => void toast(`Import failed: ${e.message}`));
