// "Reduce camera motion" (Requirement 21.11): a native toggle button. While the system asks for
// reduced motion it shows pressed and disabled, with the system text as its description.
import { useId, type ReactElement } from 'react';
import { usePlaybackT } from '../pending-catalog';
import type { ReducedMotion } from './use-reduced-motion';

export function ReduceMotionToggle({ motion }: { motion: ReducedMotion }): ReactElement {
  const t = usePlaybackT();
  const descriptionId = useId();
  const pressed = motion.system || motion.user;
  return (
    <span>
      <button
        type="button"
        aria-pressed={pressed}
        disabled={motion.system}
        aria-describedby={motion.system ? descriptionId : undefined}
        onClick={() => {
          motion.setUser(!motion.user);
        }}
      >
        {t('camera.reduceMotion')}
      </button>
      {motion.system ? <span id={descriptionId}>{t('camera.reduceMotionSystem')}</span> : null}
    </span>
  );
}
