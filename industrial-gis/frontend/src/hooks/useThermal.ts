import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  fetchConditions,
  fetchThermalClasses,
  fetchThermalSource,
  fetchThermalSources,
  fetchThermalStats,
  fetchThermalStatus,
} from '@/services/api';
import type {
  Conditions,
  FeatureCollection,
  ThermalClassId,
  ThermalClassInfo,
  ThermalFeature,
  ThermalFilters,
  ThermalStats,
  ThermalStatus,
} from '@/types/industrial';

/** Crop and forest fires are most of what VIIRS sees; the map opens on industrial heat and they are one tick away. */
export const HIDDEN_BY_DEFAULT: ThermalClassId[] = ['agricultural_burning', 'vegetation_fire'];

export const WINDOWS: Array<{ label: string; hours: number | undefined }> = [
  { label: 'Last 24 h', hours: 24 },
  { label: 'Last 3 days', hours: 72 },
  { label: 'All (window)', hours: undefined },
];

/** One-click views. The map opens on the last one the visitor used (saved in this browser). */
export type PresetId = 'today' | 'everything' | 'alerts';
interface ViewState { windowIdx: number; hidden: ThermalClassId[]; alertsOnly: boolean; minFrp: number }
export const PRESETS: Array<{ id: PresetId; label: string; hint: string; view: ViewState }> = [
  { id: 'today', label: "Today's industrial heat", hint: 'Last 24 h, crop and forest fires hidden',
    view: { windowIdx: 0, hidden: HIDDEN_BY_DEFAULT, alertsOnly: false, minFrp: 0 } },
  { id: 'everything', label: 'Everything (14 days)', hint: 'All heat VIIRS saw in the window, crop and forest fires included',
    view: { windowIdx: 2, hidden: [], alertsOnly: false, minFrp: 0 } },
  { id: 'alerts', label: 'Alerts only', hint: 'Only sources with an open alert, whole window',
    view: { windowIdx: 2, hidden: [], alertsOnly: true, minFrp: 0 } },
];
const VIEW_KEY = 'tt-thermal-view';

export function loadView(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): ViewState {
  try {
    const v = JSON.parse(store?.getItem(VIEW_KEY) ?? 'null') as Partial<ViewState> | null;
    if (v && Number.isInteger(v.windowIdx) && v.windowIdx! >= 0 && v.windowIdx! < WINDOWS.length && Array.isArray(v.hidden)) {
      return { windowIdx: v.windowIdx!, hidden: v.hidden, alertsOnly: !!v.alertsOnly, minFrp: Number(v.minFrp) || 0 };
    }
  } catch { /* fall through to the default */ }
  return PRESETS[0].view;
}

function sameView(a: ViewState, b: ViewState): boolean {
  return a.windowIdx === b.windowIdx && a.alertsOnly === b.alertsOnly && a.minFrp === b.minFrp
    && a.hidden.length === b.hidden.length && a.hidden.every(h => b.hidden.includes(h));
}

