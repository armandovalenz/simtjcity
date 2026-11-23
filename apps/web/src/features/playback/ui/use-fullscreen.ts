// Fullscreen of one element (the map frame, so every overlay stays visible inside it). The button
// is shown only when the Fullscreen API exists and is allowed; Escape is handled by the browser.
import { useCallback, useEffect, useState, type RefObject } from 'react';

export interface FullscreenState {
  supported: boolean;
  active: boolean;
  /** Resolves `false` when the browser refused. */
  toggle: () => Promise<boolean>;
}

export function isFullscreenSupported(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.fullscreenEnabled &&
    typeof Element !== 'undefined' &&
    typeof Element.prototype.requestFullscreen === 'function'
  );
}

export function useFullscreen(target: RefObject<HTMLElement | null>): FullscreenState {
  const [supported] = useState(isFullscreenSupported);
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!supported) return undefined;
    const sync = (): void => {
      setActive(
        document.fullscreenElement !== null && document.fullscreenElement === target.current,
      );
    };
    document.addEventListener('fullscreenchange', sync);
    sync();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
    };
  }, [supported, target]);
  const toggle = useCallback(async (): Promise<boolean> => {
    const el = target.current;
    if (!supported || el === null) return false;
    try {
      if (document.fullscreenElement === el) await document.exitFullscreen();
      else await el.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }, [supported, target]);
  return { supported, active, toggle };
}
