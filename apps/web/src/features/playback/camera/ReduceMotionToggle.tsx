// "Reduce camera motion" (Requirement 21.11): a native toggle button. While the system asks for
// reduced motion it shows pressed and disabled, with the system text as its description.
import { useId, type ReactElement } from 'react';
import { useT } from '../../../shared';
import type { ReducedMotion } from './use-reduced-motion';

export function ReduceMotionToggle({ motion }: { motion: ReducedMotion }): ReactElement {
  const t = useT();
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
        {t('playback.camera.reduceMotion')}
      </button>
      {motion.system ? (
        <span id={descriptionId}>{t('playback.camera.reduceMotionSystem')}</span>
      ) : null}
    </span>
  );
}
