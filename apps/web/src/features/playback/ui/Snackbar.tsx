// Snackbars of the 3D replay: short, non-blocking feedback inside the map frame, bottom right and
// above the player bar so they never cover the play controls. Four kinds, each with its own icon
// and a visually hidden type word, so color is never the only cue. Info, success and warning use
// `role="status"`; errors use `role="alert"`. They close by themselves after 5 s; an error that is
// not critical after 10 s, a critical error stays until it is dismissed. Hover or focus pauses the
// timer. A message the app already announced through the Live_Region is `silent`: its element keeps
// the role but is not a second live announcement.
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Icon, IconButton, cx, type IconName } from '../../../shared';
import './overlay.css';
import { useOverlayT } from './overlay-catalog';
import { TEXT_BUTTON } from './classes';

export type SnackbarKind = 'info' | 'success' | 'warning' | 'error';

export interface SnackbarInput {
  kind: SnackbarKind;
  text: string;
  /** Optional secondary action, for example Retry. */
  action?: { label: string; onAction: () => void };
  /** Already announced through the Live_Region: show it, do not announce it again. */
  silent?: boolean;
  /** An error that stays until the user dismisses it. */
  critical?: boolean;
}

export interface SnackbarItem extends SnackbarInput {
  id: number;
}

export const SNACKBAR_MS = 5000;
export const SNACKBAR_ERROR_MS = 10_000;
export const SNACKBAR_MAX_VISIBLE = 3;

export interface SnackbarTimers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMERS: SnackbarTimers = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms),
  clear: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/** How long an item stays, or `null` when it stays until dismissed. */
export function snackbarDurationMs(item: SnackbarInput): number | null {
  if (item.kind !== 'error') return SNACKBAR_MS;
  return item.critical === true ? null : SNACKBAR_ERROR_MS;
}

export interface SnackbarApi {
  items: readonly SnackbarItem[];
  show: (input: SnackbarInput) => void;
  dismiss: (id: number) => void;
  pause: (id: number) => void;
  resume: (id: number) => void;
}

export function useSnackbars(timers: SnackbarTimers = REAL_TIMERS): SnackbarApi {
  const [items, setItems] = useState<readonly SnackbarItem[]>([]);
  const handles = useRef(new Map<number, unknown>());
  const itemsRef = useRef<readonly SnackbarItem[]>([]);
  const nextId = useRef(1);
  const timersRef = useRef(timers);
  timersRef.current = timers;

  const commit = useCallback((next: readonly SnackbarItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);
  const clearHandle = useCallback((id: number) => {
    const handle = handles.current.get(id);
    if (handle !== undefined) {
      timersRef.current.clear(handle);
      handles.current.delete(id);
    }
  }, []);
  const dismiss = useCallback(
    (id: number) => {
      clearHandle(id);
      commit(itemsRef.current.filter((i) => i.id !== id));
    },
    [clearHandle, commit],
  );
  const arm = useCallback(
    (item: SnackbarItem) => {
      clearHandle(item.id);
      const ms = snackbarDurationMs(item);
      if (ms === null) return;
      handles.current.set(
        item.id,
        timersRef.current.set(() => {
          handles.current.delete(item.id);
          commit(itemsRef.current.filter((i) => i.id !== item.id));
        }, ms),
      );
    },
    [clearHandle, commit],
  );
  const show = useCallback(
    (input: SnackbarInput) => {
      // The same message again restarts its timer instead of stacking a copy.
      const same = itemsRef.current.find((i) => i.kind === input.kind && i.text === input.text);
      if (same !== undefined) {
        arm(same);
        return;
      }
      const item: SnackbarItem = { ...input, id: nextId.current };
      nextId.current += 1;
      const kept = [...itemsRef.current, item];
      const dropped = kept.slice(0, Math.max(0, kept.length - SNACKBAR_MAX_VISIBLE));
      for (const d of dropped) clearHandle(d.id);
      commit(kept.slice(dropped.length));
      arm(item);
    },
    [arm, clearHandle, commit],
  );
  const pause = useCallback(
    (id: number) => {
      clearHandle(id);
    },
    [clearHandle],
  );
  const resume = useCallback(
    (id: number) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (item !== undefined) arm(item);
    },
    [arm],
  );
  useEffect(() => {
    const live = handles.current;
    return () => {
      for (const handle of live.values()) timersRef.current.clear(handle);
      live.clear();
    };
  }, []);
  return { items, show, dismiss, pause, resume };
}

const KIND_CLASS: Readonly<Record<SnackbarKind, string>> = {
  info: 'border-primary bg-primary-container text-on-primary-container',
  success: 'border-on-success-container bg-success-container text-on-success-container',
  warning: 'border-on-warning-container bg-warning-container text-on-warning-container',
  error: 'border-danger bg-danger-container text-on-danger-container',
};

const KIND_ICON: Readonly<Record<SnackbarKind, IconName>> = {
  info: 'info',
  success: 'check-circle',
  warning: 'alert-triangle',
  error: 'alert-circle',
};
export interface SnackbarHostProps {
  api: SnackbarApi;
  /** Effective Reduced_Motion: the entrance animation is left out. */
  reducedMotion: boolean;
}

export function SnackbarHost({ api, reducedMotion }: SnackbarHostProps): ReactElement {
  const ot = useOverlayT();
  const typeWord = (kind: SnackbarKind): string => `${ot(`ui.snack.type.${kind}`)}: `;
  return (
    <div
      aria-label={ot('ui.snack.region')}
      role="region"
      data-testid="snackbar-host"
      className="pointer-events-none absolute right-3 bottom-28 z-30 flex w-80 max-w-[calc(100%-1.5rem)] flex-col items-stretch gap-2"
    >
      {api.items.map((item) => (
        <div
          key={item.id}
          role={item.kind === 'error' ? 'alert' : 'status'}
          aria-live={item.silent === true ? 'off' : undefined}
          data-kind={item.kind}
          className={cx(
            'pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-overlay',
            KIND_CLASS[item.kind],
            !reducedMotion && 'simtj-snack-in',
          )}
          onMouseEnter={() => {
            api.pause(item.id);
          }}
          onMouseLeave={() => {
            api.resume(item.id);
          }}
          onFocus={() => {
            api.pause(item.id);
          }}
          onBlur={() => {
            api.resume(item.id);
          }}
        >
          <span className="mt-0.5 shrink-0">
            <Icon name={KIND_ICON[item.kind]} />
          </span>
          <p className="m-0 min-w-0 flex-1">
            <span className="sr-only">{typeWord(item.kind)}</span>
            {item.text}
          </p>
          {item.action === undefined ? null : (
            <button
              type="button"
              className={cx(TEXT_BUTTON, 'min-h-7 px-2 py-0')}
              onClick={() => {
                item.action?.onAction();
                api.dismiss(item.id);
              }}
            >
              {item.action.label}
            </button>
          )}
          <IconButton
            icon="x"
            iconSize={14}
            label={ot('ui.snack.dismiss')}
            side="top"
            className="size-6 hover:bg-black/10"
            onClick={() => {
              api.dismiss(item.id);
            }}
          />
        </div>
      ))}
    </div>
  );
}
