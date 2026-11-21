// Test support: the committed `succeeded-signals` RunResultsView fixture, read once.
import { readFileSync } from 'node:fs';

interface ManifestWithSignals {
  artifactChecksums: { s3Key: string; checksum: string }[];
  signalStateChunks: { chunkIndex: number; startSeconds: number; endSeconds: number }[];
  signalStateKeys: string[];
  inputSummary: { transitRouteCount: number; signalizedJunctionCount: number };
  [key: string]: unknown;
}

export function runResultsViewFixtureForTest(): { manifest: ManifestWithSignals } {
  return JSON.parse(
    readFileSync(
      new URL(
        '../../fixtures/valid/run-results-view/unversioned/succeeded-signals.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as { manifest: ManifestWithSignals };
}
