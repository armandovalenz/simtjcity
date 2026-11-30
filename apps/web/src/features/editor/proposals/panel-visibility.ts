// Whether the editor mounts the Proposal_Review_Panel ("AI suggestions").
// 2026-11-30 product decision: the panel does not work in dev, and the Helper's proposal card (the
// Helper_Proposal_Port in `../helper`) replaces it. The component, state, reducer and tests stay.
// Flip to `true` to restore the panel. Nothing else points at it: it has no shortcut, skip link or
// focus target, and its announcements come only from the panel's own controls.
export const SHOW_PLANNING_PROPOSAL_PANEL = false;
