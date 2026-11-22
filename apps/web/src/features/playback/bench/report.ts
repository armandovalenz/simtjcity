// Benchmark report (task 22.2, requirements 6.2, 6.4): turns recorded frame times, heap readings and
// load timings into a Markdown table. It MEASURES and never asserts. A hypothesis is "met" or "not
// met" only when a number exists AND the WebGL renderer is a GPU; on a software renderer (SwiftShader,
// llvmpipe) the numbers are printed but every hypothesis stays "not measured". It reads no clock.

export type TerrainMode = 'off' | 'on';
/** Ambient pedestrians (Requirement 23.18, A-33): off, or on at `MAX_AMBIENT_PEDESTRIANS` figures. */
export type PedestrianMode = 'off' | 'on';
/** Vehicles and figures drawn from the ADR-014 models, or the box meshes (Requirements 24, 25). */
export type ModelsMode = 'models' | 'boxes';
export type HypothesisStatus = 'met' | 'not met' | 'not measured';

export interface Measurement {
  /** For example `synthetic-300` or `real-baseline`. */
  readonly source: string;
  readonly vehiclesTarget: number | null;
  readonly terrain: TerrainMode;
  /** Absent means off (rows recorded before Requirement 23). */
  readonly pedestrians?: PedestrianMode;
  /** Figures drawn while `pedestrians` is on, read from the Scene_Summary; `null` when not read. */
  readonly pedestrianCount?: number | null;
  /** Absent means boxes (rows recorded before Requirements 24 and 25). */
  readonly models?: ModelsMode;
  /** rAF timestamps in ms, ascending. */
  readonly frameTimestampsMs: readonly number[];
  /** `performance.memory.usedJSHeapSize` readings in bytes; empty when the browser has none. */
  readonly heapBytes: readonly number[];
  /** Duration of the first `PLAYBACK_CHUNK_LOADED` (download, checksum, decode), ms. */
  readonly firstChunkLatencyMs: number | null;
  /** `decodeMs` of every loaded chunk, ms. */
  readonly decodeMs: readonly number[];
  /** Vehicles shown by the Scene_Summary during the run: the smallest and the largest reading. */
  readonly vehiclesShown: { readonly min: number; readonly max: number } | null;
}

export interface Environment {
  readonly machine: string;
  readonly cpu: string;
  readonly ramGiB: number;
  readonly os: string;
  readonly browser: string;
  readonly webglRenderer: string;
  readonly viewport: string;
  readonly devicePixelRatio: number;
  readonly commit: string;
  readonly date: string;
  readonly command: string;
  readonly fixtureSource: string;
}

export interface FrameStats {
  readonly frames: number;
  readonly frameMsMedian: number | null;
  readonly frameMsP95: number | null;
  readonly fpsP50: number | null;
  readonly fpsP5: number | null;
}

/** Linear-interpolation percentile of an ascending array; `null` for an empty array. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (rank - lo);
}

/** fps p50 = 1000 / median frame ms; fps p5 = 1000 / p95 frame ms (the slow tail). */
export function frameStats(timestampsMs: readonly number[]): FrameStats {
  const gaps: number[] = [];
  for (let i = 1; i < timestampsMs.length; i += 1) {
    const gap = (timestampsMs[i] as number) - (timestampsMs[i - 1] as number);
    if (gap > 0) gaps.push(gap);
  }
  gaps.sort((a, b) => a - b);
  const median = percentile(gaps, 50);
  const p95 = percentile(gaps, 95);
  return {
    frames: gaps.length,
    frameMsMedian: median,
    frameMsP95: p95,
    fpsP50: median === null ? null : 1000 / median,
    fpsP5: p95 === null ? null : 1000 / p95,
  };
}

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|softpipe|microsoft basic render/i;

/** True when the unmasked WebGL renderer string names a software rasterizer. */
export function isSoftwareRenderer(renderer: string): boolean {
  return renderer.trim() === '' || SOFTWARE_RENDERER.test(renderer);
}

