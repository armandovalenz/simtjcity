import { defineConfig, globalIgnores } from 'eslint/config';
import rootConfig from '../../eslint.config.js';
import { purityConfig } from './eslint.purity.js';

export default defineConfig(globalIgnores(['eslint-fixtures/']), rootConfig, purityConfig);
