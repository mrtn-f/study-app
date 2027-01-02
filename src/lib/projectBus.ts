/** window events of the study projects: who opens what (components/ProjectWizard.tsx, ProjectHost.tsx) */
export const REFRESH_COURSES = 'mystudy:courses';
const NEW = 'mystudy:project-new';
const FILES = 'mystudy:project-files';
const CATCH = 'mystudy:project-catch';
/** which file belongs where (components/ArrangeFiles.tsx) */
export const ARRANGE = 'mystudy:project-arrange';
export const openArrange = (id: string, sort = false) => send(ARRANGE, { id, sort });
/** how its lectures are called (components/NamesWindow.tsx) */
export const NAMES = 'mystudy:project-names';
export const openNames = (id: string) => send(NAMES, { id });
/** asks the open project page for a text over everything ('' = only shows the list) */
export const WHOLE = 'mystudy:project-whole';
export const sendWhole = (what: string) => send(WHOLE, { id: what });
export const PROJECT_EVENTS = { NEW, FILES, CATCH };
const send = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }));
/** the slides for a new project; `id` = change this one instead, at `step` */
export const openProjectWizard = (id = '', step = '') => send(NEW, { id, step });
/** asks for the documents of a lecture ('' = the names decide which one each belongs to) */
export const openProjectFiles = (id: string, sessionId = '') => send(FILES, { id, sessionId });
export const openCatchUp = (id: string) => send(CATCH, { id });
/** > 0 while files are brought in for a project: ProjectHost leaves new documents alone until they are placed */
export const hold = { n: 0 };
