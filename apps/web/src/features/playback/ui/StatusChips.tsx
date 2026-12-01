// The truthfulness chips over the map: LIVE or REPLAY, SIMULATED and SYNTHETIC DEMAND, plus the
// congestion layer badge when it is on. They sit inside the map frame so they stay visible in
// fullscreen, where the shell's label bar is not on screen. Each chip spells its label as text.
import type { ReactElement, ReactNode } from 'react';
import { DataChip, cx, useT } from '../../../shared';
import { useOverlayT } from './overlay-catalog';

export interface StatusChipsProps {
  mode: 'LIVE' | 'REPLAY' | 'NO_RUN';
  /** A run view is on screen, so its output is simulated over synthetic demand. */
  simulated: boolean;
  congestionOn: boolean;
  /** Extra items on the chip row, such as the vehicle data indicator (Requirement 29.1). */
  children?: ReactNode;
  /** Extra classes for the row, such as room kept clear for the docked selection card. */
  className?: string;
}

export function StatusChips({
  mode,
  simulated,
  congestionOn,
  children,
  className,
}: StatusChipsProps): ReactElement {
  const t = useT();
  const ot = useOverlayT();
  return (
    // z-50: above the Loading_Overlay (z-40), so LIVE / REPLAY stays visible while it is up.
    <div
      role="group"
      aria-label={ot('ui.chips.label')}
      data-testid="status-chips"
      data-card-avoid="top"
      className={cx(
        'pointer-events-none absolute top-3 right-3 left-3 z-50 flex flex-wrap items-center gap-2',
        className,
      )}
    >
      {mode === 'NO_RUN' ? null : (
        <span title={t(mode === 'LIVE' ? 'labels.liveText' : 'labels.replayText')}>
          <DataChip kind={mode === 'LIVE' ? 'live' : 'replay'} className="shadow-overlay">
            {t(mode === 'LIVE' ? 'labels.live' : 'labels.replay')}
          </DataChip>
        </span>
      )}
      {simulated ? (
        <>
          <span title={t('labels.simulatedText')}>
            <DataChip kind="simulated" className="shadow-overlay">
              {t('labels.simulated')}
            </DataChip>
          </span>
          <span title={t('labels.syntheticDemandText')}>
            <DataChip kind="synthetic" className="shadow-overlay">
              {t('labels.syntheticDemand')}
            </DataChip>
          </span>
        </>
      ) : null}
      {congestionOn ? (
        <span className="rounded-full border border-line bg-map-overlay/90 px-2.5 py-0.5 text-xs font-semibold text-on-map-overlay shadow-overlay">
          {ot('ui.chips.congestionOn')}
        </span>
      ) : null}
      {children}
    </div>
  );
}
