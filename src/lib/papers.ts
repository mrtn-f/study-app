/*
 * Notebook paper (pure, shared with the connector): templates, dark paper, custom papers and the default
 * (settings.notebook). lib/notebook.ts re-exports all of it.
 */
import type { Dataset, PaperTemplate, Sheet, SheetTemplate } from '../types';
import { uid } from './ids';

export const A4 = Math.SQRT2; // height / width of A4 portrait
export const TEMPLATES: { id: SheetTemplate; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'lined', label: 'Lined' },
  { id: 'grid', label: 'Squared' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'cornell', label: 'Cornell' },
];
export const COVERS = ['#4fb99f', '#8b7cf0', '#e9a05a', '#5b9df0', '#e0679a', '#3d3a52'];

export const newSheet = (template: SheetTemplate = 'lined', ratio = A4): Sheet => ({ id: uid('s'), template, ratio, ink: [] });

/*
 * Papers: every choice for a page, as one id — a template ('lined'), the same on dark paper ('dark:lined') or an
 * imported custom paper ('custom:<id>', settings.notebook.papers: an image or PDF page as the background).
 * settings.notebook.paper is the default for new notebooks and "+ Page".
 */
export const DEFAULT_PAPER = 'lined';
/** asks every page of an open notebook to render its paper (before printing it, DocMenu printNotebook) */
export const NB_RENDER_ALL = 'mystudy:nb-render-all';
export interface PaperChoice {
  id: string;
  label: string;
  template: SheetTemplate;
  dark?: boolean;
  custom?: PaperTemplate;
}
export function paperChoices(papers: PaperTemplate[] = []): { light: PaperChoice[]; dark: PaperChoice[]; custom: PaperChoice[] } {
  return {
    light: TEMPLATES.map((t) => ({ id: t.id, label: t.label, template: t.id })),
    dark: TEMPLATES.map((t) => ({ id: `dark:${t.id}`, label: `Dark ${t.label.toLowerCase()}`, template: t.id, dark: true })),
    custom: papers.map((p) => ({ id: `custom:${p.id}`, label: p.name, template: 'blank', custom: p })),
  };
}
/** the paper id a page uses ('' for a page that is an imported PDF page / image rather than paper) */
export function paperOf(s: Sheet): string {
  if (s.bg) return s.bg.paper ? `custom:${s.bg.paper}` : '';
  return s.dark ? `dark:${s.template}` : s.template;
}
const isTemplate = (t: string): t is SheetTemplate => TEMPLATES.some((x) => x.id === t);
/** a paper id that still exists (an unknown or deleted custom paper falls back to lined) */
export function validPaper(paper: string | undefined, papers: PaperTemplate[] = []): string {
  if (!paper) return DEFAULT_PAPER;
  if (paper.startsWith('custom:')) return papers.some((p) => `custom:${p.id}` === paper) ? paper : DEFAULT_PAPER;
  const t = paper.replace(/^dark:/, '');
  return isTemplate(t) ? paper : DEFAULT_PAPER;
}
export const defaultPaper = (d: Pick<Dataset, 'settings'>) => validPaper(d.settings.notebook?.paper, d.settings.notebook?.papers);
export const paperLabel = (paper: string, papers: PaperTemplate[] = []) => {
  const c = paperChoices(papers);
  return [...c.light, ...c.dark, ...c.custom].find((x) => x.id === paper)?.label ?? 'Lined';
};

/** a new, empty page on this paper */
export function sheetOf(paper: string, papers: PaperTemplate[] = []): Sheet {
  const id = validPaper(paper, papers);
  if (id.startsWith('custom:')) {
    const p = papers.find((x) => `custom:${x.id}` === id)!;
    return { ...newSheet('blank', p.ratio), bg: { fileId: p.fileId, kind: p.kind, page: p.page, paper: p.id } };
  }
  const dark = id.startsWith('dark:');
  const s = newSheet(id.replace(/^dark:/, '') as SheetTemplate);
  return dark ? { ...s, dark: true } : s;
}

/** put an existing page on another paper; its ink, images and text stay (a custom paper brings its own shape) */
export function withPaper(s: Sheet, paper: string, papers: PaperTemplate[] = []): Sheet {
  const fresh = sheetOf(paper, papers);
  const rest: Sheet = { ...s, template: fresh.template, dark: fresh.dark, bg: fresh.bg };
  if (!fresh.dark) delete rest.dark;
  if (!fresh.bg) delete rest.bg;
  // leaving a custom paper goes back to A4; built-in papers keep the page's shape
  if (fresh.bg) rest.ratio = fresh.ratio;
  else if (s.bg?.paper) rest.ratio = A4;
  return rest;
}

/** pure: add a custom paper and return its paper id */
export function addPaper(d: Dataset, p: PaperTemplate): Dataset {
  const nb = d.settings.notebook ?? {};
  return { ...d, settings: { ...d.settings, notebook: { ...nb, papers: [...(nb.papers ?? []), p] } } };
}
/** pure: forget a custom paper (pages already on it keep it); the default falls back to lined if it was this one */
export function removePaper(d: Dataset, id: string): Dataset {
  const nb = d.settings.notebook ?? {};
  const papers = (nb.papers ?? []).filter((p) => p.id !== id);
  return { ...d, settings: { ...d.settings, notebook: { ...nb, papers, paper: nb.paper === `custom:${id}` ? undefined : nb.paper } } };
}
export const setDefaultPaper = (d: Dataset, paper: string): Dataset => ({
  ...d,
  settings: { ...d.settings, notebook: { ...(d.settings.notebook ?? {}), paper: validPaper(paper, d.settings.notebook?.papers) } },
});


/** "1-3, 5" → [1, 2, 3, 5] */
export function parsePages(s: string, max: number): number[] {
  const out: number[] = [];
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b) && p <= max; p++) if (p >= 1 && !out.includes(p)) out.push(p);
  }
  return out;
}
