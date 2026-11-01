// Absolute path of the committed Fixture_Suite (design "Exported fixture paths").
// Resolved from this module's URL, so it is the same from `src/` under Vitest
// and from `dist/` after the build. Fixtures are for tests only and are not
// read at runtime. Exported from the "./testing" subpath, not the main barrel,
// because `node:url` must not reach browser bundles that import the contracts.

import { fileURLToPath } from 'node:url';

export const CONTRACT_FIXTURES_DIR: string = fileURLToPath(new URL('../fixtures', import.meta.url));
