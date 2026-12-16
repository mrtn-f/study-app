/*
 * App state: the dataset from /api/data. `update(fn)` changes it locally at once and saves it (debounced) with the rev it
 * was based on; the server answers 409 when the Claude connector wrote in between, then the app takes the server copy.
 * The app polls /api/data/rev every 2.5 s and reloads when someone else (Claude) saved. Without a server (static build)
 * the data lives in localStorage only.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { emptyDataset, type Dataset } from './types';
import { api } from './lib/api';
import { seedDataset } from './lib/seed';
import { purgeBin } from './lib/bin';
import { expirePages } from './lib/spaces';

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
}

const Ctx = createContext<Store | null>(null);

function normalise(d: Partial<Dataset> | undefined): Dataset {
  const e = emptyDataset();
  if (!d) return e;
  return {
    ...e,
    ...d,
    settings: { ...e.settings, ...(d.settings ?? {}), ui: { ...(d.settings?.ui ?? {}) } },
    folders: d.folders ?? [],
    items: d.items ?? [],
    decks: d.decks ?? [],
    deckGroups: d.deckGroups ?? [],
    quizSets: d.quizSets ?? [],
    cards: d.cards ?? [],
    reviews: d.reviews ?? [],
    quizzes: d.quizzes ?? [],
    bin: purgeBin(d.bin ?? []),
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Dataset>(emptyDataset);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [outsideRev, setOutsideRev] = useState(0);
  const dataRef = useRef(data);
  const revRef = useRef(0);
  const dirty = useRef(false);
  const saving = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const offlineRef = useRef(false);

  const take = useCallback((d: Dataset, outside: boolean) => {
    revRef.current = d.rev ?? 0;
    dataRef.current = d;
    setData(d);
    if (outside) setOutsideRev((n) => n + 1);
  }, []);

  const reload = useCallback(async () => {
    try {
      const d = await api<Dataset | undefined>('/api/data');
      if (!d) {
        // first start: a small example library so the app isn't empty
        const s = seedDataset();
        take(s, false);
        dirty.current = true;
        void flush();
      } else take(normalise(d), loaded);
      setOffline(false);
      offlineRef.current = false;
    } catch {
      offlineRef.current = true;
      setOffline(true);
      const raw = localStorage.getItem(LS);
      take(raw ? normalise(JSON.parse(raw)) : seedDataset(), false);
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
      const next = fn(dataRef.current);
      if (next === dataRef.current) return;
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

  const value = useMemo(() => ({ data, loaded, offline, update, reload, outsideRev }), [data, loaded, offline, update, reload, outsideRev]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

/** settings.ui flag helpers */
export function useUi() {
  const { data, update } = useStore();
  const ui = data.settings.ui;
  const setUi = useCallback(
    (key: string, value: string) => update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, [key]: value } } })),
    [update],
  );
  return { ui, setUi };
}
