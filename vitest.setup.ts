import fc from 'fast-check';

/** Central property-test budget. Property tests must not override it (Requirement 7.10). */
export const PBT_NUM_RUNS = 100;
/** Fixed CI seed. Changing it changes CI inputs; record the reason in the PR. */
export const PBT_CI_SEED = 20261031;

const ciEnabled = (process.env['CI'] ?? '') !== '';

fc.configureGlobal(
  ciEnabled ? { numRuns: PBT_NUM_RUNS, seed: PBT_CI_SEED } : { numRuns: PBT_NUM_RUNS },
);
