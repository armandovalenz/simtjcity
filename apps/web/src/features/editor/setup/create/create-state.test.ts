import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fixStepFor, isZoneValidationCode } from '../build-fix/error-step';
import { validateVolume } from '../trips/validate-volume';
import { createControlState } from './create-state';
describe('createControlState (R8.2)', () => {
  const base = {
    name: 'Base',
    readyDemandRevisionIds: ['d1', 'd2'],
    selectedDemandRevisionId: 'd1',
    inFlight: false,
  };
  it('checks reasons in the order noDemand, inFlight, nameRequired, demandRequired, enabled', () => {
    expect(
      createControlState({ ...base, readyDemandRevisionIds: [], name: '', inFlight: true }),
    ).toBe('noDemand');
    expect(createControlState({ ...base, name: '', inFlight: true })).toBe('inFlight');
    expect(createControlState({ ...base, name: '   ', selectedDemandRevisionId: null })).toBe(
      'nameRequired',
    );
    expect(createControlState({ ...base, selectedDemandRevisionId: null })).toBe('demandRequired');
    expect(createControlState({ ...base, selectedDemandRevisionId: 'not-listed' })).toBe(
      'demandRequired',
    );
    expect(createControlState(base)).toBe('enabled');
  });
  it('is enabled exactly when the trimmed name is set, a listed revision is chosen and nothing is in flight', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 8 }),
        fc.array(fc.constantFrom<string[]>('d1', 'd2', 'd3'), { maxLength: 3 }),
        fc.option(fc.constantFrom<string[]>('d1', 'd2', 'd3', 'd4'), { nil: null }),
        fc.boolean(),
        (name, ready, selected, inFlight) => {
          const state = createControlState({
            name,
            readyDemandRevisionIds: ready,
            selectedDemandRevisionId: selected,
            inFlight,
          });
          const expected =
            name.trim() !== '' && selected !== null && ready.includes(selected) && !inFlight;
          expect(state === 'enabled').toBe(expected);
        },
      ),
    );
  });
});
describe('fixStepFor (R7.5)', () => {
  it('maps the codes of the design table to the step that fixes them', () => {
    expect(fixStepFor('ZONE_HAS_NO_SOURCE')).toBe('entrances');
    expect(fixStepFor('TRAFFIC_INPUT_NOT_GATEWAY')).toBe('entrances');
    expect(fixStepFor('OD_BUS_NOT_ALLOWED')).toBe('trips');
    expect(fixStepFor('DEMAND_TRIP_CAP_EXCEEDED')).toBe('trips');
    expect(fixStepFor('DEMAND_UNROUTABLE_THRESHOLD')).toBe('entrances');
    expect(fixStepFor('ZONE_SET_NOT_READY')).toBe('places');
    expect(fixStepFor('NETWORK_NOT_READY')).toBe('area');
    expect(fixStepFor('SOMETHING_ELSE')).toBeNull();
    expect(isZoneValidationCode('ZONE_SELF_INTERSECTING')).toBe(true);
    expect(isZoneValidationCode('ZONE_HAS_NO_SINK')).toBe(false);
  });
});
describe('validateVolume (R6.9)', () => {
  it('accepts whole numbers from 0 to the cap and treats empty as zero', () => {
    expect(validateVolume('', 10_000)).toEqual({ ok: true, value: 0 });
    expect(validateVolume(' 120 ', 10_000)).toEqual({ ok: true, value: 120 });
    expect(validateVolume('10000', 10_000)).toEqual({ ok: true, value: 10_000 });
  });
  it('names the problem for the field', () => {
    expect(validateVolume('1.5', 10_000)).toEqual({ ok: false, error: 'notInteger' });
    expect(validateVolume('abc', 10_000)).toEqual({ ok: false, error: 'notInteger' });
    expect(validateVolume('-1', 10_000)).toEqual({ ok: false, error: 'negative' });
    expect(validateVolume('10001', 10_000)).toEqual({ ok: false, error: 'tooLarge' });
  });
});
