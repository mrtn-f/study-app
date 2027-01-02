/* What can be done with a whole project, the same on its page and in the list of all projects (pages/Projects.tsx). */
import type { Project } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { openProjectFiles, openProjectWizard } from '../lib/projectBus';
import { patchProject, removeProject } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { finishProject, reopenProject } from '../lib/projectWeek';
import { confirmDialog } from './Confirm';
import { useShowFolder } from './DocPlace';
import type { MenuItem } from './FolderPicker';
import { openProjectExport } from './ProjectExport';
import { toast } from './Toast';

export function useProjectActions() {
  const { data, update } = useStore();
  const nav = useNav();
  const showFolder = useShowFolder();
  const del = async (p: Project) => {
    if (!(await confirmDialog({ title: `Delete the project “${p.title}”?`, body: 'Its documents, cards, quizzes and the exam plan stay. Its dates and tasks go.', ok: 'Delete', danger: true }))) return;
    const old = data;
    update((d) => removeProject(d, p.id));
    if (nav.page === 'project') nav.go('projects');
    toast(`Project “${p.title}” deleted`, { label: 'Undo', run: () => update((d) => ({ ...d, projects: [...(d.projects ?? []), old.projects!.find((x) => x.id === p.id)!], exams: d.exams?.map((x) => (old.exams?.find((y) => y.id === x.id)?.projectId === p.id ? { ...x, projectId: p.id } : x)) })) });
  };
  const finish = async (p: Project) => {
    if (!(await confirmDialog({ title: `Finish “${p.title}”?`, body: 'It leaves the plan and the start screen, and nothing is written for it any more. Its documents stay, and a few of its cards still come up each day so you don’t forget them. You can open it again at any time.', ok: 'Finish' }))) return;
    update((d) => finishProject(d, p.id));
    toast(`“${p.title}” is finished`, { label: 'Undo', run: () => update((d) => reopenProject(d, p.id)) });
  };
  /** export, pausing, finishing */
  const state = (p: Project): MenuItem[] =>
    p.finished
      ? [{ label: 'Open it again', icon: 'play', run: () => update((d) => reopenProject(d, p.id)) }]
      : [
          { label: p.paused ? 'Go on with it' : 'Pause project', icon: p.paused ? 'play' : 'pause', run: () => update((d) => patchProject(d, p.id, { paused: !p.paused || undefined })) },
          { label: 'Finish project', icon: 'check', run: () => void finish(p) },
        ];
  /** the menu of a row in the list */
  const menu = (p: Project): MenuItem[] => [
    { label: 'Edit project', icon: 'edit', run: () => openProjectWizard(p.id) },
    { label: typeOf(p).addDocs, icon: 'upload', run: () => openProjectFiles(p.id) },
    ...(data.folders.some((f) => f.id === p.folderId) ? [{ label: 'Show its folder', icon: 'folder', run: () => showFolder(p.folderId) }] : []),
    { label: 'Export project …', icon: 'download', run: () => openProjectExport(p.id) },
    ...state(p),
    { label: 'Delete project', icon: 'trash', danger: true, run: () => void del(p) },
  ];
  return { del, finish, state, menu };
}
