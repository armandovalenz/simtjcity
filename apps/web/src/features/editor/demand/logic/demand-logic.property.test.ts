// Feature: 2d-editor, Properties 44 to 54 over the pure demand modules (task 18).
import {
  VEHICLE_CLASSES,
  parseContract,
  type CreateDemandBuildRequest,
  type DemandOdInputs,
  type OdCell,
  type TrafficInput,
  type VehicleClass,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ZONE_SET, arbCells, arbTimeProfile, arbValidRequest } from '../testing/demand-arbitraries';
import { classTotals } from './class-totals';
import {
  DEFAULT_TIME_PROFILE,
  initialDemandDraft,
  toCreateDemandBuildRequest,
  type DemandDraft,
} from './demand-draft';
import {
  MAX_DESIRE_LINE_WIDTH_PX,
  MIN_DESIRE_LINE_WIDTH_PX,
  desireLineWidth,
  deriveDesireLines,
  desireTableRows,
  nextSort,
  sortDesireRows,
  type DesireColumn,
  type DesireTableRow,
} from './desire-lines';
import { cellTripTotal, sliceLabels } from './time-profile';
import { setTrafficInputFlags, trafficInputState } from './traffic-inputs';
import { validateDemandDraft } from './validate-demand-draft';

const errors = (draft: CreateDemandBuildRequest): ReturnType<typeof validateDemandDraft> =>
  validateDemandDraft(draft, ZONE_SET);

