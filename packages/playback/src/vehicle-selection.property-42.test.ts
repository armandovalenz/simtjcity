import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_CAMERA_MODE,
  reduceCameraMode,
  type CameraModeEvent,
  type CameraModeState,
} from './camera-mode.js';
import {
  NO_SELECTION,
  reduceSelection,
  selectionCardState,
  shouldOfferResume,
  syncSelection,
  type SelectionEvent,
  type SelectionState,
} from './vehicle-selection.js';

const IDS = ['veh-1', 'veh-2', 'veh-3'] as const;
const id = fc.constantFrom(...IDS);

type Step = { kind: 'mode'; event: CameraModeEvent } | { kind: 'selection'; event: SelectionEvent };

const modeEvent: fc.Arbitrary<CameraModeEvent> = fc.oneof(
  id.map((vehicleId): CameraModeEvent => ({ type: 'followStart', vehicleId })),
  fc.constantFrom<CameraModeEvent>(
    { type: 'followStop' },
    { type: 'targetLost' },
    { type: 'userDrag' },
    { type: 'userPan' },
    { type: 'userMoved' },
    { type: 'reset' },
    { type: 'resumeFollow' },
    { type: 'seekRemovedTarget' },
  ),
  fc.constant<CameraModeEvent>({ type: 'focusActivated', targetId: 'edge-1' }),
);
const selectionEvent: fc.Arbitrary<SelectionEvent> = fc.oneof(
  id.map((vehicleId): SelectionEvent => ({ type: 'select', vehicleId })),
  fc.constant<SelectionEvent>({ type: 'clear' }),
  fc.boolean().map((present): SelectionEvent => ({ type: 'presence', present, following: false })),
  fc.constant<SelectionEvent>({ type: 'returnAcknowledged' }),
);
const step: fc.Arbitrary<Step> = fc.oneof(
  modeEvent.map((event): Step => ({ kind: 'mode', event })),
  selectionEvent.map((event): Step => ({ kind: 'selection', event })),
);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 42: Following implies selected, and selected never implies following
  it('Property 42: Following implies selected, and selected never implies following (Validates: Requirements 27.5, 27.13)', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let mode: CameraModeState = INITIAL_CAMERA_MODE;
        let sel: SelectionState = NO_SELECTION;
        for (const s of steps) {
          const prevSel = sel;
          const prevMode = mode;
          if (s.kind === 'mode') {
            mode = reduceCameraMode(mode, s.event);
            sel = syncSelection(sel, mode);
            // A camera event never clears or changes a selection, except to add the follow target.
            if (prevSel.vehicleId !== null && mode.mode !== 'follow') {
              expect(sel.vehicleId).toBe(prevSel.vehicleId);
            }
          } else {
            sel = syncSelection(reduceSelection(sel, s.event), mode);
            // A selection event never starts or stops a follow.
            expect(mode).toBe(prevMode);
          }
          // Following implies selected.
          if (mode.mode === 'follow') expect(sel.vehicleId).toBe(mode.vehicleId);
          // The card state is consistent with both.
          const card = selectionCardState(sel, mode);
          if (sel.vehicleId === null) expect(card).toBe('none');
          else if (!sel.present) expect(card).toBe('absent');
          else
            expect(card).toBe(
              mode.mode === 'follow' && mode.vehicleId === sel.vehicleId ? 'following' : 'selected',
            );
          // A resume offer only exists for a selected, present vehicle.
          if (shouldOfferResume(sel)) {
            expect(sel.vehicleId).not.toBeNull();
            expect(sel.present).toBe(true);
          }
        }
      }),
    );
  });

  it('keeps the selection when a followed vehicle leaves and offers to resume once it is back', () => {
    let sel = reduceSelection(NO_SELECTION, { type: 'select', vehicleId: 'veh-1' });
    sel = reduceSelection(sel, { type: 'presence', present: false, following: true });
    expect(sel).toEqual({ vehicleId: 'veh-1', present: false, lostWhileFollowing: true });
    expect(shouldOfferResume(sel)).toBe(false);
    sel = reduceSelection(sel, { type: 'presence', present: true, following: false });
    expect(shouldOfferResume(sel)).toBe(true);
    sel = reduceSelection(sel, { type: 'returnAcknowledged' });
    expect(shouldOfferResume(sel)).toBe(false);
    expect(sel.vehicleId).toBe('veh-1');
  });

  it('does not offer a resume for a vehicle that was only selected when it left', () => {
    let sel = reduceSelection(NO_SELECTION, { type: 'select', vehicleId: 'veh-1' });
    sel = reduceSelection(sel, { type: 'presence', present: false, following: false });
    sel = reduceSelection(sel, { type: 'presence', present: true, following: false });
    expect(shouldOfferResume(sel)).toBe(false);
  });
});