export const MiB = 1024 * 1024;

export function peakHeapMiB(heapBytes: readonly number[]): number | null {
  return heapBytes.length === 0 ? null : Math.max(...heapBytes) / MiB;
}

const fixed = (value: number | null, digits: number, unit = ''): string =>
  value === null ? 'not available' : `${value.toFixed(digits)}${unit}`;

export interface Row extends FrameStats {
  readonly measurement: Measurement;
  readonly heapPeakMiB: number | null;
  readonly decodeMsMax: number | null;
}

export function summarize(m: Measurement): Row {
  const decodeSorted = [...m.decodeMs].sort((a, b) => a - b);
  return {
    ...frameStats(m.frameTimestampsMs),
    measurement: m,
    heapPeakMiB: peakHeapMiB(m.heapBytes),
    decodeMsMax: decodeSorted.length === 0 ? null : (decodeSorted.at(-1) as number),
  };
}

export interface HypothesisResult {
  readonly name: string;
  readonly status: HypothesisStatus;
  /** The recorded number the status rests on, or why there is none. */
  readonly evidence: string;
}

const meetsOrNot = (ok: boolean): HypothesisStatus => (ok ? 'met' : 'not met');

/**
 * The hypotheses of PERFORMANCE.md. A status other than "not measured" needs a recorded number and a
 * GPU renderer; the 300-vehicle rows decide the fps hypotheses.
 */
export function evaluateHypotheses(
  rows: readonly Row[],
  env: Pick<Environment, 'webglRenderer'>,
): HypothesisResult[] {
  const gpu = !isSoftwareRenderer(env.webglRenderer);
  const at300All = rows.filter((r) => r.measurement.vehiclesTarget === 300);
  // The Requirement 6 hypotheses are about the vehicles alone: pedestrians-off rows decide them.
  const at300 = at300All.filter((r) => (r.measurement.pedestrians ?? 'off') === 'off');
  const at300Pedestrians = at300All.filter((r) => r.measurement.pedestrians === 'on');
  const notGpu = 'measured on a software WebGL renderer only, which is not a GPU result';
  const guarded = (
    name: string,
    numbers: readonly (number | null)[],
    evidence: string,
    test: () => boolean,
  ): HypothesisResult => {
    if (numbers.length === 0 || numbers.some((n) => n === null)) {
      return { name, status: 'not measured', evidence: 'no number recorded' };
    }
    if (!gpu) return { name, status: 'not measured', evidence: `${evidence}; ${notGpu}` };
    return { name, status: meetsOrNot(test()), evidence };
  };
  const p50s = at300.map((r) => r.fpsP50);
  const p5s = at300.map((r) => r.fpsP5);
  const pedP50s = at300Pedestrians.map((r) => r.fpsP50);
  const pedP5s = at300Pedestrians.map((r) => r.fpsP5);
  const latencies = rows.map((r) => r.measurement.firstChunkLatencyMs);
  const decodes = rows.map((r) => r.decodeMsMax);
  const list = (values: readonly (number | null)[], digits: number): string =>
    values.map((v) => fixed(v, digits)).join(', ');
  return [
    guarded('fps p50 >= 30 at 300 vehicles', p50s, `fps p50 ${list(p50s, 1)}`, () =>
      p50s.every((v) => (v as number) >= 30),
    ),
    guarded('fps p5 >= 20 at 300 vehicles', p5s, `fps p5 ${list(p5s, 1)}`, () =>
      p5s.every((v) => (v as number) >= 20),
    ),
    guarded(
      'fps p50 >= 30 and p5 >= 20 at 300 vehicles with pedestrians on (A-33)',
      [...pedP50s, ...pedP5s],
      `fps p50 ${list(pedP50s, 1)}; fps p5 ${list(pedP5s, 1)}`,
      () => pedP50s.every((v) => (v as number) >= 30) && pedP5s.every((v) => (v as number) >= 20),
    ),
    guarded('first chunk <= 3 s', latencies, `first chunk ${list(latencies, 0)} ms`, () =>
      latencies.every((v) => (v as number) <= 3000),
    ),
    guarded('decode <= 200 ms per chunk (A-07)', decodes, `decode max ${list(decodes, 1)} ms`, () =>
      decodes.every((v) => (v as number) <= 200),
    ),
  ];
}

