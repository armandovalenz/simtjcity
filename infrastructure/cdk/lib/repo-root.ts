// `lib/repo-root.ts` — locate the repository root from any module under
// `infrastructure/cdk`, whether it runs from `lib/` (Vitest) or `dist/lib/`
// (`cdk synth`). A fixed `../` count is wrong in one of the two, which silently
// sent two Lambda code paths to missing directories (placeholder deployed).
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repo root: two levels above the `infrastructure/cdk` package root. */
export function repoRoot(fromUrl: string): string {
  let dir = path.dirname(fileURLToPath(fromUrl));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return path.resolve(dir, '..', '..');
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('repo-root: could not locate infrastructure/cdk');
    dir = parent;
  }
}
