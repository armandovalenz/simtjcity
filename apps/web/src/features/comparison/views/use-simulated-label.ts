// The detail, list and picker views claim the "Simulated" label while mounted (Requirement 8.3).
// The shell shows "Synthetic demand" for every signed-in user, so both labels are visible.
import { useEffect } from 'react';
import { claimSimulatedLabel } from '../../../shared';

export function useSimulatedLabel(): void {
  useEffect(() => claimSimulatedLabel('comparison'), []);
}
