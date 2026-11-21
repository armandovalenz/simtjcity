// Step navigation the Setup_Panel lends to its step bodies, so a "Go to {step}" button inside a
// step (Build failure, Trips issue) opens that step and moves focus the same way a To do item does.
import { createContext, useContext } from 'react';
import type { StepId } from './progress/derive-setup-progress';

/** Opens `step` and focuses `field` (a `data-setup-field` target) or else the step heading. */
export type GoToStep = (step: StepId, field?: string | null) => void;

const SetupNavContext = createContext<GoToStep | null>(null);

export const SetupNavProvider = SetupNavContext.Provider;

/** The panel's navigation, or null outside a Setup_Panel (a step rendered on its own). */
export function useSetupNav(): GoToStep | null {
  return useContext(SetupNavContext);
}
