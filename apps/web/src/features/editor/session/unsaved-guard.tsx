// Unsaved-changes guard (Requirements 11.6, 11.7, 15.8, 20.17; G-08).
// `useBlocker` needs a data router. The shell mounts `BrowserRouter` today, so without a data router
// the in-app prompt cannot work: this component then renders nothing and only the `beforeunload`
// listener protects the user. Gap G-08 (web-shell-agent) stays open until the shell moves to
// `createBrowserRouter`; `unsaved-guard.test.tsx` names it.
import { useContext, useEffect, useRef, type ReactElement } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router';
import { ConfirmDialog, useT } from '../../../shared';
import { guardsUnsavedWork } from './unsaved-work';
import { useModalSlot } from '../setup/modal-slot';
import { useEditorState } from './store';
export { setBeforeUnloadListener } from './before-unload';

function BlockerDialog(): ReactElement {
  const t = useT();
  const state = useEditorState();
  // The same rule as `beforeunload`: in Area_Mode, the zone draft, trip draft and built revisions.
  const dirty = guardsUnsavedWork(state);
  const blocker = useBlocker(dirty);
  const granted = useModalSlot('guard', blocker.state === 'blocked');
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (blocker.state === 'blocked') stayRef.current?.focus();
  }, [blocker.state]);
  return (
    <ConfirmDialog
      open={granted}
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

/** True when the app runs under a data router, which `useBlocker` requires. */
export function useHasDataRouter(): boolean {
  return useContext(UNSAFE_DataRouterContext) !== null;
}

export function UnsavedGuard(): ReactElement | null {
  const dataRouter = useHasDataRouter();
  return dataRouter ? <BlockerDialog /> : null;
}
