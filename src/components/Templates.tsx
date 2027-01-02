/*
 * Project templates (Dataset.projectTypes): a project's setup without its documents, dates and progress. The list with new, edit
 * and delete (Projects page, ⌘K, "Your templates" in the setup), and the window that saves one from a project.
 */
import { useEffect, useState } from 'react';
import type { OwnProjectType, Project } from '../types';
import { useStore } from '../store';
import { uid } from '../lib/ids';
import { openProjectWizard, TEMPLATES } from '../lib/projectBus';
import { makeName, setupOf, TYPES, typeOf } from '../lib/projectTypes';
import { confirmDialog } from './Confirm';
import { DoneRules } from './DoneRules';
import { Icon } from './Icon';
import { PromptList } from './PromptList';
import { SmallWindow } from './SmallWindow';
import { SwitchRow } from './Slides';
import { toast } from './Toast';
import '../styles/projectSetup.css';

/** "Course, writes lecture review and flashcards" */
export const templateText = (o: OwnProjectType) => `${typeOf(o.setup).name}, writes ${o.setup.make.map((m) => makeName(typeOf(o.setup), m).toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1') || 'nothing'}`;

export function useDeleteTemplate() {
  const { update } = useStore();
  return (o: OwnProjectType) => void confirmDialog({ title: `Delete the template “${o.name}”?`, body: 'Projects made with it stay as they are.', ok: 'Delete', danger: true }).then((ok) => ok && update((d) => ({ ...d, projectTypes: d.projectTypes?.filter((x) => x.id !== o.id) })));
}

/** mounted once (ProjectHost.tsx); `id` of the event: '' = the list, a template, or a project to save as one (`from`) */
export function TemplatesHost() {
  const { data, update } = useStore();
  const [list, setList] = useState(false);
  const [edit, setEdit] = useState<OwnProjectType | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const del = useDeleteTemplate();
  useEffect(() => {
    const on = (e: Event) => {
      const x = (e as CustomEvent<{ from?: string }>).detail;
      if (x.from) setFrom(x.from);
      else setList(true);
    };
    window.addEventListener(TEMPLATES, on);
    return () => window.removeEventListener(TEMPLATES, on);
  }, []);
  const all = data.projectTypes ?? [];
  const p = data.projects?.find((x) => x.id === from);
  const put = (o: OwnProjectType) => update((d) => ({ ...d, projectTypes: d.projectTypes?.some((x) => x.id === o.id) ? d.projectTypes.map((x) => (x.id === o.id ? { ...o, updatedAt: Date.now() } : x)) : [...(d.projectTypes ?? []), o] }));
  const fresh = (): OwnProjectType => ({ id: uid('ty'), name: '', setup: { type: 'course', make: TYPES[0].on, auto: true }, createdAt: Date.now(), updatedAt: Date.now() });
  return (
    <>
      {list && (
        <SmallWindow title="Project templates" text="How a project is set up: its texts, prompts and rules, without documents and dates." onClose={() => setList(false)} wide>
          <div className="sl-list" style={{ marginTop: 20 }}>
            {all.map((o) => (
              <div key={o.id} className="sl-line tp-line">
                <span className="sl-grow">
                  <b>{o.name}</b>
                  <span>{templateText(o)}</span>
                </span>
                <button type="button" className="btn" onClick={() => { setList(false); /* this window gives the focus back first */ window.setTimeout(() => openProjectWizard('', '', o.id)); }}>
                  New project
                </button>
                <button type="button" className="btn" onClick={() => setEdit(o)}>
                  Edit
                </button>
                <button type="button" className="icon-btn" aria-label={`Delete ${o.name}`} title="Delete" onClick={() => del(o)}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))}
            {!all.length && <p className="sl-none">No templates yet. Make one here, or open a project and choose More → Save project template.</p>}
          </div>
          <div className="sw-acts">
            <button type="button" className="btn" onClick={() => setEdit(fresh())}>
              <Icon name="plus" size={15} /> New template
            </button>
            <span className="flex1" />
            <button type="button" className="btn primary" onClick={() => setList(false)}>
              Done
            </button>
          </div>
        </SmallWindow>
      )}
      {edit && <Edit key={edit.id} o={edit} others={all.filter((x) => x.id !== edit.id)} onSave={(o) => (put(o), setEdit(null), toast(`“${o.name}” is saved`))} onClose={() => setEdit(null)} />}
      {p && <SaveAs p={p} onClose={() => setFrom(null)} />}
    </>
  );
}

function Edit({ o, others, onSave, onClose }: { o: OwnProjectType; others: OwnProjectType[]; onSave: (o: OwnProjectType) => void; onClose: () => void }) {
  const [name, setName] = useState(o.name);
  // the lists work on a project, so the template is shown as one without anything in it
  const [p, setP] = useState<Project>(() => ({ id: 'template', title: o.name, color: '', folderId: '', sessions: [], createdAt: 0, updatedAt: 0, ...o.setup }));
  const t = typeOf(p);
  const change = (patch: Partial<Project>) => setP((x) => ({ ...x, ...patch }));
  const double = others.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <SmallWindow title={o.name ? 'Edit template' : 'New template'} text={o.name ? 'Projects already made with it stay as they are.' : undefined} onClose={onClose} wide className="tp-edit">
      <div className="tp-top">
        <label>
          <span className="sl-k">Name</span>
          <input data-first className="fp-title" type="text" placeholder="Lab course" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span className="sl-k">Kind</span>
          <select className="fp-title" value={t.id} onChange={(e) => { const x = TYPES.find((y) => y.id === e.target.value)!; change({ type: x.id, make: x.on, school: undefined, needs: undefined }); }}>
            {TYPES.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h3>What Claude writes</h3>
      <PromptList p={p} onChange={change} />
      <div className="sl-list" style={{ marginTop: 14 }}>
        <SwitchRow on={p.auto} title="By itself when files are added" text="Off: you ask for each text on the project’s page" onChange={(auto) => change({ auto })} />
      </div>
      <h3>When a {t.unit.one.toLowerCase()} is {t.done}</h3>
      <DoneRules p={p} onChange={change} />
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        {double && <span className="muted">Another template has this name.</span>}
        <span className="flex1" />
        <button type="button" className="btn primary" disabled={!name.trim() || double} onClick={() => onSave({ ...o, name: name.trim(), setup: setupOf(p) })}>
          Save
        </button>
      </div>
    </SmallWindow>
  );
}

/** how this project is set up, kept under a name for the next one */
function SaveAs({ p, onClose }: { p: Project; onClose: () => void }) {
  const { data, update } = useStore();
  const [name, setName] = useState('');
  const same = data.projectTypes?.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  const save = () => {
    const now = Date.now();
    update((d) => ({ ...d, projectTypes: same ? d.projectTypes!.map((x) => (x.id === same.id ? { ...x, setup: setupOf(p), updatedAt: now } : x)) : [...(d.projectTypes ?? []), { id: uid('ty'), name: name.trim(), setup: setupOf(p), createdAt: now, updatedAt: now }] }));
    toast(`Saved. “${name.trim()}” is under Templates on the Projects page`);
    onClose();
  };
  return (
    <SmallWindow title="Save project template" text="Its texts, prompts and rules, without documents and dates. It is then offered when you make a new project." onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), name.trim() && save())}>
        <input data-first className="fp-title tp-name" type="text" aria-label="Name" placeholder="Lab course" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="sw-acts">
          <span className="flex1" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!name.trim()}>
            {same ? 'Replace the saved one' : 'Save'}
          </button>
        </div>
      </form>
    </SmallWindow>
  );
}
