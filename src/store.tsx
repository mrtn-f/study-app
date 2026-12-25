/*
 * App state: the dataset from /api/data. `update(fn)` changes it locally at once and saves it (debounced) with the rev it
 * was based on; the server answers 409 when the Claude connector wrote in between, then the app takes the server copy.
 * The app polls /api/data/rev every 2.5 s and reloads when someone else (Claude) saved. Without a server (static build)
 * the data lives in localStorage only.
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
import { expirePages } from './lib/spaces';
import { changedUi, keepUi } from './lib/deviceState';

const LS = 'mystudy/data';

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
    items: (d.items ?? []).map(migratePictureAsks),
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
  /** interface flags changed here and not saved yet: a reload from outside must not undo them */
  const unsavedUi = useRef<Record<string, string>>({});

  const take = useCallback((incoming: Dataset, outside: boolean) => {
    const d = keepUi(incoming, unsavedUi.current);
    if (d !== incoming) dirty.current = true;
    revRef.current = d.rev ?? 0;
    dataRef.current = d;
    setData(d);
    if (outside && !demoRef.current) setOutsideRev((n) => n + 1);
  }, []);

  const reload = useCallback(async () => {
    try {
      const d = await api<Dataset | undefined>('/api/data');
      if (!d) {
        // first start: an empty library of your own (sample data lives in demo mode)
        take(emptyDataset(), false);
        dirty.current = true;
        void flush();
      } else take(normalise(d), loaded);
      setOffline(false);
      offlineRef.current = false;
    } catch {
      offlineRef.current = true;
      setOffline(true);
      const raw = localStorage.getItem(LS);
      take(raw ? normalise(JSON.parse(raw)) : emptyDataset(), false);
    } finally {
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, take]);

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
    try {
      const { rev } = await api<{ rev: number }>('/api/data', { method: 'PUT', json: { baseRev: revRef.current, data: snapshot } });
      revRef.current = rev;
      for (const [k, v] of Object.entries(unsavedUi.current)) if (snapshot.settings.ui[k] === v) delete unsavedUi.current[k];
      if (dataRef.current === snapshot) dataRef.current = { ...snapshot, rev };
    } catch (e) {
      const err = e as Error & { status?: number; body?: Dataset };
      if (err.status === 409 && err.body) take(normalise(err.body), true);
      else {
        dirty.current = true; // retry with the next change / poll
      }
    } finally {
      saving.current = false;
      if (dirty.current) timer.current = window.setTimeout(() => void flush(), 600);
    }
  }, [take]);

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
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 400);
    },
    [flush],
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
      if (offlineRef.current || saving.current || dirty.current || document.hidden) return;
      try {
        const { rev } = await api<{ rev: number }>('/api/data/rev');
        if (rev > revRef.current && !dirty.current && !saving.current) {
          const d = await api<Dataset>('/api/data');
          if (!dirty.current) take(normalise(d), true);
        }
      } catch {
        /* server gone for a moment */
      }
    }, 2500);
    const beforeUnload = () => void flush();
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [flush, take]);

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
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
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
