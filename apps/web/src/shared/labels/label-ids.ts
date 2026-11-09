// UI label identifiers (Requirement 9.6). `PRECOMPUTED`, `SIMULATED` and `SYNTHETIC_DEMAND` come
// from `@simtj/contracts`; the data-mode ids are shell-owned.
import { PRECOMPUTED, SIMULATED, SYNTHETIC_DEMAND } from '@simtj/contracts';

export const LIVE = 'LIVE' as const;
export const REPLAY = 'REPLAY' as const;
export const NO_RUN = 'NO_RUN' as const;

export { PRECOMPUTED, SIMULATED, SYNTHETIC_DEMAND };
