// Writes `routes.generated.json` (R-INF-3). Pure data, no AWS call, no CDK synth.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRoutesDocument } from '../lib/routes-export.js';
const target = fileURLToPath(new URL('../../routes.generated.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(buildRoutesDocument(), null, 2)}\n`);
