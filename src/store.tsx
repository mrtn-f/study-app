/*
 * App state: the dataset from /api/data. `update(fn)` changes it locally at once and saves it (debounced) with the rev it
 * was based on; the server answers 409 when the Claude connector (or a sync round, another window) wrote in between, then
 * what isn't saved here yet and the newer copy are merged (`base` = the last version both know, src/lib/merge.ts).
 * Only the changes travel (src/lib/patch.ts), both when saving and when taking over someone else's version.
 * The app polls /api/data/rev every 2.5 s and takes over what someone else (Claude) saved. Without a server (static
 * build) the data lives in localStorage only.
 *
 * Nothing typed is lost on the way out: hiding or closing the window makes every editor hand over its last words
 * (COMMIT event) and saves at once; the Mac app waits for it before it closes the window (`window.mystudySave`,
 * electron/main.ts). What a browser didn't get to send is kept in localStorage (`UNSAVED`) and merged in next time.
 * A data file that can't be read shows DataTrouble instead of the app.
 *
 * Demo mode (`setDemo`, Settings → Demo mode, or a URL ending in #demo): the app shows a made-up library
 * (src/lib/demoData.ts) that lives in memory in this window only — never saved, synced or seen by the connector, and a
 * reload goes back to your data. Your data keeps loading and saving underneath; `settings` (design, ui flags …) are
 * shared, so changing a setting in demo mode changes it for real.
 */
import { perWindow, windowUi, WindowUiCtx } from './lib/windowUi';
import { confirmDefault, migratePictureAsks } from './lib/comments';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { emptyDataset, type Dataset } from './types';
import { settingsFrom } from './lib/themes';
import { api } from './lib/api';
import { demoDataset, demoState } from './lib/demoData';
import { purgeBin } from './lib/bin';
import { freshTitle } from './lib/notes';
import { expirePages } from './lib/spaces';
import { changedUi, keepUi } from './lib/deviceState';
import { changesOf, merge3 } from './lib/merge';
import { applyPatch, diff, PatchMismatch, type Patch } from './lib/patch';
import { roundInk } from './lib/inkSize';
import { uid } from './lib/ids';
import { writing } from './lib/penGuard';
import { DataTrouble } from './components/DataTrouble';

const LS = 'mystudy/data';
/** changes a closing window could not send any more: `<UNSAVED><window id>` → {base, local} (changesOf) */
const UNSAVED = 'mystudy/unsaved/';
const MINE = UNSAVED + uid();
/** editors that wait a moment before they save hand over what they have (RichEditor) */
export const COMMIT = 'mystudy:commit';
const commitEditors = () => window.dispatchEvent(new Event(COMMIT));

/** the Mac app's window (electron/preload.ts): told while something isn't saved yet, so closing waits only then */
const shell = () => (window as { mystudyShell?: { unsaved: (on: boolean) => void } }).mystudyShell;

interface Store {
  data: Dataset;
  loaded: boolean;
  offline: boolean;
  update: (fn: (d: Dataset) => Dataset) => void;
  /** reload from the server now */
  reload: () => Promise<void>;
  /** bumps when the dataset was replaced from outside (Claude) */
  outsideRev: number;
  /** demo mode: sample data in memory only */
  demo: boolean;
  setDemo: (on: boolean) => void;
}

const Ctx = createContext<Store | null>(null);

function normalise(d: Partial<Dataset> | undefined): Dataset {
  const e = emptyDataset();
  if (!d) return e;
  return {
    ...e,
    ...d,
    settings: (() => {
      const s = settingsFrom(e.settings, d.settings);
      return { ...s, ui: confirmDefault(s.ui, !!(d.items?.length || d.decks?.length)) };
    })(),
    folders: d.folders ?? [],
    items: (d.items ?? []).map(migratePictureAsks).map(freshTitle).map(roundInk),
    decks: d.decks ?? [],
    deckGroups: d.deckGroups ?? [],
    quizSets: d.quizSets ?? [],
    cards: d.cards ?? [],
    reviews: d.reviews ?? [],
    quizzes: d.quizzes ?? [],
    bin: purgeBin(d.bin ?? []),
  };
}

