// Path of the shared demand draft fixtures (Requirement 24.52; design "Exported
// fixture paths", `demand-drafts/<case>/...`). These fixtures are read by two
// consumers outside this package — the Demand_Draft_Validator of `2d-editor` and
// the Demand_Builder of `synthetic-demand` — so both load the exact same files
// and assert the same expected code and path (24.49–24.52).
//
// Resolved from this module's URL, so it is the same from `src/` under Vitest and
// from `dist/` after the build. Like `CONTRACT_FIXTURES_DIR`, this is exported
// from the "./testing" subpath, not the main barrel, because `node:url` must not
// reach browser bundles that import the contracts at runtime.

import { fileURLToPath } from 'node:url';

export const DEMAND_DRAFT_FIXTURES_DIR: string = fileURLToPath(
  new URL('../../fixtures/demand-drafts', import.meta.url),
);
