// React side of the single-modal rule: a provider that owns one guard and a hook a dialog uses to
// learn whether it may be open. `useModalSlot('conflict', wanted)` is true only while `wanted` and
// the guard grants the slot; when `wanted` turns false the slot is released.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createModalGuard, type ModalGuard, type ModalId } from './modal-guard';
const GuardContext = createContext<ModalGuard | null>(null);
export function ModalGuardProvider(props: { readonly children?: ReactNode }): ReactElement {
  const guard = useMemo(() => createModalGuard(), []);
  return <GuardContext.Provider value={guard}>{props.children}</GuardContext.Provider>;
}
const FALLBACK = createModalGuard();
export function useModalSlot(id: ModalId, wanted: boolean): boolean {
  const guard = useContext(GuardContext) ?? FALLBACK;
  useEffect(() => {
    if (wanted) guard.request(id);
    else guard.release(id);
    return () => {
      guard.release(id);
    };
  }, [guard, id, wanted]);
  const subscribe = useCallback((l: () => void) => guard.subscribe(l), [guard]);
  const snapshot = useCallback(() => guard.holder(), [guard]);
  const holder = useSyncExternalStore(subscribe, snapshot, snapshot);
  return wanted && holder === id;
}
