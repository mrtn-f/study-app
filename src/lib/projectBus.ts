/** window events of the study projects: who opens what (components/ProjectWizard.tsx, ProjectHost.tsx) */
export const REFRESH_COURSES = 'mystudy:courses';
const NEW = 'mystudy:project-new';
const FILES = 'mystudy:project-files';
const CATCH = 'mystudy:project-catch';
/** which file belongs where (components/ArrangeFiles.tsx) */
export const ARRANGE = 'mystudy:project-arrange';
/** `sort`: true = the preview of sorting by name, 'names' / 'places' = Claude names / sorts the files; `item` = asks where this one belongs and what it is */
export const openArrange = (id: string, sort: boolean | 'names' | 'places' = false, item = '') => send(ARRANGE, { id, sort, item });
/** how its lectures are called (components/NamesWindow.tsx) */
export const NAMES = 'mystudy:project-names';
export const openNames = (id: string) => send(NAMES, { id });
/** asks the open project page for a text over everything ('' = only shows the list) */
export const WHOLE = 'mystudy:project-whole';
export const sendWhole = (what: string) => send(WHOLE, { id: what });
export const PROJECT_EVENTS = { NEW, FILES, CATCH };
const send = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }));
/** the slides for a new project, set up like `template`; `id` = change this one instead, at `step` */
export const openProjectWizard = (id = '', step = '', template = '') => send(NEW, { id, step, template });
/** the project templates; `from` = save this project's setup as one (components/Templates.tsx) */
export const TEMPLATES = 'mystudy:project-templates';
export const openTemplates = (from = '') => send(TEMPLATES, { from });
/** asks for the documents of a lecture ('' = of the project: they go to "Not sorted") */
export const openProjectFiles = (id: string, sessionId = '') => send(FILES, { id, sessionId });
/** what happens with tasks a day left open ('' = of all projects; components/LeftOver.tsx) */
export const LEFT = 'mystudy:project-left';
export const openLeftOver = (id = '') => send(LEFT, { id });
export const openCatchUp = (id: string) => send(CATCH, { id });
/** > 0 while files are brought in for a project: ProjectHost waits until all of them are there */
export const hold = { n: 0 };
