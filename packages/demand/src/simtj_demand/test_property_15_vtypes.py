import xml.etree.ElementTree as ET

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES, VTYPE_DEFAULTS

from simtj_demand.vtypes import write_vtypes


@given(subset=st.sets(st.sampled_from(VEHICLE_CLASSES), min_size=1))
def test_property_15_vtypes_match_versioned_defaults(subset: set[str]) -> None:
    """Feature: synthetic-demand, Property 15: The vTypes file matches the versioned defaults
    table.

    Validates: Requirements 12.4
    """
    data = write_vtypes(subset)
    root = ET.fromstring(data)  # noqa: S314 - bytes produced by our own writer
    assert root.tag == "additional"
    elements = list(root)
    expected = [c for c in VEHICLE_CLASSES if c in subset]
    assert [e.tag for e in elements] == ["vType"] * len(expected)
    assert [e.get("id") for e in elements] == expected
    for element in elements:
        defaults = VTYPE_DEFAULTS[element.get("id")]
        assert element.get("vClass") == defaults["vClass"]
        for key in ("length", "maxSpeed", "accel", "decel", "sigma"):
            assert float(element.get(key)) == float(defaults[key])
    # Equal subsets (any iteration order) give identical bytes.
    assert write_vtypes(sorted(subset, reverse=True)) == data
