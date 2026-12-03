// Tooltip: a short text label for a control, shown on hover and on keyboard focus.
//   - Opens after ~300 ms of hover (immediately under prefers-reduced-motion); keyboard focus
//     (`:focus-visible`) opens it at once. Closes on Escape, blur and mouse leave. The pointer can
//     move onto the tooltip without closing it (WCAG 1.4.13: dismissible, hoverable, persistent).
//   - `role="tooltip"`; while open the trigger carries `aria-describedby` pointing at it.
//   - `side` picks the preferred side (default `bottom`). `top`/`bottom` flip to the other vertical
//     side when they would leave the viewport, and are centred horizontally. `left`/`right` flip to
//     the other horizontal side, are centred vertically and clamped into the viewport, and fall
//     back to below/above when neither horizontal side fits. Never over the trigger.
//   - `suppressed` keeps it closed, for example while the trigger's own menu is open and the
//     bubble would cover it.
//   - Rendered into the nearest open <dialog> or fullscreen element so it stays visible in the
//     top layer, and into <body> otherwise.
// The single child is the trigger (a button, link or input). The wrapper is an inline-flex <span>
// that only listens; it adds no semantics.
import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
export const TOOLTIP_DELAY_MS = 300;
const HIDE_GRACE_MS = 120;
const GAP_PX = 8;
const EDGE_PX = 8;
export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';
export interface TooltipProps {
  /** The action name. Already translated. */
  readonly label: string;
  /** The trigger element. It must accept `aria-describedby`. */
  readonly children: ReactElement<{ 'aria-describedby'?: string }>;
  /** Preferred side; flips when it does not fit. Default `bottom`. */
  readonly side?: TooltipSide;
  /** Classes for the wrapper, for example `w-full`. */
  readonly className?: string;
  /** Keep the tooltip closed, for example while the trigger's menu is open. Default `false`. */
  readonly suppressed?: boolean;
}
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}
/** The nearest open dialog or the fullscreen element that contains `node`, else `document.body`. */
export function tooltipContainer(node: Element): HTMLElement {
  const fullscreen = document.fullscreenElement;
  for (let el: Element | null = node.parentElement; el !== null; el = el.parentElement) {
    if (el === fullscreen) return el as HTMLElement;
    if (el instanceof HTMLDialogElement && el.open) return el;
  }
  return document.body;
}
function focusVisible(target: EventTarget): boolean {
  try {
    return (target as Element).matches(':focus-visible');
  } catch {
    return true;
  }
}
interface Position {
  readonly left: number;
  readonly top: number;
}
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}
interface Size {
  readonly width: number;
  readonly height: number;
}
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
/** Below or above the trigger, centred horizontally. */
function placeVertical(
  trigger: Box,
  size: Size,
  vw: number,
  vh: number,
  preferBelow: boolean,
): Position {
  const below = trigger.bottom + GAP_PX;
  const above = trigger.top - GAP_PX - size.height;
  const fitsBelow = below + size.height + EDGE_PX <= vh;
  const fitsAbove = above >= EDGE_PX;
  const placeBelow = preferBelow ? fitsBelow || !fitsAbove : !fitsAbove && fitsBelow;
  const centered = trigger.left + trigger.width / 2 - size.width / 2;
  return {
    left: clamp(centered, EDGE_PX, vw - size.width - EDGE_PX),
    top: placeBelow ? below : above,
  };
}
/** Right or left of the trigger, centred vertically; `null` when neither side fits. */
function placeHorizontal(
  trigger: Box,
  size: Size,
  vw: number,
  vh: number,
  preferRight: boolean,
): Position | null {
  const right = trigger.right + GAP_PX;
  const left = trigger.left - GAP_PX - size.width;
  const fitsRight = right + size.width + EDGE_PX <= vw;
  const fitsLeft = left >= EDGE_PX;
  let x: number;
  if (preferRight ? fitsRight : !fitsLeft && fitsRight) x = right;
  else if (fitsLeft) x = left;
  else return null;
  const centered = trigger.top + trigger.height / 2 - size.height / 2;
  return { left: x, top: clamp(centered, EDGE_PX, vh - size.height - EDGE_PX) };
}
export function Tooltip({
  label,
  children,
  side = 'bottom',
  className,
  suppressed = false,
}: TooltipProps): ReactElement {
  const id = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const clearTimers = useCallback((): void => {
    if (showTimer.current !== null) clearTimeout(showTimer.current);
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    showTimer.current = null;
    hideTimer.current = null;
  }, []);
  const hide = useCallback((): void => {
    clearTimers();
    setOpen(false);
    setPosition(null);
  }, [clearTimers]);
  const suppressedRef = useRef(suppressed);
  suppressedRef.current = suppressed;
  const showNow = (): void => {
    clearTimers();
    if (suppressedRef.current) return;
    setOpen(true);
  };
  const scheduleShow = (): void => {
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    if (open) return;
    if (prefersReducedMotion()) {
      showNow();
      return;
    }
    if (showTimer.current === null) showTimer.current = setTimeout(showNow, TOOLTIP_DELAY_MS);
  };
  const scheduleHide = (): void => {
    if (showTimer.current !== null) clearTimeout(showTimer.current);
    showTimer.current = null;
    if (hideTimer.current === null) hideTimer.current = setTimeout(hide, HIDE_GRACE_MS);
  };
  useEffect(() => clearTimers, [clearTimers]);
  useEffect(() => {
    if (suppressed) hide();
  }, [suppressed, hide]);
  // Escape dismisses wherever focus is, including when only the pointer is on the trigger.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') hide();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open, hide]);
  // Measure after the bubble mounts, before paint, and clamp into the viewport.
  useLayoutEffect(() => {
    if (!open || wrapper.current === null || bubble.current === null) return;
    const trigger = wrapper.current.getBoundingClientRect();
    const size = bubble.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const horizontal =
      side === 'left' || side === 'right'
        ? placeHorizontal(trigger, size, vw, vh, side === 'right')
        : null;
    setPosition(horizontal ?? placeVertical(trigger, size, vw, vh, side !== 'top'));
  }, [open, side, label]);
  const existing = children.props['aria-describedby'];
  const describedBy = open ? [existing, id].filter(Boolean).join(' ') : existing;
  const trigger =
    describedBy === undefined
      ? children
      : cloneElement(children, { 'aria-describedby': describedBy });
  return (
    <span
      ref={wrapper}
      className={cx('inline-flex', className)}
      onMouseEnter={scheduleShow}
      onMouseLeave={scheduleHide}
      onFocus={(event) => {
        if (focusVisible(event.target)) showNow();
      }}
      onBlur={hide}
    >
      {trigger}
      {open && wrapper.current !== null
        ? createPortal(
            <span
              ref={bubble}
              id={id}
              role="tooltip"
              onMouseEnter={scheduleShow}
              onMouseLeave={scheduleHide}
              style={{
                position: 'fixed',
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                visibility: position === null ? 'hidden' : 'visible',
                zIndex: 'var(--z-tooltip)',
              }}
              className="pointer-events-auto w-max max-w-64 rounded-md bg-on-surface px-2 py-1 text-xs font-medium leading-4 text-surface shadow-overlay"
            >
              {label}
            </span>,
            tooltipContainer(wrapper.current),
          )
        : null}
    </span>
  );
}
