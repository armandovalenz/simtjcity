import { defineConfig, globalIgnores } from 'eslint/config';
import root from '../../eslint.config.js';
import { purityRules } from './purity-rules.js';

export default defineConfig(
  globalIgnores(['eslint-fixtures/']),
  ...root,
  purityRules(['src/**/*.ts'], ['src/**/*.test.ts', 'src/testing/**']),
);