const startsInDemo = () => typeof location !== 'undefined' && location.hash === '#demo';

export function StoreProvider({ children }: { children: ReactNode }) {
  const [real, setData] = useState<Dataset>(emptyDataset);
  /** demo mode's dataset (its settings are ignored: the real ones are shown) */
  const [demoData, setDemoData] = useState<Dataset | null>(() => (startsInDemo() ? demoDataset() : null));
  const demoRef = useRef(demoData);
  demoState.on = !!demoData;
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [outsideRev, setOutsideRev] = useState(0);
  const dataRef = useRef(real);
  const revRef = useRef(0);
  const dirty = useRef(false);
  const saving = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const offlineRef = useRef(false);
  /** the last version that is in the data file, as far as this window knows */
  const base = useRef(real);
  /** the same version exactly as the server has it (before `normalise`): changes are worked out from it; null = unknown */
  const onServer = useRef<Dataset | null>(null);
  const [trouble, setTrouble] = useState<'damaged' | 'missing' | null>(null);
  /** interface flags changed here and not saved yet: a reload from outside must not undo them */
  const unsavedUi = useRef<Record<string, string>>({});

  const take = useCallback((incoming: Dataset, outside: boolean) => {
    const d = keepUi(incoming, unsavedUi.current);
    base.current = incoming;
    if (d !== incoming) dirty.current = true;
    revRef.current = d.rev ?? 0;
    dataRef.current = d;
    setData(d);
    if (outside && !demoRef.current) setOutsideRev((n) => n + 1);
  }, []);

  /** someone else saved `incoming`: with unsaved changes here both are merged (and saved), else it is taken over */
  const takeNewer = useCallback(
    (incoming: Dataset) => {
      commitEditors(); // words typed in the last moment count as changes here
      if (!dirty.current) return take(incoming, true);
      const merged = { ...merge3(base.current, dataRef.current, incoming, { prefer: 'local' }), rev: incoming.rev };
      base.current = incoming;
      revRef.current = incoming.rev ?? 0;
      dataRef.current = merged;
      setData(merged);
      if (!demoRef.current) setOutsideRev((n) => n + 1);
    },
    [take],
  );

  /** changes a window left behind when it was closed */
  const takeUnsaved = useCallback(() => {
    for (const k of Object.keys(localStorage).filter((x) => x.startsWith(UNSAVED))) {
      try {
        const p = JSON.parse(localStorage.getItem(k)!) as { base: Partial<Dataset>; local: Partial<Dataset> };
        dataRef.current = { ...normalise(merge3<Partial<Dataset>>(p.base, p.local, dataRef.current)), rev: revRef.current };
        setData(dataRef.current);
        dirty.current = true;
        leftBehind.current.push(k); // removed once it is saved
      } catch {
        localStorage.removeItem(k);
      }
    }
    if (dirty.current) void flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const leftBehind = useRef<string[]>([]);

  /** the server's version: only what is new since the one this window has, when both still know that one */
  const fetchData = useCallback(async (): Promise<Dataset | undefined> => {
    const had = onServer.current;
    const all = () => api<Dataset | undefined>('/api/data');
    const got = await (had?.rev ? api<Dataset | { rev: number; patch: Patch } | undefined>(`/api/data?since=${had.rev}`) : all());
    let d = got as Dataset | undefined;
    if (got && 'patch' in got)
      try {
        d = { ...applyPatch({ ...had!, rev: 0 }, got.patch), rev: got.rev };
      } catch (e) {
        if (!(e instanceof PatchMismatch)) throw e;
        d = await all();
      }
    return d;
  }, []);

  const reload = useCallback(async () => {
    try {
      const d = await fetchData();
      onServer.current = d ?? null;
      if (!d) {
        // first start: an empty library of your own (sample data lives in demo mode)
        take(emptyDataset(), false);
        dirty.current = true;
        void flush();
      } else {
        take(normalise(d), loaded);
        takeUnsaved();
      }
      setTrouble(null);
      setOffline(false);
      offlineRef.current = false;
    } catch (e) {
      const t = (e as { body?: { trouble?: 'damaged' | 'missing' } }).body?.trouble;
      if (t) return setTrouble(t);
      offlineRef.current = true;
      setOffline(true);
      const raw = localStorage.getItem(LS);
      take(raw ? normalise(JSON.parse(raw)) : emptyDataset(), false);
    } finally {
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, take, takeUnsaved, fetchData]);

  const flush = useCallback(async () => {
    if (!dirty.current || saving.current) return;
    if (offlineRef.current) {
      localStorage.setItem(LS, JSON.stringify(dataRef.current));
      dirty.current = false;
      return;
    }
    saving.current = true;
    dirty.current = false;
    const snapshot = dataRef.current;
    let wait = 600;
    try {
      const put = (json: object) => api<{ rev: number }>('/api/data', { method: 'PUT', json: { baseRev: revRef.current, ...json } });
      const had = onServer.current;
      const known = !!had && had.rev === revRef.current;
      const { rev } = await (known
        ? put({ patch: diff({ ...had, rev: 0 }, { ...snapshot, rev: 0 }) ?? { o: {} } }).catch((e) => {
            if ((e as { status?: number }).status !== 422) throw e;
            return put({ data: snapshot }); // the changes don't fit what the server has: everything
          })
        : put({ data: snapshot }));
      onServer.current = { ...snapshot, rev };
      revRef.current = rev;
      base.current = snapshot;
      for (const k of leftBehind.current.splice(0)) localStorage.removeItem(k);
      if (!dirty.current) localStorage.removeItem(MINE);
      for (const [k, v] of Object.entries(unsavedUi.current)) if (snapshot.settings.ui[k] === v) delete unsavedUi.current[k];
      if (dataRef.current === snapshot) dataRef.current = { ...snapshot, rev };
    } catch (e) {
      const err = e as Error & { status?: number; body?: Dataset };
      dirty.current = true; // still to be saved: right away after a merge, else a little later
      if (err.status === 409 && err.body) (onServer.current = err.body), takeNewer(normalise(err.body));
      else wait = 3000;
    } finally {
      saving.current = false;
      if (dirty.current) timer.current = window.setTimeout(() => void flush(), wait);
      else shell()?.unsaved(false);
    }
  }, [takeNewer]);

  /** the save that follows a change; between two pen strokes it waits (at most 8 s), so writing never stutters */
  const flushSoon = useCallback((ms: number, since = performance.now()) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => (writing() && performance.now() - since < 8000 ? flushSoon(250, since) : void flush()), ms);
  }, [flush]);

  const update = useCallback(
    (fn: (d: Dataset) => Dataset) => {
      const demo = demoRef.current;
      if (demo) {
        // demo mode: the change stays in memory; only a changed setting reaches your data
        const shown = { ...demo, settings: dataRef.current.settings };
        const out = fn(shown);
        if (out === shown) return;
        demoRef.current = out;
        setDemoData(out);
        if (out.settings === dataRef.current.settings) return;
        fn = (d) => ({ ...d, settings: out.settings });
      }
      const next = fn(dataRef.current);
      if (next === dataRef.current) return;
      if (next.settings !== dataRef.current.settings) Object.assign(unsavedUi.current, changedUi(dataRef.current.settings.ui, next.settings.ui));
      dataRef.current = next;
      setData(next);
      dirty.current = true;
      shell()?.unsaved(true);
      flushSoon(400);
    },
    [flushSoon],
  );

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // temporary pages whose time is up go to the Bin
  useEffect(() => {
    const t = window.setInterval(() => update((d) => expirePages(d)), 30_000);
    const first = window.setTimeout(() => update((d) => expirePages(d)), 1500);
    return () => (window.clearInterval(t), window.clearTimeout(first));
  }, [update]);

  // someone else (the Claude connector) saved → reload
  useEffect(() => {
    const t = window.setInterval(async () => {
      if (offlineRef.current || saving.current || dirty.current || document.hidden || writing()) return;
      try {
        const { rev } = await api<{ rev: number }>('/api/data/rev');
        if (rev > revRef.current && !dirty.current && !saving.current) {
          const d = await fetchData();
          if (d && !saving.current) (onServer.current = d), takeNewer(normalise(d));
        }
      } catch (e) {
        // the data file broke while this window still has everything: write it back (the server keeps the broken one)
        if ((e as { status?: number }).status === 503 && revRef.current) {
          dirty.current = true;
          void flush();
        }
        /* else: server gone for a moment */
      }
    }, 2500);
    return () => window.clearInterval(t);
  }, [flush, takeNewer, fetchData]);

  // hidden, closed or quit: save now
  useEffect(() => {
    const save = async () => {
      commitEditors();
      for (let n = 0; (dirty.current || saving.current) && n < 200; n++) {
        await flush();
        if (dirty.current || saving.current) await new Promise((r) => window.setTimeout(r, 15));
      }
    };
    const leave = () => {
      commitEditors();
      if ((dirty.current || saving.current) && !offlineRef.current)
        try {
          const p = changesOf(base.current, dataRef.current);
          if (Object.keys(p.local).length || Object.keys(p.base).length) localStorage.setItem(MINE, JSON.stringify(p));
        } catch {
          /* more than the browser's storage holds: the save below is the only chance */
        }
      void flush();
    };
    const hide = () => document.hidden && leave();
    // typed, but the editor hasn't handed it over yet
    let typed = 0;
    const input = () => {
      shell()?.unsaved(true);
      window.clearTimeout(typed);
      typed = window.setTimeout(() => !dirty.current && !saving.current && shell()?.unsaved(false), 1000);
    };
    const w = window as { mystudySave?: () => Promise<void> };
    w.mystudySave = save;
    window.addEventListener('beforeunload', leave);
    window.addEventListener('pagehide', leave);
    window.addEventListener('input', input, true);
    document.addEventListener('visibilitychange', hide);
    return () => {
      delete w.mystudySave;
      window.clearTimeout(typed);
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('input', input, true);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [flush]);

  const setDemo = useCallback((on: boolean) => {
    const d = on ? demoDataset() : null; // a fresh copy every time it starts
    demoRef.current = d;
    demoState.on = on;
    setDemoData(d);
    setOutsideRev((n) => n + 1);
    if (!on && location.hash === '#demo') history.replaceState(null, '', location.pathname + location.search);
  }, []);

  // typing #demo after the address starts it too
  useEffect(() => {
    const onHash = () => location.hash === '#demo' && !demoRef.current && setDemo(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [setDemo]);

  const data = useMemo(() => (demoData ? { ...demoData, settings: real.settings } : real), [demoData, real]);
  const demo = !!demoData;
  const value = useMemo(
    () => ({ data, loaded, offline, update, reload, outsideRev, demo, setDemo }),
    [data, loaded, offline, update, reload, outsideRev, demo, setDemo],
  );
  return <Ctx.Provider value={value}>{trouble && !demo ? <DataTrouble kind={trouble} onDone={() => void reload()} /> : children}</Ctx.Provider>;
}

/** what is inside sees the data as it was when `still` began, so a hidden tab isn't drawn again with every change */
export function StoreStill({ still, children }: { still: boolean; children: ReactNode }) {
  const now = useStore();
  const kept = useRef(now);
  if (!still) kept.current = now;
  return <Ctx.Provider value={kept.current}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

/** settings.ui flag helpers; inside a Library window its own values win (lib/windowUi.ts) */
export function useUi() {
  const { data, update } = useStore();
  const win = useContext(WindowUiCtx);
  const own = win?.ui;
  const ui = useMemo(() => windowUi(data.settings.ui, own), [data.settings.ui, own]);
  const winSet = win?.set;
  const setUi = useCallback(
    (key: string, value: string) => {
      if (winSet && perWindow(key)) winSet(key, value);
      else update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [key]: value } } }));
    },
    [update, winSet],
  );
  return { ui, setUi };
}