function pedestriansCell(m: Measurement): string {
  if ((m.pedestrians ?? 'off') === 'off') return 'off';
  return m.pedestrianCount === null || m.pedestrianCount === undefined
    ? 'on'
    : `on (${String(m.pedestrianCount)} figures)`;
}

/** Markdown for stdout, to paste into PERFORMANCE.md. */
export function formatReport(rows: readonly Row[], env: Environment): string {
  const software = isSoftwareRenderer(env.webglRenderer);
  const lines: string[] = [
    '## Benchmark run',
    '',
    `- Machine: ${env.machine}; CPU ${env.cpu}; RAM ${env.ramGiB.toFixed(0)} GiB; OS ${env.os}`,
    `- Browser: ${env.browser}`,
    `- WebGL renderer: ${env.webglRenderer === '' ? 'unknown' : env.webglRenderer} (${software ? 'SOFTWARE rendering: these numbers are NOT GPU numbers' : 'hardware'})`,
    `- Viewport ${env.viewport} at DPR ${String(env.devicePixelRatio)}`,
    `- Commit ${env.commit}; date ${env.date}`,
    `- Command: \`${env.command}\``,
    `- Fixture source: ${env.fixtureSource}`,
    '',
    '| Source | Vehicles (target / shown) | Terrain | Pedestrians | Models | fps p50 | fps p5 | Frames | JS heap peak | First chunk | Decode max |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const m = r.measurement;
    const shown =
      m.vehiclesShown === null
        ? 'not available'
        : `${String(m.vehiclesShown.min)}-${String(m.vehiclesShown.max)}`;
    lines.push(
      `| ${m.source} | ${m.vehiclesTarget === null ? 'n/a' : String(m.vehiclesTarget)} / ${shown} | ${m.terrain} | ${pedestriansCell(m)} | ${m.models ?? 'boxes'} | ` +
        `${fixed(r.fpsP50, 1)} | ${fixed(r.fpsP5, 1)} | ${String(r.frames)} | ${fixed(r.heapPeakMiB, 1, ' MiB')} | ` +
        `${fixed(m.firstChunkLatencyMs, 0, ' ms')} | ${fixed(r.decodeMsMax, 1, ' ms')} |`,
    );
  }
  lines.push('', '| Hypothesis | Status | Evidence |', '|---|---|---|');
  for (const h of evaluateHypotheses(rows, env)) {
    lines.push(`| ${h.name} | ${h.status} | ${h.evidence} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ---- Replay 2D (task 34.1, requirements 20.2, 20.5, 20.6) ----------------------------------------
export type Replay2dMode = 'icon' | 'circle';
/** One Replay 2D run: the frame record plus the per-frame update times of the Vehicle_Layer_2D. */
export interface Replay2dMeasurement extends Measurement {
  readonly mode: Replay2dMode;
  /** Per-frame time of Interpolator + `buildReplayFeatures` + `setData`, ms. */
  readonly updateMs: readonly number[];
}
export interface Replay2dRow extends Row {
  readonly mode: Replay2dMode;
  readonly updateMsP50: number | null;
  readonly updateMsP95: number | null;
}
export function summarizeReplay2d(m: Replay2dMeasurement): Replay2dRow {
  const sorted = [...m.updateMs].sort((a, b) => a - b);
  return {
    ...summarize(m),
    mode: m.mode,
    updateMsP50: percentile(sorted, 50),
    updateMsP95: percentile(sorted, 95),
  };
}
/**
 * The Replay 2D hypotheses (A-20): fps p50 >= 30 and p5 >= 20 at 1,000 vehicles in icon mode; fps
 * p50 >= 30 at 5,000 vehicles in circle mode. A verdict needs a number and a GPU renderer.
 */
export function evaluateReplay2dHypotheses(
  rows: readonly Replay2dRow[],
  env: Pick<Environment, 'webglRenderer'>,
): HypothesisResult[] {
  const gpu = !isSoftwareRenderer(env.webglRenderer);
  const pick = (vehicles: number, mode: Replay2dMode): Replay2dRow[] =>
    rows.filter((r) => r.measurement.vehiclesTarget === vehicles && r.mode === mode);
  const decide = (
    name: string,
    selected: readonly Replay2dRow[],
    values: readonly (number | null)[],
    test: () => boolean,
  ): HypothesisResult => {
    if (selected.length === 0 || values.some((v) => v === null)) {
      return { name, status: 'not measured', evidence: 'no number recorded' };
    }
    const evidence = values.map((v) => fixed(v, 1)).join(', ');
    if (!gpu) {
      return {
        name,
        status: 'not measured',
        evidence: `${evidence}; measured on a software WebGL renderer only, which is not a GPU result`,
      };
    }
    return { name, status: meetsOrNot(test()), evidence };
  };
  const icon = pick(1000, 'icon');
  const circle = pick(5000, 'circle');
  return [
    decide(
      'Replay 2D fps p50 >= 30 at 1,000 vehicles, icon mode',
      icon,
      icon.map((r) => r.fpsP50),
      () => icon.every((r) => (r.fpsP50 as number) >= 30),
    ),
    decide(
      'Replay 2D fps p5 >= 20 at 1,000 vehicles, icon mode',
      icon,
      icon.map((r) => r.fpsP5),
      () => icon.every((r) => (r.fpsP5 as number) >= 20),
    ),
    decide(
      'Replay 2D fps p50 >= 30 at 5,000 vehicles, circle mode',
      circle,
      circle.map((r) => r.fpsP50),
      () => circle.every((r) => (r.fpsP50 as number) >= 30),
    ),
  ];
}
/** Markdown for the "Replay 2D" section of PERFORMANCE.md. Measures, asserts nothing. */
export function formatReplay2dReport(rows: readonly Replay2dRow[], env: Environment): string {
  const software = isSoftwareRenderer(env.webglRenderer);
  const lines: string[] = [
    '## Replay 2D benchmark run',
    '',
    `- Machine: ${env.machine}; CPU ${env.cpu}; RAM ${env.ramGiB.toFixed(0)} GiB; OS ${env.os}`,
    `- Browser: ${env.browser}`,
    `- WebGL renderer: ${env.webglRenderer === '' ? 'unknown' : env.webglRenderer} (${software ? 'SOFTWARE rendering: these numbers are NOT GPU numbers' : 'hardware'})`,
    `- Commit ${env.commit}; date ${env.date}`,
    `- Command: \`${env.command}\``,
    `- Fixture source: ${env.fixtureSource}`,
    '',
    '| Vehicles | Mode | fps p50 | fps p5 | Update p50 | Update p95 | JS heap peak | First chunk |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const m = r.measurement;
    lines.push(
      `| ${m.vehiclesTarget === null ? 'n/a' : String(m.vehiclesTarget)} | ${r.mode} | ${fixed(r.fpsP50, 1)} | ` +
        `${fixed(r.fpsP5, 1)} | ${fixed(r.updateMsP50, 2, ' ms')} | ${fixed(r.updateMsP95, 2, ' ms')} | ` +
        `${fixed(r.heapPeakMiB, 1, ' MiB')} | ${fixed(m.firstChunkLatencyMs, 0, ' ms')} |`,
    );
  }
  lines.push('', '| Hypothesis | Status | Evidence |', '|---|---|---|');
  for (const h of evaluateReplay2dHypotheses(rows, env)) {
    lines.push(`| ${h.name} | ${h.status} | ${h.evidence} |`);
  }
  lines.push('');
  return lines.join('\n');
}
