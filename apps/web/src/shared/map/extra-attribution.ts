// Extra attribution credits that an overlay adds to the always-visible map attribution (8.4) while
// it is on the map. One entry per `id`; the overlay removes its entry when it goes away.
import { useSyncExternalStore } from 'react';
import { composeAttribution } from './attribution';

const entries = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshot: readonly string[] = [];

function publish(): void {
  const texts: string[] = [];
  for (const raw of entries.values()) {
    // The OpenStreetMap credit is already shown once by the shell; keep only the remainder.
    for (const segment of composeAttribution(raw)) {
      if (segment.text !== undefined && !texts.includes(segment.text)) texts.push(segment.text);
    }
  }
  snapshot = texts;
  for (const listener of listeners) listener();
}

/** Registers `text` under `id`; returns the function that removes it. */
export function registerExtraAttribution(id: string, text: string): () => void {
  entries.set(id, text);
  publish();
  return () => {
    if (entries.get(id) === text) {
      entries.delete(id);
      publish();
    }
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Extra credit strings, with the OpenStreetMap credit removed. */
export function useExtraAttribution(): readonly string[] {
  return useSyncExternalStore(subscribe, () => snapshot);
}
