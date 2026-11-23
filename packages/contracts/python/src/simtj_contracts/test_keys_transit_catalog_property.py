"""Properties 59 to 61 (DC-34): the Python twin of the transit catalog key builders.

Property 59: each builder returns ``transit/catalogs/{version}/{leaf}`` for a valid version.
Property 60: a version outside ``transit-catalog-[0-9a-f]{12}`` raises ``KeyBuilderError``
with ``argument == "catalogVersion"``.
Property 61: a catalog key never starts with ``projects/`` and a project key never starts
with ``transit/``.

Validates: Requirements 22.1, 22.4, 22.7
"""

import re

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import (
    TRANSIT_CATALOG_VERSION_PATTERN,
    KeyBuilderError,
    network_manifest_key,
    run_metrics_key,
    transit_catalog_manifest_key,
    transit_catalog_routes_display_key,
    transit_catalog_terminals_display_key,
)

_BUILDERS = [
    (transit_catalog_manifest_key, "manifest.json"),
    (transit_catalog_routes_display_key, "display/routes.geojson"),
    (transit_catalog_terminals_display_key, "display/terminals.geojson"),
]
_VERSIONS = st.text(alphabet="0123456789abcdef", min_size=12, max_size=12).map(
    lambda h: f"transit-catalog-{h}"
)
_PATTERN = re.compile(TRANSIT_CATALOG_VERSION_PATTERN)
_BAD = st.one_of(
    st.sampled_from(
        [
            "latest",
            "",
            "transit-catalog-",
            "transit-catalog-ac6d0fd7286",
            "transit-catalog-ac6d0fd7286bb",
            "transit-catalog-AC6D0FD7286B",
            "transit-catalog-ac6d0fd7286g",
            "transit-catalog-2026-11-01",
            "transit-catalog-ac6d0fd7286b/../x",
            "transit-catalog-ac6d0fd7286b\n",
        ]
    ),
    _VERSIONS.map(str.upper),
    _VERSIONS.map(lambda v: v[:-1]),
    st.text(max_size=40).filter(lambda s: _PATTERN.match(s) is None),
)


def test_pattern_constant_matches_example() -> None:
    assert TRANSIT_CATALOG_VERSION_PATTERN == r"^transit-catalog-[0-9a-f]{12}$"


@given(_VERSIONS)
def test_property_59_builders_produce_fixed_display_keys(version: str) -> None:
    for build, leaf in _BUILDERS:
        assert build(catalog_version=version) == f"transit/catalogs/{version}/{leaf}"


@given(_BAD)
def test_property_60_bad_version_rejected(version: str) -> None:
    for build, _leaf in _BUILDERS:
        with pytest.raises(KeyBuilderError) as info:
            build(catalog_version=version)
        assert info.value.argument == "catalogVersion"


@given(_VERSIONS)
def test_property_61_no_collision_with_project_keys(version: str) -> None:
    for build, _leaf in _BUILDERS:
        assert not build(catalog_version=version).startswith("projects/")
    assert run_metrics_key(project_id="prj-a1", run_id="run-1").startswith("projects/")
    assert network_manifest_key(
        project_id="prj-a1", area_id="area-1", network_revision_id="net-1"
    ).startswith("projects/")
