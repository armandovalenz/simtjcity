export type AxeImpact = 'minor' | 'moderate' | 'serious' | 'critical' | null | undefined;
export interface AxeViolationLike {
  readonly id: string;
  readonly impact?: AxeImpact;
  readonly nodes: readonly { readonly target: readonly unknown[] }[];
}
export interface RecordedViolation {
  readonly view: string;
  readonly ruleId: string;
  readonly impact: string | null;
  readonly targets: string[];
}
export interface AxeClassification {
  readonly failed: boolean;
  readonly violations: RecordedViolation[];
}

/** Fails exactly when a violation is `serious` or `critical`; records every violation. */
export function classifyAxe(results: { readonly violations: readonly AxeViolationLike[] }, view: string): AxeClassification {
  const violations = results.violations.map((v) => ({
    view,
    ruleId: v.id,
    impact: v.impact ?? null,
    targets: v.nodes.flatMap((n) => n.target.map(String)),
  }));
  return { failed: violations.some((v) => v.impact === 'serious' || v.impact === 'critical'), violations };
}
