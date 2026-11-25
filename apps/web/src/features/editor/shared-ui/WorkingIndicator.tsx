// WorkingIndicator: what is happening while the server works, in words. A shimmering stage line, an
// optional step list (done, current, waiting) and an elapsed clock. Indeterminate on purpose: it
// never shows a percentage, and success or failure is shown only when the caller says the server
// said so (`tone`). Used by the study area selector, the default demand step and the traffic build.
//
// Accessibility: the stage line is the only live region (`role="status"`, polite). Its text changes
// only when the stage changes, so a screen reader hears each stage once; the elapsed clock sits
// outside it and is never announced. State is carried by words and marks, never by color alone.
// With `prefers-reduced-motion: reduce` the shimmer and the pulsing dot are not applied at all.
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useEditorT } from '../i18n/editor-messages';
import './working-indicator.css';

export type WorkingTone = 'working' | 'success' | 'failed';
export interface WorkingStep {
  readonly id: string;
  readonly label: string;
}
export type WorkingVariant = 'block' | 'inline' | 'chip';

export interface WorkingIndicatorProps {
  /** The current stage in plain words. Announced once each time it changes. */
  readonly label: string;
  readonly tone?: WorkingTone;
  readonly steps?: readonly WorkingStep[];
  /**
   * Index of the current step. Earlier steps are done, later ones wait. With `tone` `success` every
   * step is done; with `failed` the step at this index is marked failed.
   */
  readonly currentIndex?: number;
  readonly showElapsed?: boolean;
  /** The clock of the elapsed time (view only, never the reducer). Defaults to `Date.now`. */
  readonly now?: () => number;
  /** `chip` is a decorative duplicate for the map: hidden from assistive technology. */
  readonly variant?: WorkingVariant;
  readonly testId?: string;
  /** Result content (the "Open study area" button, failure reasons). Outside the live region. */
  readonly children?: ReactNode;
}

