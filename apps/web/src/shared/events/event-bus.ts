// App_Event_Bus (Requirements 2.5, 4.4, 4.5, 9.2, 9.4, 17.21): typed events and replayed state slots.
// A payload that fails its guard is dropped and logged without its content.
import type { ClientLogger } from '../logging/types';
import {
  BUS_GUARDS,
  initialBusState,
  type BusEventName,
  type BusEvents,
  type BusState,
  type BusStateName,
} from './event-map';

export interface AppEventBus {
  /** `false` means the payload failed its guard and was dropped. */
  emit<K extends BusEventName>(name: K, payload: BusEvents[K]): boolean;
  on<K extends BusEventName>(name: K, fn: (payload: BusEvents[K]) => void): () => void;
  get<K extends BusStateName>(name: K): BusState[K];
  set<K extends Exclude<BusStateName, 'project.active'>>(name: K, value: BusState[K]): boolean;
  /** Calls `fn` at once with the current value, then on every change. */
  subscribe<K extends BusStateName>(name: K, fn: (value: BusState[K]) => void): () => void;
}

/** `src/app/` only. */
export interface BusAdmin extends AppEventBus {
  setProjectActive(value: BusState['project.active']): boolean;
  /** Sets every slot to its initial value and keeps subscriptions (2.5, 17.21). */
  reset(): void;
}

export function createEventBus(logger: ClientLogger): BusAdmin {
  let state = initialBusState();
  const eventListeners = new Map<string, Set<(payload: never) => void>>();
  const stateListeners = new Map<string, Set<(value: never) => void>>();

  const drop = (name: string): false => {
    logger.log({ level: 'warn', event: name, failureCategory: 'EVENT_PAYLOAD_INVALID' });
    return false;
  };

  const call = (name: string, fn: (value: never) => void, value: unknown): void => {
    try {
      (fn as (v: unknown) => void)(value);
    } catch {
      logger.log({ level: 'error', event: name, failureCategory: 'EVENT_LISTENER_THREW' });
    }
  };

  function write<K extends BusStateName>(name: K, value: BusState[K]): boolean {
    if (!BUS_GUARDS[name](value)) return drop(name);
    state = { ...state, [name]: value } as BusState;
    for (const fn of [...(stateListeners.get(name) ?? [])]) call(name, fn, value);
    return true;
  }

  return {
    emit(name, payload) {
      if (!BUS_GUARDS[name](payload)) return drop(name);
      for (const fn of [...(eventListeners.get(name) ?? [])]) call(name, fn, payload);
      return true;
    },
    on(name, fn) {
      const set = eventListeners.get(name) ?? new Set<(payload: never) => void>();
      eventListeners.set(name, set);
      set.add(fn);
      return () => {
        set.delete(fn);
      };
    },
    get: (name) => state[name],
    set: (name, value) => write(name, value),
    subscribe(name, fn) {
      const set = stateListeners.get(name) ?? new Set<(value: never) => void>();
      stateListeners.set(name, set);
      set.add(fn);
      call(name, fn, state[name]);
      return () => {
        set.delete(fn);
      };
    },
    setProjectActive: (value) => write('project.active', value),
    reset() {
      const initial = initialBusState();
      const changed = (Object.keys(initial) as BusStateName[]).filter(
        (name) => !Object.is(state[name], initial[name]),
      );
      state = initial;
      for (const name of changed) {
        for (const fn of [...(stateListeners.get(name) ?? [])]) call(name, fn, initial[name]);
      }
    },
  };
}
