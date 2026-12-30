/*
 * Notebook ink preferences in the data file (settings.ui 'nb.ink', JSON; per device like all of `ui`, not synced): pen type, quick colours, the three
 * thickness presets per tool, smoothing, tidying, shapes, eraser options. Kept on this device only (localStorage
 * 'mystudy/ink-device'): the tool in hand and whether a finger draws (on the iPad it doesn't, like GoodNotes'
 * "Apple Pencil only").
 */
import { useCallback, useMemo, useState } from 'react';
import { useStore } from '../../store';
import type { PenType, ShapeKind } from '../../types';
import type { LaserMode } from '../InkSurface';
import { deviceClass } from '../../native/platform';

export type NbTool = 'hand' | 'pen' | 'marker' | 'eraser' | 'shape' | 'lasso' | 'laser' | 'text';

export const DEFAULT_PEN_COLORS = ['#1f2340', '#f4f4f8', '#d6453d', '#2f6fdb', '#2b9a66', '#8a4fd8', '#e0862b'];
export const DEFAULT_MARKER_COLORS = ['#ffe14d', '#7ef0a8', '#7cc8ff', '#ff9ccf', '#ffb35c'];
export const LASER_COLORS = ['#ff3b30', '#34c759', '#0a84ff', '#ffd60a', '#bf5af2'];

export interface InkPrefs {
  pen: PenType;
  penColor: string;
  markerColor: string;
  laserColor: string;
  laserMode: LaserMode;
  penColors: string[];
  markerColors: string[];
  penSizes: number[];
  markerSizes: number[];
  penSize: number;
  markerSize: number;
  /** live smoothing 0..1 */
  smoothing: number;
  /** tidy words after writing */
  tidy: boolean;
  /** the user has set `tidy` themselves; until then it is off on the iPad (ink stays where it was written) */
  tidySet?: boolean;
  holdToShape: boolean;
  shape: ShapeKind | 'auto';
  shapeFill: boolean;
  eraserMode: 'stroke' | 'segment';
  eraserSize: number;
  eraserMarkerOnly: boolean;
  /** go back to the previous tool after one erase */
  eraserAuto: boolean;
  /** two-finger double tap = undo, three-finger double tap = redo */
  taps: boolean;
}

export const DEFAULT_PREFS: InkPrefs = {
  pen: 'fountain',
  penColor: DEFAULT_PEN_COLORS[0],
  markerColor: DEFAULT_MARKER_COLORS[0],
  laserColor: LASER_COLORS[0],
  laserMode: 'trail',
  penColors: DEFAULT_PEN_COLORS,
  markerColors: DEFAULT_MARKER_COLORS,
  penSizes: [0.6, 1, 1.8],
  markerSizes: [0.6, 1, 1.8],
  penSize: 1,
  markerSize: 1,
  smoothing: 0.25,
  tidy: true,
  holdToShape: true,
  shape: 'auto',
  shapeFill: false,
  eraserMode: 'segment',
  eraserSize: 1,
  eraserMarkerOnly: false,
  eraserAuto: false,
  taps: true,
};

interface DevicePrefs {
  tool: NbTool;
  prev: NbTool;
  finger: boolean;
}
const DEVICE_KEY = 'mystudy/ink-device';
const defaultDevice = (): DevicePrefs => ({ tool: 'pen', prev: 'pen', finger: deviceClass() === 'desktop' });
function readDevice(): DevicePrefs {
  try {
    return { ...defaultDevice(), ...JSON.parse(localStorage.getItem(DEVICE_KEY) || '{}') };
  } catch {
    return defaultDevice();
  }
}

export function parsePrefs(raw: string | undefined, touch = typeof window !== 'undefined' && deviceClass() !== 'desktop'): InkPrefs {
  try {
    const p = { ...DEFAULT_PREFS, ...JSON.parse(raw || '{}') } as InkPrefs;
    if (!Array.isArray(p.penSizes) || p.penSizes.length !== 3) p.penSizes = DEFAULT_PREFS.penSizes;
    if (!Array.isArray(p.markerSizes) || p.markerSizes.length !== 3) p.markerSizes = DEFAULT_PREFS.markerSizes;
    if (!Array.isArray(p.penColors)) p.penColors = DEFAULT_PEN_COLORS;
    if (!Array.isArray(p.markerColors)) p.markerColors = DEFAULT_MARKER_COLORS;
    if (touch && !p.tidySet) p.tidy = false;
    return p;
  } catch {
    return touch ? { ...DEFAULT_PREFS, tidy: false } : DEFAULT_PREFS;
  }
}

export function useInkPrefs() {
  const { data, update } = useStore();
  const raw = data.settings.ui['nb.ink'];
  const prefs = useMemo(() => parsePrefs(raw), [raw]);
  // merged inside the update, so two quick changes in a row both stick
  const set = useCallback(
    (patch: Partial<InkPrefs>) =>
      update((d) => ({ ...d, settings: { ...d.settings, ui: { ...d.settings.ui, 'nb.ink': JSON.stringify({ ...parsePrefs(d.settings.ui['nb.ink']), ...patch, ...('tidy' in patch ? { tidySet: true } : {}) }) } } })),
    [update],
  );
  const [device, setDeviceState] = useState(readDevice);
  const setDevice = useCallback((patch: Partial<DevicePrefs>) => {
    setDeviceState((d) => {
      const next = { ...d, ...patch };
      try {
        localStorage.setItem(DEVICE_KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);
  return { prefs, set, device, setDevice };
}

/** a readable name for a colour (aria labels) */
export const colorName = (c: string) => c.toUpperCase();
