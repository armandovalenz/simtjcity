// Controls by Role (Requirements 14.1, 14.2, 14.4, 14.6, 16.22). Pure. The Session_Role only hides
// controls; the Comparison_Service decides every access.
export interface ComparisonControls {
  readonly runSelection: boolean;
  readonly compare: boolean;
  readonly compareDemand: boolean;
  readonly roleNotice: boolean;
  /** The literal `false`: no view can render an edit or delete control (14.4). */
  readonly editOrDelete: false;
}

export function deriveComparisonControls(canCreate: boolean): ComparisonControls {
  return {
    runSelection: canCreate,
    compare: canCreate,
    compareDemand: canCreate,
    roleNotice: !canCreate,
    editOrDelete: false,
  };
}
