import { defineConfig, globalIgnores } from 'eslint/config';
import root from '../../eslint.config.js';
import { pedestrianIsolationRules, purityRules } from './purity-rules.js';

const TEST_FILES = ['src/**/*.test.ts', 'src/testing/**'];

export default defineConfig(
  globalIgnores(['eslint-fixtures/']),
  ...root,
  purityRules(['src/**/*.ts'], TEST_FILES),
  // Ambient pedestrians read no traffic data (18.7, 18.8). The fallback decision only needs
  // the frame-rate helper of `detail`, which is not traffic data.
  pedestrianIsolationRules(['src/pedestrians.ts'], TEST_FILES),
  pedestrianIsolationRules(['src/pedestrian-fallback.ts'], TEST_FILES, ['detail']),
);
