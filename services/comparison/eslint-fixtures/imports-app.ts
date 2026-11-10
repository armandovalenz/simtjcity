// Lint fixture: must fail no-restricted-imports (app/ import from a pure folder).
import { buildRequestLog } from '../app/log.js';

export const log = buildRequestLog;