describe('Feature: 2d-editor', () => {
  it('Property 44: the Demand_Draft starts from the matching revision or the defaults (Validates: Requirements 21.2)', () => {
    fc.assert(
      fc.property(
        arbValidRequest,
        fc.boolean(),
        fc.integer({ min: 0, max: 1000 }),
        (request, sameZoneSet, seed) => {
          const odInputs: DemandOdInputs = {
            schemaVersion: '1.0.0',
            trafficInputs: request.trafficInputs,
            odMatrix: request.odMatrix,
            timeProfile: request.timeProfile ?? DEFAULT_TIME_PROFILE,
          };
          const draft = initialDemandDraft({
            zoneSetRevisionId: 'zones-0001',
            odInputs,
            odInputsZoneSet: sameZoneSet ? 'zones-0001' : 'zones-0002',
            seed,
          });
          if (sameZoneSet) {
            expect(draft.trafficInputs).toEqual(request.trafficInputs);
            expect(draft.rows.map((r) => r.cell)).toEqual(request.odMatrix);
            expect(draft.timeProfile).toEqual(odInputs.timeProfile);
          } else {
            expect(draft.trafficInputs).toEqual([]);
            expect(draft.rows).toEqual([]);
            expect(draft.timeProfile).toEqual(DEFAULT_TIME_PROFILE);
          }
          expect(draft.seed).toBe(seed);
          expect(draft.zoneSetRevisionId).toBe('zones-0001');
          // No stored inputs at all behaves like a mismatch.
          const empty = initialDemandDraft({
            zoneSetRevisionId: 'zones-0001',
            odInputs: null,
            odInputsZoneSet: null,
            seed: 0,
          });
          expect(empty.rows).toEqual([]);
          expect(empty.timeProfile).toEqual(DEFAULT_TIME_PROFILE);
        },
      ),
    );
  });

  it('Property 45: Traffic_Input checkboxes set exactly one state per edge (Validates: Requirements 21.4)', () => {
    const arbInputs = fc.uniqueArray(
      fc.record({
        edgeId: fc.constantFrom('gw-1', 'gw-2', 'gw-3', 'gw-4'),
        zoneId: fc.constant('zone-otay'),
        direction: fc.constantFrom('SOURCE', 'SINK', 'BOTH'),
      }),
      { selector: (i) => i.edgeId, maxLength: 4 },
    ) as fc.Arbitrary<TrafficInput[]>;
    fc.assert(
      fc.property(
        arbInputs,
        fc.constantFrom('gw-1', 'gw-2', 'gw-3', 'gw-4'),
        fc.boolean(),
        fc.boolean(),
        (inputs, edgeId, source, sink) => {
          const next = setTrafficInputFlags(inputs, edgeId, 'zone-otay', { source, sink });
          const state = trafficInputState(next, edgeId);
          expect(state).toBe(source && sink ? 'BOTH' : source ? 'SOURCE' : sink ? 'SINK' : 'NONE');
          // At most one entry per edge, and none when both are cleared.
          expect(next.filter((i) => i.edgeId === edgeId)).toHaveLength(source || sink ? 1 : 0);
          // Every other edge keeps its entry.
          for (const other of inputs.filter((i) => i.edgeId !== edgeId)) {
            expect(next).toContainEqual(other);
          }
          expect(new Set(next.map((i) => i.edgeId)).size).toBe(next.length);
        },
      ),
    );
  });

  it('Property 46: one injected demand defect yields the builder code and path (Validates: Requirements 21.8, 22.10, 22.11, 22.12, 22.13, 22.14, 22.15, 22.16, 22.31, 22.37)', () => {
    const withCell = (r: CreateDemandBuildRequest, cell: OdCell): CreateDemandBuildRequest => ({
      ...r,
      odMatrix: [
        ...r.odMatrix.filter((c) => c.originZoneId !== 'zone-otay' || c.vehiclesPerHour === 0),
        cell,
      ],
    });
    const defects: Record<
      string,
      (r: CreateDemandBuildRequest) => [CreateDemandBuildRequest, string, string]
    > = {
      window: (r) => [
        {
          ...r,
          timeProfile: {
            ...DEFAULT_TIME_PROFILE,
            timeWindow: { startSeconds: 25_200, endSeconds: 27_000 },
            sliceSeconds: 900,
            sliceShares: [0.5, 0.5],
          },
        },
        'VALIDATION_ERROR',
        '/timeProfile/timeWindow',
      ],
      sliceDivide: (r) => [
        {
          ...r,
          timeProfile: {
            timeWindow: { startSeconds: 25_200, endSeconds: 28_800 },
            sliceSeconds: 420,
            sliceShares: [1],
          },
        },
        'VALIDATION_ERROR',
        '/timeProfile',
      ],
      wholeMinutes: (r) => [
        {
          ...r,
          timeProfile: {
            timeWindow: { startSeconds: 25_230, endSeconds: 28_830 },
            sliceSeconds: 900,
            sliceShares: [0.25, 0.25, 0.25, 0.25],
          },
        },
        'VALIDATION_ERROR',
        '/timeProfile',
      ],
      sharesLength: (r) => [
        { ...r, timeProfile: { ...DEFAULT_TIME_PROFILE, sliceShares: [0.5, 0.5] } },
        'VALIDATION_ERROR',
        '/timeProfile/sliceShares',
      ],
      sharesSum: (r) => [
        { ...r, timeProfile: { ...DEFAULT_TIME_PROFILE, sliceShares: [0.3, 0.3, 0.3, 0.3] } },
        'VALIDATION_ERROR',
        '/timeProfile/sliceShares',
      ],
      unknownZone: (r) => {
        const cell: OdCell = {
          originZoneId: 'zone-nowhere',
          destinationZoneId: 'zone-centro',
          vehicleClass: 'passenger',
          vehiclesPerHour: 5,
        };
        const next = { ...r, odMatrix: [cell, ...r.odMatrix] };
        return [next, 'OD_UNKNOWN_ZONE', '/odMatrix/0/originZoneId'];
      },
      selfPair: (r) => {
        const cell: OdCell = {
          originZoneId: 'zone-otay',
          destinationZoneId: 'zone-otay',
          vehicleClass: 'passenger',
          vehiclesPerHour: 5,
        };
        const next = {
          ...r,
          odMatrix: [
            cell,
            ...r.odMatrix.filter(
              (c) =>
                !(
                  c.originZoneId === 'zone-otay' &&
                  c.destinationZoneId === 'zone-otay' &&
                  c.vehicleClass === 'passenger'
                ),
            ),
          ],
        };
        return [next, 'OD_SURROUNDING_SELF_PAIR', '/odMatrix/0'];
      },
      bus: (r) => {
        const cell = {
          originZoneId: 'zone-centro',
          destinationZoneId: 'zone-centro',
          vehicleClass: 'bus',
          vehiclesPerHour: 5,
        } as unknown as OdCell;
        return [
          { ...r, odMatrix: [cell, ...r.odMatrix] },
          'OD_BUS_NOT_ALLOWED',
          '/odMatrix/0/vehicleClass',
        ];
      },
      duplicate: (r) => {
        const cell: OdCell = {
          originZoneId: 'zone-centro',
          destinationZoneId: 'zone-centro',
          vehicleClass: 'taxi',
          vehiclesPerHour: 5,
        };
        const rest = r.odMatrix.filter(
          (c) =>
            !(
              c.originZoneId === 'zone-centro' &&
              c.destinationZoneId === 'zone-centro' &&
              c.vehicleClass === 'taxi'
            ),
        );
        return [
          { ...r, odMatrix: [cell, ...rest, { ...cell }] },
          'VALIDATION_ERROR',
          `/odMatrix/${String(rest.length + 1)}`,
        ];
      },
      notGateway: (r) => [
        {
          ...r,
          trafficInputs: [
            { edgeId: 'e-999', zoneId: 'zone-otay', direction: 'SOURCE' },
            ...r.trafficInputs,
          ],
        },
        'TRAFFIC_INPUT_NOT_GATEWAY',
        '/trafficInputs/0/edgeId',
      ],
      noSource: (r) => {
        const next = withCell(
          { ...r, trafficInputs: r.trafficInputs.filter((i) => i.direction !== 'SOURCE') },
          {
            originZoneId: 'zone-otay',
            destinationZoneId: 'zone-centro',
            vehicleClass: 'passenger',
            vehiclesPerHour: 7,
          },
        );
        return [
          next,
          'ZONE_HAS_NO_SOURCE',
          `/odMatrix/${String(next.odMatrix.length - 1)}/originZoneId`,
        ];
      },
      noSink: (r) => {
        const base = { ...r, trafficInputs: r.trafficInputs.filter((i) => i.direction !== 'SINK') };
        const cells = base.odMatrix.filter(
          (c) =>
            c.destinationZoneId !== 'zone-otay' ||
            (c.vehiclesPerHour === 0 &&
              !(c.originZoneId === 'zone-centro' && c.vehicleClass === 'passenger')),
        );
        const next = {
          ...base,
          odMatrix: [
            ...cells,
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger' as VehicleClass,
              vehiclesPerHour: 7,
            },
          ],
        };
        return [
          next,
          'ZONE_HAS_NO_SINK',
          `/odMatrix/${String(next.odMatrix.length - 1)}/destinationZoneId`,
        ];
      },
    };
    fc.assert(
      fc.property(arbValidRequest, fc.constantFrom(...Object.keys(defects)), (base, kind) => {
        // Drop cells the injections might collide with, so the defect is the only one.
        const clean: CreateDemandBuildRequest = {
          ...base,
          odMatrix: base.odMatrix.filter(
            (c) => !(c.vehicleClass === 'passenger' && c.originZoneId === 'zone-otay'),
          ),
        };
        expect(errors(clean)).toEqual([]);
        const [draft, code, path] = (
          defects[kind] as (
            r: CreateDemandBuildRequest,
          ) => [CreateDemandBuildRequest, string, string]
        )(clean);
        const issues = validateDemandDraft(draft, ZONE_SET);
        expect(issues.length, kind).toBeGreaterThan(0);
        expect(
          issues[0]?.code,
          `${kind}: ${JSON.stringify(issues.map((i) => [i.code, i.path]))}`,
        ).toBe(code);
        expect(
          issues.some((i) => i.code === code && i.path === path),
          `${kind} at ${path}: ${JSON.stringify(issues.map((i) => [i.code, i.path]))}`,
        ).toBe(true);
        for (const issue of issues) expect(issue.severity).toBe('ERROR');
      }),
    );
  });

  it('Property 47: valid demand drafts have no errors in any order (Validates: Requirements 22.32)', () => {
    fc.assert(
      fc.property(
        arbValidRequest.chain((r) =>
          fc.record({
            request: fc.constant(r),
            cells: fc.shuffledSubarray(r.odMatrix, {
              minLength: r.odMatrix.length,
              maxLength: r.odMatrix.length,
            }),
            inputs: fc.shuffledSubarray(r.trafficInputs, {
              minLength: r.trafficInputs.length,
              maxLength: r.trafficInputs.length,
            }),
          }),
        ),
        ({ request, cells, inputs }) => {
          expect(errors(request)).toEqual([]);
          expect(errors({ ...request, odMatrix: cells, trafficInputs: inputs })).toEqual([]);
          // The same request is accepted by the contract schema.
          expect(parseContract('CreateDemandBuildRequest', request).ok).toBe(true);
        },
      ),
    );
  });

  it('Property 48: per-class trip totals add up (Validates: Requirements 22.18, 22.33)', () => {
    fc.assert(
      fc.property(arbCells, arbTimeProfile, (cells, profile) => {
        const totals = classTotals(cells, profile);
        const hours = (profile.timeWindow.endSeconds - profile.timeWindow.startSeconds) / 3600;
        // One entry per class that has a cell, in enum order, each the sum of its cells.
        const present = VEHICLE_CLASSES.filter((c) => cells.some((x) => x.vehicleClass === c));
        expect(totals.map((t) => t.vehicleClass)).toEqual(present);
        let all = 0;
        for (const total of totals) {
          const mine = cells.filter((c) => c.vehicleClass === total.vehicleClass);
          const vph = mine.reduce((s, c) => s + c.vehiclesPerHour, 0);
          expect(total.vehiclesPerHour).toBe(vph);
          expect(total.trips).toBe(
            mine.reduce((s, c) => s + (cellTripTotal(c.vehiclesPerHour, profile) as number), 0),
          );
          expect(total.trips).toBe(vph * hours);
          all += total.vehiclesPerHour;
        }
        expect(all).toBe(cells.reduce((s, c) => s + c.vehiclesPerHour, 0));
        // A window that is not a whole number of hours has no trip count.
        const odd = {
          ...profile,
          timeWindow: { ...profile.timeWindow, endSeconds: profile.timeWindow.endSeconds + 60 },
        };
        for (const total of classTotals(cells, odd)) expect(total.trips).toBeNull();
        expect(sliceLabels(profile).length).toBe(profile.sliceShares.length);
      }),
    );
  });

  it('Property 49: the build request holds exactly the five input fields (Validates: Requirements 22.21)', () => {
    fc.assert(
      fc.property(arbValidRequest, (request) => {
        const draft: DemandDraft = {
          zoneSetRevisionId: request.zoneSetRevisionId,
          trafficInputs: request.trafficInputs,
          rows: request.odMatrix.map((cell, i) => ({ rowKey: `ui-only-${String(i)}`, cell })),
          timeProfile: request.timeProfile ?? DEFAULT_TIME_PROFILE,
          seed: request.seed,
        };
        const body = toCreateDemandBuildRequest(draft);
        expect(Object.keys(body).sort()).toEqual([
          'odMatrix',
          'seed',
          'timeProfile',
          'trafficInputs',
          'zoneSetRevisionId',
        ]);
        expect(body.odMatrix).toEqual(request.odMatrix);
        expect(JSON.stringify(body)).not.toContain('rowKey');
        expect(JSON.stringify(body)).not.toContain('ui-only');
        expect(parseContract('CreateDemandBuildRequest', body).ok).toBe(true);
      }),
    );
  });
});

