// React hooks and label helpers over the active App_Event_Bus (Requirements 9.2, 9.4).
// `src/app/` installs the bus once at bootstrap; features reach it only through these functions.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { AppEventBus, BusAdmin } from './event-bus';
import type {
  BusEventName,
  BusEvents,
  BusState,
  BusStateName,
  DataModeValue,
  FeatureName,
} from './event-map';

let activeBus: BusAdmin | null = null;

/** `src/app/` only. Pass `null` to uninstall (tests). */
export function installEventBus(bus: BusAdmin | null): void {
  activeBus = bus;
}

export function getEventBus(): AppEventBus {
  if (activeBus === null) throw new Error('The App_Event_Bus is not installed.');
  return activeBus;
}

export function useBusState<K extends BusStateName>(name: K): BusState[K] {
  const bus = getEventBus();
  const subscribe = useCallback(
    (onChange: () => void) => bus.subscribe(name, onChange),
    [bus, name],
  );
  return useSyncExternalStore(
    subscribe,
    () => bus.get(name),
    () => bus.get(name),
  );
}

export function useBusEvent<K extends BusEventName>(
  name: K,
  fn: (payload: BusEvents[K]) => void,
): void {
  const bus = getEventBus();
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(
    () =>
      bus.on(name, (payload) => {
        latest.current(payload);
      }),
    [bus, name],
  );
}

/** Adds `owner` to `labels.simulated`; the returned function removes only that owner. */
export function claimSimulatedLabel(owner: FeatureName): () => void {
  const bus = getEventBus();
  const current = bus.get('labels.simulated');
  if (!current.includes(owner)) bus.set('labels.simulated', [...current, owner]);
  return () => {
    bus.set(
      'labels.simulated',
      bus.get('labels.simulated').filter((o) => o !== owner),
    );
  };
}

/** `playback` may claim any value; `realtime` only `LIVE`. `null` releases the claim. */
export function setDataModeLabel(
  source: 'playback' | 'realtime',
  value: DataModeValue | null,
): void {
  const bus = getEventBus();
  bus.set('labels.dataMode', { ...bus.get('labels.dataMode'), [source]: value });
}
