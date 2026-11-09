import tempfile
from pathlib import Path

import sumolib
from hypothesis import given
from hypothesis import strategies as st

from simtj_demand.testing.strategies import traffic_inputs_for, zone_indexes
from simtj_demand.zones import effective_zones, taz_aliases, write_districts_taz


@st.composite
def _index_and_inputs(draw: st.DrawFn):
    index = draw(zone_indexes())
    return index, draw(traffic_inputs_for(index))


def _parse(xml: bytes) -> dict[str, tuple[set[str], set[str]]]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "districts.taz.xml"
        path.write_bytes(xml)
        return {
            taz.id: (
                {s.id for s in (taz.tazSource or [])},
                {s.id for s in (taz.tazSink or [])},
            )
            for taz in sumolib.xml.parse(str(path), "taz")
        }


@given(_index_and_inputs(), st.randoms(use_true_random=False))
def test_property_14_districts_file_narrows_surrounding_zones(case, rnd) -> None:
    """Feature: synthetic-demand, Property 14: The districts file narrows Surrounding_Zones to
    their marked inputs.

    Validates: Requirements 13.5
    """
    index, inputs = case
    zone_ids = list(index.zones)
    aliases = taz_aliases(zone_ids)

    # taz_aliases is a bijection that is stable under input order.
    shuffled = zone_ids[:]
    rnd.shuffle(shuffled)
    assert taz_aliases(shuffled) == aliases
    assert len(set(aliases.values())) == len(aliases)

    parsed = _parse(write_districts_taz(effective_zones(index, inputs), aliases))
    assert set(parsed) == set(aliases.values())
    for zone_id, record in index.zones.items():
        sources, sinks = parsed[aliases[zone_id]]
        if record.kind == "INTERNAL":
            assert sources == set(record.source_edge_ids)
            assert sinks == set(record.sink_edge_ids)
        else:
            mine = [i for i in inputs if i.zone_id == zone_id]
            assert sources == {i.edge_id for i in mine if i.direction in ("SOURCE", "BOTH")}
            assert sinks == {i.edge_id for i in mine if i.direction in ("SINK", "BOTH")}
