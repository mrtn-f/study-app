/*
 * How the lectures of a project are called: number and topic in one of four ways, every topic to correct, and on request the
 * same names for the files, old and new beside each other before anything changes (lib/lectureNames.ts, lib/fileNames.ts).
 * For papers and sources, which keep their own titles, it only tidies up the file names.
 */
import { useMemo, useState } from 'react';
import type { Dataset, Project } from '../types';
import { newNames } from '../lib/fileNames';
import { joinName, NAMINGS, namingOf } from '../lib/lectureNames';
import { docsOf, inOrder, itemNames, patchProject, projectOf, sessionNames, setNames, unsorted, weekdayName } from '../lib/projects';
import { typeOf } from '../lib/projectTypes';
import { Icon } from './Icon';
import { SmallWindow } from './SmallWindow';
import { toast } from './Toast';
import '../styles/projectSetup.css';

export function NamesWindow({ d, p, live, apply, onClaude, onClose }: { d: Dataset; p: Project; live?: boolean; apply: (fn: (d: Dataset) => Dataset) => void; /** Claude finds the names instead (ClaudeFiles.tsx) */ onClaude?: () => void; onClose: () => void }) {
  const t = typeOf(p);
  const many = t.unit.many.toLowerCase();
  const [how, setHow] = useState(namingOf(p));
  /** topics typed here; undefined = back to what was found */
  const [topics, setTopics] = useState<Map<string, string | undefined>>(new Map());
  const [files, setFiles] = useState(t.single);
  const [pad, setPad] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const draft = useMemo(() => setNames(d, p.id, { naming: how, topics }), [d, p.id, how, topics]);
  const q = projectOf(draft, p.id)!;
  const called = useMemo(() => sessionNames(draft, q), [draft, q]);
  const found = useMemo(() => sessionNames(d, { ...p, sessions: p.sessions.map((s) => ({ ...s, topic: undefined })) }), [d, p]);
  const rows = useMemo(() => {
    const names = itemNames(d);
    const list = t.single ? [] : p.sessions.filter((s) => s.kind !== 'event' && !s.off && !(s.title && called.get(s.id)!.label === s.title));
    return (['lecture', 'exercise'] as const).flatMap((k) => inOrder(list.filter((s) => s.kind === k), names));
  }, [d, p, t, called]);
  const all = useMemo(() => {
    const numbered = new Set(rows.map((s) => s.id));
    return [
      ...[...rows, ...p.sessions.filter((s) => !numbered.has(s.id))].flatMap((s) => docsOf(d, s).map((i) => ({ id: i.id, title: i.title, ...(numbered.has(s.id) ? { label: called.get(s.id)!.label, topic: called.get(s.id)!.topic } : {}) }))),
      ...unsorted(d, p).map((i) => ({ id: i.id, title: i.title })),
    ];
  }, [d, p, rows, called]);
  const fresh = useMemo(() => (files ? newNames(all, { how, pad, tidy: t.single }) : new Map<string, string>()), [files, all, how, pad, t]);
  const chosen = new Map([...fresh].filter(([id]) => !off.has(id)));
  const changed = how !== namingOf(p) || topics.size > 0 || chosen.size > 0;
  const save = () => {
    const before = { naming: p.naming, sessions: p.sessions };
    const old = new Map(d.items.filter((i) => chosen.has(i.id)).map((i) => [i.id, i.title]));
    apply((x) => setNames(x, p.id, { naming: how, topics, files: chosen }));
    onClose();
    if (!live) return;
    const topicsOf = new Map(before.sessions.map((s) => [s.id, s.topic]));
    toast(chosen.size ? `${chosen.size} ${chosen.size === 1 ? 'file has' : 'files have'} a new name` : 'Names changed', {
      label: 'Undo',
      run: () => apply((x) => patchProject({ ...x, items: x.items.map((i) => (old.has(i.id) ? { ...i, title: old.get(i.id)!, updatedAt: Date.now() } : i)) }, p.id, (y) => ({ naming: before.naming, sessions: y.sessions.map((s) => (topicsOf.has(s.id) ? { ...s, topic: topicsOf.get(s.id) } : s)) }))),
    });
  };
  const example = rows.map((s) => called.get(s.id)!).find((c) => c.topic);
  return (
    <SmallWindow title={t.single ? 'Tidy up file names' : 'Names'} text={t.single ? 'Underscores, “final”, “copy” and “(1)” go. Links to the files keep working.' : `How the ${many} are called, here and everywhere else in the app.`} onClose={onClose} wide>
      {onClaude && all.length > 0 && (
        <button type="button" className="sw-ai" onClick={onClaude}>
          <Icon name="sparkle" size={17} />
          <span>
            <b>AI names</b>
            <small>Claude reads the beginning of each file and finds a fitting name</small>
          </span>
          <Icon name="chevronRight" size={15} />
        </button>
      )}
      {!t.single && (
        <>
          <div className="nw-hows" role="radiogroup" aria-label={`How the ${many} are called`}>
            {NAMINGS.map((n) => {
              const x = joinName(n.id, example?.label ?? `${t.unit.one} 4`, example?.topic ?? 'Topic');
              return (
                <button key={n.id} type="button" role="radio" aria-checked={how === n.id} aria-label={n.label} className={`nw-how ${how === n.id ? 'on' : ''}`} onClick={() => setHow(n.id)}>
                  <b>{x.name}</b>
                  <span>{x.sub || n.label}</span>
                </button>
              );
            })}
          </div>
          <div className="sl-list nw-list">
            {rows.map((s) => {
              const c = called.get(s.id)!;
              const auto = found.get(s.id)!.topic;
              return (
                <div key={s.id} className="nw-row">
                  <div>
                    <b>{c.name}</b>
                    <small>{[c.sub, s.date && weekdayName(s.date)].filter(Boolean).join(', ')}</small>
                  </div>
                  <input className="fp-title" aria-label={`Topic of ${c.label}`} placeholder={docsOf(d, s).length ? 'What is it about?' : 'Found when its files are there'} value={topics.has(s.id) ? (topics.get(s.id) ?? auto) : c.topic} onChange={(e) => setTopics(new Map(topics).set(s.id, e.target.value))} />
                  {auto && c.topic !== auto && (
                    <button type="button" className="icon-btn" aria-label={`Use “${auto}” again`} title={`Use “${auto}” again, from its files`} onClick={() => setTopics(new Map(topics).set(s.id, undefined))}>
                      <Icon name="undo" size={15} />
                    </button>
                  )}
                </div>
              );
            })}
            {!rows.length && <p className="sl-none">No {many} yet.</p>}
          </div>
          <label className="nf-pad">
            <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /> Name the files the same way
          </label>
        </>
      )}
      {files && (
        <>
          {!t.single && (
            <label className="nf-pad">
              <input type="checkbox" checked={pad} onChange={(e) => setPad(e.target.checked)} /> Two digits (01, 02, 03)
            </label>
          )}
          <div className="sl-list nf-list">
            {all.filter((f) => fresh.has(f.id)).map((f) => (
              <label key={f.id} className={`sl-line ${off.has(f.id) ? 'off' : ''}`}>
                <input type="checkbox" checked={!off.has(f.id)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(f.id)) n.add(f.id); return n; })} />
                <span>{f.title}</span>
                <Icon name="chevronRight" size={14} />
                <b>{fresh.get(f.id)}</b>
              </label>
            ))}
            {!fresh.size && <p className="sl-none">All names fit already.</p>}
          </div>
          {!live && <p className="sl-hint">Your original files are not changed.</p>}
        </>
      )}
      <div className="sw-acts">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <span className="flex1" />
        <button type="button" className="btn primary" disabled={!changed} onClick={save}>
          {chosen.size ? `Save, rename ${chosen.size} ${chosen.size === 1 ? 'file' : 'files'}` : 'Save'}
        </button>
      </div>
    </SmallWindow>
  );
}
