// Shared fast-check generators for the setup progress tests. Test-only.
import fc from 'fast-check';
import type { AreaStatus, BuildInput, SetupInputs } from './derive-setup-progress';
const areaStatus: fc.Arbitrary<AreaStatus> = fc.constantFrom(
  'NONE',
  'PENDING',
  'PREPARING',
  'VALIDATING',
  'READY',
  'FAILED',
);
const revision = fc.constantFrom('zones-a', 'zones-b', null);
const fingerprint = fc.constantFrom('fp-1', 'fp-2');
const build: fc.Arbitrary<BuildInput> = fc.oneof(
  fc.constant<BuildInput>({ kind: 'none' }),
  fc.constant<BuildInput>({ kind: 'inFlight' }),
  fc.constant<BuildInput>({ kind: 'failed' }),
  fc.record({
    kind: fc.constant('succeeded' as const),
    zoneSetRevisionId: fc.constantFrom('zones-a', 'zones-b'),
    draftFingerprint: fingerprint,
  }),
);
const surrounding = fc.array(
  fc.record({
    zoneId: fc.uuid(),
    name: fc.string({ minLength: 1, maxLength: 12 }),
    usesAsOrigin: fc.boolean(),
    usesAsDestination: fc.boolean(),
    entranceCount: fc.nat({ max: 5 }),
    exitCount: fc.nat({ max: 5 }),
  }),
  { maxLength: 6 },
);
export const setupInputs: fc.Arbitrary<SetupInputs> = fc.record({
  areaStatus,
  zoneSetReady: fc.boolean(),
  zoneSetRevisionId: revision,
  internalZoneCount: fc.nat({ max: 4 }),
  totalZoneCount: fc.nat({ max: 10 }),
  surrounding,
  positiveCellCount: fc.nat({ max: 20 }),
  draftCellCount: fc.nat({ max: 40 }),
  draftHasErrors: fc.boolean(),
  totalTrips: fc.nat({ max: 50_000 }),
  draftFingerprint: fingerprint,
  build,
  scenarioExists: fc.boolean(),
});
