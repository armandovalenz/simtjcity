import type { Linter } from 'eslint';
export function purityRules(files: string[], ignores?: string[]): Linter.Config;
export function pedestrianIsolationRules(
  files: string[],
  ignores?: string[],
  allowed?: string[],
): Linter.Config;
