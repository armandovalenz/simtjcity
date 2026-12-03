// The base `test` for every Playwright suite in this package (playwright.config.ts through
// src/fixtures.ts, plus the default-demand, helper-proposals and playback-sidewalks configs).
// It overrides the built-in `context` fixture so the guided-tour "seen" flag is in localStorage
// before any app script runs (src/tour-seen.ts). A spec that needs the tour to auto-start opts out
// with `test.use({ seedTourSeen: false })`.
import { test as base } from '@playwright/test';
import { seedTourSeen } from './tour-seen.js';

export interface TourSeenOptions {
  /** Pre-seed the guided-tour "seen" flag in every page of the test's context. Default `true`. */
  readonly seedTourSeen: boolean;
}

export const test = base.extend<TourSeenOptions>({
  seedTourSeen: [true, { option: true }],
  context: async ({ context, seedTourSeen: seed }, use) => {
    if (seed) await seedTourSeen(context);
    await use(context);
  },
});

export { expect } from '@playwright/test';
