import { describe, expect, it } from 'vitest';
import { boxAreaKm2 } from './box-draft';
import {
  EMPTY_BOX_STATE,
  reduceBox,
  type BoxEvent,
  type BoxState,
  type LngLat,
} from './box-interaction';
import { testBounds } from './testing';
const bounds = testBounds(4);
const f = bounds.fixture;
const run = (events: readonly BoxEvent[], state: BoxState = EMPTY_BOX_STATE): BoxState =>
  events.reduce((s, e) => reduceBox(s, e, bounds), state);
const at = (fx: number, fy: number): LngLat => [
  f.west + (f.east - f.west) * fx,
  f.south + (f.north - f.south) * fy,
];
const drawn = (): BoxState =>
  run([
    { type: 'drawStart', at: at(0.2, 0.2) },
    { type: 'drawMove', at: at(0.6, 0.7) },
    { type: 'dragEnd' },
  ]);
describe('reduceBox: drawing', () => {
  it('draws a box from the pressed corner to the pointer, any direction', () => {
    const a = run([
      { type: 'drawStart', at: at(0.6, 0.7) },
      { type: 'drawMove', at: at(0.2, 0.2) },
      { type: 'dragEnd' },
    ]);
    expect(a.box).toEqual(drawn().box);
    expect(a.drag).toBeNull();
    expect(a.box?.west).toBeLessThan(a.box?.east ?? 0);
  });
  it('shows no box until the pointer has moved in both directions, and a plain click draws nothing', () => {
    const start = run([{ type: 'drawStart', at: at(0.5, 0.5) }]);
    expect(start.box).toBeNull();
    const click = run([{ type: 'dragEnd' }], start);
    expect(click.box).toBeNull();
    expect(click.drag).toBeNull();
  });
  it('a click without a drag keeps the previous box', () => {
    const before = drawn();
    const after = run([{ type: 'drawStart', at: at(0.9, 0.9) }, { type: 'dragEnd' }], before);
    expect(after.box).toEqual(before.box);
  });
  it('clamps a drag that leaves the Zona Río rectangle and says so', () => {
    const s = run([
      { type: 'drawStart', at: at(0.5, 0.5) },
      { type: 'drawMove', at: [f.east + 1, f.north + 1] },
    ]);
    expect(s.box?.east).toBe(f.east);
    expect(s.box?.north).toBe(f.north);
    expect(s.note).toBe('clampedToArea');
  });
  it('stops growing at the cap and says so', () => {
    const small = testBounds(0.5);
    const s = [
      { type: 'drawStart', at: [small.fixture.west, small.fixture.south] },
      { type: 'drawMove', at: [small.fixture.east, small.fixture.north] },
    ].reduce((st, e) => reduceBox(st, e as BoxEvent, small), EMPTY_BOX_STATE);
    expect(s.note).toBe('cappedAtMax');
    const area = boxAreaKm2(s.box ?? { west: 0, east: 0, south: 0, north: 0 });
    expect(area).toBeLessThanOrEqual(0.5);
    expect(area).toBeGreaterThan(0.49);
  });
  it('Escape during a draw restores the previous box', () => {
    const before = drawn();
    const s = run(
      [
        { type: 'drawStart', at: at(0.1, 0.1) },
        { type: 'drawMove', at: at(0.3, 0.3) },
        { type: 'cancel' },
      ],
      before,
    );
    expect(s.box).toEqual(before.box);
    expect(s.drag).toBeNull();
  });
  it('drawing over an existing box replaces it and Undo brings the old one back (R13.6)', () => {
    const first = drawn();
    const second = run(
      [
        { type: 'drawStart', at: at(0.7, 0.1) },
        { type: 'drawMove', at: at(0.9, 0.3) },
        { type: 'dragEnd' },
      ],
      first,
    );
    expect(second.box).not.toEqual(first.box);
    expect(run([{ type: 'undo' }], second).box).toEqual(first.box);
  });
});
describe('reduceBox: handles and move', () => {
  it('dragging the east handle moves only the east edge', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const s = run(
      [
        { type: 'handleStart', handle: 'e', at: [box.east, (box.south + box.north) / 2] },
        { type: 'dragMove', at: [box.east + (f.east - box.east) / 2, box.north + 1] },
        { type: 'dragEnd' },
      ],
      s0,
    );
    expect(s.box?.west).toBe(box.west);
    expect(s.box?.south).toBe(box.south);
    expect(s.box?.north).toBe(box.north);
    expect(s.box?.east).toBeGreaterThan(box.east);
  });
  it('dragging a corner handle resizes both axes', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const s = run(
      [
        { type: 'handleStart', handle: 'sw', at: [box.west, box.south] },
        { type: 'dragMove', at: [box.west + 0.001, box.south + 0.001] },
        { type: 'dragEnd' },
      ],
      s0,
    );
    expect(s.box?.west).toBeCloseTo(box.west + 0.001, 6);
    expect(s.box?.south).toBeCloseTo(box.south + 0.001, 6);
    expect(s.box?.east).toBe(box.east);
    expect(s.box?.north).toBe(box.north);
  });
  it('dragging a handle across the opposite edge keeps the box ordered', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const s = run(
      [
        { type: 'handleStart', handle: 'e', at: [box.east, box.north] },
        { type: 'dragMove', at: [box.west - 0.002, box.north] },
        { type: 'dragEnd' },
      ],
      s0,
    );
    expect(s.box?.west).toBeLessThan(s.box?.east ?? 0);
  });
  it('moving keeps the size and stops at the rectangle edge', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const s = run(
      [
        { type: 'moveStart', at: [box.west, box.south] },
        { type: 'dragMove', at: [box.west + 5, box.south + 5] },
        { type: 'dragEnd' },
      ],
      s0,
    );
    expect(s.box?.east).toBe(f.east);
    expect(s.box?.north).toBe(f.north);
    expect((s.box?.east ?? 0) - (s.box?.west ?? 0)).toBeCloseTo(box.east - box.west, 5);
    expect(s.note).toBe('clampedToArea');
  });
  it('Escape during a drag restores the box from before the drag', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const s = run(
      [
        { type: 'moveStart', at: [box.west, box.south] },
        { type: 'dragMove', at: [box.west + 0.003, box.south + 0.003] },
        { type: 'cancel' },
      ],
      s0,
    );
    expect(s.box).toEqual(box);
  });
  it('handle and move events do nothing when there is no box', () => {
    expect(run([{ type: 'handleStart', handle: 'n', at: at(0.5, 0.5) }]).drag).toBeNull();
    expect(run([{ type: 'moveStart', at: at(0.5, 0.5) }]).drag).toBeNull();
  });
});
describe('reduceBox: keyboard, typed, whole area and undo', () => {
  it('nudge moves the whole box by 0.0001 degrees, large by 0.001', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const small = run([{ type: 'nudge', dir: 'right', large: false }], s0).box;
    expect(small?.west).toBeCloseTo(box.west + 0.0001, 6);
    expect(small?.east).toBeCloseTo(box.east + 0.0001, 6);
    const large = run([{ type: 'nudge', dir: 'up', large: true }], s0).box;
    expect(large?.south).toBeCloseTo(box.south + 0.001, 6);
  });
  it('resize moves the east edge (left, right) or the north edge (up, down)', () => {
    const s0 = drawn();
    const box = s0.box;
    if (box === null) throw new Error('no box');
    const wider = run([{ type: 'resize', dir: 'right', large: false }], s0).box;
    expect(wider?.east).toBeCloseTo(box.east + 0.0001, 6);
    expect(wider?.west).toBe(box.west);
    const lower = run([{ type: 'resize', dir: 'down', large: true }], s0).box;
    expect(lower?.north).toBeCloseTo(box.north - 0.001, 6);
    expect(lower?.south).toBe(box.south);
  });
  it('nudge past the rectangle is clamped and noted', () => {
    const s = run([
      {
        type: 'typed',
        corners: { west: f.east - 0.002, south: f.south, east: f.east, north: f.south + 0.002 },
      },
      { type: 'nudge', dir: 'right', large: true },
    ]);
    expect(s.box?.east).toBe(f.east);
    expect(s.note).toBe('clampedToArea');
  });
  it('typed corners are kept as typed, even outside the rectangle, with six decimals', () => {
    const s = run([
      {
        type: 'typed',
        corners: { west: f.west - 1, south: f.south, east: f.east, north: f.north },
      },
    ]);
    expect(s.box?.west).toBe(Math.round((f.west - 1) * 1e6) / 1e6);
    expect(
      run([{ type: 'typed', corners: { west: 1, south: 1, east: 0, north: 2 } }]).box,
    ).toBeNull();
  });
  it('a drag after a typed outside box starts from a box clamped into the rectangle', () => {
    const s0 = run([
      {
        type: 'typed',
        corners: { west: f.west - 1, south: f.south, east: f.east, north: f.north },
      },
    ]);
    const s = run(
      [
        { type: 'moveStart', at: at(0.5, 0.5) },
        { type: 'dragMove', at: at(0.5, 0.5) },
      ],
      s0,
    );
    expect(s.box?.west).toBeGreaterThanOrEqual(f.west);
  });
  it('whole area sets the rectangle when it fits, and notes it', () => {
    const s = run([{ type: 'useWholeArea' }]);
    expect(s.box).toEqual(f);
    expect(s.note).toBe('wholeArea');
  });
  it('whole area on a cap below the rectangle size picks the largest centered box', () => {
    const s = reduceBox(EMPTY_BOX_STATE, { type: 'useWholeArea' }, testBounds(0.8));
    expect(s.note).toBe('wholeAreaTooLarge');
    const b = s.box;
    if (b === null) throw new Error('no box');
    expect(boxAreaKm2(b)).toBeLessThanOrEqual(0.8);
    expect(boxAreaKm2(b)).toBeGreaterThan(0.79);
    expect((b.west + b.east) / 2).toBeCloseTo((f.west + f.east) / 2, 5);
    expect((b.south + b.north) / 2).toBeCloseTo((f.south + f.north) / 2, 5);
  });
  it('undo walks back through committed changes and stops when empty', () => {
    const s = run([
      { type: 'useWholeArea' },
      { type: 'resize', dir: 'left', large: false },
      { type: 'undo' },
    ]);
    expect(s.box).toEqual(f);
    const none = run([{ type: 'undo' }], s);
    expect(none.box).toBeNull();
    expect(run([{ type: 'undo' }], none)).toEqual(none);
  });
  it('keyboard events are ignored while a drag is in progress', () => {
    const s0 = run([
      { type: 'drawStart', at: at(0.1, 0.1) },
      { type: 'drawMove', at: at(0.4, 0.4) },
    ]);
    expect(run([{ type: 'nudge', dir: 'up', large: false }], s0)).toEqual(s0);
  });
});
