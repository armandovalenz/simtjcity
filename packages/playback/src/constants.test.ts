import { describe, expect, it } from 'vitest';
import {
  CAMERA_PITCH_MAX_DEGREES,
  CAMERA_PITCH_MIN_DEGREES,
  ENTRY_PITCH_DEGREES,
  ENTRY_PITCH_MIN_DEGREES,
  FOLLOW_DEADZONE_METERS,
  FOLLOW_PITCH_DEGREES,
  FOLLOW_PITCH_MAX_DEGREES,
  FOLLOW_PITCH_MIN_DEGREES,
  FOLLOW_RATE_AT_16X,
  FOLLOW_RATE_AT_1X,
  FOLLOW_SNAP_DISTANCE_METERS,
  PEDESTRIAN_FADE_ZOOM_END,
  PEDESTRIAN_FADE_ZOOM_START,
  PLAYBACK_SPEEDS,
  PRESET_STREET_PITCH_DEGREES,
  TERRAIN_EXAGGERATION,
  TICKS_PER_SECOND,
} from './constants.js';

describe('constants', () => {
  it('keeps the terrain exaggeration at exactly 1.0 (14.9)', () => {
    expect(TERRAIN_EXAGGERATION).toBe(1.0);
  });
  it('lists exactly the selectable speeds (4.2)', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([0.25, 0.5, 1, 2, 4, 8, 16]);
  });
  it('uses integer microsecond ticks (PB-6)', () => {
    expect(TICKS_PER_SECOND).toBe(1_000_000);
  });

  it('keeps the camera pitch range around the entry and follow pitches (16.2, 17.7)', () => {
    for (const p of [
      ENTRY_PITCH_DEGREES,
      ENTRY_PITCH_MIN_DEGREES,
      FOLLOW_PITCH_MIN_DEGREES,
      FOLLOW_PITCH_DEGREES,
      FOLLOW_PITCH_MAX_DEGREES,
    ]) {
      expect(p).toBeGreaterThanOrEqual(CAMERA_PITCH_MIN_DEGREES);
      expect(p).toBeLessThanOrEqual(CAMERA_PITCH_MAX_DEGREES);
    }
    expect(FOLLOW_PITCH_MIN_DEGREES).toBe(45);
    expect(FOLLOW_PITCH_MAX_DEGREES).toBe(60);
    expect(FOLLOW_PITCH_DEGREES).toBeGreaterThanOrEqual(45);
    expect(FOLLOW_PITCH_DEGREES).toBeLessThanOrEqual(60);
    expect(PRESET_STREET_PITCH_DEGREES).toBeLessThanOrEqual(CAMERA_PITCH_MAX_DEGREES);
  });

  it('orders the follow, fade and deadzone values (17.4, 17.5, 18.26)', () => {
    expect(FOLLOW_RATE_AT_1X).toBeLessThan(FOLLOW_RATE_AT_16X);
    expect(PEDESTRIAN_FADE_ZOOM_START).toBeLessThan(PEDESTRIAN_FADE_ZOOM_END);
    expect(FOLLOW_DEADZONE_METERS).toBeLessThan(FOLLOW_SNAP_DISTANCE_METERS);
  });
});
