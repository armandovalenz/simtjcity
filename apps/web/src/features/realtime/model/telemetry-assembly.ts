// Telemetry part assembly (ADR-013, DC-45). One simulation-time sample reaches the browser as
// `partCount` `run.telemetry` events, each with its own sequence. Pure: no I/O, no clock.
//
// Rules: a part joins the open assembly when its `simTimeSeconds` equals the assembly's, in any
// delivery order. A part with a later `simTimeSeconds` starts a new sample; if the previous one was
// still incomplete it is published as a partial sample (`part < partCount`) and counted. A part
// whose sequence is not above the last published sample's, or whose time is not newer than it, is
// stale. Vehicles are merged by part number, then `vehicleId` (a later part wins).
import type { TelemetrySample, TelemetryVehicle } from '@simtj/contracts';

export interface AssemblyPart {
  sequence: number;
  vehicles: readonly TelemetryVehicle[];
}

export interface TelemetryAssembly {
  simTimeSeconds: number;
  partCount: number;
  /** Keyed by 1-based part number. */
  parts: Readonly<Record<number, AssemblyPart>>;
}

export interface AssemblyInput {
  /** Highest sequence of the last published sample; `null` before the first. */
  publishedSequence: number | null;
  published: TelemetrySample | null;
  assembly: TelemetryAssembly | null;
  partialSamples: number;
}

export interface AssemblyOutput {
  accepted: boolean;
  publishedSequence: number | null;
  published: TelemetrySample | null;
  assembly: TelemetryAssembly | null;
  partialSamples: number;
  /** An incomplete sample was published because the next sample started. */
  partialFlushed: boolean;
}

function merge(a: TelemetryAssembly): { sample: TelemetrySample; maxSequence: number } {
  const numbers = Object.keys(a.parts)
    .map(Number)
    .sort((x, y) => x - y);
  const byId = new Map<string, TelemetryVehicle>();
  let maxSequence = -1;
  for (const n of numbers) {
    const part = a.parts[n];
    if (part === undefined) continue;
    maxSequence = Math.max(maxSequence, part.sequence);
    for (const v of part.vehicles) byId.set(v.vehicleId, v);
  }
  return {
    maxSequence,
    sample: {
      simTimeSeconds: a.simTimeSeconds,
      part: numbers.length,
      partCount: a.partCount,
      vehicles: [...byId.values()],
    },
  };
}

const reject = (i: AssemblyInput): AssemblyOutput => ({
  ...i,
  accepted: false,
  partialFlushed: false,
});

export function foldTelemetryPart(
  i: AssemblyInput,
  event: { sequence: number; sample: TelemetrySample },
): AssemblyOutput {
  const { sequence, sample } = event;
  if (i.publishedSequence !== null && sequence <= i.publishedSequence) return reject(i);
  let { assembly, published, publishedSequence, partialSamples } = i;
  let partialFlushed = false;

  if (assembly !== null && sample.simTimeSeconds === assembly.simTimeSeconds) {
    if (sample.partCount !== assembly.partCount || assembly.parts[sample.part] !== undefined) {
      return reject(i);
    }
    assembly = {
      ...assembly,
      parts: { ...assembly.parts, [sample.part]: { sequence, vehicles: sample.vehicles } },
    };
  } else {
    if (published !== null && sample.simTimeSeconds <= published.simTimeSeconds) return reject(i);
    if (assembly !== null && sample.simTimeSeconds < assembly.simTimeSeconds) return reject(i);
    if (assembly !== null) {
      const flushed = merge(assembly);
      published = flushed.sample;
      publishedSequence = flushed.maxSequence;
      partialSamples += 1;
      partialFlushed = true;
    }
    assembly = {
      simTimeSeconds: sample.simTimeSeconds,
      partCount: sample.partCount,
      parts: { [sample.part]: { sequence, vehicles: sample.vehicles } },
    };
  }

  if (Object.keys(assembly.parts).length >= assembly.partCount) {
    const done = merge(assembly);
    published = done.sample;
    publishedSequence = done.maxSequence;
    assembly = null;
  }
  return { accepted: true, publishedSequence, published, assembly, partialSamples, partialFlushed };
}
