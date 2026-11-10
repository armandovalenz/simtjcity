import type { Finding } from './scan-rules.mjs';
export function walkSources(root: string): Generator<string>;
export function scanSources(root: string): Finding[];
