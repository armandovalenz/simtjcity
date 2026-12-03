// Guided tour state for the Layout_Shell. `TourProvider` renders the overlay while the tour runs,
// starts it once on the first visit to a project screen (when it has a storage to remember that),
// and records "seen" whenever the tour closes. `useOptionalTour()` gives the Account_Menu its
// "Take the tour" action.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { GuidedTour } from './GuidedTour';
import { TOUR_STEPS, type TourStep } from './tour-steps';
import { hasSeenTour, markTourSeen, type TourStorage } from './tour-storage';

export interface TourControls {
  /** `true` on a project screen, where the tour's anchors live. */
  readonly available: boolean;
  readonly active: boolean;
  /** Opens the tour at its first step. Focus returns to `returnFocusTo` when it closes. */
  readonly start: (returnFocusTo?: HTMLElement | null) => void;
}

const TourContext = createContext<TourControls | null>(null);

export interface TourProviderProps {
  /** The tour applies to the current screen (a signed-in project screen). */
  readonly enabled: boolean;
  /** Where "seen" is kept. `null`: never auto-start, because a dismissal could not be kept. */
  readonly storage: TourStorage | null;
  readonly steps?: readonly TourStep[];
  readonly children?: ReactNode;
}

export function TourProvider({
  enabled,
  storage,
  steps = TOUR_STEPS,
  children,
}: TourProviderProps): ReactElement {
  /** The open tour and where focus goes back to; `null` while closed. */
  const [session, setSession] = useState<{ readonly returnTo: HTMLElement | null } | null>(null);
  const active = session !== null;
  const autoStarted = useRef(false);

  const start = useCallback(
    (returnFocusTo?: HTMLElement | null): void => {
      if (!enabled) return;
      const focused = document.activeElement;
      const fallback = focused instanceof HTMLElement && focused !== document.body ? focused : null;
      setSession({ returnTo: returnFocusTo ?? fallback });
    },
    [enabled],
  );

  const close = useCallback((): void => {
    if (storage !== null) markTourSeen(storage);
    setSession(null);
  }, [storage]);

  // First visit to a project screen: start once. Effects run after the header and the Spín
  // launcher have committed, so their anchors are in the document.
  useEffect(() => {
    if (!enabled || storage === null || autoStarted.current) return;
    autoStarted.current = true;
    if (!hasSeenTour(storage)) start();
  }, [enabled, storage, start]);

  // Leaving the project screens ends the tour; its anchors are gone.
  useEffect(() => {
    if (!enabled && active) close();
  }, [enabled, active, close]);

  const controls = useMemo<TourControls>(
    () => ({ available: enabled, active, start }),
    [enabled, active, start],
  );

  return (
    <TourContext.Provider value={controls}>
      {children}
      {session !== null && enabled ? (
        <GuidedTour steps={steps} onClose={close} returnFocusTo={session.returnTo} />
      ) : null}
    </TourContext.Provider>
  );
}

/** The tour controls, or `null` outside a `TourProvider` (public pages, isolated tests). */
export function useOptionalTour(): TourControls | null {
  return useContext(TourContext);
}