const CHECK = '\u2713';
const CROSS = '\u2715';
const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', onChange);
  return () => {
    mql.removeEventListener('change', onChange);
  };
}
function snapshot(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(QUERY).matches
  );
}
/** True while the user asks the system for reduced motion. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** `m:ss`, from whole seconds. */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`;
}

/** Whole seconds since the component mounted, ticking every second while `active`. */
function useElapsedSeconds(active: boolean, now: () => number): number {
  const [startedAt] = useState(() => now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const read = (): void => {
      setSeconds(Math.max(0, Math.floor((now() - startedAt) / 1000)));
    };
    if (!active) {
      read();
      return undefined;
    }
    const id = setInterval(read, 1000);
    return () => {
      clearInterval(id);
    };
  }, [active, now, startedAt]);
  return seconds;
}

function StepMark(props: {
  readonly state: 'done' | 'current' | 'pending' | 'failed';
  readonly animate: boolean;
}): ReactElement {
  if (props.state === 'done') {
    return (
      <span aria-hidden="true" className="w-4 shrink-0 text-center text-xs font-bold text-primary">
        {CHECK}
      </span>
    );
  }
  if (props.state === 'failed') {
    return (
      <span
        aria-hidden="true"
        className="w-4 shrink-0 text-center text-xs font-bold text-danger-text"
      >
        {CROSS}
      </span>
    );
  }
  if (props.state === 'current') {
    return (
      <span aria-hidden="true" className="flex w-4 shrink-0 justify-center">
        <span
          data-mark="current"
          className={`inline-block size-2.5 rounded-full bg-primary${props.animate ? ' simtj-dot-pulse' : ''}`}
        />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="flex w-4 shrink-0 justify-center">
      <span
        data-mark="pending"
        className="inline-block size-2.5 rounded-full border border-line-strong"
      />
    </span>
  );
}

const srState = (word: string): string => ` (${word})`;
const noClock = (): number => Date.now();

export function WorkingIndicator(props: WorkingIndicatorProps): ReactElement {
  const t = useEditorT();
  const reduced = usePrefersReducedMotion();
  const tone = props.tone ?? 'working';
  const variant = props.variant ?? 'block';
  const working = tone === 'working';
  const elapsed = useElapsedSeconds(working && props.showElapsed === true, props.now ?? noClock);
  const animate = working && !reduced;
  const steps = props.steps ?? [];
  const current = props.currentIndex ?? 0;
  const stateOf = (i: number): 'done' | 'current' | 'pending' | 'failed' => {
    if (tone === 'success') return 'done';
    if (i < current) return 'done';
    if (i === current) return tone === 'failed' ? 'failed' : 'current';
    return 'pending';
  };
  const stateWord = {
    done: t('editor.working.state.done'),
    current: t('editor.working.state.current'),
    pending: t('editor.working.state.pending'),
    failed: t('editor.working.state.failed'),
  } as const;
  const lead =
    tone === 'success' ? (
      <span aria-hidden="true" className="font-bold text-primary">
        {CHECK}
      </span>
    ) : tone === 'failed' ? (
      <span aria-hidden="true" className="font-bold text-danger-text">
        {CROSS}
      </span>
    ) : (
      <span aria-hidden="true" className="flex w-4 shrink-0 justify-center">
        <span
          data-mark="current"
          className={`inline-block size-2.5 rounded-full bg-primary${animate ? ' simtj-dot-pulse' : ''}`}
        />
      </span>
    );
  const text = (
    <span
      data-testid={props.testId === undefined ? undefined : `${props.testId}-label`}
      data-shimmer={animate ? 'on' : 'off'}
      className={`font-medium text-on-surface${animate ? ' simtj-shimmer' : ''}`}
    >
      {props.label}
    </span>
  );
  const frame =
    variant === 'chip'
      ? 'inline-flex items-center gap-2 rounded-full border border-map-overlay-line bg-map-overlay px-3 py-1 text-xs text-on-map-overlay shadow-sm'
      : variant === 'inline'
        ? 'flex flex-col gap-1 text-sm'
        : `flex flex-col gap-1.5 rounded-md border p-2.5 text-sm ${
            tone === 'failed'
              ? 'border-danger-text bg-sunken'
              : tone === 'success'
                ? 'border-primary bg-primary-container'
                : 'border-line-strong bg-sunken'
          }`;
  if (variant === 'chip') {
    return (
      <div className={frame} aria-hidden="true" data-testid={props.testId}>
        {lead}
        {text}
        {working && props.showElapsed === true ? (
          <span className="tabular-nums text-muted">{formatElapsed(elapsed)}</span>
        ) : null}
      </div>
    );
  }
  return (
    <div className={frame} data-testid={props.testId} data-tone={tone}>
      <div className="flex items-center gap-2">
        {lead}
        <p role="status" aria-live="polite" aria-atomic="true" className="m-0 min-w-0 flex-1">
          {text}
        </p>
        {props.showElapsed === true ? (
          <span
            className="shrink-0 text-xs tabular-nums text-muted"
            data-testid={props.testId === undefined ? undefined : `${props.testId}-elapsed`}
          >
            {t('editor.working.elapsed', { time: formatElapsed(elapsed) })}
          </span>
        ) : null}
      </div>
      {steps.length === 0 ? null : (
        <ol className="m-0 flex list-none flex-wrap gap-x-3 gap-y-0.5 p-0 text-xs text-on-surface">
          {steps.map((step, i) => {
            const state = stateOf(i);
            return (
              <li key={step.id} data-state={state} className="flex items-center gap-1">
                <StepMark state={state} animate={animate} />
                <span className={state === 'pending' ? 'text-muted' : undefined}>{step.label}</span>
                <span className="sr-only">{srState(stateWord[state])}</span>
              </li>
            );
          })}
        </ol>
      )}
      {props.children}
    </div>
  );
}
