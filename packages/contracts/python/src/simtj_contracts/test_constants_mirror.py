"""Drift guard for the temporary ``_constants_mirror.py`` (deleted with it in task 4.2).

Reads the TS sources and checks the hand mirror against them, so the Python adapter cannot
silently disagree with ``src/errors/codes.ts``, ``src/errors/adapter.ts`` or
``src/constants/bounds.ts`` before the generated constants exist.
"""

import re
from pathlib import Path

from simtj_contracts import _constants_mirror as mirror

_SRC = Path(__file__).resolve().parents[3] / "src"


def _read(relative: str) -> str:
    return (_SRC / relative).read_text(encoding="utf-8")


def _block(text: str, start: str, end: str = "});") -> str:
    begin = text.index(start)
    return text[begin : text.index(end, begin)]


def test_error_code_table_matches_codes_ts() -> None:
    table = _block(_read("errors/codes.ts"), "export const ERROR_CODE_TABLE")
    rows = re.findall(r"^\s+([A-Z_]+): row\((\d+), (true|false)\),$", table, re.MULTILINE)
    expected = {code: {"http": int(http), "retryable": r == "true"} for code, http, r in rows}
    assert {k: dict(v) for k, v in mirror.ERROR_CODE_TABLE.items()} == expected
    assert list(mirror.ERROR_CODE_TABLE) == [code for code, _, _ in rows]
    assert mirror.ERROR_CODES == tuple(code for code, _, _ in rows)
    assert len(mirror.ERROR_CODES) == 43


def test_field_and_schema_issue_codes_match_codes_ts() -> None:
    codes_ts = _read("errors/codes.ts")
    field = _block(codes_ts, "export const FIELD_ERROR_CODES", "} as const);")
    assert tuple(mirror.FIELD_ERROR_CODES) == tuple(re.findall(r"^\s+([A-Z_]+):", field, re.M))
    begin = codes_ts.index("export const SCHEMA_ISSUE_CODES")
    schema = codes_ts[begin : codes_ts.index("] as const", begin)]
    assert mirror.SCHEMA_ISSUE_CODES == tuple(re.findall(r"'([A-Z_]+)'", schema))


def test_field_error_messages_match_adapter_ts() -> None:
    adapter = _read("errors/adapter.ts")
    block = _block(adapter, "export const FIELD_ERROR_MESSAGES")
    messages = dict(re.findall(r"^\s+([A-Z_]+): '([^']*)',$", block, re.MULTILINE))
    assert dict(mirror.FIELD_ERROR_MESSAGES) == messages
    top = adapter[adapter.index("const TOP_LEVEL_MESSAGES") :]
    top = top[: top.index("};")]
    assert dict(mirror.TOP_LEVEL_MESSAGES) == dict(re.findall(r"([A-Z_]+): '([^']*)'", top))
    generic_field = re.search(r"GENERIC_FIELD_MESSAGE = '([^']*)'", adapter)
    generic_top = re.search(r"GENERIC_TOP_LEVEL_MESSAGE = '([^']*)'", adapter)
    assert generic_field is not None and generic_top is not None
    assert mirror.GENERIC_FIELD_MESSAGE == generic_field.group(1)
    assert mirror.GENERIC_TOP_LEVEL_MESSAGE == generic_top.group(1)


def test_field_code_rules_match_adapter_ts() -> None:
    block = _block(_read("errors/adapter.ts"), "export const FIELD_CODE_RULES", "satisfies")
    rules = [
        dict(re.findall(r"(\w+): '([^']*)'", rule))
        for rule in re.findall(r"Object\.freeze\(\{(.*?)\}\)", block, re.DOTALL)
    ]
    assert [dict(rule) for rule in mirror.FIELD_CODE_RULES] == rules


def test_bounds_match_bounds_ts() -> None:
    bounds = _read("constants/bounds.ts")
    for name in ("MAX_MESSAGE_LENGTH", "MAX_FIELD_ERRORS", "MAX_JSON_POINTER_LENGTH"):
        match = re.search(rf"export const {name} = ([0-9_]+);", bounds)
        assert match is not None
        assert getattr(mirror, name) == int(match.group(1))
