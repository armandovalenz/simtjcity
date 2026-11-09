"""Test-only O-format parser, written independently of ``odformat.py``."""

import re
from dataclasses import dataclass

_TIME = re.compile(r"^(\d+)\.(\d{2}) (\d+)\.(\d{2})$")


@dataclass(frozen=True)
class ParsedOMatrix:
    begin_s: int
    end_s: int
    factor: str
    rows: tuple[tuple[str, str, int], ...]


def parse_o_matrix(data: bytes) -> ParsedOMatrix:
    lines = data.decode("ascii").split("\n")
    if lines[-1] != "":
        raise ValueError("missing trailing newline")
    lines = lines[:-1]
    if lines[0] != "$OR;D2":
        raise ValueError("bad header")
    body = [ln for ln in lines[1:] if not ln.startswith("*")]
    match = _TIME.match(body[0])
    if match is None:
        raise ValueError("bad time line")
    h1, m1, h2, m2 = (int(g) for g in match.groups())
    factor = body[1]
    rows: list[tuple[str, str, int]] = []
    for line in body[2:]:
        origin, destination, amount = line.split(" ")
        if not amount.isdigit():
            raise ValueError("amount is not an integer")
        rows.append((origin, destination, int(amount)))
    return ParsedOMatrix(
        begin_s=(h1 * 60 + m1) * 60,
        end_s=(h2 * 60 + m2) * 60,
        factor=factor,
        rows=tuple(rows),
    )
