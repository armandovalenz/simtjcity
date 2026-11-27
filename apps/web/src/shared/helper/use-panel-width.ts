// Width of the docked Spín panel: default 420 px, min 360 px, max half the viewport, kept in
// localStorage. Storage can be blocked or full, so every access is guarded.
import { useCallback, useEffect, useState } from 'react';
export const SPIN_DEFAULT_WIDTH = 420;
export const SPIN_MIN_WIDTH = 360;
export const SPIN_WIDTH_STORAGE_KEY = 'simtj.spin.panelWidth';
/** Below this viewport width the panel is a full-width overlay sheet instead of a docked panel. */
export const SPIN_NARROW_QUERY = '(max-width: 899px)';
/** Pure: keeps `width` within [360, max(360, half the viewport)] and whole pixels. */
export function clampPanelWidth(width: number, viewportWidth: number): number {
  const max = Math.max(SPIN_MIN_WIDTH, Math.floor(viewportWidth / 2));
  if (!Number.isFinite(width)) return Math.min(SPIN_DEFAULT_WIDTH, max);
  return Math.min(max, Math.max(SPIN_MIN_WIDTH, Math.round(width)));
}
function readStored(): number {
  try {
    const raw = window.localStorage.getItem(SPIN_WIDTH_STORAGE_KEY);
    const n = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(n) ? n : SPIN_DEFAULT_WIDTH;
  } catch {
    return SPIN_DEFAULT_WIDTH;
  }
}
export function useNarrowViewport(): boolean {
  const query = (): boolean =>
    typeof window.matchMedia === 'function' && window.matchMedia(SPIN_NARROW_QUERY).matches;
  const [narrow, setNarrow] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(SPIN_NARROW_QUERY);
    const on = (): void => {
      setNarrow(list.matches);
    };
    on();
    list.addEventListener('change', on);
    return () => {
      list.removeEventListener('change', on);
    };
  }, []);
  return narrow;
}
export interface PanelWidth {
  readonly width: number;
  readonly min: number;
  readonly max: number;
  readonly setWidth: (px: number) => void;
}
export function usePanelWidth(): PanelWidth {
  const [viewport, setViewport] = useState(window.innerWidth);
  const [stored, setStored] = useState(readStored);
  useEffect(() => {
    const on = (): void => {
      setViewport(window.innerWidth);
    };
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
    };
  }, []);
  const setWidth = useCallback((px: number) => {
    const next = clampPanelWidth(px, window.innerWidth);
    setStored(next);
    try {
      window.localStorage.setItem(SPIN_WIDTH_STORAGE_KEY, String(next));
    } catch {
      // Not persisted; the width still applies for this page view.
    }
  }, []);
  return {
    width: clampPanelWidth(stored, viewport),
    min: SPIN_MIN_WIDTH,
    max: Math.max(SPIN_MIN_WIDTH, Math.floor(viewport / 2)),
    setWidth,
  };
}
