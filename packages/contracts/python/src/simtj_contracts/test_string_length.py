"""String_Length is Unicode code points in both languages (20.9, 20.11; DC-21).

Pydantic ``min_length`` / ``max_length`` measure ``len(str)``, which counts code
points. These examples pin that ``len`` agrees with ``Array.from(s).length`` in
JavaScript, which is what the pinned Zod counts, for Well_Formed_Strings. String_Length
is not defined for a string with an unpaired surrogate: the Contracts reject it with
``INVALID_TYPE`` before any length bound applies (20.12, DC-24).
"""

TRAFFIC_LIGHT = "\U0001f6a6"


def test_len_counts_code_points() -> None:
    assert len(TRAFFIC_LIGHT * 300) == 300
    assert len("x" * 500 + TRAFFIC_LIGHT) == 501


def test_python_len_counts_a_lone_surrogate_as_one_code_point() -> None:
    # Python behaviour only, not Contract semantics: a Contract rejects this string
    # (20.12), so no String_Length bound ever measures it.
    assert len("\ud83d") == 1
