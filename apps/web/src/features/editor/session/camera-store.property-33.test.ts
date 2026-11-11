import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_WRITE_INTERVAL_MS,
  cameraStoreKey,
  cameraWriter,
  parseCameraEntry,
  serializeCameraEntry,
  type CameraView,
} from './camera-store';

// JSON has no negative zero, so the generator draws numbers where -0 is already 0.
const num = (min: number, max: number): fc.Arbitrary<number> =>
  fc.double({ min, max, noNaN: true }).map((n) => n + 0);

const view = fc.record({
  center: fc.tuple(num(-180, 180), num(-90, 90)),
  zoom: num(0, 24),
  bearing: num(-180, 180),
  pitch: num(0, 85),
}) as fc.Arbitrary<CameraView>;

// Feature: 2d-editor, Property 33: Camera persistence round-trips and is throttled
describe('Feature: 2d-editor', () => {
  it('Property 33: Camera persistence round-trips and is throttled (Validates: Requirements 1.6, 1.7)', () => {
    fc.assert(
      fc.property(
        view,
        fc.array(fc.tuple(view, fc.integer({ min: 0, max: 2_000 })), {
          minLength: 1,
          maxLength: 30,
        }),
        (first, moves) => {
          // Round trip: what is written is what is read back.
          expect(parseCameraEntry(serializeCameraEntry(first))).toEqual(first);

          // Throttle: writes are at least CAMERA_WRITE_INTERVAL_MS apart, and the last move is
          // written by the trailing flush.
          let clock = 0;
          const writer = cameraWriter(() => clock);
          const writes: number[] = [];
          let lastMove: CameraView | null = null;
          for (const [v, step] of moves) {
            clock += step;
            lastMove = v;
            if (writer.onMove(v) !== null) writes.push(clock);
          }
          for (let i = 1; i < writes.length; i += 1) {
            expect((writes[i] as number) - (writes[i - 1] as number)).toBeGreaterThanOrEqual(
              CAMERA_WRITE_INTERVAL_MS,
            );
          }
          const trailing = writer.flush();
          if (trailing !== null) expect(trailing).toEqual(lastMove);
        },
      ),
    );
  });

  it('parseCameraEntry ignores anything that is not a finite in-range view', () => {
    for (const raw of [
      null,
      '',
      '{',
      '[]',
      '{"center":[200,0],"zoom":1,"bearing":0,"pitch":0}',
      '{"center":[0,0],"zoom":30,"bearing":0,"pitch":0}',
      '{"center":[0,0],"zoom":1,"bearing":0,"pitch":0,"extra":1}',
      '{"center":[0,"x"],"zoom":1,"bearing":0,"pitch":0}',
    ]) {
      expect(parseCameraEntry(raw)).toBeNull();
    }
  });

  it('keys by project and area', () => {
    expect(cameraStoreKey('prj-a', 'area-b')).toBe('simtj.editor.camera.prj-a.area-b');
  });
});
