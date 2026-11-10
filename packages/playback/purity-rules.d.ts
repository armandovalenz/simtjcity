import type { Linter } from 'eslint';

export function purityRules(files: string[], ignores?: string[]): Linter.Config;
