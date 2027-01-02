/*
 * What Claude writes in a study project, all on one page: a tick for each text and a choice between the default prompt and
 * one of the project's own. "Custom" opens the prompt in a window. Used by the setup slides (ProjectWizard.tsx), where
 * `onChange` changes the draft. Prompts: lib/projectTypes.ts.
 */
import { useState } from 'react';
import type { Project, ProjectMake, ProjectWhole } from '../types';
import { makeName, makeOf, promptOf, PROMPTS, typeOf, withPrompt } from '../lib/projectTypes';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';

type Id = ProjectMake | ProjectWhole;
const GROWS: readonly Id[] = ['sheet', 'glossary'];

export function PromptList({ p, onChange }: { p: Project; onChange: (patch: Partial<Project>) => void }) {
  const t = typeOf(p);
  const [open, setOpen] = useState<Id | null>(null);
  const grows = t.whole.filter((w): w is 'sheet' | 'glossary' => GROWS.includes(w));
  const asked = t.whole.filter((w) => !GROWS.includes(w));
  // texts of another kind that the project has from before stay on the list
  const makes = [...t.make, ...p.make.filter((m) => !t.make.includes(m))];
  const row = (id: Id, on: boolean | undefined, toggle?: () => void) => {
    const own = promptOf(p, id).own;
    const m = makeOf(id);
    return (
      <div key={id} className="sl-line pl-line">
        {toggle ? (
          <button type="button" className="sl-hit" role="checkbox" aria-checked={!!on} onClick={toggle}>
            <span className="sl-check" role="presentation" aria-checked={!!on}>{on && <Icon name="check" size={14} stroke={3} />}</span>
            <span>
              <b>{makeName(t, id)}</b>
              <span>{m.desc}</span>
            </span>
          </button>
        ) : (
          <span className="sl-grow">
            <b>{makeName(t, id)}</b>
            <span>{m.desc}</span>
          </span>
        )}
        {(on || !toggle) && (
          <div className="seg-pick" role="group" aria-label={`Prompt for ${makeName(t, id)}`}>
            <button type="button" aria-pressed={!own} className={own ? '' : 'on'} onClick={() => own && onChange(withPrompt(p, id, ''))} title={own ? 'Back to the default prompt' : 'The app’s own prompt'}>
              Default
            </button>
            <button type="button" aria-pressed={own} aria-haspopup="dialog" className={own ? 'on' : ''} onClick={() => setOpen(id)}>
              Custom
            </button>
          </div>
        )}
      </div>
    );
  };
  return (
    <>
      <p className="sl-k">For each {t.unit.one.toLowerCase()}</p>
      <div className="sl-list">{makes.map((m) => row(m, p.make.includes(m), () => onChange({ make: makes.filter((x) => (x === m ? !p.make.includes(m) : p.make.includes(x))) })))}</div>
      {grows.length > 0 && (
        <>
          <p className="sl-k">One note that grows with each {t.unit.one.toLowerCase()}</p>
          <div className="sl-list">{grows.map((m) => row(m, p.keep?.includes(m), () => onChange({ keep: grows.filter((x) => (x === m ? !p.keep?.includes(m) : p.keep?.includes(x))) })))}</div>
        </>
      )}
      {asked.length > 0 && (
        <>
          <p className="sl-k">Across everything, when you ask for it</p>
          <div className="sl-list">{asked.map((m) => row(m, undefined))}</div>
        </>
      )}
      <div className="sl-field" style={{ marginTop: 26 }}>
        <span>Anything Claude should always know?</span>
        <textarea aria-label="Anything Claude should know" style={{ minHeight: 96 }} value={p.about ?? ''} placeholder={t.about} onChange={(e) => onChange({ about: e.target.value })} />
      </div>
      {open && <PromptWindow p={p} id={open} onClose={() => setOpen(null)} onSave={(text) => (onChange(withPrompt(p, open, text)), setOpen(null))} />}
    </>
  );
}

function PromptWindow({ p, id, onSave, onClose }: { p: Project; id: Id; onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(promptOf(p, id).text);
  const same = text.trim() === PROMPTS[id] || !text.trim();
  return (
    <SmallWindow title={`Prompt: ${makeName(typeOf(p), id)}`} text="This is what Claude is told each time. It applies to this project only." onClose={onClose} wide>
      <textarea data-first aria-label="Prompt" className="pl-text" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Close
        </button>
        <span className="flex1" />
        <button type="button" className="btn" disabled={text.trim() === PROMPTS[id]} onClick={() => setText(PROMPTS[id])}>
          Back to the default
        </button>
        <button type="button" className="btn primary" disabled={text.trim() === promptOf(p, id).text} onClick={() => onSave(text)}>
          {same && promptOf(p, id).own ? 'Use the default' : 'Save'}
        </button>
      </div>
    </SmallWindow>
  );
}
