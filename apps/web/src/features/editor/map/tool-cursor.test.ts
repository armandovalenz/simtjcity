// @vitest-environment node
// The map cursor of the active tool (Requirement 31, product owner 2026-11-30): examples for every
// rule and a model-based property over the pure function (testing.md: a `FOR ALL`
// over UI state is tested against the pure derivation, not the DOM).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EDITOR_TOOLS, type EditorTool } from '../panels/tool-context';
import {
  createCursorWriter,
  cursorFor,
  type CursorCapabilities,
  type HoverTarget,
  type MapCursor,
} from './tool-cursor';

const CAN: CursorCapabilities = { addSignal: true, editTransit: true };
const NONE: CursorCapabilities = { addSignal: false, editTransit: false };
const junction = (over: Partial<Extract<HoverTarget, { kind: 'junction' }>> = {}): HoverTarget => ({
  kind: 'junction',
  signalized: false,
  inStudyArea: true,
  removalBlocked: false,
  ...over,
});
const edge = (over: Partial<Extract<HoverTarget, { kind: 'edge' }>> = {}): HoverTarget => ({
  kind: 'edge',
  inStudyArea: true,
  addsStop: false,
  ...over,
});

describe('Feature: 2d-editor map cursor (Requirement 31)', () => {
  it('Signals tool: an add cursor over an intersection that can get a signal', () => {
    expect(cursorFor('signals', junction(), CAN)).toBe('copy');
  });
  it('Signals tool: a pointer over a signalized intersection', () => {
    expect(cursorFor('signals', junction({ signalized: true }), CAN)).toBe('pointer');
  });
  it('Signals tool: not-allowed where the add cannot apply', () => {
    expect(cursorFor('signals', junction(), NONE)).toBe('not-allowed');
    expect(cursorFor('signals', junction({ inStudyArea: false }), CAN)).toBe('not-allowed');
    expect(cursorFor('signals', junction({ signalized: true, inStudyArea: false }), CAN)).toBe(
      'not-allowed',
    );
  });
  it('Signals tool: a joined signal can be removed, unless its group has timing edits', () => {
    expect(cursorFor('signals', junction({ signalized: true }), CAN)).toBe('pointer');
    expect(cursorFor('signals', junction({ signalized: true, removalBlocked: true }), CAN)).toBe(
      'not-allowed',
    );
  });
  it('Signals tool: the default cursor over a road segment or nothing', () => {
    expect(cursorFor('signals', edge(), CAN)).toBe('');
    expect(cursorFor('signals', { kind: 'none' }, CAN)).toBe('');
  });
  it('Directions tool: a pointer on a road segment inside the study area, not-allowed outside', () => {
    expect(cursorFor('directions', edge(), CAN)).toBe('pointer');
    expect(cursorFor('directions', edge({ inStudyArea: false }), CAN)).toBe('not-allowed');
    expect(cursorFor('directions', junction(), CAN)).toBe('');
  });
  it('Routes and Stops tools: add where a stop can be added, not-allowed elsewhere', () => {
    for (const tool of ['routes', 'stops'] as const) {
      expect(cursorFor(tool, edge({ addsStop: true }), CAN)).toBe('copy');
      expect(cursorFor(tool, edge({ addsStop: false }), CAN)).toBe('not-allowed');
      expect(cursorFor(tool, edge({ addsStop: true }), NONE)).toBe('not-allowed');
    }
  });
  it('the other tools keep the pointer over a road segment, as before', () => {
    for (const tool of ['pointer', 'roads', 'layers'] as const) {
      expect(cursorFor(tool, edge(), CAN)).toBe('pointer');
      expect(cursorFor(tool, junction(), CAN)).toBe('');
    }
  });
  it('the writer touches the style only when the cursor changes, and resets', () => {
    const style = { cursor: '' };
    let writes = 0;
    const canvas = {
      style: {
        get cursor() {
          return style.cursor;
        },
        set cursor(value: string) {
          writes += 1;
          style.cursor = value;
        },
      },
    };
    const writer = createCursorWriter(canvas);
    writer.set('');
    expect(writes).toBe(0);
    writer.set('copy');
    writer.set('copy');
    writer.set('copy');
    expect(writes).toBe(1);
    writer.set('pointer');
    expect(style.cursor).toBe('pointer');
    writer.reset();
    expect(style.cursor).toBe('');
    writer.set('pointer');
    expect(style.cursor).toBe('pointer');
  });
});

const arbTool = fc.constantFrom(...EDITOR_TOOLS.map((entry) => entry.tool));
const arbTarget: fc.Arbitrary<HoverTarget> = fc.oneof(
  fc.constant<HoverTarget>({ kind: 'none' }),
  fc.record({
    kind: fc.constant('junction' as const),
    signalized: fc.boolean(),
    inStudyArea: fc.boolean(),
    removalBlocked: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('edge' as const),
    inStudyArea: fc.boolean(),
    addsStop: fc.boolean(),
  }),
);
const arbCan: fc.Arbitrary<CursorCapabilities> = fc.record({
  addSignal: fc.boolean(),
  editTransit: fc.boolean(),
});

/** The reference model: what the cursor rules say, written as sets of facts. */
function addsAnything(tool: EditorTool, t: HoverTarget, can: CursorCapabilities): boolean {
  if (tool === 'signals' && t.kind === 'junction') {
    return !t.signalized && t.inStudyArea && can.addSignal;
  }
  if ((tool === 'routes' || tool === 'stops') && t.kind === 'edge') {
    return t.addsStop && can.editTransit;
  }
  return false;
}

describe('Feature: 2d-editor', () => {
  it('cursor model: the cursor is an add cursor exactly when the click would add, and never over nothing (Validates: Requirement 31.9, product owner 2026-11-30)', () => {
    fc.assert(
      fc.property(arbTool, arbTarget, arbCan, (tool, target, can) => {
        const cursor: MapCursor = cursorFor(tool, target, can);
        expect(cursor === 'copy').toBe(addsAnything(tool, target, can));
        if (target.kind === 'none') expect(cursor).toBe('');
        // Deterministic: the same inputs always give the same cursor (no flicker from the function).
        expect(cursorFor(tool, target, can)).toBe(cursor);
        // Without the capability, no add cursor.
        if (!can.addSignal && tool === 'signals') expect(cursor).not.toBe('copy');
        if (!can.editTransit && (tool === 'routes' || tool === 'stops')) {
          expect(cursor).not.toBe('copy');
        }
      }),
    );
  });
});
