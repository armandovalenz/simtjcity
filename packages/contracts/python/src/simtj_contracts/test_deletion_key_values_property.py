"""Property 48: Deletion key values are distinct and strip back to the project ID (Python).

The twin of TS Property 47 (``src/storage/deletion-key-values.property.test.ts``). The two
DynamoDB deletion key values are distinct across distinct project IDs and strip back to the
original ID.

Distinctness is interesting precisely when one ``projectId`` is a string prefix of another
(for example ``prj-a`` and ``prj-ab``): a naive concatenation with no separator could in
principle let two different IDs collide once a fixed prefix is prepended. ``projectId`` can
never contain the ``#`` used by the ``PROJECTDELETION#`` / ``PROJECTITEMS#`` prefixes (its
``prj-`` pattern allows only ``[a-z0-9-]``), so prepending that prefix is injective and
stripping it back is its exact inverse. Hypothesis draws pairs so that about half of them
have the first ID as a string prefix of the second, to concentrate on that case.

Validates: Requirements 26.14, 26.15, 26.17
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.keys import (
    PROJECT_DELETION_PK_PREFIX,
    PROJECT_DELETION_SK,
    PROJECT_ITEMS_PK_PREFIX,
    project_deletion_record_key,
    project_items_partition_value,
)

# A valid ``projectId``: ``prj-`` followed by ``[a-z0-9][a-z0-9-]{0,47}``. The suffix is kept
# short here so that prefix-pair extensions stay within the 48-character suffix bound.
_id_suffix = st.from_regex(r"\A[a-z0-9][a-z0-9-]{0,15}\Z")
_project_id = _id_suffix.map(lambda suffix: f"prj-{suffix}")

# A non-empty extension drawn from the same alphabet, used to build a string-prefix pair.
_extension = st.from_regex(r"\A[a-z0-9-]{1,15}\Z")


@st.composite
def _project_id_pair(draw: st.DrawFn) -> tuple[str, str]:
    """A pair of distinct valid ``projectId`` values.

    With roughly even odds the pair is a string-prefix pair — the first ID is a strict prefix
    of the second, because the second is the first plus a non-empty extra ``[a-z0-9-]`` run —
    and otherwise the pair is two independently drawn IDs. Either way the two are kept
    distinct.
    """
    if draw(st.booleans()):
        a = draw(_project_id)
        b = f"{a}{draw(_extension)}"
    else:
        a = draw(_project_id)
        b = draw(_project_id)
    if a == b:
        # Force distinctness by extending b.
        b = f"{b}{draw(_extension)}"
    return a, b


@given(_project_id_pair())
def test_deletion_key_values_are_distinct(pair: tuple[str, str]) -> None:
    """Feature: data-contracts, Property 48: Deletion key values are distinct and strip back to the project ID (Python).

    Distinctness across two distinct project IDs (26.17).

    Validates: Requirements 26.14, 26.15, 26.17
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    a, b = pair
    assert a != b

    items_a = project_items_partition_value(project_id=a)
    items_b = project_items_partition_value(project_id=b)
    assert items_a != items_b

    pk_a = project_deletion_record_key(project_id=a)["PK"]
    pk_b = project_deletion_record_key(project_id=b)["PK"]
    assert pk_a != pk_b


@given(_project_id)
def test_deletion_key_values_strip_back_to_project_id(project_id: str) -> None:
    """Feature: data-contracts, Property 48: Deletion key values are distinct and strip back to the project ID (Python).

    Strip-back: removing the fixed prefix returns the original ID, and the deletion record SK
    is the fixed META sort key (26.14, 26.15).

    Validates: Requirements 26.14, 26.15, 26.17
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    items_value = project_items_partition_value(project_id=project_id)
    assert items_value.startswith(PROJECT_ITEMS_PK_PREFIX)
    assert items_value[len(PROJECT_ITEMS_PK_PREFIX) :] == project_id

    deletion_key = project_deletion_record_key(project_id=project_id)
    assert deletion_key["PK"].startswith(PROJECT_DELETION_PK_PREFIX)
    assert deletion_key["PK"][len(PROJECT_DELETION_PK_PREFIX) :] == project_id
    assert deletion_key["SK"] == PROJECT_DELETION_SK
