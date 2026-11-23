// The selection ring under a selected vehicle (Requirement 27.6). Pure sizing and pulse math; the
// vehicle layer owns the meshes. Visual only: it never moves the vehicle or the simulated transform.

/** Ring outer radius as a fraction of the vehicle length. Hypothesis: visual check. */
export const SELECTION_RING_RADIUS_PER_LENGTH = 0.75;
/** Smallest ring outer radius in metres, so a motorcycle's ring is still readable. */
export const SELECTION_RING_MIN_RADIUS_METERS = 1.4;
/** Inner radius as a fraction of the outer one: a thin ring. */
export const SELECTION_RING_INNER_RATIO = 0.9;
/** Ring opacity at the top of the pulse (27.6). Hypothesis: visual check. */
export const SELECTION_RING_OPACITY = 0.8;
/** The disc inside the ring while following; stronger than the ring alone (27.6). */
export const SELECTION_DISC_OPACITY = 0.22;
/** Lowest share of the ring opacity during a pulse. */
export const SELECTION_PULSE_MIN_SHARE = 0.65;
/** Largest extra ring scale during a pulse (3% of the radius). */
export const SELECTION_PULSE_SCALE = 0.03;
/** Pulse period in wall seconds: slow, well under 3 flashes per second. */
export const SELECTION_PULSE_PERIOD_SECONDS = 2.4;
/** The primary blue of the shell theme (`--primary`). */
export const SELECTION_RING_COLOR = 0x1a73e8;

/** Outer radius of the ring in metres for a vehicle of `lengthMeters`. */
export function ringRadiusMeters(lengthMeters: number): number {
  const base = Number.isFinite(lengthMeters) && lengthMeters > 0 ? lengthMeters : 0;
  return Math.max(SELECTION_RING_MIN_RADIUS_METERS, base * SELECTION_RING_RADIUS_PER_LENGTH);
}

/** 0 to 1 pulse phase; a constant 1 under Reduced_Motion, so nothing animates (27.6). */
export function pulseFactor(wallSeconds: number, reduced: boolean): number {
  if (reduced || !Number.isFinite(wallSeconds)) return 1;
  return 0.5 + 0.5 * Math.cos((2 * Math.PI * wallSeconds) / SELECTION_PULSE_PERIOD_SECONDS);
}

export interface RingAppearance {
  /** Multiplier of the outer radius. */
  scale: number;
  ringOpacity: number;
  /** 0 when only selected; above 0 when following. */
  discOpacity: number;
}

/** How the ring looks at `wallSeconds`: selected (ring only) or following (ring and inner disc). */
export function ringAppearance(
  following: boolean,
  wallSeconds: number,
  reduced: boolean,
): RingAppearance {
  const p = pulseFactor(wallSeconds, reduced);
  return {
    scale: 1 + SELECTION_PULSE_SCALE * (reduced ? 0 : p),
    ringOpacity:
      SELECTION_RING_OPACITY *
      (reduced ? 1 : SELECTION_PULSE_MIN_SHARE + (1 - SELECTION_PULSE_MIN_SHARE) * p),
    discOpacity: following ? SELECTION_DISC_OPACITY : 0,
  };
}
