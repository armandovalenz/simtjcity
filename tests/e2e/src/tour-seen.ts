// Guided-tour "seen" flag, pre-seeded so the tour overlay never covers the screens a suite drives.
// Production builds auto-start the tour once per browser on the first project screen, as an
// aria-modal dialog over a dimmed backdrop; it stays hidden while this key holds this value. Test
// builds (`__SIMTJ_TEST_BUILD__`) never auto-start it, so the seed only matters against a production
// or deployed build, but every browser suite applies it so a config pointed at one stays safe.
//
// Mirrors `TOUR_SEEN_KEY` and `SEEN_VALUE` in apps/web/src/shared/tour/tour-storage.ts. The e2e
// package does not import from apps/web; src/tour-seen.test.ts reads that file and fails on drift.
// When the web app bumps `TOUR_VERSION`, update the key here.
import type { BrowserContext } from '@playwright/test';

export const TOUR_SEEN_KEY = 'simtj.tour.v1.seen';
export const TOUR_SEEN_VALUE = '1';

export interface TourSeenEntry {
  readonly key: string;
  readonly value: string;
}

/**
 * The init script itself. Playwright serializes it into the page, so it must stay self-contained.
 * Opaque origins (about:blank, data: frames) throw on `localStorage`; those are skipped.
 */
export function writeTourSeen(entry: TourSeenEntry): void {
  try {
    globalThis.localStorage.setItem(entry.key, entry.value);
  } catch {
    // No storage on this origin: nothing to seed.
  }
}

/** Seeds the flag in every page and frame of `context` before any app script runs. */
export async function seedTourSeen(context: BrowserContext): Promise<void> {
  await context.addInitScript(writeTourSeen, { key: TOUR_SEEN_KEY, value: TOUR_SEEN_VALUE });
}