/** State + data for the thermal overlay. Stale responses are dropped; filters survive refreshes. */
export function useThermal() {
  const [enabled, setEnabled] = useState(true);
  const [classes, setClasses] = useState<ThermalClassInfo[]>([]);
  const [active, setActive] = useState<Set<ThermalClassId>>(new Set());
  const [saved] = useState(loadView);
  const [alertsOnly, setAlertsOnly] = useState(saved.alertsOnly);
  const [minFrp, setMinFrp] = useState(saved.minFrp);
  const [windowIdx, setWindowIdx] = useState(saved.windowIdx);
  const [data, setData] = useState<FeatureCollection<ThermalFeature> | null>(null);
  const [stats, setStats] = useState<ThermalStats | null>(null);
  const [status, setStatus] = useState<ThermalStatus | null>(null);
  const [conditions, setConditions] = useState<Conditions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ThermalFeature | null>(null);
  const [selectedGone, setSelectedGone] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const seq = useRef(0);
  const detailSeq = useRef(0);

  // class metadata (legend) once
  useEffect(() => {
    fetchThermalClasses()
      .then(r => {
        setClasses(r.classes);
        setActive(new Set(r.classes.map(c => c.id).filter(id => !saved.hidden.includes(id))));
      })
      .catch(() => { /* legend falls back to empty; data fetch reports the real error */ });
  }, []);

  const filters = useMemo<ThermalFilters>(() => ({
    thermal_class: classes.length && active.size < classes.length ? [...active].join(',') || 'none-selected' : undefined,
    min_frp: minFrp > 0 ? minFrp : undefined,
    alerts_only: alertsOnly || undefined,
    hours: WINDOWS[windowIdx].hours,
  }), [active, classes.length, minFrp, alertsOnly, windowIdx]);

  // sources + stats + status
  useEffect(() => {
    if (!enabled || !classes.length) return;
    const mine = ++seq.current;
    const controller = new AbortController();
    const noneSelected = active.size === 0;
    setLoading(true);
    Promise.all([
      noneSelected ? Promise.resolve(null) : fetchThermalSources(filters, controller.signal),
      fetchThermalStats({ ...filters, thermal_class: undefined, min_frp: undefined, alerts_only: undefined }, controller.signal),
      fetchThermalStatus(controller.signal),
    ])
      .then(([sources, st, status]) => {
        if (mine !== seq.current) return;
        setData(sources ?? { type: 'FeatureCollection', features: [] });
        setStats(st);
        setStatus(status);
        setError(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (mine !== seq.current || (err instanceof ApiError && err.aborted)) return;
        setError(err instanceof ApiError ? err.message : String(err));
        setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, classes.length, filters, active.size, refreshToken]);

  // wind and smoke: once per refresh, independent of the filters; failure just hides the plume and the panel row
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetchConditions(controller.signal).then(setConditions).catch(() => { /* optional layer */ });
    return () => controller.abort();
  }, [enabled, refreshToken]);

  // keep an open thermal detail current after each refresh; flag when it aged out
  useEffect(() => {
    if (!selectedId) return;
    const mine = ++detailSeq.current;
    fetchThermalSource(selectedId)
      .then(f => { if (mine === detailSeq.current) { setSelected(f); setSelectedGone(false); } })
      .catch((err: unknown) => {
        if (mine === detailSeq.current && err instanceof ApiError && err.status === 404) setSelectedGone(true);
      });
  }, [selectedId, refreshToken]);

  // remember the view for the next visit (only once the class list is known, so "hidden" is meaningful)
  const view = useMemo<ViewState>(() => ({ windowIdx, alertsOnly, minFrp,
    hidden: classes.filter(c => !active.has(c.id)).map(c => c.id) }), [windowIdx, alertsOnly, minFrp, classes, active]);
  useEffect(() => {
    if (!classes.length) return;
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch { /* private mode */ }
  }, [view, classes.length]);
  const preset = useMemo<PresetId | null>(() => PRESETS.find(p => sameView(p.view, view))?.id ?? null, [view]);
  const applyPreset = useCallback((id: PresetId) => {
    const p = PRESETS.find(x => x.id === id)!.view;
    setWindowIdx(p.windowIdx); setAlertsOnly(p.alertsOnly); setMinFrp(p.minFrp);
    setActive(new Set(classes.map(c => c.id).filter(c => !p.hidden.includes(c))));
  }, [classes]);

  const refresh = useCallback(() => setRefreshToken(t => t + 1), []);
  const toggleClass = useCallback((id: ThermalClassId) => {
    setActive(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setSelectedGone(false);
    if (id === null) setSelected(null);
    else setSelected(prev => {
      if (prev?.properties.source_id === id) return prev;
      // the static site's map list is slim (no reasons, scores...): only show a cached record that is complete
      const cached = data?.features.find(f => f.properties.source_id === id);
      return cached && Array.isArray(cached.properties.reasons) ? cached : null;
    });
  }, [data]);

  return {
    enabled, setEnabled, classes, active, toggleClass, alertsOnly, setAlertsOnly, minFrp, setMinFrp,
    windowIdx, setWindowIdx, data, stats, status, conditions, error, loading, selectedId, selected, selectedGone,
    select, refresh, filters, preset, applyPreset,
  };
}
