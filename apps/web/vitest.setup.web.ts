// Web unit-test setup, after the root `vitest.setup.ts`. Vitest has no globals here, so React
// Testing Library cannot register its own cleanup; without this, rendered trees from one test stay
// in `document.body` and the next test finds duplicate elements.
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
