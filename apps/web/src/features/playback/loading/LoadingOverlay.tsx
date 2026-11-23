// Loading_Overlay (Requirement 26): the dialog that covers the 3D map while the replay data and the
// 3D models load. A light, semi-transparent surface from the shared tokens (ADR-012: Tailwind
// classes, no inline styles). It is not modal: no focus trap, the rest of the page stays usable.
import { useId, type ReactElement } from 'react';
import { megabytes, type LoadProgress, type LoadStep, type LoadStepStatus } from '@simtj/playback';
import { Button, Icon, useT, type MessageKey } from '../../../shared';
import { cx } from '../../../shared/ui/cx';
import { FLAVOUR_KEYS } from './flavour-keys';

export interface LoadingOverlayProps {
  steps: readonly LoadStep[];
  progress: LoadProgress;
  /** Index into the flavour catalogue of the line shown now. */
  flavourIndex: number;
  /** The smaller dialog of the people toggle. */
  compact?: boolean;
  /** Effective Reduced_Motion: no spinner animation, no pulse. */
  reducedMotion: boolean;
  canSkip: boolean;
  onSkip: () => void;
  /** Reports whether keyboard focus is inside the dialog, so the view can restore it on close. */
  onFocusInside?: (inside: boolean) => void;
}

const STEP_KEY: Readonly<Record<LoadStep['id'], MessageKey>> = {
  replay: 'playback.loading.step.replay',
  vehicles: 'playback.loading.step.vehicles',
  people: 'playback.loading.step.people',
};
const STATE_KEY: Readonly<Record<LoadStepStatus, MessageKey>> = {
  pending: 'playback.loading.state.pending',
  active: 'playback.loading.state.active',
  done: 'playback.loading.state.done',
  failed: 'playback.loading.state.failed',
};

export function Spinner({
  reducedMotion,
  testId = 'loading-spinner',
}: {
  reducedMotion: boolean;
  testId?: string;
}): ReactElement {
  // Reduced motion shows a static indicator: the same ring, not turning.
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={cx(
        'size-5 shrink-0 text-primary',
        reducedMotion ? 'animate-none' : 'motion-safe:animate-spin',
      )}
      data-testid={testId}
      data-animated={!reducedMotion}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M12 3a9 9 0 0 1 9 9"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StepIcon({
  status,
  reducedMotion,
}: {
  status: LoadStepStatus;
  reducedMotion: boolean;
}): ReactElement {
  if (status === 'active') return <Spinner reducedMotion={reducedMotion} />;
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex size-5 shrink-0 items-center justify-center',
        status === 'failed' ? 'text-danger-text' : 'text-on-map-overlay',
      )}
    >
      {status === 'done' ? (
        <Icon name="check" />
      ) : status === 'failed' ? (
        <Icon name="x" />
      ) : (
        <span className="size-3 rounded-full border-2 border-current opacity-50" />
      )}
    </span>
  );
}

export function LoadingOverlay(p: LoadingOverlayProps): ReactElement {
  const t = useT();
  const headingId = useId();
  const compact = p.compact === true;
  const percent = Math.round(p.progress.fraction * 100);
  const valueText = p.progress.determinate
    ? t('playback.loading.progressValue', { percent: String(percent) })
    : t('playback.loading.progressUnknown');
  const flavour = FLAVOUR_KEYS[p.flavourIndex % FLAVOUR_KEYS.length] ?? FLAVOUR_KEYS[0];
  const bytesText = (s: LoadStep): string | null => {
    if (s.totalBytes === null) {
      return s.loadedBytes > 0
        ? t('playback.loading.bytesUnknown', { loaded: megabytes(s.loadedBytes) })
        : null;
    }
    return t('playback.loading.bytes', {
      loaded: megabytes(Math.min(s.loadedBytes, s.totalBytes)),
      total: megabytes(s.totalBytes),
    });
  };
  return (
    <div
      data-testid="loading-overlay"
      data-compact={compact}
      data-reduced-motion={p.reducedMotion}
      className="absolute inset-0 z-40 flex items-center justify-center bg-map-overlay/85 p-4 backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={headingId}
        onFocus={() => {
          p.onFocusInside?.(true);
        }}
        onBlur={() => {
          p.onFocusInside?.(false);
        }}
        className={cx(
          'w-full rounded-lg border border-map-overlay-line bg-map-overlay/90 text-on-map-overlay shadow-overlay backdrop-blur-sm',
          compact ? 'max-w-xs p-4' : 'max-w-md p-6',
        )}
      >
        {compact ? null : (
          <div className="mb-4">
            <p className="m-0 font-headline text-xl font-semibold tracking-tight">
              {t('playback.loading.title')}
            </p>
            <p className="m-0 text-sm" data-testid="loading-subline">
              {t('playback.loading.subline')}
            </p>
          </div>
        )}
        <h2 id={headingId} className="m-0 mb-3 text-base font-medium">
          {t(compact ? 'playback.loading.headingCompact' : 'playback.loading.heading')}
        </h2>
        {p.progress.determinate ? (
          <progress
            max={100}
            value={percent}
            aria-label={t('playback.loading.progressLabel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={valueText}
            className={cx(
              'block h-2.5 w-full appearance-none overflow-hidden rounded-full border border-line-strong bg-line [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-primary',
              !p.reducedMotion && 'motion-safe:[&::-webkit-progress-value]:transition-[width]',
            )}
          />
        ) : (
          <div
            role="progressbar"
            aria-label={t('playback.loading.progressLabel')}
            aria-valuetext={valueText}
            className="h-2.5 w-full overflow-hidden rounded-full border border-line-strong bg-line"
          >
            <div
              className={cx(
                'h-full rounded-full bg-primary',
                p.reducedMotion ? 'w-full opacity-40' : 'w-1/3 motion-safe:animate-pulse',
              )}
            />
          </div>
        )}
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
          {p.steps.map((s) => (
            <li
              key={s.id}
              data-step={s.id}
              data-status={s.status}
              className="flex items-center gap-2 text-sm"
            >
              <StepIcon status={s.status} reducedMotion={p.reducedMotion} />
              <span className="font-medium">{t(STEP_KEY[s.id])}</span>
              <span className="ml-auto text-right text-xs">
                {[t(STATE_KEY[s.status]), bytesText(s)].filter((x) => x !== null).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
        {flavour === undefined ? null : (
          <p className="m-0 mt-3 text-sm italic" data-testid="loading-flavour">
            {t(flavour)}
          </p>
        )}
        {p.canSkip ? (
          <div className="mt-4 flex flex-col items-start gap-1">
            <Button onClick={p.onSkip} data-testid="loading-skip">
              {t('playback.loading.skip')}
            </Button>
            <p className="m-0 text-xs">{t('playback.loading.skipHint')}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
