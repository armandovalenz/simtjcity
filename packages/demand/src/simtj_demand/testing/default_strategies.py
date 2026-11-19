"""Hypothesis strategies for the default-demand properties (test support, not exported).

``default_inputs(edge_ids)`` draws a ``DefaultDemandInputs`` whose Gateway_Edges come from the
edges of the Zona Río fixture network (requirement 2 criterion 7) plus a few edge IDs that are not
in the network, so the exclusion rules of requirement 16.4 are exercised too. No SUMO dependency.
Volumes are synthetic assumptions, never observed data.
"""

from __future__ import annotations

from collections.abc import Sequence

from hypothesis import strategies as st
from simtj_contracts import DefaultDemandInputs

from simtj_demand.default_assumptions import VERSION_1_0_0

INTERNAL_ZONE_ID = "zone-internal"
GHOST_EDGES = ("ghost-edge-1", "ghost-edge-2")
_MAX_GATEWAYS = 30
_MAX_SURROUNDING = 6


@st.composite
def default_inputs(
    draw: st.DrawFn, edge_ids: Sequence[str], assumptions_version: str = VERSION_1_0_0
) -> DefaultDemandInputs:
    """0 to 30 distinct Gateway_Edges over 1 to 6 Surrounding_Zones, any direction."""
    pool = [*edge_ids, *GHOST_EDGES]
    chosen = draw(st.lists(st.sampled_from(pool), max_size=_MAX_GATEWAYS, unique=True))
    zones = [f"zone-gw-{n}" for n in range(draw(st.integers(1, _MAX_SURROUNDING)))]
    gateways = [
        {
            "edgeId": edge_id,
            "zoneId": draw(st.sampled_from(zones)),
            "direction": draw(st.sampled_from(("IN", "OUT", "BOTH"))),
        }
        for edge_id in chosen
    ]
    return DefaultDemandInputs.model_validate(
        {
            "schemaVersion": "1.0.0",
            "networkRevisionId": "net-fixture-zona-rio-v1",
            "zoneSetRevisionId": "zones-test",
            "assumptionsVersion": assumptions_version,
            "internalZoneId": INTERNAL_ZONE_ID,
            "gatewayEdges": gateways,
        }
    )
