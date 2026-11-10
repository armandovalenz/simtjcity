// Engine input shapes (design "Comparison_Engine").
import type { ResultManifest, Run, RunMetrics, ScenarioVersion } from '@simtj/contracts';
import type { DemandSnapshot } from '../eligibility/demand-manifest.js';

export interface RunSnapshot {
  run: Run;
  manifest: ResultManifest;
  metrics: RunMetrics;
  metricsChecksum: string;
  version: ScenarioVersion;
}
export type { DemandSnapshot };
