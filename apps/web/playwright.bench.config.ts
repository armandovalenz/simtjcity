// Playwright config for the playback benchmark (task 22.4, gap X-05). Single-shot: Playwright starts
// `vite preview` of the TEST build (`dist-test`, built by `pnpm build:test`) and stops it when the run
// ends. Nothing is deployed and no dev server is started.
//
// WebGL: by default Chromium renders with SwiftShader (software). The numbers that run records are NOT
// GPU numbers, and `bench/report.ts` says so. Set `SIMTJ_BENCH_GPU=1` on the Benchmark_Machine to use
// the real GPU; the report prints the unmasked WebGL renderer either way.
import { defineConfig } from 'playwright/test';

const PORT = 4173;
const gpu = (process.env['SIMTJ_BENCH_GPU'] ?? '') === '1';
const args = ['--enable-precise-memory-info'].concat(
  gpu
    ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
);

export default defineConfig({
  testDir: 'src/features/playback/bench',
  testMatch: 'playback.bench.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: (process.env['CI'] ?? '') !== '',
  reporter: 'list',
  timeout: 5 * 60_000,
  outputDir: 'test-results/bench',
  webServer: {
    command: `pnpm exec vite preview --outDir dist-test --host 127.0.0.1 --port ${String(PORT)} --strictPort`,
    url: `http://127.0.0.1:${String(PORT)}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    ...(gpu ? { channel: 'chromium' as const } : {}),
    launchOptions: { args },
  },
});
