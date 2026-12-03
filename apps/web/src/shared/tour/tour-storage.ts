// "Seen" flag for the guided tour. One namespaced, versioned key holding the tour version only:
// no user ID, email or other personal data. Bump `TOUR_VERSION` when the steps change enough that
// everyone should see the tour again.

export const TOUR_VERSION = 1;
export const TOUR_SEEN_KEY = `simtj.tour.v${String(TOUR_VERSION)}.seen`;
const SEEN_VALUE = '1';

export type TourStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** `true` when the flag is set. A storage that throws reads as "seen", so the tour never nags. */
export function hasSeenTour(storage: TourStorage): boolean {
  try {
    return storage.getItem(TOUR_SEEN_KEY) === SEEN_VALUE;
  } catch {
    return true;
  }
}

export function markTourSeen(storage: TourStorage): void {
  try {
    storage.setItem(TOUR_SEEN_KEY, SEEN_VALUE);
  } catch {
    // Storage may be full or blocked; the tour simply shows again next time.
  }
}

/** `window.localStorage`, or `null` when the browser blocks it. */
export function browserTourStorage(): TourStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
