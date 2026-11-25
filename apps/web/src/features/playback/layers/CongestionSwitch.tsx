// Congestion overlay switch (Requirement 28.6): a native button with `role="switch"` and
// `aria-checked`, named "Congestion overlay", with the On or Off state written out next to it, so
// the state is never carried by color or position alone. Disabled when the run has no per-edge
// metrics (5.5); the unavailable message is rendered by the caller beside it.
import type { ReactElement } from 'react';
import { Button } from '../../../shared';
import { useOverlayT } from '../ui/overlay-catalog';
export interface CongestionSwitchProps {
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}
const LABEL_ID = 'pb-congestion-switch-label';
export function CongestionSwitch({
  checked,
  disabled,
  onChange,
}: CongestionSwitchProps): ReactElement {
  const ot = useOverlayT();
  const on = checked && !disabled;
  return (
    <Button
      role="switch"
      aria-checked={on}
      aria-labelledby={LABEL_ID}
      disabled={disabled}
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span id={LABEL_ID}>{ot('ui.congestion.switchLabel')}</span>
      <span
        data-state={on ? 'on' : 'off'}
        className={
          on
            ? 'rounded-full bg-primary px-2 text-xs font-semibold text-on-primary'
            : 'rounded-full border border-line px-2 text-xs font-semibold text-muted'
        }
      >
        {ot(on ? 'ui.congestion.on' : 'ui.congestion.off')}
      </span>
    </Button>
  );
}
