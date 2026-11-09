// UI label identifiers (Requirement 9.6). `SIMULATED` and `SYNTHETIC_DEMAND` come from
// `@simtj/contracts`; `PRECOMPUTED` is local until `data-contracts` adds it (gap G-2, PR #7).
// TODO(G-2): import PRECOMPUTED from `@simtj/contracts` once it exports it.
import { SIMULATED, SYNTHETIC_DEMAND } from '@simtj/contracts';

export const PRECOMPUTED = 'PRECOMPUTED' as const;
export const LIVE = 'LIVE' as const;
export const REPLAY = 'REPLAY' as const;
export const NO_RUN = 'NO_RUN' as const;

export { SIMULATED, SYNTHETIC_DEMAND };
