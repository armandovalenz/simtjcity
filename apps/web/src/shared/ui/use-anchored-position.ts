// Position for a menu or popover that is rendered in a portal on <body>: fixed, just below its
// trigger and right-aligned to it, at the dropdown level of the z-index scale (`tokens.css`).
// Rendering in a portal keeps the menu out of every ancestor's clipping and stacking context, so
// it always opens above docked panels. The position follows scrolling and resizing while open.
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

const GAP_PX = 8;

export function useAnchoredPosition(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
): CSSProperties {
  const [box, setBox] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const measure = (): void => {
      const rect = anchor.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const viewport = document.documentElement.clientWidth;
      setBox({ top: Math.round(rect.bottom + GAP_PX), right: Math.max(0, viewport - rect.right) });
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
    };
  }, [open, anchor]);
  return { position: 'fixed', top: box.top, right: box.right, zIndex: 'var(--z-dropdown)' };
}
