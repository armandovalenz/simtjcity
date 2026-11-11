// The Effective_Network of the Working_Patch_Set, derived once per change for the panels.
import { applyPatchSet, type EffectiveNetwork } from '@simtj/scenario-engine';
import { useMemo } from 'react';
import { useEditorState } from '../session/store';

export function useEffectiveNetwork(): EffectiveNetwork | null {
  const state = useEditorState();
  const ctx = state.area?.context;
  const working = state.working;
  return useMemo(
    () => (ctx === undefined || working === null ? null : applyPatchSet(ctx, working)),
    [ctx, working],
  );
}
