import pytest

from simtj_demand.odformat import write_o_matrix
from simtj_demand.testing.odparse import parse_o_matrix


def test_write_o_matrix_exact_bytes() -> None:
    out = write_o_matrix(25200, 27000, [("t0001", "t0000", 3), ("t0000", "t0001", 12)])
    assert out == (
        b"$OR;D2\n* From-Time  To-Time\n7.00 7.30\n* Factor\n1.00\nt0000 t0001 12\nt0001 t0000 3\n"
    )
    parsed = parse_o_matrix(out)
    assert (parsed.begin_s, parsed.end_s) == (25200, 27000)
    assert parsed.rows == (("t0000", "t0001", 12), ("t0001", "t0000", 3))


def test_write_o_matrix_midnight_and_late() -> None:
    assert b"\n0.00 0.15\n" in write_o_matrix(0, 900, [])
    assert b"\n23.45 24.00\n" in write_o_matrix(85500, 86400, [])


def test_write_o_matrix_rejects_non_minute_times() -> None:
    with pytest.raises(ValueError, match="whole minutes"):
        write_o_matrix(30, 900, [])
