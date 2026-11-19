// Always stops the compose project, also when a worker crashed before its fixture could. Idempotent.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DD_RUN_ID } from '../src/local/default-demand-stack.js';
import { loadLocalConfig } from '../src/local/local-stack.js';

export default function teardown(): void {
  const cfg = loadLocalConfig();
  const compose = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'src',
    'local',
    'compose.yaml',
  );
  try {
    execFileSync(
      'docker',
      [
        'compose',
        '-p',
        `simtj-e2e-${DD_RUN_ID.slice(4, 12)}`,
        '-f',
        compose,
        'down',
        '-v',
        '--remove-orphans',
      ],
      {
        stdio: 'pipe',
        env: {
          ...process.env,
          MINIO_IMAGE: cfg.images['minio'],
          DYNAMODB_IMAGE: cfg.images['dynamodb-local'],
          MINIO_PORT: String(cfg.ports['minio']),
          DYNAMODB_PORT: String(cfg.ports['dynamodb']),
        },
      },
    );
  } catch {
    /* docker unavailable or already down */
  }
}
