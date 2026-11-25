// Map_Focus applied to a layer group (scenario-setup-ux R9.5, R9.6). Pure plan, then a thin apply:
// a layer in focus keeps its own opacity; a dimmed layer gets its opacity times the factor (at most
// 30 percent out of focus); a hidden layer (0 percent) is switched off with `visibility: none`, not
// removed, so it comes back without rebuilding. Paint values that are expressions (the selected-zone
// highlight) are left alone, so a selection stays visible while the rest dims.
import type { LayerPlan } from './layers';
import type { MapPort } from './map-port';
export interface FocusOp {
  readonly layerId: string;
  readonly visibility: 'visible' | 'none';
  readonly paint: ReadonlyArray<{ readonly name: string; readonly value: number }>;
}
const OPACITY_PROPS: Readonly<Record<string, readonly string[]>> = {
  fill: ['fill-opacity'],
  line: ['line-opacity'],
  circle: ['circle-opacity'],
  symbol: ['icon-opacity', 'text-opacity'],
};
export function focusOps(plans: readonly LayerPlan[], factor: number): FocusOp[] {
  const f = Math.min(1, Math.max(0, factor));
  return plans.map((plan) => {
    const paint: Array<{ name: string; value: number }> = [];
    for (const name of OPACITY_PROPS[plan.spec.type] ?? []) {
      const base = plan.spec.paint?.[name];
      if (base !== undefined && typeof base !== 'number') continue;
      paint.push({ name, value: (typeof base === 'number' ? base : 1) * f });
    }
    return { layerId: plan.spec.id, visibility: f === 0 ? 'none' : 'visible', paint };
  });
}
export function applyFocusOps(port: MapPort, ops: readonly FocusOp[]): void {
  for (const op of ops) {
    if (port.getLayer(op.layerId) === undefined) continue;
    port.setLayoutProperty(op.layerId, 'visibility', op.visibility);
    for (const p of op.paint) port.setPaintProperty?.(op.layerId, p.name, p.value);
  }
}
