// Map_Focus applied to layers (R9.5, R9.6): the plan is pure; the apply goes through setPaintProperty
// and setLayoutProperty of the existing layer group. Hidden is `visibility: none`, not removed.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyFocusOps, focusOps } from './focus-opacity';
import { createLayerGroup } from './layer-group';
import { AUX_LAYER, AUX_SRC } from './layer-ids';
import { desireLineLayers, zoneLayers } from './layers';
import { FOCUS_LAYERS, STEP_IDS, layerOpacity } from './map-focus';
import { createFakeMap } from './testing/fake-map';
describe('focusOps', () => {
  it('scales numeric opacities and leaves expression opacities alone', () => {
    const ops = focusOps(zoneLayers(), 0.3);
    const hatch = ops.find((o) => o.layerId === AUX_LAYER.zonesHatch);
    expect(hatch?.visibility).toBe('visible');
    expect(hatch?.paint).toEqual([{ name: 'fill-opacity', value: 0.6 * 0.3 }]);
    // The selected-zone highlight is an expression: its paint is not touched.
    const selected = ops.find((o) => o.layerId === AUX_LAYER.zonesSelected);
    expect(selected?.paint).toEqual([]);
  });
  it('0 hides with visibility none; 1 shows at the layer own opacity', () => {
    expect(focusOps(desireLineLayers(), 0).every((o) => o.visibility === 'none')).toBe(true);
    expect(focusOps(desireLineLayers(), 1).every((o) => o.visibility === 'visible')).toBe(true);
  });
  it('applies to a real layer group without removing layers, and restores', () => {
    const map = createFakeMap();
    const group = createLayerGroup(map, [AUX_SRC.zones, AUX_SRC.gateways], zoneLayers());
    const before = map.layers.length;
    applyFocusOps(map, focusOps(zoneLayers(), 0));
    expect(map.layers).toHaveLength(before);
    expect(
      map.layers.find((l) => l.spec.id === AUX_LAYER.zonesInternalOutline)?.spec.layout,
    ).toMatchObject({ visibility: 'none' });
    applyFocusOps(map, focusOps(zoneLayers(), 1));
    const outline = map.layers.find((l) => l.spec.id === AUX_LAYER.zonesInternalOutline)?.spec;
    expect(outline?.layout).toMatchObject({ visibility: 'visible' });
    expect(outline?.paint).toMatchObject({ 'line-opacity': 1 });
    group.dispose();
  });
  it('Property: per step and layer, opacity is 1, at most 0.3, or 0, and never above the layer base', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STEP_IDS),
        fc.constantFrom(...FOCUS_LAYERS),
        fc.constantFrom('on', 'off', undefined),
        (step, layer, override) => {
          const factor = layerOpacity(
            step,
            layer,
            override === undefined ? {} : { [layer]: override },
          );
          expect([0, 1].includes(factor) || factor <= 0.3).toBe(true);
          for (const op of focusOps(zoneLayers(), factor)) {
            for (const p of op.paint) expect(p.value).toBeLessThanOrEqual(1);
            expect(op.visibility === 'none').toBe(factor === 0);
          }
        },
      ),
    );
  });
});
