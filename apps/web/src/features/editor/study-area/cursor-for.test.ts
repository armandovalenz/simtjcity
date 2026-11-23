import { describe, expect, it } from 'vitest';
import { HANDLES, type DragState, type Handle } from './box-interaction';
import { RESIZE_CURSOR, cursorFor, type BoxTool, type HoverTarget } from './cursor-for';
import { hitTest, handlePosition, HANDLE_HIT_HALF_PX } from './hit-test';
const box = { west: 0, south: 0, east: 10, north: 10 };
const draw: DragState = { kind: 'draw', anchor: [0, 0], before: null };
const resize = (handle: Handle): DragState => ({
  kind: 'resize',
  handle,
  startBox: box,
  before: box,
});
const move: DragState = { kind: 'move', startPointer: [0, 0], startBox: box, before: box };
const input = (
  tool: BoxTool,
  target: HoverTarget,
  drag: DragState | null = null,
  canPrepare = true,
) => ({
  canPrepare,
  tool,
  target,
  drag,
});
describe('cursorFor (R13.3, R13.4, R13.18)', () => {
  it('crosshair outside the box, move inside, matching resize cursor on each handle', () => {
    expect(cursorFor(input('draw', { kind: 'outside' }))).toBe('crosshair');
    expect(cursorFor(input('draw', { kind: 'inside' }))).toBe('move');
    const expected: Record<Handle, string> = {
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
      n: 'ns-resize',
      s: 'ns-resize',
      e: 'ew-resize',
      w: 'ew-resize',
    };
    for (const h of HANDLES) {
      expect(cursorFor(input('draw', { kind: 'handle', handle: h }))).toBe(expected[h]);
    }
  });
  it('while dragging, the cursor follows the drag kind, not the hover target', () => {
    expect(cursorFor(input('draw', { kind: 'inside' }, draw))).toBe('crosshair');
    expect(cursorFor(input('draw', { kind: 'outside' }, move))).toBe('move');
    expect(cursorFor(input('draw', { kind: 'outside' }, resize('se')))).toBe('nwse-resize');
  });
  it('Pan map tool leaves the map cursor alone', () => {
    expect(cursorFor(input('pan', { kind: 'outside' }))).toBe('');
  });
  it('without studyArea.prepare there is no box cursor at all', () => {
    for (const target of [
      { kind: 'outside' },
      { kind: 'inside' },
      { kind: 'handle', handle: 'n' },
    ] as const) {
      expect(cursorFor(input('draw', target, null, false))).toBe('');
      expect(cursorFor(input('draw', target, draw, false))).toBe('');
    }
  });
  it('never returns an open-hand or grabbing cursor', () => {
    const all = new Set<string>(Object.values(RESIZE_CURSOR));
    for (const v of ['crosshair', 'move', '']) all.add(v);
    for (const c of all) expect(c).not.toMatch(/grab/);
  });
});
describe('hitTest (R13.4, R13.15)', () => {
  const project = ([lon, lat]: readonly [number, number]) => ({ x: lon * 10, y: 100 - lat * 10 });
  it('finds the eight handles, then inside, then outside', () => {
    for (const h of HANDLES) {
      const p = project(handlePosition(box, h));
      expect(hitTest(box, p, project)).toEqual({ kind: 'handle', handle: h });
    }
    expect(hitTest(box, { x: 50, y: 50 }, project).kind).toBe('inside');
    expect(hitTest(box, { x: 500, y: 500 }, project).kind).toBe('outside');
    expect(hitTest(null, { x: 50, y: 50 }, project).kind).toBe('outside');
  });
  it('a handle hit area is at least 24 by 24 CSS pixels', () => {
    expect(HANDLE_HIT_HALF_PX * 2).toBeGreaterThanOrEqual(24);
    const c = project(handlePosition(box, 'ne'));
    expect(hitTest(box, { x: c.x + 12, y: c.y - 12 }, project)).toEqual({
      kind: 'handle',
      handle: 'ne',
    });
  });
});
