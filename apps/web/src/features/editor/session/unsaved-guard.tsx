// Unsaved-changes guard (Requirements 11.6, 11.7, 15.8, 20.17; G-08).
// `useBlocker` needs a data router. Under one (the tests mount `createMemoryRouter`), a route change
// with unsaved work asks "Leave without saving? Your changes will be lost." with "Stay" focused.
// The shell mounts `createBrowserRouter` (G-08 closed). Without a data router (a plain
// `MemoryRouter` in a unit test) this component renders nothing and only `beforeunload` protects.
// Unsaved work is the Working_Patch_Set (not in Read_Only_Mode) and the Zone_Draft (for a role that
// may save zones). In Area_Mode there is no patch set, so the Zone_Draft and an unbuilt Demand_Draft count.
import { useContext, useEffect, useRef, type ReactElement } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router';
import { ConfirmDialog, useT } from '../../../shared';
import { demandDraftDirty, hasUnsavedChanges, zoneDraftDirty } from './editor-state';
import { useAvailability, useEditorState } from './store';
export { setBeforeUnloadListener } from './before-unload';

function BlockerDialog(): ReactElement {
  const t = useT();
  const state = useEditorState();
  const availability = useAvailability();
  const dirty = guardDirty(state, availability['zones.save'], availability['od.cells']);
  const blocker = useBlocker(dirty);
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (blocker.state === 'blocked') stayRef.current?.focus();
  }, [blocker.state]);
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title={t('editor.guard.title')}
      body={t('editor.guard.body')}
      confirmLabel={t('editor.guard.leave')}
      cancelLabel={t('editor.guard.stay')}
      onConfirm={() => {
        if (blocker.state === 'blocked') blocker.proceed();
      }}
      onCancel={() => {
        if (blocker.state === 'blocked') blocker.reset();
      }}
    />
  );
}

/** The guard's flag: the same rule as the `beforeunload` registration in `reduce.ts`. */
export function guardDirty(
  state: Parameters<typeof hasUnsavedChanges>[0],
  canSaveZones: boolean,
  canEditDemand = false,
): boolean {
  return (
    (hasUnsavedChanges(state) && !state.readOnly) ||
    (zoneDraftDirty(state) && canSaveZones) ||
    (demandDraftDirty(state) && canEditDemand)
  );
}

/** True when the app runs under a data router, which `useBlocker` requires. */
export function useHasDataRouter(): boolean {
  return useContext(UNSAFE_DataRouterContext) !== null;
}

export function UnsavedGuard(): ReactElement | null {
  const dataRouter = useHasDataRouter();
  return dataRouter ? <BlockerDialog /> : null;
}