// --- Desire lines ------------------------------------------------------------------------------
const arbClasses = fc.subarray([...VEHICLE_CLASSES]).map((c) => new Set<VehicleClass>(c));

describe('Feature: 2d-editor', () => {
  it('Property 50: desire line width is monotone in volume (Validates: Requirements 23.12)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (a, b, max) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          const high = Math.max(max, hi);
          const wLo = desireLineWidth(lo, high) as number;
          const wHi = desireLineWidth(hi, high) as number;
          expect(wLo).toBeLessThanOrEqual(wHi);
        },
      ),
    );
  });

  it('Property 51: zero volume draws nothing, and the largest volume draws the widest line (Validates: Requirements 23.13)', () => {
    fc.assert(
      fc.property(arbCells, arbClasses, (cells, classes) => {
        expect(desireLineWidth(0, 10)).toBeNull();
        expect(desireLineWidth(-3, 10)).toBeNull();
        const { lines } = deriveDesireLines(cells, ZONE_SET, classes);
        for (const line of lines) expect(line.volume).toBeGreaterThan(0);
        if (lines.length === 0) return;
        const max = Math.max(...lines.map((l) => l.volume));
        const widths = lines.map((l) => desireLineWidth(l.volume, max) as number);
        expect(Math.max(...widths)).toBe(MAX_DESIRE_LINE_WIDTH_PX);
        for (const line of lines) {
          if (line.volume === max)
            expect(desireLineWidth(line.volume, max)).toBe(MAX_DESIRE_LINE_WIDTH_PX);
        }
      }),
    );
  });

  it('Property 52: desire line widths stay inside their bounds (Validates: Requirements 23.14)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (volume, maxVolume) => {
          const width = desireLineWidth(Math.min(volume, maxVolume), maxVolume) as number;
          expect(width).toBeGreaterThanOrEqual(MIN_DESIRE_LINE_WIDTH_PX);
          expect(width).toBeLessThanOrEqual(MAX_DESIRE_LINE_WIDTH_PX);
        },
      ),
    );
  });

  it('Property 53: desire lines conserve volume and match the table (Validates: Requirements 23.1, 23.2, 23.4, 23.7, 23.9, 23.15)', () => {
    fc.assert(
      fc.property(arbCells, arbClasses, (cells, classes) => {
        const derived = deriveDesireLines(cells, ZONE_SET, classes);
        const selected = cells.filter((c) => classes.has(c.vehicleClass));
        const drawn = derived.lines.reduce((s, l) => s + l.volume, 0);
        const same = derived.sameZone.reduce((s, z) => s + z.volume, 0);
        expect(drawn + same).toBe(selected.reduce((s, c) => s + c.vehiclesPerHour, 0));
        // One line per ordered pair, summed over classes, never between a zone and itself.
        const keys = derived.lines.map((l) => `${l.originZoneId}|${l.destinationZoneId}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const line of derived.lines) {
          expect(line.originZoneId).not.toBe(line.destinationZoneId);
          const sum = selected
            .filter(
              (c) =>
                c.originZoneId === line.originZoneId &&
                c.destinationZoneId === line.destinationZoneId,
            )
            .reduce((s, c) => s + c.vehiclesPerHour, 0);
          expect(line.volume).toBe(sum);
          expect(line.through).toBe(false); // the fixture has one surrounding zone only
          expect(() => decodeURIComponent(line.lineId)).not.toThrow();
        }
        // The table lists the same rows and the same-zone group.
        const table = desireTableRows(derived, ZONE_SET);
        expect(table.drawn.map((r) => r.lineId)).toEqual(derived.lines.map((l) => l.lineId));
        expect(table.drawn.reduce((s, r) => s + r.volume, 0)).toBe(drawn);
        expect(table.sameZone.reduce((s, r) => s + r.volume, 0)).toBe(same);
      }),
    );
  });

  it('Property 54: table sorting is a sorted permutation that toggles (Validates: Requirements 23.8)', () => {
    const arbRows = fc.uniqueArray(
      fc.record({
        lineId: fc.stringMatching(/^[a-z]{1,4}$/),
        originName: fc.constantFrom('Otay', 'Centro', 'Playas'),
        destinationName: fc.constantFrom('Otay', 'Centro', 'Playas'),
        volume: fc.integer({ min: 1, max: 20 }),
        through: fc.boolean(),
      }),
      { selector: (r) => r.lineId, maxLength: 12 },
    ) as fc.Arbitrary<DesireTableRow[]>;
    const value = (r: DesireTableRow, c: DesireColumn): string | number | boolean =>
      c === 'origin'
        ? r.originName
        : c === 'destination'
          ? r.destinationName
          : c === 'volume'
            ? r.volume
            : r.through;
    fc.assert(
      fc.property(
        arbRows,
        fc.constantFrom<DesireColumn>('origin', 'destination', 'volume', 'through'),
        (rows, column) => {
          const asc = sortDesireRows(rows, column, 'ascending');
          const desc = sortDesireRows(rows, column, 'descending');
          for (const sorted of [asc, desc]) {
            expect([...sorted].map((r) => r.lineId).sort()).toEqual(
              rows.map((r) => r.lineId).sort(),
            );
          }
          for (let i = 1; i < asc.length; i += 1) {
            const [a, b] = [asc[i - 1] as DesireTableRow, asc[i] as DesireTableRow];
            const [va, vb] = [value(a, column), value(b, column)];
            const cmp =
              typeof va === 'string'
                ? va.localeCompare(vb as string, 'en')
                : Number(va) - Number(vb);
            expect(cmp).toBeLessThanOrEqual(0);
            if (cmp === 0) expect(a.lineId <= b.lineId).toBe(true);
            const [da, db] = [desc[i - 1] as DesireTableRow, desc[i] as DesireTableRow];
            const [wa, wb] = [value(da, column), value(db, column)];
            const dcmp =
              typeof wa === 'string'
                ? wa.localeCompare(wb as string, 'en')
                : Number(wa) - Number(wb);
            expect(dcmp).toBeGreaterThanOrEqual(0);
            if (dcmp === 0) expect(da.lineId <= db.lineId).toBe(true);
          }
          // Activating the same header toggles; another header starts ascending.
          expect(nextSort({ column, dir: 'ascending' }, column)).toEqual({
            column,
            dir: 'descending',
          });
          expect(nextSort({ column, dir: 'descending' }, column)).toEqual({
            column,
            dir: 'ascending',
          });
          expect(
            nextSort({ column, dir: 'descending' }, column === 'volume' ? 'origin' : 'volume').dir,
          ).toBe('ascending');
        },
      ),
    );
  });
});
