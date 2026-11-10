// Negative fixture: must trip no-restricted-imports (purity-lint.test.ts).
import { readFileSync } from 'node:fs';

export const read = (path: string): string => readFileSync(path, 'utf8');
